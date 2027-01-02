import { NextRequest } from 'next/server'
import { readJsonBody } from '@/lib/jsonBody'
import { db } from '@/lib/db'
import { clientIp, createSession, hasGoogleIdentity, verifyPassword, rateLimit, jsonError, HttpError } from '@/lib/auth'
import { effectiveRole, isAdminEmail } from '@/lib/adminAccess'

/**
 * POST /api/auth/login — username + password (2026-11-28 auth rework).
 * Usernames are stored lowercase; lookup is case-insensitive for UX.
 */
export async function POST(req: NextRequest) {
  try {
    const ip = clientIp(req)
    await rateLimit(`login:${ip}`, 10, 60_000)
    const body = await readJsonBody(req)
    const username = String(body.username ?? '').trim().toLowerCase().slice(0, 64)
    const password = String(body.password ?? '')
    if (password.length > 256) throw new HttpError(401, 'Invalid username or password')
    // Per-account limit too: per-IP alone does not stop distributed
    // credential stuffing against one username.
    if (username) await rateLimit(`login-user:${username}`, 20, 60 * 60_000)

    const user = await db.user.findUnique({ where: { username } })
    // Always run scrypt (dummy hash for unknown users) so response timing
    // does not reveal whether the username exists.
    const DUMMY_HASH = '00'.repeat(16) + ':' + '00'.repeat(64)
    if (!user || !verifyPassword(password, user.passwordHash)) {
      if (!user) verifyPassword(password, DUMMY_HASH)
      throw new HttpError(401, 'Invalid username or password')
    }
    await createSession(user.id)
    return Response.json({
      user: { id: user.id, username: user.username, email: user.email, name: user.name, role: effectiveRole(user.email, isAdminEmail(user.email) && (await hasGoogleIdentity(user.id)) ? 'google' : null) },
    })
  } catch (err) {
    return jsonError(err)
  }
}
