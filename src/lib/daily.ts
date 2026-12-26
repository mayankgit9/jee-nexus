import { Prisma } from '@prisma/client'
import { dbClient } from '@/lib/db'

/**
 * 10 Questions of the Day.
 *
 * The set is DETERMINISTIC per IST date and identical for every guest and
 * signed-in user: an FNV-1a hash of the date + slot selects from
 * subject/difficulty pools ordered by id. There is deliberately no
 * per-user personalization. Subjects are balanced 4/3/3 (the subject with
 * four rotates daily) and difficulty is balanced 3 easy / 4 medium / 3 hard.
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

const setCache = new Map<string, { ids: string[]; at: number }>()
const SET_CACHE_TTL_MS = 6 * 3600 * 1000
const SET_CACHE_MAX = 64

/** Legacy per-slot selection, kept only as a fallback if the batched
 *  query below cannot resolve a slot (probe window exhausted). */
async function getDailyQuestionSetLegacy(dateKey: string): Promise<string[]> {
  const prisma = dbClient()
  const slots = dailySlots(dateKey)
  const subjects = await prisma.subject.findMany({
    where: { key: { in: SUBJECTS } },
    select: { id: true, key: true },
  })
  const subjectIdByKey = new Map(subjects.map((s) => [s.key, s.id]))
  const grouped = await prisma.question.groupBy({
    by: ['subjectId', 'difficulty'],
    where: ELIGIBLE_WHERE,
    _count: { _all: true },
  })
  const poolSize = new Map<string, number>()
  for (const g of grouped) poolSize.set(`${g.subjectId}:${g.difficulty}`, g._count._all)
  const chosen = new Set<string>()
  const ids: string[] = []
  for (let slot = 0; slot < slots.length; slot++) {
    const { subject, difficulty } = slots[slot]
    const subjectId = subjectIdByKey.get(subject)
    if (!subjectId) continue
    const total = poolSize.get(`${subjectId}:${difficulty}`) ?? 0
    if (total === 0) continue
    let idx = fnv1a(`jee-nexus-daily10:${dateKey}:${slot}:${subject}:${difficulty}`) % total
    for (let probe = 0; probe < total; probe++) {
      const rows = await prisma.question.findMany({
        where: { ...ELIGIBLE_WHERE, subjectId, difficulty },
        select: { id: true },
        orderBy: { id: 'asc' },
        skip: idx,
        take: 1,
      })
      const id = rows[0]?.id
      if (!id) break
      if (!chosen.has(id)) { chosen.add(id); ids.push(id); break }
      idx = (idx + 1) % total
    }
  }
  return ids
}

/**
 * Shared sets for several IST days (archive/streak), oldest first as given.
 *
 * ONE query for every day+slot instead of ~12 sequential queries per day
 * (subject lookup + groupBy over the whole bank + 10 offset scans, each
 * re-scanning/sorting a subject/difficulty pool with no supporting index).
 * That was 84 sequential round trips for the 7-day archive and measured
 * 22-28s live. The window-function form computes each pool's ordered
 * positions once and returns, per slot, the hashed pick plus the next few
 * probe candidates, so the deterministic selection (same hash, same
 * id-ordered pool, same +1 duplicate probe) is byte-identical.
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
    type Row = { date_key: string; slot: number; id: string; probe: number }
    const rows = await dbClient().$queryRawUnsafe<Row[]>(
      `with slots(date_key, slot, subject_key, difficulty, hash) as (values ${tuples.join(', ')}),
       pool as (
         select q.id, s.key as subject_key, q.difficulty::text as difficulty,
                row_number() over (partition by s.key, q.difficulty order by q.id) - 1 as rn,
                count(*) over (partition by s.key, q.difficulty) as total
           from questions q
           join subjects s on s.id = q.subject_id
          where q.verification_status <> 'rejected'
            and q.public_id like 'PYQ%'
       )
       select sl.date_key, sl.slot, p.id,
              ((p.rn - (sl.hash % p.total) + p.total) % p.total)::int as probe
         from slots sl
         join pool p on p.subject_key = sl.subject_key and p.difficulty = sl.difficulty
        where ((p.rn - (sl.hash % p.total) + p.total) % p.total) < ${PROBE_WINDOW}
        order by sl.date_key, sl.slot, probe`,
      ...params
    )
    const candidates = new Map<string, Map<number, string[]>>()
    for (const r of rows) {
      if (!candidates.has(r.date_key)) candidates.set(r.date_key, new Map())
      const bySlot = candidates.get(r.date_key)!
      if (!bySlot.has(r.slot)) bySlot.set(r.slot, [])
      bySlot.get(r.slot)!.push(r.id)
    }
    for (const dateKey of missing) {
      const bySlot = candidates.get(dateKey)
      const chosen = new Set<string>()
      const ids: string[] = []
      let resolved = true
      for (let slot = 0; slot < DAILY_QUESTION_COUNT; slot++) {
        const pick = (bySlot?.get(slot) ?? []).find((id) => !chosen.has(id))
        if (!pick) { resolved = false; break }
        chosen.add(pick)
        ids.push(pick)
      }
      // Probe window exhausted (or a pool is empty): exact legacy path.
      const finalIds = resolved ? ids : await getDailyQuestionSetLegacy(dateKey)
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
