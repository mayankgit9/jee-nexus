import { Prisma } from '@prisma/client'
import { dbClient } from '@/lib/db'

/**
 * Daily Challenge (question of the day).
 *
 * Pick is DETERMINISTIC per IST day: FNV-1a hash of the date key selects an
 * index into the id-ordered eligible pool. Every visitor of the same IST day
 * gets the same question with no extra table or state; the pick only changes
 * if the bank itself changes (the corpus is closed, so in practice never).
 * Day boundary is IST (UTC+5:30) — the audience's natural "today", matching
 * how study streaks are counted.
 */

export const ELIGIBLE_WHERE: Prisma.QuestionWhereInput = {
  verificationStatus: { not: 'rejected' },
}

/** YYYY-MM-DD for "now" on the IST wall clock */
export function istDateKey(now: Date = new Date()): string {
  return new Date(now.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10)
}

/** UTC instants covering the whole IST day `dateKey` (00:00 IST → 24:00 IST) */
export function istDayWindow(dateKey: string): { start: Date; end: Date } {
  const startMs = Date.parse(`${dateKey}T00:00:00Z`) - 5.5 * 3600 * 1000
  if (Number.isNaN(startMs)) throw new Error(`bad date key: ${dateKey}`)
  return { start: new Date(startMs), end: new Date(startMs + 24 * 3600 * 1000) }
}

function fnv1a(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** The question id chosen for today (null when the bank is empty) */
export async function getDailyQuestionId(dateKey: string = istDateKey()): Promise<string | null> {
  const [id] = await getDailyQuestionIds([dateKey])
  return id ?? null
}

/**
 * Community picks for several IST days at once (QOTD archive). One count
 * query total, then one indexed skip/take per day in parallel — the pick
 * for each day is identical to getDailyQuestionId(day).
 */
// In-isolate memo of community picks. The pick is a pure function of
// (dateKey, bank) and the bank is closed, so caching the resolved id is
// exact — it only skips the count + OFFSET queries, which were two of the
// sequential DB round trips making guest /api/daily take ~4s live
// (2026-12-25). Plain strings only: no sockets/clients are cached, so the
// cross-request reuse hazards in lib/db.ts do not apply. TTL bounds how
// long a bank change could take to show up in the pick.
const pickCache = new Map<string, { id: string | null; at: number }>()
const PICK_CACHE_TTL_MS = 6 * 3600 * 1000
const PICK_CACHE_MAX = 64

export async function getDailyQuestionIds(dateKeys: string[]): Promise<(string | null)[]> {
  const now = Date.now()
  const missing = dateKeys.filter((k) => {
    const hit = pickCache.get(k)
    return !hit || now - hit.at >= PICK_CACHE_TTL_MS
  })
  if (missing.length > 0) {
    const prisma = dbClient()
    const total = await prisma.question.count({ where: ELIGIBLE_WHERE })
    const resolved =
      total === 0
        ? missing.map(() => null)
        : await Promise.all(
            missing.map(async (dateKey) => {
              const idx = fnv1a(`jee-nexus-daily:${dateKey}`) % total
              const rows = await prisma.question.findMany({
                where: ELIGIBLE_WHERE,
                select: { id: true },
                orderBy: { id: 'asc' },
                skip: idx,
                take: 1,
              })
              return rows[0]?.id ?? null
            })
          )
    if (pickCache.size >= PICK_CACHE_MAX) pickCache.clear()
    missing.forEach((k, i) => pickCache.set(k, { id: resolved[i], at: now }))
  }
  return dateKeys.map((k) => pickCache.get(k)?.id ?? null)
}

/** Strict YYYY-MM-DD check (rejects 2026-02-30, 2026-1-1, junk) */
export function isValidDateKey(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const t = Date.parse(`${s}T00:00:00Z`)
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s
}

/** The last `days` IST date keys, oldest first, ending today (IST) */
export function recentIstDateKeys(days: number, now: Date = new Date()): string[] {
  const todayMs = Date.parse(`${istDateKey(now)}T00:00:00Z`)
  return Array.from({ length: days }, (_, i) =>
    new Date(todayMs - (days - 1 - i) * 24 * 3600 * 1000).toISOString().slice(0, 10)
  )
}

/**
 * Points for a graded answer — mirrors the client XP rates in
 * components/nexus/level.ts (12 correct / 3 incorrect) so the daily
 * challenge, session summaries and the level/points display all agree.
 * Revealed-without-answering (isCorrect null) earns nothing.
 */
export const POINTS_PER_CORRECT = 12
export const POINTS_PER_INCORRECT = 3
export function pointsForResult(isCorrect: boolean | null): number {
  return isCorrect === true ? POINTS_PER_CORRECT : isCorrect === false ? POINTS_PER_INCORRECT : 0
}
