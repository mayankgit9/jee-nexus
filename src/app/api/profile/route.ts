import { NextRequest } from 'next/server'
import { readJsonBody } from '@/lib/jsonBody'
import { dbClient } from '@/lib/db'
import { requireUser, jsonError, HttpError, rateLimit } from '@/lib/auth'
import { getRichProfile, updateOwnProfile } from '@/lib/profile'

/**
 * Rich profile + levels/leagues (migration 0022). All logic, validation
 * and privacy enforcement lives in lib/profile.
 *
 * GET   /api/profile                    — own rich profile
 * GET   /api/profile?username=x         — friend's rich profile (self also
 *                                         allowed); 403 when not friends,
 *                                         404 when the username is unknown.
 *                                         Friend views respect the target's
 *                                         peer_privacy toggles (hidden
 *                                         components nulled; see lib/profile).
 * PATCH /api/profile { bio?, avatarEmoji?, avatarColor?, banner?,
 *                      targetCollege?, examDate?, city?, classYear? }
 *                                       — update own profile fields
 *                                         (snake_case keys also accepted;
 *                                         null/'' clears nullable fields,
 *                                         avatarEmoji null resets to 🎯).
 *                                         Returns { ok: true, profile }.
 *
 * Rich profile payload: { user, profile, level, stats, graph14,
 * achievements, badges (alias), league, recentMocks, privacy (self only) }.
 * See RichProfile in lib/profile for exact field shapes.
 */

export async function GET(req: NextRequest) {
  try {
    const user = await requireUser()
    const client = dbClient()
    const username = req.nextUrl.searchParams.get('username')
    if (username !== null && username.trim() !== '' && username.trim() !== user.username) {
      // Looking at other users — keep username probing un-spammable.
      await rateLimit(`profile-view:${user.id}`, 60, 60_000, client)
    }
    const payload = await getRichProfile(
      client,
      { id: user.id, username: user.username },
      username
    )
    return Response.json(payload)
  } catch (err) {
    return jsonError(err)
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const user = await requireUser()
    const client = dbClient()
    await rateLimit(`profile-patch:${user.id}`, 20, 60_000, client)
    const body = (await readJsonBody(req, { allowEmpty: true })) as unknown
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new HttpError(400, 'JSON object body is required')
    }
    const profile = await updateOwnProfile(client, user.id, body)
    return Response.json({ ok: true, profile })
  } catch (err) {
    return jsonError(err)
  }
}
