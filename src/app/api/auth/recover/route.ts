import { NextRequest } from 'next/server'
import { readJsonBody } from '@/lib/jsonBody'
import { clientIp, rateLimit, jsonError, HttpError } from '@/lib/auth'

/**
 * POST /api/auth/recover — account recovery status.
 *
 * SECURITY (2026-12-25 audit): the previous version returned the username
 * for any email, and a live password-reset token to anyone who supplied a
 * matching username+email. Username is public (leaderboard/profile/chat)
 * and email is an identifier, not a secret — that was full account
 * takeover with no proof of inbox ownership. This deployment has no email
 * delivery, so there is currently NO safe self-service recovery: this
 * endpoint never returns usernames or tokens, for any input. Re-enable
 * only behind a token delivered to the registered inbox.
 */
export async function POST(req: NextRequest) {
  try {
    const ip = clientIp(req)
    await rateLimit(`recover:${ip}`, 10, 60_000)
    const body = await readJsonBody(req, { allowEmpty: true })
    const email = String(body.email ?? '').trim().toLowerCase()
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new HttpError(400, 'Enter the email you registered with (or would have registered with)')
    }
    return Response.json({
      ok: true,
      recoveryAvailable: false,
      note: 'Self-service recovery is paused for security — reset links are never shown on screen. Please contact the JEE Nexus admin to recover your account. / Suraksha ke liye self-service recovery band hai — admin se sampark karein.',
    })
  } catch (err) {
    return jsonError(err)
  }
}
