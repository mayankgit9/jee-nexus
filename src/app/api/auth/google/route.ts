import { NextRequest, NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { clientIp, rateLimit } from '@/lib/auth'
import {
  OAUTH_COOKIE,
  encodeHandshake,
  googleConfig,
  googleRedirectUri,
  newHandshake,
  pkceChallenge,
} from '@/lib/googleAuth'

/**
 * GET /api/auth/google — start Google Sign-In (auth code + PKCE).
 * GET /api/auth/google?status=1 — { configured } for the UI, no redirect.
 * When credentials are missing, bounce back to the profile view with an
 * honest google_not_configured error instead of a broken Google page.
 */
export async function GET(req: NextRequest) {
  const config = googleConfig()
  if (req.nextUrl.searchParams.get('status') === '1') {
    return Response.json({ configured: config !== null })
  }
  const origin = new URL(req.url).origin
  if (!config) {
    return NextResponse.redirect(`${origin}/#/profile?authError=google_not_configured`)
  }
  try {
    await rateLimit(`google-start:${clientIp(req)}`, 20, 60_000)
  } catch {
    return NextResponse.redirect(`${origin}/#/profile?authError=google_rate_limited`)
  }

  const handshake = newHandshake()
  const jar = await cookies()
  jar.set(OAUTH_COOKIE, encodeHandshake(handshake), {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 600,
    path: '/api/auth/google',
  })

  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: googleRedirectUri(req.url),
    response_type: 'code',
    scope: 'openid email profile',
    state: handshake.state,
    nonce: handshake.nonce,
    code_challenge: pkceChallenge(handshake.verifier),
    code_challenge_method: 'S256',
    prompt: 'select_account',
  })
  return NextResponse.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`)
}
