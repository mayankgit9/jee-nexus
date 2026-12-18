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
export async function getDailyQuestionIds(dateKeys: string[]): Promise<(string | null)[]> {
  const prisma = dbClient()
  const total = await prisma.question.count({ where: ELIGIBLE_WHERE })
  if (total === 0) return dateKeys.map(() => null)
  return Promise.all(
    dateKeys.map(async (dateKey) => {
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
