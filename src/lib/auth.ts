// JEE NEXUS — server-side session auth (scrypt + httpOnly cookie)
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'crypto'
import { cookies } from 'next/headers'
import { db, dbClient } from '@/lib/db'
import type { PrismaClient } from '@prisma/client'
import type { SessionUser } from '@/lib/types'
import { MalformedJsonError } from '@/lib/jsonBody'
import { effectiveRole, isAdminEmail } from '@/lib/adminAccess'

const COOKIE_NAME = 'jee_nexus_session'
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30 // 30 days

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex')
  const hash = scryptSync(password, salt, 64).toString('hex')
  return `${salt}:${hash}`
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, key] = stored.split(':')
  if (!salt || !key) return false
  const hash = scryptSync(password, salt, 64)
  const keyBuf = Buffer.from(key, 'hex')
  if (keyBuf.length !== hash.length) return false
  return timingSafeEqual(hash, keyBuf)
}

/** SHA-256 of a bearer token — only the hash is ever stored, so a DB /
 *  backup leak does not hand out live sessions or reset links. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export async function createSession(userId: string): Promise<string> {
  const token = randomBytes(32).toString('hex')
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS)
  // Rotate: a session cookie already in this browser dies when a new one
  // is issued (login/signup/reset/Google) — no fixation, and signing in
  // as someone else on a shared device revokes the previous identity.
  const prior = (await cookies()).get(COOKIE_NAME)?.value
  if (prior) {
    await db.session.deleteMany({ where: { token: hashToken(prior) } }).catch(() => {})
  }
  await db.session.create({ data: { token: hashToken(token), userId, expiresAt } })
  const jar = await cookies()
  jar.set(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    expires: expiresAt,
    path: '/',
  })
  return token
}

export async function destroySession(): Promise<void> {
  const jar = await cookies()
  const token = jar.get(COOKIE_NAME)?.value
  if (token) {
    await db.session.deleteMany({ where: { token: hashToken(token) } })
  }
  jar.delete(COOKIE_NAME)
}

/** Returns the logged-in user (or null). Trims expired sessions opportunistically. */
export async function getSessionUser(): Promise<SessionUser | null> {
  const jar = await cookies()
  const token = jar.get(COOKIE_NAME)?.value
  if (!token) return null
  // Slim select: this runs on EVERY authenticated request — the old
  // include:{user:true} dragged the full user row (password hash included)
  // through the Worker each time though only these fields are read.
  const select = {
    id: true,
    expiresAt: true,
    user: { select: { id: true, username: true, email: true, name: true } },
  } as const
  // Hash-only lookup: a raw-token fallback would let anyone holding a
  // leaked DB row's stored value replay it as a live cookie. Pre-hashing
  // sessions are simply dead (one re-login), never replayable.
  const session = await db.session.findUnique({ where: { token: hashToken(token) }, select })
  if (!session) return null
  if (session.expiresAt.getTime() < Date.now()) {
    await db.session.delete({ where: { id: session.id } }).catch(() => {})
    return null
  }
  return {
    id: session.user.id,
    username: session.user.username,
    email: session.user.email,
    name: session.user.name,
    // Single-owner admin: effective role from the Google-verified
    // identity, never the stored role column (legacy admin rows for
    // any other account are students from this deploy on). The
    // google_sub lookup is raw SQL and only runs for the owner email,
    // so the hot session path is unchanged for everyone else and does
    // not depend on the generated Prisma client knowing the column.
    role: effectiveRole(
      session.user.email,
      isAdminEmail(session.user.email) && (await hasGoogleIdentity(session.user.id))
        ? 'google'
        : null
    ),
  }
}

/** True when the account is linked to a Google identity — set only
 *  after Google verified the email (see google callback). */
export async function hasGoogleIdentity(userId: string): Promise<boolean> {
  try {
    const rows = await dbClient().$queryRaw<{ googleSub: string | null }[]>`
      select google_sub as "googleSub" from app_users where id = ${userId} limit 1`
    return !!rows[0]?.googleSub
  } catch {
    return false // fail closed: no proof of ownership, no admin
  }
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message)
  }
}

/** Guard: any logged-in user.
 *  Also feeds presence: app_users.last_seen_at is bumped at most once per
 *  45s per user (in-process throttle — precision doesn't matter, write
 *  volume does). Failure is silent: presence must never block a request. */
const presenceThrottle = new Map<string, number>()
export async function requireUser(): Promise<SessionUser> {
  const user = await getSessionUser()
  if (!user) throw new HttpError(401, 'Not authenticated')
  const now = Date.now()
  if (now - (presenceThrottle.get(user.id) ?? 0) > 45_000) {
    presenceThrottle.set(user.id, now)
    // best-effort, fire-and-forget: an isolate death mid-write costs nothing
    void dbClient()
      .user.update({ where: { id: user.id }, data: { lastSeenAt: new Date() } })
      .catch(() => {})
  }
  return user
}

/** Guard: the single owner account only (server-side, never
 *  frontend-only). getSessionUser already derives role from the
 *  Google-verified email; the email pin here is defence in depth so
 *  no future role-assignment bug can widen admin access. */
export async function requireAdmin(): Promise<SessionUser> {
  const user = await requireUser()
  if (user.role !== 'admin' || !isAdminEmail(user.email)) {
    throw new HttpError(403, 'Admin access required')
  }
  return user
}

export function jsonError(err: unknown) {
  // Malformed / non-object JSON body: a client error, never a 500.
  // (Bare `req.json()` SyntaxErrors from any route that still parses
  // directly land here too.)
  if (err instanceof MalformedJsonError || err instanceof SyntaxError) {
    return Response.json(
      { error: err instanceof MalformedJsonError ? err.message : 'Request body must be valid JSON' },
      { status: 400 }
    )
  }
  if (err instanceof HttpError) {
    return Response.json({ error: err.message }, { status: err.status })
  }
  // Structured logging: workerd's console serializer drops the message line of
  // Prisma errors (only the stack survives), which made production 500s
  // undiagnosable. Log explicit fields as one flat string instead.
  const e = err as { name?: string; code?: string; message?: string; meta?: unknown; stack?: string }
  // P2021 = table does not exist on this database (feature shipped before its
  // migration ran). Honest 503 instead of a bare 500.
  // Raw-SQL features (peer rooms, 0020) surface a missing table as P2010
  // wrapping Postgres 42P01 instead of P2021 — same honest 503.
  if (
    e?.code === 'P2021' ||
    (e?.code === 'P2010' && /42P01|relation .* does not exist/i.test(String(e?.message ?? '')))
  ) {
    console.error(`[api] table missing (P2021): ${String(e?.message ?? '').slice(0, 200)}`)
    return Response.json(
      { error: 'This feature is not active on the live database yet — migration pending. Try again soon.' },
      { status: 503 }
    )
  }
  console.error(
    `[api] ${e?.name ?? 'Error'} code=${e?.code ?? '-'} msg=${String(e?.message ?? err).slice(0, 500)}` +
      ` meta=${JSON.stringify(e?.meta ?? null)?.slice(0, 300)} stack=${(e?.stack ?? '').split('\n').slice(0, 12).join(' | ')}`
  )
  // Database unreachable (2026-12-24 outage: Supabase pooler returned
  // "FATAL: (ENOTFOUND) tenant/user jee_app.<ref> not found" — project
  // paused/deleted or role dropped — and every DB route bare-500ed).
  // P1001/P1002/P1017 = Prisma can't reach / timed out / connection
  // closed; ENOTFOUND/ECONNREFUSED/ETIMEDOUT in the message covers the
  // raw-query (P2010/XX000) and unknown-request shapes of the same fault.
  // Honest retryable 503 so clients/monitors can tell "DB down" from a bug.
  const msg = String(e?.message ?? '')
  if (
    e?.code === 'P1001' || e?.code === 'P1002' || e?.code === 'P1017' ||
    /ENOTFOUND|ECONNREFUSED|ETIMEDOUT|tenant\/user .* not found|Can't reach database/i.test(msg)
  ) {
    return Response.json(
      { error: 'Database temporarily unavailable — please try again in a few minutes.', code: 'DB_UNAVAILABLE' },
      { status: 503 }
    )
  }
  return Response.json({ error: 'Internal server error' }, { status: 500 })
}

/**
 * DB-backed sliding-window rate limiter (async — every call site awaits it).
 *
 * The previous in-memory Map worked locally (single process) but was PROVEN
 * ineffective on Cloudflare Workers: each isolate keeps its own Map, so the
 * 30/min chat-send limit never tripped in production (live e2e 2026-11-25:
 * 31/31 sends returned 200). The window now lives in Postgres
 * (rate_limit_counters) so every isolate shares it; the limiter itself is a
 * write (see the Hyperdrive lesson below) and rejected attempts only bump
 * the counter — spam cannot grow the table.
 *
 * WORKERS RESOURCE LESSON (prod incident 2026-11-25, error 1102): on Workers
 * every `db` Proxy access instantiates a fresh Prisma engine + pg pool. The
 * first version ran count/insert/cleanup through separate Proxy accesses —
 * up to 3 extra engines per request — which pushed busy isolates (import
 * runner + chat) past the 128MB limit and 503'd random requests. ALL limiter
 * queries therefore go through ONE client: passed in by routes that already
 * hold a dbClient() (chat routes: zero extra engines), else one dbClient()
 * created here (never the per-access Proxy).
 *
 * HYPERDRIVE CACHE LESSONS (prod-verified 2026-11-25, FOUR live iterations):
 * (1) an events-table COUNT is a read — Hyperdrive served the identical
 *     query text stale (31 sends all saw the first result); (2) running it
 *     in a $transaction did not bypass the cache; (3) a uuid in a SQL
 *     comment to bust the text hash broke parameter typing (42P18: comment
 *     params are invisible to the parser); (4) even INSERT..ON CONFLICT..
 *     RETURNING got cached — DML with a result set is apparently treated as
 *     a cacheable read, so bursts saw a stale "hits" and never tripped.
 * CONCLUSION: the limiter must be a write with NO result set and NO reads.
 * It now is: ONE $executeRaw upsert (command tag only) into
 * rate_limit_counters, where a BEFORE trigger (migration 0010) RAISEs
 * RATE_LIMIT_EXCEEDED once hits would pass limit_max — mapped to 429 here.
 * Rejected attempts abort inside Postgres (spam extends nothing), the check
 * is atomic by definition, and there is nothing left for any cache to serve.
 *
 * Fails OPEN on DB errors: a limiter outage must not take features down (the
 * guarded action still has its own auth/membership checks) — prod-verified
 * during the 42P18 incident: every guarded route stayed 200.
 */
export async function rateLimit(
  key: string,
  max: number,
  windowMs: number,
  client: PrismaClient = dbClient()
): Promise<void> {
  try {
    const seconds = Math.round(windowMs / 1000)
    await client.$executeRaw`
      insert into rate_limit_counters (key, window_start, hits, window_seconds, limit_max)
      values (${key}, now(), 1, ${seconds}, ${max})
      on conflict (key) do update set
        hits = case when rate_limit_counters.window_start < now() - (rate_limit_counters.window_seconds * interval '1 second')
                    then 1 else rate_limit_counters.hits + 1 end,
        window_start = case when rate_limit_counters.window_start < now() - (rate_limit_counters.window_seconds * interval '1 second')
                    then now() else rate_limit_counters.window_start end`
  } catch (err) {
    const msg = String((err as Error)?.message ?? err)
    if (msg.includes('RATE_LIMIT_EXCEEDED')) throw new HttpError(429, 'Too many requests — slow down')
    console.error(`[rateLimit] degraded, failing open (key=${key}): ${msg.slice(0, 200)}`)
    return
  }
  // Opportunistic cleanup (2% of calls): inactive keys only — a plain write.
  // 2h is safely past the longest window in use (1h).
  if (Math.random() < 0.02) {
    await client
      .$executeRaw`delete from rate_limit_counters where window_start < now() - interval '2 hours'`
      .catch(() => {})
  }
}

/**
 * Client IP for rate-limit keys. Cloudflare sets cf-connecting-ip on every
 * request reaching the worker; x-forwarded-for (when present) is a comma
 * list whose first hop is the client. Prod evidence (2026-11-25): neither
 * was being read correctly — every anonymous client shared the 'local'
 * bucket (signup:local), so one user's flood could lock out everyone.
 */
export function clientIp(req: Request): string {
  return (
    req.headers.get('cf-connecting-ip') ??
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    'local'
  )
}
