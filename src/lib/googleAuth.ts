// JEE NEXUS — Google Sign-In (OAuth 2.0 authorization code + PKCE).
//
// Config (Worker secrets / vars — never in code):
//   GOOGLE_CLIENT_ID      OAuth 2.0 Web client ID from Google Cloud Console
//   GOOGLE_CLIENT_SECRET  matching client secret (Worker secret)
//   GOOGLE_REDIRECT_URI   optional override; default is
//                         <request origin>/api/auth/google/callback
//                         (prod: https://jee-nexus-app.jee-nexus.workers.dev/api/auth/google/callback)
//
// Until both credentials are set the start route reports
// google_not_configured instead of faking a sign-in.
import { createHash, randomBytes } from 'crypto'

export interface GoogleConfig {
  clientId: string
  clientSecret: string
}

export function googleConfig(): GoogleConfig | null {
  const clientId = (process.env.GOOGLE_CLIENT_ID ?? '').trim()
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET ?? '').trim()
  if (!clientId || !clientSecret) return null
  return { clientId, clientSecret }
}

export function googleRedirectUri(reqUrl: string): string {
  const override = (process.env.GOOGLE_REDIRECT_URI ?? '').trim()
  if (override) return override
  return new URL('/api/auth/google/callback', new URL(reqUrl).origin).toString()
}

export const OAUTH_COOKIE = 'jee_nexus_google_oauth'

export interface OAuthHandshake {
  state: string
  nonce: string
  verifier: string
}

export function newHandshake(): OAuthHandshake {
  return {
    state: randomBytes(24).toString('hex'),
    nonce: randomBytes(24).toString('hex'),
    verifier: randomBytes(48).toString('base64url'),
  }
}

export function pkceChallenge(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url')
}

export function encodeHandshake(h: OAuthHandshake): string {
  return Buffer.from(JSON.stringify(h)).toString('base64url')
}

export function decodeHandshake(raw: string | undefined): OAuthHandshake | null {
  if (!raw) return null
  try {
    const h = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as OAuthHandshake
    if (!h.state || !h.nonce || !h.verifier) return null
    return h
  } catch {
    return null
  }
}

const RESERVED = new Set([
  'admin', 'administrator', 'lobby', 'general', 'support', 'root', 'system',
  'mod', 'moderator', 'official', 'jeenexus', 'jee-nexus',
])

/** Username candidate from the Google email prefix, signup-rule compliant. */
export function usernameBase(email: string): string {
  const prefix = email.split('@')[0] ?? 'student'
  let base = prefix.toLowerCase().replace(/[^a-z0-9_.-]/g, '').replace(/^[._-]+/, '').slice(0, 16)
  if (base.length < 3) base = `jee_${base}`.slice(0, 16)
  if (RESERVED.has(base)) base = `${base}_jee`
  return base
}
