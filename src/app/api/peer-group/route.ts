import { NextRequest } from 'next/server'
import { readJsonBody } from '@/lib/jsonBody'
import { dbClient } from '@/lib/db'
import { requireUser, jsonError, HttpError, rateLimit } from '@/lib/auth'
import {
  getPeerGroup,
  sendFriendRequest,
  respondFriendRequest,
  cancelFriendRequest,
  removeFriend,
  updatePrivacy,
  markNotificationsRead,
  createChallenge,
  joinChallenge,
  leaveChallenge,
  deleteChallenge,
  reactToActivity,
  commentOnActivity,
  listActivityComments,
} from '@/lib/peerGroup'

/**
 * Peer group (migration 0021): a max-5-friends circle sharing practice /
 * mock / streak stats under per-user privacy toggles, with duel/group
 * challenges. All logic + privacy enforcement lives in lib/peerGroup.
 *
 * GET  /api/peer-group[?q=username] — full circle payload; q searches
 *      discoverable users only (min 2 chars, max 10 results).
 * POST /api/peer-group { action, ... }:
 *   request           { userId } | { username }
 *   respond           { requestId, accept }
 *   cancel            { requestId }
 *   remove            { userId }
 *   privacy           { privacy: { discoverable?, sharePractice?,
 *                       shareMocks?, shareStreak?, shareWeakChapters? } }
 *   notificationsRead { ids? }            (omit ids = mark all read)
 *   challengeCreate   { kind: 'duel'|'group', title,
 *                       metric: 'practice'|'correct'|'mocks'|'marks'|'streak'|'minutes',
 *                       target, days, opponentId? (duel, must be a friend) }
 *   challengeJoin     { challengeId }
 *   challengeLeave    { challengeId }
 *   challengeDelete   { challengeId }     (creator only)
 *   react             { activityKey, targetUserId, kind:
 *                       'kudos'|'fire'|'clap'|'strong' }   (toggle;
 *                       friends-only, owner notified on add)
 *   comment           { activityKey, targetUserId, body }  (1-280 chars;
 *                       friends-only, owner notified)
 *   comments          { activityKey, targetUserId?, limit? }
 *                     (friends-only; target derived from activityKey)
 * Feed items carry activityKey ('<userId>:practice:<date>' |
 * '<userId>:mock:<examAttemptId>'), targetUserId, reactions
 * { total, counts, mine, reactors } and commentCount.
 * POST returns { ok: true, action, ...result }; refetch GET for full state.
 */

export async function GET(req: NextRequest) {
  try {
    const user = await requireUser()
    const client = dbClient()
    const q = req.nextUrl.searchParams.get('q')
    if (q !== null && q.trim().length >= 2) {
      // Search is the one GET that scans other users — keep it un-spammable.
      await rateLimit(`peer-group-search:${user.id}`, 30, 60_000, client)
    }
    const payload = await getPeerGroup(
      client,
      { id: user.id, username: user.username, name: user.name },
      q
    )
    return Response.json(payload)
  } catch (err) {
    return jsonError(err)
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireUser()
    const client = dbClient()
    const body = (await readJsonBody(req, { allowEmpty: true })) as Record<string, unknown> | null
    if (!body || typeof body.action !== 'string') {
      throw new HttpError(400, 'action is required')
    }
    // react/comment carry their own tighter limits in lib/profile
    // (60/min and 20/min); comments is a read. Everything else: 30/min.
    if (body.action === 'comments') {
      await rateLimit(`peer-group-comments:${user.id}`, 60, 60_000, client)
    } else if (body.action !== 'react' && body.action !== 'comment') {
      await rateLimit(`peer-group-write:${user.id}`, 30, 60_000, client)
    }
    const me = { id: user.id, username: user.username, name: user.name }
    let result: Record<string, unknown>
    switch (body.action) {
      case 'request':
        result = await sendFriendRequest(client, me, body)
        break
      case 'respond':
        result = await respondFriendRequest(client, me, body)
        break
      case 'cancel':
        result = await cancelFriendRequest(client, me, body)
        break
      case 'remove':
        result = await removeFriend(client, me, body)
        break
      case 'privacy':
        result = await updatePrivacy(client, me, body)
        break
      case 'notificationsRead':
        result = await markNotificationsRead(client, me, body)
        break
      case 'challengeCreate':
        result = await createChallenge(client, me, body)
        break
      case 'challengeJoin':
        result = await joinChallenge(client, me, body)
        break
      case 'challengeLeave':
        result = await leaveChallenge(client, me, body)
        break
      case 'challengeDelete':
        result = await deleteChallenge(client, me, body)
        break
      case 'react':
        result = await reactToActivity(client, me, body)
        break
      case 'comment':
        result = await commentOnActivity(client, me, body)
        break
      case 'comments':
        result = await listActivityComments(client, me, body)
        break
      default:
        throw new HttpError(400, `Unknown action: ${body.action.slice(0, 40)}`)
    }
    return Response.json({ ok: true, action: body.action, ...result })
  } catch (err) {
    return jsonError(err)
  }
}
