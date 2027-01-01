// JEE NEXUS — leaderboard ranking core.
//
// Single source of truth for the community board metric: graded practice
// attempts + graded CBT/mock answers (same merge as the stats dashboard),
// ranked attempts desc → correct desc → least time asc. Shared by:
//   - GET  /api/leaderboard           (rolling / archived week windows, all-time)
//   - POST /api/leaderboard/snapshot  (pinned weekly winners, migration 0015)
// Keeping the merge in one place guarantees the hall of fame can never drift
// from what the live board actually showed for the same window.
import type { PrismaClient } from '@prisma/client'

export const WEEK_MS = 7 * 24 * 60 * 60 * 1000
/** archive depth of GET /api/leaderboard?weekOffset (12 weeks back) */
export const WEEK_OFFSET_MAX_BOUND = 12
/** snapshot endpoint refuses windows older than this many weeks */
export const WINNER_WINDOW_MAX_AGE = 13

export interface RankedUser {
  userId: string
  attempts: number
  correct: number
  timeSeconds: number
  accuracy: number
}

export interface BoardWindow {
  /** inclusive lower bound (undefined = no lower bound, all-time) */
  since?: Date
  /** exclusive upper bound; undefined keeps the original trailing-7d shape */
  until?: Date
}

interface BoardAggRow {
  userId: string
  attempts: number
  correct: number
  timeSeconds: number
}

/**
 * Rank every user in the given window. Both sources aggregate in SQL and
 * return one row per user: the old shape pulled up to 20,000 raw CBT
 * answers (unordered, window filtered in JS — so a busy board silently
 * ranked from an arbitrary 20k slice) plus two practice groupBys.
 *
 * Answered = selected_options / numerical_value present. JSON null is
 * excluded explicitly: Prisma reads both DB NULL and 'null'::jsonb back
 * as JS null, and the old JS filter skipped both. An empty selection
 * array counted as answered before and still does.
 */
export async function computeRankedBoard(client: PrismaClient, window: BoardWindow): Promise<RankedUser[]> {
  const { since, until } = window
  const sinceIso = since?.toISOString() ?? null
  const untilIso = until?.toISOString() ?? null

  const [practice, exam] = await Promise.all([
    client.$queryRawUnsafe(
      `select user_id as "userId",
              count(*)::int as attempts,
              count(*) filter (where is_correct = true)::int as correct,
              coalesce(sum(time_spent_seconds), 0)::int as "timeSeconds"
         from attempts
        where not ((selected_options is null or selected_options = 'null'::jsonb)
                   and numerical_value is null)
          and ($1::timestamptz is null or created_at >= $1::timestamptz)
          and ($2::timestamptz is null or created_at < $2::timestamptz)
        group by user_id`,
      sinceIso,
      untilIso
    ) as Promise<BoardAggRow[]>,
    // graded CBT/mock answers count toward the board too — mirrors the
    // stats dashboard (a mock-only student must not be invisible here).
    // Window applies to the answer's updated_at, as the JS filter did.
    // Anti-farm: only the FIRST submitted attempt per user+exam counts —
    // retaking a known paper must not mint board attempts/XP.
    client.$queryRawUnsafe(
      `select ea.user_id as "userId",
              count(*)::int as attempts,
              count(*) filter (where a.is_correct = true)::int as correct,
              coalesce(sum(a.time_spent_seconds), 0)::int as "timeSeconds"
         from exam_attempt_answers a
         join exam_attempts ea on ea.id = a.exam_attempt_id
        where ea.status in ('submitted', 'expired')
          and ea.id = (select ea2.id from exam_attempts ea2
                           where ea2.user_id = ea.user_id and ea2.exam_id = ea.exam_id
                             and ea2.status in ('submitted', 'expired')
                           order by coalesce(ea2.submitted_at, ea2.started_at) asc, ea2.id asc
                           limit 1)
          and not ((a.selected_options is null or a.selected_options = 'null'::jsonb)
                   and a.numerical_value is null)
          and ($1::timestamptz is null or a.updated_at >= $1::timestamptz)
          and ($2::timestamptz is null or a.updated_at < $2::timestamptz)
        group by ea.user_id`,
      sinceIso,
      untilIso
    ) as Promise<BoardAggRow[]>,
  ])

  const stats = new Map<string, { attempts: number; correct: number; timeSeconds: number }>()
  for (const r of [...practice, ...exam]) {
    const s = stats.get(r.userId) ?? { attempts: 0, correct: 0, timeSeconds: 0 }
    s.attempts += r.attempts
    s.correct += r.correct
    s.timeSeconds += r.timeSeconds
    stats.set(r.userId, s)
  }

  return [...stats.entries()]
    .map(([userId, v]) => ({ userId, ...v, accuracy: v.attempts > 0 ? v.correct / v.attempts : 0 }))
    .sort((a, b) => b.attempts - a.attempts || b.correct - a.correct || a.timeSeconds - b.timeSeconds)
}
