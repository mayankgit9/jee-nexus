import { NextRequest } from 'next/server'
import { readJsonBody } from '@/lib/jsonBody'
import { dbClient } from '@/lib/db'
import { getSessionUser, requireUser, jsonError, HttpError, rateLimit, clientIp } from '@/lib/auth'
import { db } from '@/lib/db'
import {
  CHAT_LIMITS, LOBBY_CONVERSATION_ID, ensureLobbyMembership, requireMembership, sanitizeMessageBody,
  sanitizeGuestName, toClientMember, toClientMessage,
  hydrateReplies, attachReplies, parseMentions, mentionNameCandidates,
} from '@/lib/chat'
import type { Prisma } from '@prisma/client'
import {
  CHAT_PLUS_LIMITS, CHAT_PLUS_ATTACHMENT_TYPES, validateChatPlusAttachment,
  getBlockSets, isBlockedPair, pollVotesFor, pollOptionCount,
  rawQuery, rawExec, toDateOrNull, notifyChat, unmutedMemberIds,
} from '@/lib/chatPlus'

/**
 * Structured share attachments (Part L, migration 0019) — the ONLY shapes
 * accepted, each field validated server-side and hydrated from the database
 * so clients can't craft fake payloads:
 *   question: { type, publicId }                     — PYQ share
 *   result:   { type, attemptId }                     — mock result share
 *   revision: { type, count }                          — revision collection
 * Attachments are optional; the message body still carries the text.
 */
async function validateAttachment(
  raw: unknown,
  ctx: { client: ReturnType<typeof dbClient>; userId: string | null }
): Promise<Prisma.InputJsonValue | undefined> {
  if (raw === null || raw === undefined) return undefined
  if (typeof raw !== 'object') return undefined
  const a = raw as Record<string, unknown>
  const type = String(a.type ?? '')

  // 0024 attachments (poll/image/mock_invite/challenge): signed-in only,
  // hard 400 on bad input — never silently dropped (lib/chatPlus).
  if ((CHAT_PLUS_ATTACHMENT_TYPES as readonly string[]).includes(type)) {
    if (!ctx.userId) throw new HttpError(401, 'Sign in to send polls, images, mock invites or challenges')
    return (await validateChatPlusAttachment(ctx.client, a)) as Prisma.InputJsonValue
  }

  if (type === 'question') {
    const publicId = String(a.publicId ?? '').slice(0, 40)
    const q = await db.question.findUnique({
      where: { publicId },
      select: {
        publicId: true, type: true, sourceYear: true, sourceShift: true,
        subject: { select: { key: true } }, chapter: { select: { name: true } },
        solution: { select: { reviewStatus: true } },
      },
    })
    if (!q) return undefined // never fabricate shares for unknown questions
    return {
      type: 'question',
      publicId: q.publicId,
      subject: q.subject.key,
      chapter: q.chapter.name,
      year: q.sourceYear,
      shift: q.sourceShift,
      questionType: q.type,
      solutionStatus: q.solution?.reviewStatus,
    } as unknown as Prisma.InputJsonValue
  }

  if (type === 'result') {
    const attemptId = String(a.attemptId ?? '').slice(0, 40)
    const at = await db.examAttempt.findUnique({
      where: { id: attemptId },
      include: { exam: { select: { title: true } } },
    })
    if (!at || at.status === 'in_progress') return undefined
    // only the attempt's owner may share it — ownership check, server-side
    if (at.userId !== ctx.userId) return undefined
    return {
      type: 'result',
      attemptId: at.id,
      examTitle: at.exam.title,
      score: at.totalMarks,
      maxMarks: at.maxMarks,
      percentage: at.maxMarks && at.maxMarks > 0 ? Math.round((100 * (at.totalMarks ?? 0)) / at.maxMarks) : null,
    } as unknown as Prisma.InputJsonValue
  }

  if (type === 'revision') {
    const count = Math.min(Math.max(Number(a.count ?? 0) || 0, 0), 999)
    const due = Number(a.due ?? 0)
    return {
      type: 'revision',
      count,
      due: Math.min(Math.max(due, 0), 999),
    } as unknown as Prisma.InputJsonValue
  }

  return undefined
}

/** grouped reaction chips: [{ emoji, count, mine }] per message id */
function aggregateReactions(
  rows: { messageId: string; emoji: string; userId: string }[],
  meId: string
): Record<string, { emoji: string; count: number; mine: boolean }[]> {
  const out: Record<string, { emoji: string; count: number; mine: boolean }[]> = {}
  const order: string[] = []
  for (const r of rows) {
    if (!out[r.messageId]) {
      out[r.messageId] = []
      order.push(r.messageId)
    }
    const entry = out[r.messageId].find((x) => x.emoji === r.emoji)
    if (entry) {
      entry.count += 1
      if (r.userId === meId) entry.mine = true
    } else {
      out[r.messageId].push({ emoji: r.emoji, count: 1, mine: r.userId === meId })
    }
  }
  for (const id of order) out[id].sort((a, b) => b.count - a.count)
  return out
}

/** message row as fetched for the client — sender optional (guest posts) */
type MsgRow = {
  id: string
  body: string
  createdAt: Date
  senderId: string | null
  senderName: string | null
  replyToId: string | null
  deletedAt: Date | null
  attachment: Prisma.JsonValue | null
  sender: { id: string; name: string | null } | null
}

/**
 * GET /api/chat/messages?conversationId=...[&after=ISO][&before=ISO][&limit=n]
 *   no cursor    → latest page (asc order, hasMore)
 *   after=ISO    → incremental poll: messages strictly newer (client dedups by id)
 *   before=ISO   → load-earlier pagination
 * Response embeds the conversation meta (members) so the header renders
 * without a second round-trip.
 */
export async function GET(req: NextRequest) {
  try {
    // Lobby is readable by EVERYONE (even without an account); every other
    // conversation still requires a signed-in member.
    const user = await getSessionUser()
    const client = dbClient()
    const conversationId = req.nextUrl.searchParams.get('conversationId') ?? ''
    if (!conversationId) throw new HttpError(400, 'conversationId is required')

    // Incremental polls / load-earlier pages of the lobby carry no member
    // list at all (the client keeps the roster from the initial load);
    // the initial load caps it. DMs/groups are <= 21 members and keep
    // sending theirs so presence/read receipts stay live.
    const isCursorPage =
      req.nextUrl.searchParams.has('after') || req.nextUrl.searchParams.has('before')
    const memberLimit =
      conversationId === LOBBY_CONVERSATION_ID && isCursorPage
        ? 0
        : CHAT_LIMITS.lobbyMembersTake

    let conversation
    let membership: { role: string; lastReadAt: Date | null } | null = null
    if (user) {
      const m = await requireMembership(client, conversationId, user.id, { memberLimit })
      conversation = m.conversation
      membership = { role: String(m.membership.role), lastReadAt: m.membership.lastReadAt ?? null }
    } else {
      const found = await client.chatConversation.findUnique({
        where: { id: conversationId },
        select: {
          id: true,
          type: true,
          name: true,
          _count: { select: { members: true } },
          members: {
            select: {
              userId: true,
              role: true,
              lastReadAt: true,
              user: { select: { id: true, name: true, email: true, lastSeenAt: true } },
            },
            orderBy: { joinedAt: 'desc' },
            take: memberLimit,
          },
        },
      })
      if (!found) throw new HttpError(404, 'Conversation not found')
      if (found.type !== 'lobby') throw new HttpError(401, 'Not authenticated')
      conversation = { ...found, memberCount: found._count.members }
    }

    // Blocked senders are hidden from the blocker (0024). Guests see all.
    const blockSets = user ? await getBlockSets(client, user.id) : null
    const hiddenSenderIds = blockSets ? [...blockSets.iBlocked] : []
    // sender_id NOT IN (...) alone would also drop guest posts (NULL), so
    // the filter is (guest OR sender not blocked).
    const blockFilter =
      hiddenSenderIds.length > 0
        ? { OR: [{ senderId: null }, { senderId: { notIn: hiddenSenderIds } }] }
        : {}

    const parseIso = (v: string | null): Date | null => {
      if (!v) return null
      const d = new Date(v)
      return Number.isNaN(d.getTime()) ? null : d
    }
    const after = parseIso(req.nextUrl.searchParams.get('after'))
    const before = parseIso(req.nextUrl.searchParams.get('before'))
    const limitParam = req.nextUrl.searchParams.get('limit')
    const limit =
      limitParam !== null && Number.isFinite(Number(limitParam))
        ? Math.min(Math.max(Math.trunc(Number(limitParam)), 1), 100)
        : CHAT_LIMITS.messagesTake

    const fetchMessages = async (): Promise<{
      messages: MsgRow[]
      hasMore: boolean
    }> => {
      if (after) {
        const rows = await client.chatMessage.findMany({
          where: { conversationId, createdAt: { gt: after }, ...blockFilter },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          take: limit + 1,
          include: { sender: { select: { id: true, name: true } } },
        })
        const more = rows.length > limit
        return { messages: (more ? rows.slice(0, limit) : rows) as MsgRow[], hasMore: more }
      }
      if (before) {
        const page = await client.chatMessage.findMany({
          where: { conversationId, createdAt: { lt: before }, ...blockFilter },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: limit + 1,
          include: { sender: { select: { id: true, name: true } } },
        })
        const more = page.length > limit
        return { messages: ((more ? page.slice(0, limit) : page).reverse()) as MsgRow[], hasMore: more }
      }
      const page = await client.chatMessage.findMany({
        where: { conversationId, ...blockFilter },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
        include: { sender: { select: { id: true, name: true } } },
      })
      const more = page.length > limit
      return { messages: ((more ? page.slice(0, limit) : page).reverse()) as MsgRow[], hasMore: more }
    }

    // typing + tombstones ride along on every poll. Guests have no typing
    // state (composer identity is ephemeral). Tombstones (poll overlay:
    // ids of deleted messages so already-rendered bubbles can become
    // tombstones without a reload) don't depend on the message page, so
    // they join this batch instead of a serial round trip after it.
    const typingCutoff = new Date(Date.now() - 6_000)
    const [page, typingRows, tombstones] = await Promise.all([
      fetchMessages(),
      user
        ? client.chatTyping.findMany({
            where: {
              conversationId,
              userId: { not: user.id },
              updatedAt: { gt: typingCutoff },
            },
            select: { userId: true, user: { select: { name: true } } },
          })
        : Promise.resolve([]),
      after
        ? client.chatMessage.findMany({
            where: { conversationId, NOT: { deletedAt: null } },
            select: { id: true },
            orderBy: { createdAt: 'desc' },
            take: 50,
          })
        : Promise.resolve(null),
    ])
    if (Math.random() < 0.02) {
      // opportunistic cleanup — never block the poll response on it
      void client
        .$executeRaw`delete from chat_typing where updated_at < now() - interval '1 hour'`
        .catch(() => {})
    }
    const { messages, hasMore } = page
    const deletedIds = tombstones ? tombstones.map((t) => t.id) : undefined

    // reactions (live messages only) + quoted reply context: independent
    // single queries for the whole page — run together, not serially.
    const liveIds = messages.filter((m) => !m.deletedAt).map((m) => m.id)
    const [reactionRows, replyMap] = await Promise.all([
      liveIds.length > 0
        ? (client.$queryRawUnsafe(
            `select message_id, emoji, user_id from chat_reactions where message_id = any($1::text[])`,
            liveIds
          ) as Promise<{ message_id: string; emoji: string; user_id: string }[]>)
        : Promise.resolve([] as { message_id: string; emoji: string; user_id: string }[]),
      hydrateReplies(client, messages),
    ])
    const reactions = aggregateReactions(
      reactionRows.map((r) => ({ messageId: r.message_id, emoji: r.emoji, userId: r.user_id })),
      user?.id ?? ''
    )

    // 0024 extras (raw SQL — worker client has no fields for these yet):
    // conversation description/emoji, my mute/archive state, per-message
    // edited/pinned markers for this page, and the pinned list (<=5).
    const pageIds = messages.map((m) => m.id)
    const [convExtraRows, msgExtraRows, pinnedRows] = await Promise.all([
      rawQuery<{
        description: string | null
        emoji: string | null
        muted_until: Date | string | null
        archived_at: Date | string | null
      }>(
        client,
        `select c.description, c.emoji, m.muted_until, m.archived_at
           from chat_conversations c
           left join chat_members m on m.conversation_id = c.id and m.user_id = $2
          where c.id = $1`,
        conversationId,
        user?.id ?? ''
      ),
      pageIds.length > 0
        ? rawQuery<{
            id: string
            edited_at: Date | string | null
            pinned_at: Date | string | null
            pinned_by: string | null
          }>(
            client,
            `select id, edited_at, pinned_at, pinned_by from chat_messages where id = any($1::text[])`,
            pageIds
          )
        : Promise.resolve([]),
      rawQuery<{
        id: string
        body: string
        created_at: Date | string
        sender_id: string | null
        sender_name: string | null
        attachment: Record<string, unknown> | null
        edited_at: Date | string | null
        pinned_at: Date | string
        pinned_by: string | null
        live_name: string | null
      }>(
        client,
        `select m.id, m.body, m.created_at, m.sender_id, m.sender_name, m.attachment,
                m.edited_at, m.pinned_at, m.pinned_by, u.name as live_name
           from chat_messages m
           left join app_users u on u.id = m.sender_id
          where m.conversation_id = $1 and m.pinned_at is not null and m.deleted_at is null
            and (m.sender_id is null or not (m.sender_id = any($2::text[])))
          order by m.pinned_at desc
          limit ${CHAT_PLUS_LIMITS.pinnedMax}`,
        conversationId,
        hiddenSenderIds
      ),
    ])
    const convExtra = convExtraRows[0]
    const mutedUntil = toDateOrNull(convExtra?.muted_until)
    const archivedAt = toDateOrNull(convExtra?.archived_at)
    const msgExtras = new Map(msgExtraRows.map((r) => [r.id, r]))

    const clientMessages = attachReplies(
      messages.map((m) => {
        const extra = msgExtras.get(m.id)
        return toClientMessage({
          ...m,
          editedAt: toDateOrNull(extra?.edited_at),
          pinnedAt: toDateOrNull(extra?.pinned_at),
          pinnedBy: extra?.pinned_by ?? null,
        })
      }),
      replyMap
    )
    const pinned = pinnedRows.map((r) =>
      toClientMessage({
        id: r.id,
        body: r.body,
        createdAt: toDateOrNull(r.created_at)!,
        senderId: r.sender_id,
        senderName: r.sender_name,
        attachment: r.attachment,
        editedAt: toDateOrNull(r.edited_at),
        pinnedAt: toDateOrNull(r.pinned_at),
        pinnedBy: r.pinned_by,
        sender: r.sender_id ? { id: r.sender_id, name: r.live_name } : null,
      })
    )

    // Poll tallies for every poll on the page or pinned (one query).
    const pollRefs = [...clientMessages, ...pinned]
      .map((m) => ({ id: m.id, optionCount: pollOptionCount(m.attachment) }))
      .filter((p): p is { id: string; optionCount: number } => p.optionCount !== null)
    const pollVoteMap = await pollVotesFor(client, pollRefs, user?.id ?? '')
    for (const m of [...clientMessages, ...pinned]) {
      const votes = pollVoteMap.get(m.id)
      if (votes) (m as Record<string, unknown>).pollVotes = votes
    }

    return Response.json({
      conversation: {
        id: conversation.id,
        type: conversation.type,
        name: conversation.name,
        description: convExtra?.description ?? null,
        emoji: convExtra?.emoji ?? null,
        myRole: membership?.role ?? 'guest',
        muted: mutedUntil !== null && mutedUntil.getTime() > Date.now(),
        mutedUntil,
        archived: archivedAt !== null,
        archivedAt,
        pinnedCount: pinned.length,
        memberCount: conversation.memberCount,
        members: conversation.members.map((m) =>
          toClientMember(m, { publicLobby: conversation.type === 'lobby' })
        ),
      },
      messages: clientMessages,
      pinned,
      hasMore,
      typing: typingRows.map((t) => ({ userId: t.userId, name: t.user.name ?? 'Student' })),
      reactions,
      deletedIds,
    })
  } catch (err) {
    return jsonError(err)
  }
}

/**
 * POST /api/chat/messages { conversationId, body, replyToId?, guestName? } —
 * send a message, optionally as a quoted reply.
 *
 * LOBBY + GUESTS (2026-11-28): the lobby is open to everyone. Signed-out
 * visitors post with an ephemeral display name (guestName, 2-24 chars) —
 * sender_id NULL, name snapshot in sender_name, IP rate-limited (5/min).
 * Signed-in members keep the full experience: receipts, reactions, mentions,
 * replies, 30/min limit. Other conversation types still require membership.
 */
export async function POST(req: NextRequest) {
  try {
    const client = dbClient()
    const user = await getSessionUser()
    const payload = (await readJsonBody(req, { allowEmpty: true })) as {
      conversationId?: string
      body?: string
      replyToId?: string
      guestName?: string
      attachment?: unknown
    }
    const conversationId = String(payload.conversationId ?? '')
    if (!conversationId) throw new HttpError(400, 'conversationId is required')
    const attachment = await validateAttachment(payload.attachment, {
      client,
      userId: user?.id ?? null,
    })
    // Body may be empty when an attachment carries the content (poll
    // question, image, invite); a bare empty message is still rejected.
    const rawBody = String(payload.body ?? '')
    const body = rawBody.trim() ? sanitizeMessageBody(rawBody) : attachment ? '' : sanitizeMessageBody(rawBody)

    // ---------- guest path (lobby only) ----------
    if (!user) {
      const conversation = await client.chatConversation.findUnique({
        where: { id: conversationId },
        select: { id: true, type: true },
      })
      if (!conversation) throw new HttpError(404, 'Conversation not found')
      if (conversation.type !== 'lobby') throw new HttpError(401, 'Sign in to post outside the lobby')
      const ip = clientIp(req)
      await rateLimit(`chat-lobby:${ip}`, 5, 60_000, client)
      const guestName = sanitizeGuestName(String(payload.guestName ?? 'Guest'))
      const message = await client.chatMessage.create({
        data: { conversationId, senderId: null, senderName: guestName, body, ...(attachment ? { attachment } : {}) },
        include: { sender: { select: { id: true, name: true } } },
      })
      await client.chatConversation.update({
        where: { id: conversationId },
        data: { updatedAt: new Date() },
      })
      const mapped = attachReplies([toClientMessage(message)], new Map())
      return Response.json({ message: mapped[0], mentions: 0 })
    }

    // ---------- member path ----------
    await rateLimit(`chat-msg:${user.id}`, 30, 60 * 1000, client)
    if (conversationId === LOBBY_CONVERSATION_ID) {
      // invisible auto-join: lobby needs no "Join" button
      await ensureLobbyMembership(client, user.id)
    }
    const { conversation } = await requireMembership(client, conversationId, user.id)

    // Blocks (0024): a blocked pair cannot DM each other, either direction.
    // Group/lobby posting stays allowed; the blocker just doesn't see them.
    if (conversation.type === 'dm') {
      const other = await client.chatMember.findFirst({
        where: { conversationId, userId: { not: user.id } },
        select: { userId: true },
      })
      if (other && (await isBlockedPair(client, user.id, other.userId))) {
        throw new HttpError(403, 'You cannot message this user')
      }
    }

    // optional reply target: must exist AND belong to the same conversation
    let replyToId: string | null = null
    const rawReplyTo = String(payload.replyToId ?? '').trim()
    if (rawReplyTo) {
      const target = await client.chatMessage.findUnique({
        where: { id: rawReplyTo },
        select: { id: true, conversationId: true },
      })
      if (!target || target.conversationId !== conversationId) {
        throw new HttpError(400, 'replyToId must reference a message in this conversation')
      }
      replyToId = target.id
    }

    const message = await client.chatMessage.create({
      data: {
        conversationId,
        senderId: user.id,
        senderName: user.name ?? user.username,
        body,
        replyToId,
        ...(attachment ? { attachment } : {}),
      },
      include: { sender: { select: { id: true, name: true } } },
    })
    await client.chatConversation.update({
      where: { id: conversationId },
      data: { updatedAt: new Date() },
    })
    await client.chatMember.updateMany({
      where: { conversationId, userId: user.id },
      data: { lastReadAt: new Date() },
    })

    // @mentions: resolve "@<display name>" against the conversation's members
    // and store one notification row per mentioned member (sender never
    // mentions themselves; parseMentions caps at 10). DMs don't mention —
    // the toast already names the sender there.
    let mentionCount = 0
    const mentionCandidates =
      conversation.type === 'group' || conversation.type === 'lobby'
        ? mentionNameCandidates(body)
        : []
    if (mentionCandidates.length > 0) {
      // Only members whose display name could match an '@…' candidate —
      // never the whole (unbounded, auto-joined) lobby roster per message.
      const rows = (await client.$queryRawUnsafe(
        `select cm.user_id as "userId", u.name as name
           from chat_members cm
           join app_users u on u.id = cm.user_id
          where cm.conversation_id = $1
            and lower(u.name) = any($2::text[])
          limit 50`,
        conversationId,
        mentionCandidates
      )) as { userId: string; name: string | null }[]
      const ids = parseMentions(
        body,
        rows.map((r) => ({ id: r.userId, name: r.name })),
        user.id
      )
      if (ids.length > 0) {
        await client.chatMention.createMany({
          data: ids.map((userId) => ({ messageId: message.id, userId })),
        })
        mentionCount = ids.length
      }
    }

    // hydrate the reply context so the sender's optimistic append renders the quote
    const replyMap = await hydrateReplies(client, [message])
    const mapped = attachReplies([toClientMessage(message)], replyMap)
    const optionCount = pollOptionCount(mapped[0].attachment)
    if (optionCount !== null) {
      ;(mapped[0] as Record<string, unknown>).pollVotes = {
        counts: Array(optionCount).fill(0),
        total: 0,
        myVote: null,
      }
    }
    return Response.json({ message: mapped[0], mentions: mentionCount })
  } catch (err) {
    return jsonError(err)
  }
}

/**
 * DELETE /api/chat/messages { messageId } — soft-delete the caller's OWN
 * message. The row keeps its body for audit but every read path blanks it
 * afterwards; reactions on the tombstone are dropped and rejected.
 */
export async function DELETE(req: NextRequest) {
  try {
    const user = await requireUser()
    const client = dbClient()
    await rateLimit(`chat-del:${user.id}`, 30, 60 * 1000, client)
    const payload = (await readJsonBody(req, { allowEmpty: true })) as { messageId?: string }
    const messageId = String(payload.messageId ?? '')
    if (!messageId) throw new HttpError(400, 'messageId is required')

    const message = await client.chatMessage.findUnique({
      where: { id: messageId },
      select: { id: true, conversationId: true, senderId: true, deletedAt: true },
    })
    if (!message) throw new HttpError(404, 'Message not found')
    // membership guard doubles as a 404 shield for foreign conversations
    await requireMembership(client, message.conversationId, user.id)
    if (message.senderId !== user.id) throw new HttpError(403, 'You can only delete your own messages')
    if (message.deletedAt) return Response.json({ deleted: true, already: true })

    await client.chatMessage.update({
      where: { id: messageId },
      data: { deletedAt: new Date() },
    })
    // a deleted message must not keep occupying a pin slot (0024)
    await rawExec(
      client,
      `update chat_messages set pinned_at = null, pinned_by = null where id = $1`,
      messageId
    ).catch(() => {})
    await client.chatReaction.deleteMany({ where: { messageId } }).catch(() => {})

    return Response.json({ deleted: true })
  } catch (err) {
    return jsonError(err)
  }
}

/**
 * PATCH /api/chat/messages — two operations:
 *   { messageId, body }              edit own message (15-min window)
 *   { messageId, action: 'pin' }     pin (group: admin only; DM: either
 *   { messageId, action: 'unpin' }   member; lobby: admins only, i.e.
 *                                    effectively nobody; max 5 pinned)
 *   { messageId, pinned: boolean }   alias for pin/unpin
 */
export async function PATCH(req: NextRequest) {
  try {
    const user = await requireUser()
    const client = dbClient()
    await rateLimit(`chat-edit:${user.id}`, 30, 60 * 1000, client)
    const payload = (await readJsonBody(req, { allowEmpty: true })) as {
      messageId?: string
      body?: string
      action?: string
      pinned?: boolean
    }
    const messageId = String(payload.messageId ?? '')
    if (!messageId) throw new HttpError(400, 'messageId is required')

    const message = await client.chatMessage.findUnique({
      where: { id: messageId },
      include: { sender: { select: { id: true, name: true } } },
    })
    if (!message) throw new HttpError(404, 'Message not found')
    const { conversation, membership } = await requireMembership(
      client,
      message.conversationId,
      user.id
    )
    if (message.deletedAt) throw new HttpError(400, 'Message was deleted')

    const pinAction =
      payload.action === 'pin' || payload.pinned === true
        ? 'pin'
        : payload.action === 'unpin' || payload.pinned === false
          ? 'unpin'
          : null

    if (pinAction) {
      const canPin =
        conversation.type === 'dm' ? true : membership.role === 'admin'
      if (!canPin) {
        throw new HttpError(403, 'Only group admins can pin messages')
      }
      if (pinAction === 'unpin') {
        await rawExec(
          client,
          `update chat_messages set pinned_at = null, pinned_by = null where id = $1`,
          messageId
        )
        return Response.json({ messageId, pinned: false, pinnedAt: null, pinnedBy: null })
      }
      // Advisory-locked count+update so two concurrent pins can't pass 5.
      const pinnedAt = await client.$transaction(async (tx) => {
        await tx.$executeRaw`select pg_advisory_xact_lock(hashtextextended(${message.conversationId}, 0))`
        const rows = (await tx.$queryRawUnsafe(
          `select count(*)::int as n, bool_or(id = $2) as already
             from chat_messages
            where conversation_id = $1 and pinned_at is not null and deleted_at is null`,
          message.conversationId,
          messageId
        )) as { n: number; already: boolean | null }[]
        if (!rows[0]?.already && (rows[0]?.n ?? 0) >= CHAT_PLUS_LIMITS.pinnedMax) {
          throw new HttpError(409, `At most ${CHAT_PLUS_LIMITS.pinnedMax} messages can be pinned — unpin one first`)
        }
        const at = new Date()
        await tx.$executeRawUnsafe(
          `update chat_messages set pinned_at = $2::timestamptz, pinned_by = $3 where id = $1`,
          messageId,
          at.toISOString(),
          user.id
        )
        return at
      })
      // Notify unmuted members (best-effort; pin already committed).
      const recipients = await unmutedMemberIds(client, message.conversationId, user.id).catch(
        () => [] as string[]
      )
      const where =
        conversation.type === 'group' && conversation.name
          ? ` in ${conversation.name}`
          : ''
      await notifyChat(
        client,
        recipients.slice(0, 20).map((userId) => ({
          userId,
          actorId: user.id,
          type: 'chat_pin' as const,
          title: 'Message pinned',
          body: `${user.name ?? user.username} pinned a message${where}`,
          entityId: message.conversationId,
        }))
      )
      return Response.json({ messageId, pinned: true, pinnedAt, pinnedBy: user.id })
    }

    // ---- edit own message ----
    if (message.senderId !== user.id) {
      throw new HttpError(403, 'You can only edit your own messages')
    }
    if (Date.now() - message.createdAt.getTime() > CHAT_PLUS_LIMITS.editWindowMs) {
      throw new HttpError(403, 'Messages can only be edited within 15 minutes of sending')
    }
    const body = sanitizeMessageBody(String(payload.body ?? ''))
    const editedAt = new Date()
    await rawExec(
      client,
      `update chat_messages set body = $2, edited_at = $3::timestamptz where id = $1`,
      messageId,
      body,
      editedAt.toISOString()
    )
    const extras = await rawQuery<{
      pinned_at: Date | string | null
      pinned_by: string | null
    }>(client, `select pinned_at, pinned_by from chat_messages where id = $1`, messageId)
    const mapped = attachReplies(
      [
        toClientMessage({
          ...message,
          body,
          editedAt,
          pinnedAt: toDateOrNull(extras[0]?.pinned_at),
          pinnedBy: extras[0]?.pinned_by ?? null,
        }),
      ],
      await hydrateReplies(client, [message])
    )
    return Response.json({ message: mapped[0] })
  } catch (err) {
    return jsonError(err)
  }
}
