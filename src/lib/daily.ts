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

/** Ordered question ids for one IST day's shared set of 10. */
export async function getDailyQuestionSet(dateKey: string = istDateKey()): Promise<string[]> {
  const hit = setCache.get(dateKey)
  if (hit && Date.now() - hit.at < SET_CACHE_TTL_MS) return hit.ids

  const prisma = dbClient()
  const slots = dailySlots(dateKey)

  const subjects = await prisma.subject.findMany({
    where: { key: { in: SUBJECTS } },
    select: { id: true, key: true },
  })
  const subjectIdByKey = new Map(subjects.map((s) => [s.key, s.id]))

  // One groupBy for all nine subject/difficulty pool sizes.
  const grouped = await prisma.question.groupBy({
    by: ['subjectId', 'difficulty'],
    where: ELIGIBLE_WHERE,
    _count: { _all: true },
  })
  const poolSize = new Map<string, number>()
  for (const g of grouped) poolSize.set(`${g.subjectId}:${g.difficulty}`, g._count._all)

  const chosen = new Set<string>()
  const ids: string[] = []
  // Sequential so the duplicate-probe below is deterministic; pools are
  // disjoint by difficulty, so duplicates can only occur when two slots
  // share subject+difficulty and hash to the same offset.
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
      if (!chosen.has(id)) {
        chosen.add(id)
        ids.push(id)
        break
      }
      idx = (idx + 1) % total
    }
  }

  if (setCache.size >= SET_CACHE_MAX) setCache.clear()
  setCache.set(dateKey, { ids, at: Date.now() })
  return ids
}

/** Shared sets for several IST days (archive), oldest first as given. */
export async function getDailyQuestionSets(dateKeys: string[]): Promise<string[][]> {
  const out: string[][] = []
  for (const k of dateKeys) out.push(await getDailyQuestionSet(k))
  return out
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
