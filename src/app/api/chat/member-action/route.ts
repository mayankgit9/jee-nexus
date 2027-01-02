import { NextRequest } from 'next/server'
import { readJsonBody } from '@/lib/jsonBody'
import { dbClient } from '@/lib/db'
import { requireUser, jsonError, HttpError, rateLimit } from '@/lib/auth'
import { requireMembership } from '@/lib/chat'
import { rawExec } from '@/lib/chatPlus'

/** Indefinite mute sentinel (muted_until far in the future). */
const MUTE_FOREVER = '9999-12-31T00:00:00.000Z'

/**
 * POST /api/chat/member-action { action, conversationId, userId?, ... } (0024)
 *
 * Admin actions (group only, caller must be admin, target must be a
 * member, the group creator can never be demoted/removed):
 *   { action: 'promote', userId }  → { userId, role: 'admin' }
 *   { action: 'demote',  userId }  → { userId, role: 'member' }
 *   { action: 'remove',  userId }  → { userId, removed: true }
 *     (removing yourself is rejected — use POST /api/chat/leave)
 *
 * Self actions (own membership row only; userId, if sent, must be caller):
 *   { action: 'mute', durationMinutes? | mutedUntil? | indefinite? }
 *       default duration 24h → { muted: true, mutedUntil }
 *   { action: 'unmute' }    → { muted: false, mutedUntil: null }
 *   { action: 'archive' }   → { archived: true, archivedAt }
 *   { action: 'unarchive' } → { archived: false, archivedAt: null }
 */
export async function POST(req: NextRequest) {
  try {
    const user = await requireUser()
    const client = dbClient()
    await rateLimit(`chat-member-action:${user.id}`, 30, 60 * 1000, client)
    const payload = (await readJsonBody(req, { allowEmpty: true })) as {
      action?: string
      conversationId?: string
      userId?: string
      durationMinutes?: unknown
      mutedUntil?: unknown
      indefinite?: unknown
    }
    const action = String(payload.action ?? '')
    const conversationId = String(payload.conversationId ?? '')
    if (!conversationId) throw new HttpError(400, 'conversationId is required')
    const { conversation, membership } = await requireMembership(client, conversationId, user.id)

    // ---- self actions: mute / unmute / archive / unarchive ----
    if (['mute', 'unmute', 'archive', 'unarchive'].includes(action)) {
      if (payload.userId && String(payload.userId) !== user.id) {
        throw new HttpError(403, 'You can only mute/archive chats for yourself')
      }
      if (membership.role === 'guest') {
        // lobby viewer without a membership row: nothing to stamp yet
        throw new HttpError(400, 'Join the conversation first')
      }
      if (action === 'mute') {
        let mutedUntil: Date
        if (payload.indefinite === true) {
          mutedUntil = new Date(MUTE_FOREVER)
        } else if (typeof payload.mutedUntil === 'string' && payload.mutedUntil) {
          mutedUntil = new Date(payload.mutedUntil)
          if (Number.isNaN(mutedUntil.getTime()) || mutedUntil.getTime() <= Date.now()) {
            throw new HttpError(400, 'mutedUntil must be a future ISO timestamp')
          }
        } else {
          const minutes =
            payload.durationMinutes === undefined ? 24 * 60 : Number(payload.durationMinutes)
          if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 60 * 24 * 365) {
            throw new HttpError(400, 'durationMinutes must be between 1 and 525600')
          }
          mutedUntil = new Date(Date.now() + minutes * 60 * 1000)
        }
        await rawExec(
          client,
          `update chat_members set muted_until = $3::timestamptz
            where conversation_id = $1 and user_id = $2`,
          conversationId,
          user.id,
          mutedUntil.toISOString()
        )
        return Response.json({ muted: true, mutedUntil })
      }
      if (action === 'unmute') {
        await rawExec(
          client,
          `update chat_members set muted_until = null
            where conversation_id = $1 and user_id = $2`,
          conversationId,
          user.id
        )
        return Response.json({ muted: false, mutedUntil: null })
      }
      if (action === 'archive') {
        const archivedAt = new Date()
        await rawExec(
          client,
          `update chat_members set archived_at = $3::timestamptz
            where conversation_id = $1 and user_id = $2`,
          conversationId,
          user.id,
          archivedAt.toISOString()
        )
        return Response.json({ archived: true, archivedAt })
      }
      await rawExec(
        client,
        `update chat_members set archived_at = null
          where conversation_id = $1 and user_id = $2`,
        conversationId,
        user.id
      )
      return Response.json({ archived: false, archivedAt: null })
    }

    // ---- admin actions: promote / demote / remove ----
    if (['promote', 'demote', 'remove'].includes(action)) {
      if (conversation.type !== 'group') {
        throw new HttpError(400, 'Member actions are only available in group chats')
      }
      if (membership.role !== 'admin') {
        throw new HttpError(403, 'Only group admins can do that')
      }
      const targetId = String(payload.userId ?? '')
      if (!targetId) throw new HttpError(400, 'userId is required')
      const target = await client.chatMember.findUnique({
        where: { conversationId_userId: { conversationId, userId: targetId } },
        select: { userId: true, role: true },
      })
      if (!target) throw new HttpError(404, 'That user is not a member of this group')
      if (conversation.createdById && targetId === conversation.createdById) {
        throw new HttpError(403, 'The group creator cannot be demoted or removed')
      }
      if (action === 'remove') {
        if (targetId === user.id) {
          throw new HttpError(400, 'Use leave to exit the group yourself')
        }
        await client.chatMember.deleteMany({ where: { conversationId, userId: targetId } })
        await rawExec(
          client,
          `delete from chat_typing where conversation_id = $1 and user_id = $2`,
          conversationId,
          targetId
        ).catch(() => {})
        await client.chatConversation.update({
          where: { id: conversationId },
          data: { updatedAt: new Date() },
        })
        return Response.json({ userId: targetId, removed: true })
      }
      const role = action === 'promote' ? 'admin' : 'member'
      if (action === 'demote' && targetId === user.id) {
        throw new HttpError(400, 'You cannot demote yourself')
      }
      await client.chatMember.updateMany({
        where: { conversationId, userId: targetId },
        data: { role },
      })
      return Response.json({ userId: targetId, role })
    }

    throw new HttpError(
      400,
      'action must be "promote", "demote", "remove", "mute", "unmute", "archive" or "unarchive"'
    )
  } catch (err) {
    return jsonError(err)
  }
}
