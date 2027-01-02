import { NextRequest } from 'next/server'
import { readJsonBody } from '@/lib/jsonBody'
import { dbClient } from '@/lib/db'
import { requireUser, jsonError, HttpError, rateLimit } from '@/lib/auth'
import { CHAT_LIMITS, toClientMember, requireMembership, ensureLobbyMembership, LOBBY_CONVERSATION_ID } from '@/lib/chat'
import {
  rawQuery, rawExec, toDateOrNull, sanitizeDescription, sanitizeEmoji,
  isBlockedPair, blockedAmong, notifyChat,
} from '@/lib/chatPlus'

/**
 * GET /api/chat/conversations — the caller's conversation list.
 * Sidebar shape in two queries: memberships with nested members + last
 * message (one findMany), then one grouped unread-count query.
 */
export async function GET() {
  try {
    const user = await requireUser()
    const client = dbClient()

    // The public lobby rides in the sidebar via an invisible membership row
    // (no join button anywhere) — this also drives its unread badge. This
    // endpoint is polled every 10s, so don't upsert (a write) on every
    // poll: fetch first and only auto-join when the lobby row is actually
    // missing (first visit), then refetch so the payload is identical.
    const fetchMemberships = () => client.chatMember.findMany({
      where: { userId: user.id },
      orderBy: { conversation: { updatedAt: 'desc' } },
      take: CHAT_LIMITS.conversationsTake,
      include: {
        conversation: {
          include: {
            _count: { select: { members: true } },
            members: {
              select: {
                userId: true,
                role: true,
                user: { select: { id: true, name: true, email: true, lastSeenAt: true } },
              },
              // Sidebar poll (10s): the lobby roster is unbounded, so cap
              // it (exact total rides as memberCount). Groups/DMs are
              // <= 21 and unaffected.
              orderBy: { joinedAt: 'asc' },
              take: CHAT_LIMITS.sidebarMembersTake,
            },
            messages: {
              take: 1,
              orderBy: { createdAt: 'desc' },
              select: { body: true, createdAt: true, senderId: true, deletedAt: true, sender: { select: { id: true, name: true } } },
            },
          },
        },
      },
    })
    let memberships = await fetchMemberships()
    if (!memberships.some((m) => m.conversationId === LOBBY_CONVERSATION_ID)) {
      if (memberships.length < CHAT_LIMITS.conversationsTake) {
        // Genuinely not joined yet (lobby would fit in the page).
        await ensureLobbyMembership(client, user.id)
        memberships = await fetchMemberships()
      } else {
        // Page full: lobby may exist beyond it. Existence-check (read)
        // instead of writing every poll; payload is the same either way
        // since a just-joined lobby sorts by its old updatedAt.
        const lobby = await client.chatMember.findUnique({
          where: { conversationId_userId: { conversationId: LOBBY_CONVERSATION_ID, userId: user.id } },
          select: { id: true },
        })
        if (!lobby) await ensureLobbyMembership(client, user.id)
      }
    }

    // One grouped query for ALL unread counts (JOIN on my membership row per
    // conversation: messages newer than my lastReadAt, not sent by me).
    const ids = memberships.map((m) => m.conversationId)
    const unreadMap = new Map<string, number>()
    if (ids.length > 0) {
      const placeholders = ids.map((_, i) => `$${i + 2}`).join(', ')
      const rows = (await client.$queryRawUnsafe(
        `select cm.conversation_id as cid, count(*)::int as n
           from chat_messages m
           join chat_members cm
             on cm.conversation_id = m.conversation_id and cm.user_id = $1
          where m.conversation_id in (${placeholders})
            and m.sender_id <> $1
            and m.deleted_at is null
            and (cm.last_read_at is null or m.created_at > cm.last_read_at)
          group by cm.conversation_id`,
        user.id,
        ...ids
      )) as { cid: string; n: number }[]
      for (const r of rows) unreadMap.set(r.cid, r.n)
    }

    // 0024 extras (raw SQL): description/emoji, my mute/archive, pin count.
    const extraMap = new Map<
      string,
      {
        description: string | null
        emoji: string | null
        mutedUntil: Date | null
        archivedAt: Date | null
        pinnedCount: number
      }
    >()
    if (ids.length > 0) {
      const rows = await rawQuery<{
        id: string
        description: string | null
        emoji: string | null
        muted_until: Date | string | null
        archived_at: Date | string | null
        pinned_count: number
      }>(
        client,
        `select c.id, c.description, c.emoji, m.muted_until, m.archived_at,
                (select count(*)::int from chat_messages p
                  where p.conversation_id = c.id and p.pinned_at is not null
                    and p.deleted_at is null) as pinned_count
           from chat_conversations c
           join chat_members m on m.conversation_id = c.id and m.user_id = $1
          where c.id = any($2::text[])`,
        user.id,
        ids
      )
      for (const r of rows) {
        extraMap.set(r.id, {
          description: r.description,
          emoji: r.emoji,
          mutedUntil: toDateOrNull(r.muted_until),
          archivedAt: toDateOrNull(r.archived_at),
          pinnedCount: r.pinned_count,
        })
      }
    }

    return Response.json({
      conversations: memberships.map((m) => {
        const conv = m.conversation
        const last = conv.messages[0] ?? null
        const extra = extraMap.get(conv.id)
        return {
          id: conv.id,
          type: conv.type,
          name: conv.name,
          description: extra?.description ?? null,
          emoji: extra?.emoji ?? null,
          updatedAt: conv.updatedAt,
          myRole: m.role,
          muted:
            extra?.mutedUntil != null && extra.mutedUntil.getTime() > Date.now(),
          mutedUntil: extra?.mutedUntil ?? null,
          archived: extra?.archivedAt != null,
          archivedAt: extra?.archivedAt ?? null,
          pinnedCount: extra?.pinnedCount ?? 0,
          memberCount: conv._count.members,
          members: conv.members.map((m) =>
            toClientMember(m, { publicLobby: conv.type === 'lobby' })
          ),
          lastMessage: last
            ? {
                body: last.deletedAt ? 'Message deleted' : last.body,
                createdAt: last.createdAt,
                senderId: last.senderId,
                senderName: last.sender?.name ?? 'Student',
              }
            : null,
          unread: unreadMap.get(conv.id) ?? 0,
        }
      }),
    })
  } catch (err) {
    return jsonError(err)
  }
}

/**
 * POST /api/chat/conversations
 *  { type: 'dm', userId }                 → find-or-create a DM (idempotent)
 *  { type: 'group', name, memberIds[] }   → create a study group
 */
export async function POST(req: NextRequest) {
  try {
    const user = await requireUser()
    const client = dbClient()
    await rateLimit(`chat-create:${user.id}`, 20, 60 * 60 * 1000, client)
    const payload = (await readJsonBody(req, { allowEmpty: true })) as {
      type?: string
      userId?: string
      name?: string
      memberIds?: unknown
      description?: unknown
      emoji?: unknown
    }

    if (payload.type === 'dm') {
      const targetId = String(payload.userId ?? '')
      if (!targetId) throw new HttpError(400, 'userId is required')
      if (targetId === user.id) throw new HttpError(400, 'You cannot DM yourself')
      const target = await client.user.findUnique({ where: { id: targetId }, select: { id: true } })
      if (!target) throw new HttpError(404, 'User not found')

      const existing = await client.chatConversation.findFirst({
        where: {
          type: 'dm',
          AND: [{ members: { some: { userId: user.id } } }, { members: { some: { userId: targetId } } }],
        },
        include: { members: { select: { userId: true } } },
      })
      if (existing && existing.members.length === 2) {
        return Response.json({ conversationId: existing.id, existing: true })
      }
      // Blocks (0024): no new DM between a blocked pair, either direction.
      if (await isBlockedPair(client, user.id, targetId)) {
        throw new HttpError(403, 'You cannot message this user')
      }

      const conv = await client.chatConversation.create({
        data: {
          type: 'dm',
          members: {
            create: [
              { userId: user.id, role: 'member' },
              { userId: targetId, role: 'member' },
            ],
          },
        },
      })
      return Response.json({ conversationId: conv.id, existing: false })
    }

    if (payload.type === 'group') {
      const name = String(payload.name ?? '').trim()
      if (name.length < CHAT_LIMITS.groupNameMin || name.length > CHAT_LIMITS.groupNameMax) {
        throw new HttpError(400, `Group name must be 1-${CHAT_LIMITS.groupNameMax} characters`)
      }
      const memberIds = Array.from(
        new Set((Array.isArray(payload.memberIds) ? payload.memberIds : []).map((x) => String(x)))
      ).filter((id) => id !== user.id)
      if (memberIds.length < 1) throw new HttpError(400, 'Add at least one member')
      if (memberIds.length > CHAT_LIMITS.inviteesMax) {
        throw new HttpError(400, `At most ${CHAT_LIMITS.inviteesMax} members can be added at once`)
      }
      const found = await client.user.findMany({ where: { id: { in: memberIds } }, select: { id: true } })
      if (found.length !== memberIds.length) throw new HttpError(400, 'Some selected users were not found')
      // Blocks (0024): cannot add a user in a blocked pair with the creator.
      if ((await blockedAmong(client, user.id, memberIds)).size > 0) {
        throw new HttpError(403, 'Some selected users cannot be added to this group')
      }
      const description = sanitizeDescription(payload.description)
      const emoji = sanitizeEmoji(payload.emoji)

      const conv = await client.chatConversation.create({
        data: {
          type: 'group',
          name,
          createdById: user.id,
          members: {
            create: [
              { userId: user.id, role: 'admin' },
              ...memberIds.map((id) => ({ userId: id, role: 'member' })),
            ],
          },
        },
      })
      if (description !== null || emoji !== null) {
        await rawExec(
          client,
          `update chat_conversations set description = $2, emoji = $3 where id = $1`,
          conv.id,
          description,
          emoji
        )
      }
      await notifyChat(
        client,
        memberIds.map((userId) => ({
          userId,
          actorId: user.id,
          type: 'chat_group_invite' as const,
          title: 'Added to a study group',
          body: `${user.name ?? user.username} added you to ${name}`,
          entityId: conv.id,
        }))
      )
      return Response.json({ conversationId: conv.id, description, emoji })
    }

    throw new HttpError(400, 'type must be "dm" or "group"')
  } catch (err) {
    return jsonError(err)
  }
}

/**
 * PATCH /api/chat/conversations { conversationId, name } — rename a study
 * group. Admins only (the creator); DMs have no name to change.
 */
export async function PATCH(req: NextRequest) {
  try {
    const user = await requireUser()
    const client = dbClient()
    await rateLimit(`chat-rename:${user.id}`, 10, 60 * 1000, client)
    const payload = (await readJsonBody(req, { allowEmpty: true })) as { conversationId?: string; name?: string }
    const conversationId = String(payload.conversationId ?? '')
    if (!conversationId) throw new HttpError(400, 'conversationId is required')

    const { conversation, membership } = await requireMembership(client, conversationId, user.id)
    if (conversation.type !== 'group') throw new HttpError(400, 'Only groups can be renamed')
    if (membership.role !== 'admin') throw new HttpError(403, 'Only group admins can rename the group')

    const name = String(payload.name ?? '').trim()
    if (name.length < CHAT_LIMITS.groupNameMin || name.length > CHAT_LIMITS.groupNameMax) {
      throw new HttpError(400, `Group name must be 1-${CHAT_LIMITS.groupNameMax} characters`)
    }

    await client.chatConversation.update({ where: { id: conversationId }, data: { name } })
    return Response.json({ conversation: { id: conversationId, name } })
  } catch (err) {
    return jsonError(err)
  }
}
