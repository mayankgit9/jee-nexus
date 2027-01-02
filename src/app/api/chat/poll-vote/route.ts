import { NextRequest } from 'next/server'
import { readJsonBody } from '@/lib/jsonBody'
import { dbClient } from '@/lib/db'
import { requireUser, jsonError, HttpError, rateLimit } from '@/lib/auth'
import { requireMembership } from '@/lib/chat'
import { rawExec, pollVotesFor, pollOptionCount } from '@/lib/chatPlus'

/**
 * POST /api/chat/poll-vote { messageId, optionIndex } — vote on a poll
 * attachment (0024). One vote per user; voting again changes the vote.
 * Members only. Returns the fresh tally: { messageId, pollVotes }.
 */
export async function POST(req: NextRequest) {
  try {
    const user = await requireUser()
    const client = dbClient()
    await rateLimit(`chat-poll-vote:${user.id}`, 30, 60 * 1000, client)
    const payload = (await readJsonBody(req, { allowEmpty: true })) as {
      messageId?: string
      optionIndex?: unknown
    }
    const messageId = String(payload.messageId ?? '')
    if (!messageId) throw new HttpError(400, 'messageId is required')
    const optionIndex = Number(payload.optionIndex)
    if (!Number.isInteger(optionIndex) || optionIndex < 0) {
      throw new HttpError(400, 'optionIndex must be a non-negative integer')
    }

    const message = await client.chatMessage.findUnique({
      where: { id: messageId },
      select: { id: true, conversationId: true, attachment: true, deletedAt: true },
    })
    if (!message) throw new HttpError(404, 'Message not found')
    await requireMembership(client, message.conversationId, user.id)
    if (message.deletedAt) throw new HttpError(400, 'Message was deleted')
    const optionCount = pollOptionCount(message.attachment)
    if (optionCount === null) throw new HttpError(400, 'That message is not a poll')
    if (optionIndex >= optionCount) throw new HttpError(400, 'optionIndex is out of range')

    await rawExec(
      client,
      `insert into chat_poll_votes (message_id, user_id, option_index)
       values ($1, $2, $3)
       on conflict (message_id, user_id)
       do update set option_index = excluded.option_index, created_at = now()`,
      messageId,
      user.id,
      optionIndex
    )
    const pollVotes = (await pollVotesFor(client, [{ id: messageId, optionCount }], user.id)).get(
      messageId
    )
    return Response.json({ messageId, pollVotes })
  } catch (err) {
    return jsonError(err)
  }
}
