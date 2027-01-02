import { Prisma } from '@prisma/client'
import { dbClient } from '@/lib/db'
import { canonicalPyqRangeSpec, isCanonicalPyqId } from '@/lib/canonicalPyq'

/**
 * 10 Questions of the Day.
 *
 * The set is DETERMINISTIC per IST date and identical for every guest and
 * signed-in user: an FNV-1a hash of the date + slot selects from
 * subject/difficulty pools. There is deliberately no per-user
 * personalization. Subjects are balanced 4/3/3 (the subject with four
 * rotates daily) and difficulty is balanced 3 easy / 4 medium / 3 hard.
 *
 * Determinism rules (2027-01-02 bug hunt):
 *  - The pool is CANONICAL questions only (exact manifest membership via
 *    canonicalPyqRangeSpec / isCanonicalPyqId). Alternate-numbering legacy
 *    duplicates and hash-suffixed imports can never enter a daily set, so
 *    adding/removing a duplicate row cannot shift a day's picks.
 *  - Pools are ordered by publicId, NOT by the internal row id. Internal
 *    ids are regenerated on a DB rebuild/re-import, which used to
 *    recompute every past day's set differently; publicIds are stable.
 *  - Selection is a pure function of (dateKey, canonical pool): the
 *    in-isolate cache below is only a speed-up, and a recompute after it
 *    expires — in any isolate, for any user — yields the same 10 ids.
 */

export const DAILY_QUESTION_COUNT = 10

export const ELIGIBLE_WHERE: Prisma.QuestionWhereInput = {
  verificationStatus: { not: 'rejected' },
  publicId: { startsWith: 'PYQ' },
}

export function istDateKey(now: Date = new Date()): string {
  return new Date(now.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10)
}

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

type SubjectKey = 'physics' | 'chemistry' | 'mathematics'
type Difficulty = 'easy' | 'medium' | 'hard'

const SUBJECTS: SubjectKey[] = ['physics', 'chemistry', 'mathematics']
const DIFFICULTY_PATTERN: Difficulty[] = [
  'easy', 'medium', 'hard', 'medium', 'easy',
  'medium', 'hard', 'easy', 'medium', 'hard',
]

/** The 10 (subject, difficulty) slots for a date, in display order. */
export function dailySlots(dateKey: string): { subject: SubjectKey; difficulty: Difficulty }[] {
  const dayNumber = Math.floor(Date.parse(`${dateKey}T00:00:00Z`) / 86400000)
  const extra = SUBJECTS[((dayNumber % 3) + 3) % 3]
  const subjects: SubjectKey[] = [
    'physics', 'chemistry', 'mathematics',
    'physics', 'chemistry', 'mathematics',
    'physics', 'chemistry', 'mathematics',
    extra,
  ]
  return subjects.map((subject, i) => ({ subject, difficulty: DIFFICULTY_PATTERN[i] }))
}

export interface DailyPoolRow {
  id: string
  publicId: string
  subject: string
  difficulty: string
}

/**
 * Pure daily selection: same dateKey + same canonical pool (in ANY input
 * order) always yields the same ordered ids. Non-canonical rows are
 * dropped here as well as in SQL, so no caller can widen the pool.
 */
export function selectDailyIdsFromPool(dateKey: string, pool: DailyPoolRow[]): string[] {
  const bySlotPool = new Map<string, DailyPoolRow[]>()
  for (const row of pool) {
    if (!isCanonicalPyqId(row.publicId)) continue
    const key = `${row.subject}:${row.difficulty}`
    const list = bySlotPool.get(key)
    if (list) list.push(row)
    else bySlotPool.set(key, [row])
  }
  for (const list of bySlotPool.values()) {
    list.sort((a, b) => (a.publicId < b.publicId ? -1 : a.publicId > b.publicId ? 1 : 0))
  }
  const chosen = new Set<string>()
  const ids: string[] = []
  dailySlots(dateKey).forEach(({ subject, difficulty }, slot) => {
    const list = bySlotPool.get(`${subject}:${difficulty}`) ?? []
    if (list.length === 0) return
    let idx = fnv1a(`jee-nexus-daily10:${dateKey}:${slot}:${subject}:${difficulty}`) % list.length
    for (let probe = 0; probe < list.length; probe++) {
      const row = list[idx]
      if (!chosen.has(row.id)) {
        chosen.add(row.id)
        ids.push(row.id)
        break
      }
      idx = (idx + 1) % list.length
    }
  })
  return ids
}

/**
 * Resolve per-slot probe candidates (hashed pick first, then +1 probes)
 * into the day's set, skipping duplicates across slots. Returns null when
 * a slot's candidate window is exhausted. Pure — same input, same output.
 */
export function resolveDailyCandidates(candidatesBySlot: string[][]): string[] | null {
  const chosen = new Set<string>()
  const ids: string[] = []
  for (let slot = 0; slot < DAILY_QUESTION_COUNT; slot++) {
    const pick = (candidatesBySlot[slot] ?? []).find((id) => !chosen.has(id))
    if (!pick) return null
    chosen.add(pick)
    ids.push(pick)
  }
  return ids
}

const setCache = new Map<string, { ids: string[]; at: number }>()
const SET_CACHE_TTL_MS = 6 * 3600 * 1000
const SET_CACHE_MAX = 64

/** Fallback selection over the slim canonical pool, used only if the
 *  batched query below cannot resolve a slot (probe window exhausted) or
 *  the manifest can no longer be range-encoded for SQL. Selection itself
 *  is selectDailyIdsFromPool, so the fallback picks the identical set. */
async function getDailyQuestionSetLegacy(dateKey: string): Promise<string[]> {
  const rows = await dbClient().question.findMany({
    where: ELIGIBLE_WHERE,
    select: { id: true, publicId: true, difficulty: true, subject: { select: { key: true } } },
  })
  return selectDailyIdsFromPool(
    dateKey,
    rows.map((r) => ({
      id: r.id,
      publicId: r.publicId,
      subject: r.subject.key,
      difficulty: String(r.difficulty),
    }))
  )
}

/**
 * Shared sets for several IST days (archive/streak), oldest first as given.
 *
 * ONE query for every day+slot instead of ~12 sequential queries per day
 * (that was 84 sequential round trips for the 7-day archive and measured
 * 22-28s live). The window-function form computes each canonical pool's
 * publicId-ordered positions once and returns, per slot, the hashed pick
 * plus the next few probe candidates — the same selection
 * selectDailyIdsFromPool makes in JS.
 */
export async function getDailyQuestionSets(dateKeys: string[]): Promise<string[][]> {
  const results = new Map<string, string[]>()
  const missing: string[] = []
  for (const k of dateKeys) {
    const hit = setCache.get(k)
    if (hit && Date.now() - hit.at < SET_CACHE_TTL_MS) results.set(k, hit.ids)
    else if (!missing.includes(k)) missing.push(k)
  }

  if (missing.length > 0) {
    const spec = canonicalPyqRangeSpec()
    const resolvedByDate = new Map<string, string[]>()
    if (spec) {
      const PROBE_WINDOW = 4
      const tuples: string[] = []
      const params: unknown[] = []
      for (const dateKey of missing) {
        dailySlots(dateKey).forEach(({ subject, difficulty }, slot) => {
          const b = params.length
          tuples.push(`($${b + 1}::text, $${b + 2}::int, $${b + 3}::text, $${b + 4}::text, $${b + 5}::bigint)`)
          params.push(
            dateKey, slot, subject, difficulty,
            fnv1a(`jee-nexus-daily10:${dateKey}:${slot}:${subject}:${difficulty}`)
          )
        })
      }
      // Canonical membership DB-side via the compact range spec (exact
      // manifest check, same join as library search): alternate-numbering
      // duplicates fall outside the ranges, hash-suffixed imports fail the
      // length/shape checks. The spec rides as the LAST parameter.
      const specParam = params.length + 1
      type Row = { date_key: string; slot: number; id: string; public_id: string; probe: number }
      const rows = await dbClient().$queryRawUnsafe<Row[]>(
        `with slots(date_key, slot, subject_key, difficulty, hash) as (values ${tuples.join(', ')}),
         canon as (
           select split_part(grp, ':', 1) as prefix,
                  split_part(rng, '-', 1)::int as lo,
                  coalesce(nullif(split_part(rng, '-', 2), ''), split_part(rng, '-', 1))::int as hi
             from unnest(string_to_array($${specParam}, ';')) as g(grp)
             cross join lateral unnest(string_to_array(split_part(grp, ':', 2), ',')) as r(rng)
         ),
         pool as (
           select q.id, q.public_id, s.key as subject_key, q.difficulty::text as difficulty,
                  row_number() over (partition by s.key, q.difficulty order by q.public_id) - 1 as rn,
                  count(*) over (partition by s.key, q.difficulty) as total
             from questions q
             join subjects s on s.id = q.subject_id
             join canon c
               on c.prefix = left(q.public_id, 14)
              and length(q.public_id) = 17
              and substring(q.public_id from '-([0-9][0-9])$')::int between c.lo and c.hi
            where q.verification_status <> 'rejected'
         )
         select sl.date_key, sl.slot, p.id, p.public_id,
                ((p.rn - (sl.hash % p.total) + p.total) % p.total)::int as probe
           from slots sl
           join pool p on p.subject_key = sl.subject_key and p.difficulty = sl.difficulty
          where ((p.rn - (sl.hash % p.total) + p.total) % p.total) < ${PROBE_WINDOW}
          order by sl.date_key, sl.slot, probe`,
        ...params,
        spec
      )
      const candidates = new Map<string, string[][]>()
      for (const r of rows) {
        // Belt and braces: a non-canonical row can never be picked even
        // if the SQL join above is ever loosened.
        if (!isCanonicalPyqId(r.public_id)) continue
        if (!candidates.has(r.date_key)) {
          candidates.set(r.date_key, Array.from({ length: DAILY_QUESTION_COUNT }, () => []))
        }
        candidates.get(r.date_key)![r.slot]?.push(r.id)
      }
      for (const dateKey of missing) {
        const ids = resolveDailyCandidates(candidates.get(dateKey) ?? [])
        if (ids) resolvedByDate.set(dateKey, ids)
      }
    }
    for (const dateKey of missing) {
      // Probe window exhausted, empty pool, or un-encodable manifest:
      // exact JS selection over the canonical pool (identical picks).
      const finalIds = resolvedByDate.get(dateKey) ?? (await getDailyQuestionSetLegacy(dateKey))
      if (setCache.size >= SET_CACHE_MAX) setCache.clear()
      setCache.set(dateKey, { ids: finalIds, at: Date.now() })
      results.set(dateKey, finalIds)
    }
  }
  return dateKeys.map((k) => results.get(k) ?? [])
}

/** Ordered question ids for one IST day's shared set of 10. */
export async function getDailyQuestionSet(dateKey: string = istDateKey()): Promise<string[]> {
  return (await getDailyQuestionSets([dateKey]))[0] ?? []
}

export function isValidDateKey(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const t = Date.parse(`${s}T00:00:00Z`)
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s
}

export function recentIstDateKeys(days: number, now: Date = new Date()): string[] {
  const todayMs = Date.parse(`${istDateKey(now)}T00:00:00Z`)
  return Array.from({ length: days }, (_, i) =>
    new Date(todayMs - (days - 1 - i) * 24 * 3600 * 1000).toISOString().slice(0, 10)
  )
}

export const POINTS_PER_CORRECT = 12
export const POINTS_PER_INCORRECT = 3
export function pointsForResult(isCorrect: boolean | null): number {
  return isCorrect === true ? POINTS_PER_CORRECT : isCorrect === false ? POINTS_PER_INCORRECT : 0
}
