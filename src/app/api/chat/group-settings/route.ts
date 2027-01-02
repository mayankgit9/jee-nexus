import { NextRequest } from 'next/server'
import { readJsonBody } from '@/lib/jsonBody'
import { dbClient } from '@/lib/db'
import { requireUser, jsonError, HttpError, rateLimit } from '@/lib/auth'
import { CHAT_LIMITS, requireMembership } from '@/lib/chat'
import { rawQuery, rawExec, sanitizeDescription, sanitizeEmoji } from '@/lib/chatPlus'

/**
 * PATCH /api/chat/group-settings { conversationId, name?, description?, emoji? }
 * Group admins only (0024). Partial update: omitted fields are untouched,
 * description/emoji set to null (or '') clear them.
 * → { conversation: { id, name, description, emoji } }
 */
export async function PATCH(req: NextRequest) {
  try {
    const user = await requireUser()
    const client = dbClient()
    await rateLimit(`chat-group-settings:${user.id}`, 10, 60 * 1000, client)
    const payload = (await readJsonBody(req, { allowEmpty: true })) as {
      conversationId?: string
      name?: unknown
      description?: unknown
      emoji?: unknown
    }
    const conversationId = String(payload.conversationId ?? '')
    if (!conversationId) throw new HttpError(400, 'conversationId is required')

    const { conversation, membership } = await requireMembership(client, conversationId, user.id)
    if (conversation.type !== 'group') {
      throw new HttpError(400, 'Only groups have settings')
    }
    if (membership.role !== 'admin') {
      throw new HttpError(403, 'Only group admins can change group settings')
    }

    const sets: string[] = []
    const params: unknown[] = [conversationId]
    if (payload.name !== undefined) {
      const name = String(payload.name ?? '').trim()
      if (name.length < CHAT_LIMITS.groupNameMin || name.length > CHAT_LIMITS.groupNameMax) {
        throw new HttpError(400, `Group name must be 1-${CHAT_LIMITS.groupNameMax} characters`)
      }
      params.push(name)
      sets.push(`name = $${params.length}`)
    }
    if (payload.description !== undefined) {
      params.push(sanitizeDescription(payload.description))
      sets.push(`description = $${params.length}`)
    }
    if (payload.emoji !== undefined) {
      params.push(sanitizeEmoji(payload.emoji))
      sets.push(`emoji = $${params.length}`)
    }
    if (sets.length === 0) throw new HttpError(400, 'Nothing to update')
    await rawExec(
      client,
      `update chat_conversations set ${sets.join(', ')} where id = $1`,
      ...params
    )

    const rows = await rawQuery<{
      name: string | null
      description: string | null
      emoji: string | null
    }>(
      client,
      `select name, description, emoji from chat_conversations where id = $1`,
      conversationId
    )
    return Response.json({
      conversation: {
        id: conversationId,
        name: rows[0]?.name ?? null,
        description: rows[0]?.description ?? null,
        emoji: rows[0]?.emoji ?? null,
      },
    })
  } catch (err) {
    return jsonError(err)
  }
}
