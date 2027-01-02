import { NextRequest, NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { randomBytes, timingSafeEqual } from 'crypto'
import { dbClient } from '@/lib/db'
import { clientIp, createSession, hashPassword, rateLimit } from '@/lib/auth'
import { ADMIN_EMAIL, isAdminEmail } from '@/lib/adminAccess'
import {
  OAUTH_COOKIE,
  decodeHandshake,
  googleConfig,
  googleRedirectUri,
  usernameBase,
} from '@/lib/googleAuth'

/**
 * GET /api/auth/google/callback — finish Google Sign-In.
 * Verifies state (CSRF), exchanges the code with PKCE, validates the ID
 * token with Google (signature/exp/aud) + nonce + verified email, then:
 *   1. known google_sub            -> sign that user in
 *   2. verified email matches user -> link google_sub to that account
 *   3. otherwise                   -> create a new account (random
 *      unusable password; username from the email prefix)
 * Session is the normal httpOnly cookie session. All failures bounce to
 * /#/profile?authError=<code> — never a raw JSON error page for a human.
 */
export async function GET(req: NextRequest) {
  const origin = new URL(req.url).origin
  const fail = (code: string) =>
    NextResponse.redirect(`${origin}/#/profile?authError=${code}`)

  const jar = await cookies()
  const handshake = decodeHandshake(jar.get(OAUTH_COOKIE)?.value)
  jar.delete({ name: OAUTH_COOKIE, path: '/api/auth/google' })

  const config = googleConfig()
  if (!config) return fail('google_not_configured')
  if (req.nextUrl.searchParams.get('error')) return fail('google_cancelled')

  const code = req.nextUrl.searchParams.get('code') ?? ''
  const state = req.nextUrl.searchParams.get('state') ?? ''
  if (!code || !handshake) return fail('google_failed')
  const a = Buffer.from(state)
  const b = Buffer.from(handshake.state)
  if (a.length !== b.length || !timingSafeEqual(a, b)) return fail('google_failed')

  // Propagate 429 (redirect, human flow) — swallowing it made the limit
  // decorative. rateLimit itself still fails open on DB errors.
  try {
    await rateLimit(`google-callback:${clientIp(req)}`, 20, 60_000)
  } catch {
    return fail('google_rate_limited')
  }

  try {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: googleRedirectUri(req.url),
        grant_type: 'authorization_code',
        code_verifier: handshake.verifier,
      }),
    })
    if (!tokenRes.ok) return fail('google_failed')
    const tokens = (await tokenRes.json()) as { id_token?: string }
    if (!tokens.id_token) return fail('google_failed')

    // Google validates the ID token signature, expiry and audience here.
    const infoRes = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(tokens.id_token)}`
    )
    if (!infoRes.ok) return fail('google_failed')
    const info = (await infoRes.json()) as {
      aud?: string
      iss?: string
      sub?: string
      email?: string
      email_verified?: string | boolean
      nonce?: string
      name?: string
      picture?: string
    }
    const emailVerified = info.email_verified === true || info.email_verified === 'true'
    if (
      info.aud !== config.clientId ||
      (info.iss !== 'https://accounts.google.com' && info.iss !== 'accounts.google.com') ||
      info.nonce !== handshake.nonce ||
      !info.sub ||
      !info.email ||
      !emailVerified
    ) {
      return fail('google_failed')
    }
    const email = info.email.trim().toLowerCase()
    const sub = info.sub
    const name = (info.name ?? '').trim().slice(0, 60) || null
    const picture = (info.picture ?? '').slice(0, 500) || null

    const client = dbClient()
    type Row = { id: string }
    const bySub = await client.$queryRaw<Row[]>`
      select id from app_users where google_sub = ${sub} limit 1`
    let userId = bySub[0]?.id

    if (!userId) {
      const byEmail = await client.$queryRaw<{ id: string; googleSub: string | null }[]>`
        select id, google_sub as "googleSub" from app_users where lower(email) = ${email} limit 1`
      if (byEmail[0]) {
        // Email already linked to a DIFFERENT Google account: never
        // silently re-link (account takeover / identity swap).
        if (byEmail[0].googleSub && byEmail[0].googleSub !== sub) {
          return fail('google_failed')
        }
        userId = byEmail[0].id
        const linked = await client.$executeRaw`
          update app_users
          set google_sub = ${sub}, password_hash = ${hashPassword(randomBytes(32).toString('hex'))}, role = case when lower(email) = ${ADMIN_EMAIL} then 'admin'::app_role else 'student'::app_role end,
              google_avatar_url = coalesce(${picture}, google_avatar_url),
              name = coalesce(name, ${name}),
              updated_at = now()
          where id = ${userId} and google_sub is null`
        // Lost a race (concurrent link changed google_sub): do not sign
        // in as an account this Google identity does not own.
        if (linked !== 1) return fail('google_failed')
        // Linking replaces the password with an unusable one, so every
        // pre-existing session and reset token must die too — otherwise
        // a hijacked password session survives the link.
        await client.$executeRaw`delete from app_sessions where user_id = ${userId}`
        await client.$executeRaw`delete from password_resets where user_id = ${userId}`
      }
    }

    if (!userId) {
      // Single-owner admin: only this Google-verified email is admin.
      const role = isAdminEmail(email) ? 'admin' : 'student'
      const base = usernameBase(email)
      // Random unusable password: Google is the credential. The user can
      // still set a password later via admin-assisted recovery.
      const passwordHash = hashPassword(randomBytes(32).toString('hex'))
      for (let attempt = 0; attempt < 8 && !userId; attempt++) {
        const username = attempt === 0 ? base : `${base}${randomBytes(2).toString('hex')}`.slice(0, 20)
        const id = `g${randomBytes(12).toString('hex')}`
        try {
          await client.$executeRaw`
            insert into app_users (id, username, email, password_hash, name, role, google_sub, google_avatar_url, created_at, updated_at)
            values (${id}, ${username}, ${email}, ${passwordHash}, ${name}, ${role}::app_role, ${sub}, ${picture}, now(), now())`
          userId = id
        } catch (err) {
          // Unique race (username/email/sub): re-read by sub/email once.
          const msg = String((err as Error)?.message ?? err)
          if (!/unique|duplicate/i.test(msg)) throw err
          const again = await client.$queryRaw<{ id: string; googleSub: string | null }[]>`
            select id, google_sub as "googleSub" from app_users
             where google_sub = ${sub} or lower(email) = ${email} limit 1`
          // Only adopt the raced row if it is this Google identity (or
          // unlinked); a different google_sub is someone else's account.
          if (again[0] && (!again[0].googleSub || again[0].googleSub === sub)) {
            userId = again[0].id
          }
        }
      }
      if (!userId) return fail('google_failed')
    }
    // Keep the stored role in sync with the single-owner rule on every
    // Google sign-in: the owner is admin, everyone else is a student
    // (this also demotes any legacy admin row). Session role is derived
    // independently in getSessionUser, so this is bookkeeping, and a
    // failure here must not block sign-in.
    await client.$executeRaw`
      update app_users
      set role = case when lower(email) = ${ADMIN_EMAIL} and ${isAdminEmail(email)} then 'admin'::app_role else 'student'::app_role end,
          google_avatar_url = coalesce(${picture}, google_avatar_url),
          updated_at = now()
      where id = ${userId}`.catch(() => {})

    await createSession(userId)
    return NextResponse.redirect(`${origin}/#/profile?google=1`)
  } catch (err) {
    console.error(`[google-auth] ${String((err as Error)?.message ?? err).slice(0, 300)}`)
    return fail('google_failed')
  }
}
