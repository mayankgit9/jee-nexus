import { NextRequest } from 'next/server'
import { readJsonBody } from '@/lib/jsonBody'
import { dbClient } from '@/lib/db'
import { requireUser, jsonError, HttpError, rateLimit } from '@/lib/auth'
import { requireMembership } from '@/lib/chat'
import { CHAT_PLUS_LIMITS, rawQuery, rawExec, newChatId, toDateOrNull } from '@/lib/chatPlus'

/**
 * GET /api/chat/moderation — the caller's block list.
 *   { blocks: [{ userId, name, createdAt }] }   (never emails)
 *
 * POST /api/chat/moderation { action, ... } (0024)
 *   { action: 'block',   userId }                          → { blocked: true, userId }
 *   { action: 'unblock', userId }                          → { blocked: false, userId }
 *   { action: 'report',  messageId?, conversationId?, reason }
 *       → { reportId, status: 'open', already?: true }
 *     Reporter must be a member of the reported conversation (derived
 *     from the message when messageId is given). Repeat open reports by
 *     the same user on the same message are deduped.
 */
export async function GET() {
  try {
    const user = await requireUser()
    const client = dbClient()
    const rows = await rawQuery<{
      blocked_id: string
      name: string | null
      created_at: Date | string
    }>(
      client,
      `select b.blocked_id, u.name, b.created_at
         from chat_blocks b
         join app_users u on u.id = b.blocked_id
        where b.blocker_id = $1
        order by b.created_at desc`,
      user.id
    )
    return Response.json({
      blocks: rows.map((r) => ({
        userId: r.blocked_id,
        name: r.name ?? 'Student',
        createdAt: toDateOrNull(r.created_at),
      })),
    })
  } catch (err) {
    return jsonError(err)
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireUser()
    const client = dbClient()
    await rateLimit(`chat-moderation:${user.id}`, 20, 60 * 1000, client)
    const payload = (await readJsonBody(req, { allowEmpty: true })) as {
      action?: string
      userId?: string
      messageId?: string
      conversationId?: string
      reason?: string
    }
    const action = String(payload.action ?? '')

    if (action === 'block' || action === 'unblock') {
      const targetId = String(payload.userId ?? '')
      if (!targetId) throw new HttpError(400, 'userId is required')
      if (targetId === user.id) throw new HttpError(400, 'You cannot block yourself')
      const target = await client.user.findUnique({
        where: { id: targetId },
        select: { id: true },
      })
      if (!target) throw new HttpError(404, 'User not found')
      if (action === 'block') {
        await rawExec(
          client,
          `insert into chat_blocks (blocker_id, blocked_id) values ($1, $2)
           on conflict (blocker_id, blocked_id) do nothing`,
          user.id,
          targetId
        )
        return Response.json({ blocked: true, userId: targetId })
      }
      await rawExec(
        client,
        `delete from chat_blocks where blocker_id = $1 and blocked_id = $2`,
        user.id,
        targetId
      )
      return Response.json({ blocked: false, userId: targetId })
    }

    if (action === 'report') {
      const reason = String(payload.reason ?? '')
        .replace(/[\x00-\x09\x0B-\x1F\x7F]/g, '')
        .trim()
      if (!reason || reason.length > CHAT_PLUS_LIMITS.reportReasonMax) {
        throw new HttpError(400, `Reason must be 1-${CHAT_PLUS_LIMITS.reportReasonMax} characters`)
      }
      let messageId: string | null = null
      let conversationId = String(payload.conversationId ?? '')
      const rawMessageId = String(payload.messageId ?? '')
      if (rawMessageId) {
        const message = await client.chatMessage.findUnique({
          where: { id: rawMessageId },
          select: { id: true, conversationId: true },
        })
        if (!message) throw new HttpError(404, 'Message not found')
        if (conversationId && conversationId !== message.conversationId) {
          throw new HttpError(400, 'messageId does not belong to that conversation')
        }
        messageId = message.id
        conversationId = message.conversationId
      }
      if (!conversationId) {
        throw new HttpError(400, 'messageId or conversationId is required')
      }
      // Only members can report — no drive-by reports on private chats.
      await requireMembership(client, conversationId, user.id)

      if (messageId) {
        const existing = await rawQuery<{ id: string }>(
          client,
          `select id from chat_reports
            where reporter_id = $1 and message_id = $2 and status = 'open'
            limit 1`,
          user.id,
          messageId
        )
        if (existing[0]) {
          return Response.json({ reportId: existing[0].id, status: 'open', already: true })
        }
      }
      const reportId = newChatId('report')
      await rawExec(
        client,
        `insert into chat_reports (id, reporter_id, message_id, conversation_id, reason, status)
         values ($1, $2, $3, $4, $5, 'open')`,
        reportId,
        user.id,
        messageId,
        conversationId,
        reason
      )
      return Response.json({ reportId, status: 'open' })
    }

    throw new HttpError(400, 'action must be "block", "unblock" or "report"')
  } catch (err) {
    return jsonError(err)
  }
}
