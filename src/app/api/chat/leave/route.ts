import { NextRequest } from 'next/server'
import { readJsonBody } from '@/lib/jsonBody'
import { dbClient } from '@/lib/db'
import { requireUser, jsonError, HttpError, rateLimit } from '@/lib/auth'
import { requireMembership } from '@/lib/chat'

/**
 * POST /api/chat/leave { conversationId }
 *   group → remove my membership (delete the conversation when the last
 *           member leaves)
 *   dm    → delete the conversation entirely (messages go for both sides —
 *           the UI says so explicitly before confirming)
 */
export async function POST(req: NextRequest) {
  try {
    const user = await requireUser()
    const client = dbClient()
    await rateLimit(`chat-leave:${user.id}`, 20, 60 * 1000, client)
    const payload = (await readJsonBody(req, { allowEmpty: true })) as { conversationId?: string }
    const conversationId = String(payload.conversationId ?? '')
    if (!conversationId) throw new HttpError(400, 'conversationId is required')

    const { conversation } = await requireMembership(client, conversationId, user.id)

    if (conversation.type === 'dm') {
      await client.chatConversation.delete({ where: { id: conversationId } })
      return Response.json({ ok: true, deleted: true })
    }

    // Lobby: leaving only drops my invisible membership row (it re-joins
    // lazily on next visit) and must never delete the shared lobby —
    // including when I was only a viewer without a row (deleteMany, no
    // throw). The remaining-count cleanup below is groups-only.
    if (conversation.type === 'lobby') {
      await client.chatMember.deleteMany({
        where: { conversationId, userId: user.id },
      })
      return Response.json({ ok: true, left: true })
    }

    await client.chatMember.delete({
      where: { conversationId_userId: { conversationId, userId: user.id } },
    })
    const remaining = await client.chatMember.count({ where: { conversationId } })
    if (remaining === 0) {
      await client.chatConversation.delete({ where: { id: conversationId } })
    }
    return Response.json({ ok: true, left: true })
  } catch (err) {
    return jsonError(err)
  }
}
