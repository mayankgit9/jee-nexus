import { NextRequest } from 'next/server'
import { readJsonBody } from '@/lib/jsonBody'
import { db } from '@/lib/db'
import { clientIp, createSession, hashPassword, rateLimit, jsonError, HttpError } from '@/lib/auth'

// Username rules: 3-20 chars, lowercase letters/digits/dot/dash/underscore.
const USERNAME_RE = /^[a-z0-9_.-]{3,20}$/
// Never let an account shadow system names or the lobby.
const RESERVED = new Set(['admin', 'administrator', 'lobby', 'general', 'support', 'root', 'system', 'mod', 'moderator', 'official', 'jeenexus', 'jee-nexus'])

/**
 * POST /api/auth/signup — username + password + OPTIONAL email.
 * Email is captured for account recovery via the admin (no on-screen
 * reset tokens — see /api/auth/recover); the account works without it.
 */
export async function POST(req: NextRequest) {
  try {
    const ip = clientIp(req)
    await rateLimit(`signup:${ip}`, 5, 60_000)
    const body = await readJsonBody(req)

    const username = String(body.username ?? '').trim().toLowerCase()
    const password = String(body.password ?? '')
    const rawEmail = String(body.email ?? '').trim().toLowerCase()
    const email = rawEmail.length > 0 ? rawEmail : null
    const name = String(body.name ?? '').trim().slice(0, 60) || username

    if (!USERNAME_RE.test(username)) {
      throw new HttpError(400, 'Username must be 3-20 characters: a-z, 0-9, dot, dash or underscore')
    }
    if (RESERVED.has(username)) throw new HttpError(400, 'That username is reserved — pick another')
    if (password.length < 8 || password.length > 256) throw new HttpError(400, 'Password must be 8-256 characters')
    if (email && email.length > 254) throw new HttpError(400, 'Enter a valid email address (or leave it empty)')
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Enter a valid email address (or leave it empty)')

    const existing = await db.user.findUnique({ where: { username } })
    if (existing) throw new HttpError(409, 'That username is already taken')
    if (email) {
      const byEmail = await db.user.findUnique({ where: { email } })
      if (byEmail) throw new HttpError(409, 'An account with this email already exists')
    }

    // Admin ONLY via whitelisted email. First-user-becomes-admin was
    // removed (2026-12-25 audit): after any DB wipe/reset the first
    // stranger to sign up silently became admin. A fresh deployment can
    // opt in explicitly with BOOTSTRAP_FIRST_ADMIN=1 for the first signup.
    const adminEmails = (process.env.ADMIN_EMAILS ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean)
    const bootstrapFirst =
      process.env.BOOTSTRAP_FIRST_ADMIN === '1' && (await db.user.count()) === 0
    const role = bootstrapFirst ? 'admin' : 'student' // unverified email never grants admin

    const user = await db.user.create({
      data: { username, email, passwordHash: hashPassword(password), name, role },
      select: { id: true, username: true, email: true, name: true, role: true },
    })
    await createSession(user.id)
    return Response.json({ user })
  } catch (err) {
    return jsonError(err)
  }
}
