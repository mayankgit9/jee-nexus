import { NextRequest } from 'next/server'
import { readJsonBody } from '@/lib/jsonBody'
import { dbClient } from '@/lib/db'
import { requireUser, jsonError, HttpError, rateLimit } from '@/lib/auth'
import { CHAT_LIMITS, requireMembership } from '@/lib/chat'
import { blockedAmong, notifyChat } from '@/lib/chatPlus'

/**
 * POST /api/chat/members { conversationId, userIds[] } — add members to a
 * group (any current member can invite; study groups are casual). Bumps the
 * conversation's updatedAt so it surfaces in everyone's sidebar.
 */
export async function POST(req: NextRequest) {
  try {
    const user = await requireUser()
    const client = dbClient()
    await rateLimit(`chat-invite:${user.id}`, 20, 60 * 60 * 1000, client)
    const payload = (await readJsonBody(req, { allowEmpty: true })) as { conversationId?: string; userIds?: unknown }
    const conversationId = String(payload.conversationId ?? '')
    if (!conversationId) throw new HttpError(400, 'conversationId is required')

    const { conversation } = await requireMembership(client, conversationId, user.id, {
      memberLimit: CHAT_LIMITS.membersMax,
    })
    if (conversation.type !== 'group') throw new HttpError(400, 'Members can only be added to group chats')

    const currentIds = new Set(conversation.members.map((m) => m.userId))
    const userIds = Array.from(
      new Set((Array.isArray(payload.userIds) ? payload.userIds : []).map((x) => String(x)))
    ).filter((id) => id && !currentIds.has(id))
    if (userIds.length === 0) throw new HttpError(400, 'Nothing to add — everyone selected is already a member')
    if (conversation.memberCount + userIds.length > CHAT_LIMITS.membersMax) {
      throw new HttpError(400, `Groups are capped at ${CHAT_LIMITS.membersMax} members`)
    }

    const found = await client.user.findMany({ where: { id: { in: userIds } }, select: { id: true } })
    if (found.length !== userIds.length) throw new HttpError(400, 'Some selected users were not found')
    // Blocks (0024): cannot add a user in a blocked pair with the inviter.
    if ((await blockedAmong(client, user.id, userIds)).size > 0) {
      throw new HttpError(403, 'Some selected users cannot be added to this group')
    }

    await client.chatMember.createMany({
      data: userIds.map((id) => ({ conversationId, userId: id, role: 'member' })),
      skipDuplicates: true,
    })
    await client.chatConversation.update({
      where: { id: conversationId },
      data: { updatedAt: new Date() },
    })
    await notifyChat(
      client,
      userIds.map((userId) => ({
        userId,
        actorId: user.id,
        type: 'chat_group_invite' as const,
        title: 'Added to a study group',
        body: `${user.name ?? user.username} added you to ${conversation.name ?? 'a study group'}`,
        entityId: conversationId,
      }))
    )
    return Response.json({ added: userIds.length })
  } catch (err) {
    return jsonError(err)
  }
}
