'use client'

/**
 * Guest (this-device) progress for the shared 10 Questions of the Day.
 * { 'YYYY-MM-DD': { [questionId]: boolean | null } } — null = revealed.
 * Signed-in progress comes from /api/daily; Home merges both (server wins
 * per question, local covers guests and just-answered questions).
 */
export const DAILY10_LOCAL_KEY = 'jee-nexus:daily10-local:v1'

export type DailyLocalMap = Record<string, Record<string, boolean | null>>

export function loadDailyLocal(): DailyLocalMap {
  try {
    const raw = window.localStorage.getItem(DAILY10_LOCAL_KEY)
    return raw ? (JSON.parse(raw) as DailyLocalMap) : {}
  } catch {
    return {}
  }
}

export function recordDailyLocal(date: string, questionId: string, isCorrect: boolean | null) {
  try {
    const map = loadDailyLocal()
    map[date] = { ...(map[date] ?? {}), [questionId]: isCorrect }
    // keep roughly the last 40 days
    const cutoff = new Date(Date.now() - 40 * 86400 * 1000).toISOString().slice(0, 10)
    for (const k of Object.keys(map)) if (k < cutoff) delete map[k]
    window.localStorage.setItem(DAILY10_LOCAL_KEY, JSON.stringify(map))
  } catch { /* storage unavailable — progress just won't persist locally */ }
}

/** Consecutive IST days ending today/yesterday with all 10 answered locally. */
export function localDailyStreak(map: DailyLocalMap, total = 10): number {
  const dayMs = 86400 * 1000
  const todayKey = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10)
  let cursor = Date.parse(`${todayKey}T00:00:00Z`)
  const complete = (t: number) => {
    const day = map[new Date(t).toISOString().slice(0, 10)]
    return Boolean(day) && Object.keys(day).length >= total
  }
  if (!complete(cursor)) cursor -= dayMs
  let streak = 0
  while (complete(cursor)) {
    streak++
    cursor -= dayMs
  }
  return streak
}
