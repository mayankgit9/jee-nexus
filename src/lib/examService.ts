// JEE NEXUS — exam generation service
// Generates exams from the question bank per pattern + filters; deterministic by seed.
// Custom Test Builder (Part F, 0019): rich mixed-subject/chapter/topic/year/shift/
// difficulty/type/attempt-state filters. Questions are drawn ONLY from the verified
// bank — never fabricated — and never duplicated within one exam.
import { db, dbClient } from '@/lib/db'
import { canonicalPyqIdsFiltered } from '@/lib/canonicalPyq'
import { JEE_MAIN_2025_PATTERN, JEE_MAIN_PRE2025_PATTERN, gradeAttempt, type ExtendedExamPatternConfig } from '@/lib/exam'
import type { ExamPatternConfig, SubjectKey } from '@/lib/types'
import { createHash, randomBytes, timingSafeEqual } from 'crypto'
import type { Prisma } from '@prisma/client'
import { isOutOfSyllabusQuestion } from '@/lib/syllabus'

function mulberry32(seed: number) {
  return function () {
    let t = (seed += 0x6d2b79f5)
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// Per-isolate singleton: patterns are immutable bootstrap rows, so the two
// upserts only need to run once per isolate, not on every exam-list load
// (was two DB writes before every read, guest included). Reset on failure
// so a transient DB error doesn't wedge the isolate.
let patternsReady: Promise<void> | null = null

export function ensureDefaultPatterns(): Promise<void> {
  if (!patternsReady) {
    patternsReady = ensureDefaultPatternsOnce().catch((err) => {
      patternsReady = null
      throw err
    })
  }
  return patternsReady
}

async function ensureDefaultPatternsOnce(): Promise<void> {
  // Idempotent bootstrap. A plain findFirst→create pair is NOT safe here:
  // with Hyperdrive's (now disabled) query cache, a stale cached SELECT made
  // every post-create request re-attempt the INSERT and die on P2002 for the
  // cache TTL window; concurrent requests race the same way regardless.
  // upsert() makes both failure modes harmless.
  await db.examPattern.upsert({
    where: { key: 'jee-main-2025' },
    update: {},
    create: {
      key: 'jee-main-2025',
      name: 'JEE Main 2025 pattern',
      description: '75 questions · 180 minutes · +4/-1 MCQ & numerical · partial marking for multiple-correct',
      durationMinutes: 180,
      config: JEE_MAIN_2025_PATTERN as unknown as Prisma.InputJsonValue,
    },
  })
  // 2021–2024 papers: 90 printed, attempt any 5 of 10 numericals per
  // subject, max 300. Existing paper exams created under the 2025 pattern
  // still grade correctly — gradeAttempt derives the rule from exam year.
  await db.examPattern.upsert({
    where: { key: 'jee-main-pre2025' },
    update: {},
    create: {
      key: 'jee-main-pre2025',
      name: 'JEE Main 2021–2024 pattern',
      description: '90 printed · 180 minutes · attempt any 5 of 10 numericals per subject · max 300 · +4/-1',
      durationMinutes: 180,
      config: JEE_MAIN_PRE2025_PATTERN as unknown as Prisma.InputJsonValue,
    },
  })
}

/** One exact original paper (date + shift), e.g. 8 Apr 2026 Evening. */
export interface PaperFilter { year: number; date: string; shift: string }

/** Per-subject overrides: e.g. Physics only from one exact paper / hard only,
 *  while Chemistry/Maths keep the global filters. Intersected with globals. */
export interface SubjectBuilderFilters {
  chapterKeys?: string[]
  topics?: string[]
  difficulties?: string[]
  types?: string[]
  years?: number[]
  shift?: string
  papers?: PaperFilter[]
}

/** Custom Test Builder filters (0019). All optional; combined with AND. */
export interface BuilderFilters {
  subjectKeys?: SubjectKey[]
  chapterKeys?: string[]
  topics?: string[]
  difficulties?: string[]
  types?: string[]
  year?: number
  /** Explicit year list (custom year chips) — intersected with yearRanges. */
  years?: number[]
  /** Inclusive year ranges, e.g. [{ from: 2024, to: 2026 }] for "last 3 years". */
  yearRanges?: { from: number; to: number }[]
  /** Exclude questions from dropped JEE Main chapters/topics (see lib/syllabus). */
  excludeOutOfSyllabus?: boolean
  shift?: string
  /** Exact original papers (date+shift) for every selected subject. */
  papers?: PaperFilter[]
  /** Subject-specific filters, intersected with the global ones above. */
  subjectFilters?: Partial<Record<SubjectKey, SubjectBuilderFilters>>
  /** 'unattempted' / 'incorrect' / 'bookmarked' need a user id (server-side only) */
  attemptState?: 'all' | 'unattempted' | 'incorrect' | 'bookmarked'
}

export interface GenerateExamInput {
  title: string
  kind: 'full_length' | 'subject' | 'chapter' | 'custom'
  patternKey?: string
  subjectKey?: SubjectKey
  chapterKey?: string
  year?: number
  durationMinutes?: number
  questionsPerSubject?: number
  /** Uniform questions per selected subject (wizard stepper); wins over questionsPerSubject/totalQuestions. */
  perSubjectCount?: number
  seed?: number
  /** Custom Test Builder (0019) */
  filters?: BuilderFilters
  /** Total question target — divided across the selected subjects */
  totalQuestions?: number
  /** Explicit per-subject question counts, e.g. { physics: 10, chemistry: 20 } */
  subjectCounts?: Partial<Record<SubjectKey, number>>
  userId?: string
  /**
   * 'nta' = NTA composition per subject (20 MCQ + 5 numerical at 25/subject,
   * scaled proportionally for other counts) with a difficulty mix and
   * chapter spread. Implied for kind 'full_length'.
   */
  composition?: 'nta' | 'any'
  /** Extra fields merged into Exam.config (e.g. guest-mock token hash). */
  extraConfig?: Record<string, unknown>
  publish?: boolean
}

/** Difficulty mix target for generated mocks (share of each type bucket). */
export const NTA_DIFFICULTY_MIX: Record<string, number> = { easy: 0.3, medium: 0.5, hard: 0.2 }

interface PoolQuestion {
  id: string
  type: string
  difficulty: string
  chapterId: string
}

/**
 * Pick `want` questions from a bucket honouring (in priority order):
 * chapter spread (fewest already-picked from a chapter first), difficulty
 * mix target, then seeded randomness. Best-effort: if the bucket cannot
 * meet the mix, it fills with whatever exists — never fabricates.
 */
function pickWithSpread(
  bucket: PoolQuestion[],
  want: number,
  rand: () => number,
  chapterCounts: Map<string, number>
): PoolQuestion[] {
  if (want <= 0 || bucket.length === 0) return []
  const difficultyTarget = new Map<string, number>()
  let assigned = 0
  for (const [d, share] of Object.entries(NTA_DIFFICULTY_MIX)) {
    const n = Math.round(want * share)
    difficultyTarget.set(d, n)
    assigned += n
  }
  // rounding drift goes to medium (the largest bucket)
  difficultyTarget.set('medium', (difficultyTarget.get('medium') ?? 0) + (want - assigned))

  const difficultyPicked = new Map<string, number>()
  const remaining = bucket.map((q) => ({ q, r: rand() }))
  const picked: PoolQuestion[] = []
  // Linear scan for the same lexicographic minimum the old code found by
  // re-sorting the WHOLE remaining bucket on every pick (want × N log N
  // comparator calls, each doing 4 Map lookups — the compose hot spot on a
  // ~4k-row bucket). Strict comparisons keep the first of exact ties, which
  // is what the stable sort + shift() picked, so selections are identical
  // for a given seed/pool order (verified against the old algorithm).
  while (picked.length < want && remaining.length > 0) {
    let best = 0
    for (let i = 1; i < remaining.length; i++) {
      const a = remaining[i]
      const b = remaining[best]
      const ca = chapterCounts.get(a.q.chapterId) ?? 0
      const cb = chapterCounts.get(b.q.chapterId) ?? 0
      if (ca !== cb) {
        if (ca < cb) best = i
        continue
      }
      const needA = (difficultyTarget.get(a.q.difficulty) ?? 0) - (difficultyPicked.get(a.q.difficulty) ?? 0)
      const needB = (difficultyTarget.get(b.q.difficulty) ?? 0) - (difficultyPicked.get(b.q.difficulty) ?? 0)
      if (needA !== needB) {
        if (needA > needB) best = i
        continue
      }
      if (a.r < b.r) best = i
    }
    const { q } = remaining.splice(best, 1)[0]
    picked.push(q)
    chapterCounts.set(q.chapterId, (chapterCounts.get(q.chapterId) ?? 0) + 1)
    difficultyPicked.set(q.difficulty, (difficultyPicked.get(q.difficulty) ?? 0) + 1)
  }
  return picked
}

/**
 * NTA-composition selection for one subject: MCQ bucket first (single-correct
 * preferred, multi-correct only as backfill), then numerical — paper order.
 * Returns chosen ids plus honest shortfall notes.
 */
function selectNtaComposition(
  pool: PoolQuestion[],
  want: number,
  rand: () => number,
  subjectKey: string,
  warnings: string[]
): string[] {
  const numericalTarget = Math.max(0, Math.round(want / 5)) // 5 of 25
  const mcqTarget = want - numericalTarget
  const chapterCounts = new Map<string, number>()

  const singles = pool.filter((q) => q.type === 'mcq_single')
  const multis = pool.filter((q) => q.type === 'mcq_multi')
  const numericals = pool.filter((q) => q.type === 'numerical')

  let mcqs = pickWithSpread(singles, mcqTarget, rand, chapterCounts)
  if (mcqs.length < mcqTarget) {
    const backfill = pickWithSpread(multis, mcqTarget - mcqs.length, rand, chapterCounts)
    if (backfill.length) {
      warnings.push(`${subjectKey}: only ${mcqs.length} single-correct MCQs available — backfilled with ${backfill.length} multiple-correct.`)
    }
    mcqs = [...mcqs, ...backfill]
  }
  let nums = pickWithSpread(numericals, numericalTarget, rand, chapterCounts)
  if (nums.length < numericalTarget) {
    warnings.push(`${subjectKey}: only ${nums.length} numerical questions available (NTA composition wants ${numericalTarget}) — backfilled with MCQ.`)
    const used = new Set([...mcqs, ...nums].map((q) => q.id))
    const extra = pickWithSpread(
      pool.filter((q) => !used.has(q.id)),
      want - mcqs.length - nums.length,
      rand,
      chapterCounts
    )
    nums = [...nums, ...extra]
  }
  if (mcqs.length < mcqTarget) {
    const used = new Set([...mcqs, ...nums].map((q) => q.id))
    const extra = pickWithSpread(
      pool.filter((q) => !used.has(q.id)),
      want - mcqs.length - nums.length,
      rand,
      chapterCounts
    )
    mcqs = [...mcqs, ...extra]
  }
  return [...mcqs, ...nums].map((q) => q.id)
}

const VALID_SUBJECTS: SubjectKey[] = ['physics', 'chemistry', 'mathematics']
const VALID_DIFFICULTIES: string[] = ['easy', 'medium', 'hard']
const VALID_TYPES: string[] = ['mcq_single', 'mcq_multi', 'numerical']

function intersectList<T>(a: T[] | undefined, b: T[] | undefined): T[] | undefined {
  if (!a?.length) return b?.length ? b : undefined
  if (!b?.length) return a
  const set = new Set(b)
  return a.filter((x) => set.has(x))
}

function paperKey(p: PaperFilter): string {
  return `${p.date}::${p.shift}`
}

/** Canonical publicId prefix for an exact paper: PYQ26-0408-E- (date+shift
 *  are encoded in the id, so this never depends on sourceDate formatting). */
function paperPrefix(p: PaperFilter): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(p.date ?? '')
  if (!m || Number(m[1]) !== p.year) return null
  const shift = p.shift === 'Morning' ? 'M' : p.shift === 'Evening' ? 'E' : null
  if (!shift) return null
  return `PYQ${String(p.year).slice(2)}-${m[2]}${m[3]}-${shift}-`
}

/** Pool where-clause for a subject under the builder filters. */
function poolWhere(subjectKey: SubjectKey, f: BuilderFilters | undefined, legacy: { chapterKey?: string; year?: number }): Prisma.QuestionWhereInput {
  const where: Prisma.QuestionWhereInput = {
    subject: { key: subjectKey },
    verificationStatus: { not: 'rejected' },
    // canonical pool only — duplicates inflated pool estimates vs counts
    publicId: { in: canonicalPyqIdsFiltered(legacy.year ? [legacy.year] : undefined, subjectKey) },
  }
  if (legacy.chapterKey) where.chapter = { key: legacy.chapterKey }
  if (legacy.year) where.sourceYear = legacy.year
  if (f) {
    const sf = f.subjectFilters?.[subjectKey]
    const chapterKeys = intersectList(f.chapterKeys, sf?.chapterKeys)
    if (chapterKeys?.length || (f.chapterKeys?.length && sf?.chapterKeys?.length)) {
      where.chapter = legacy.chapterKey
        ? { key: legacy.chapterKey }
        : { key: { in: chapterKeys ?? [] } }
    }
    const topics = intersectList(f.topics, sf?.topics)
    if (topics?.length || (f.topics?.length && sf?.topics?.length)) where.subtopic = { in: topics ?? [] }
    const difficulties = intersectList(f.difficulties, sf?.difficulties)
    if (difficulties?.length || (f.difficulties?.length && sf?.difficulties?.length)) {
      const ds = (difficulties ?? []).filter((d) => VALID_DIFFICULTIES.includes(d))
      where.difficulty = { in: ds as ('easy' | 'medium' | 'hard')[] }
    }
    const types = intersectList(f.types, sf?.types)
    if (types?.length || (f.types?.length && sf?.types?.length)) {
      const ts = (types ?? []).filter((t) => VALID_TYPES.includes(t))
      where.type = { in: ts as ('mcq_single' | 'mcq_multi' | 'numerical')[] }
    }
    if (f.year) where.sourceYear = f.year
    const years = (intersectList(f.years, sf?.years) ?? [])
      .filter((y) => Number.isInteger(y) && y >= 2000 && y <= 2100)
    if (years.length || (f.years?.length && sf?.years?.length)) where.sourceYear = { in: years }
    const ranges = (f.yearRanges ?? [])
      .map((r) => ({ from: Math.min(r.from, r.to), to: Math.max(r.from, r.to) }))
      .filter((r) => Number.isInteger(r.from) && Number.isInteger(r.to) && r.from >= 2000 && r.to <= 2100)
    const and: Prisma.QuestionWhereInput[] = []
    if (ranges.length) {
      and.push({ OR: ranges.map((r) => ({ sourceYear: { gte: r.from, lte: r.to } })) })
    }
    // Shift: global and per-subject must agree, else honestly empty.
    const shift = sf?.shift && f.shift && sf.shift !== f.shift ? '__no_such_shift__' : (sf?.shift ?? f.shift)
    if (shift) where.sourceShift = shift
    // Exact papers: intersect global and per-subject paper lists by
    // date+shift, then match the canonical publicId prefix.
    let papers: PaperFilter[] | undefined
    if (f.papers?.length && sf?.papers?.length) {
      const keys = new Set(sf.papers.map(paperKey))
      papers = f.papers.filter((p) => keys.has(paperKey(p)))
    } else {
      papers = f.papers?.length ? f.papers : sf?.papers
    }
    if (papers) {
      const prefixes = papers.map(paperPrefix).filter((x): x is string => !!x)
      and.push(prefixes.length
        ? { OR: prefixes.map((prefix) => ({ publicId: { startsWith: prefix } })) }
        : { publicId: { in: [] } })
    }
    if (and.length) where.AND = and
  }
  return where
}

/** Generates an Exam from the live question bank (never fabricates questions). */
export async function generateExam(input: GenerateExamInput): Promise<{ examId: string; warnings: string[] }> {
  const warnings: string[] = []
  // One query for the requested pattern + fallback (was two sequential
  // lookups whenever a non-default key missed).
  const patternKey = input.patternKey ?? 'jee-main-2025'
  const patterns = await db.examPattern.findMany({
    where: { key: { in: [...new Set([patternKey, 'jee-main-2025'])] } },
  })
  const pattern =
    patterns.find((p) => p.key === patternKey) ?? patterns.find((p) => p.key === 'jee-main-2025')
  if (!pattern) throw new Error('Exam pattern missing')

  const config = pattern.config as unknown as ExamPatternConfig
  const seed = input.seed ?? Date.now()
  const rand = mulberry32(seed)

  // ---- section subjects ----
  const builderSubjects = input.filters?.subjectKeys?.filter((s) => VALID_SUBJECTS.includes(s)) ?? []
  const sectionKeys: SubjectKey[] = builderSubjects.length
    ? builderSubjects
    : input.subjectKey
      ? [input.subjectKey]
      : config.sections.map((s) => s.key as SubjectKey)

  // ---- per-subject question counts ----
  let perSubject = input.perSubjectCount ?? input.questionsPerSubject ?? config.sections[0]?.questionCount ?? 25
  if (input.totalQuestions && input.perSubjectCount == null) {
    const total = Math.min(Math.max(input.totalQuestions, 1), 90)
    perSubject = Math.max(1, Math.ceil(total / sectionKeys.length))
  }
  const clampCount = (n: number) => Math.min(Math.max(Math.round(n), 1), 90)
  const countFor = (sk: SubjectKey): number => {
    const explicit = input.subjectCounts?.[sk]
    if (explicit != null) return clampCount(explicit)
    return clampCount(perSubject)
  }

  const durationMinutes =
    input.durationMinutes ?? (sectionKeys.length === 1 ? Math.round(pattern.durationMinutes / 3) : pattern.durationMinutes)

  const exam = await db.exam.create({
    data: {
      title: input.title,
      description: `Auto-generated from the verified question bank (seed ${seed}).`,
      kind: input.kind,
      patternId: pattern.id,
      subjectKey: input.subjectKey ?? (sectionKeys.length === 1 ? sectionKeys[0] : null),
      year: input.year ?? input.filters?.year ?? null,
      config: {
        ...input,
        seed,
        perSubject,
        subjectCounts: input.subjectCounts ?? null,
        durationMinutes,
        composition: input.composition ?? (input.kind === 'full_length' ? 'nta' : 'any'),
        ...(input.extraConfig ?? {}),
      } as unknown as Prisma.InputJsonValue,
      createdById: input.userId ?? null,
      // Publish only AFTER the question rows land (below). Creating it
      // published meant a mid-generation failure (empty pool, createMany
      // error, Worker CPU kill) left an orphan 0-question exam visible to
      // every guest in /api/exam/list — observed live 2026-12-25.
      isPublished: false,
    },
  })

  // ---- attempt-state exclusion lists (needs the server-side user id) ----
  const { excludeIds, includeIds, warnings: stateWarnings } = await resolveAttemptStateIds(
    input.userId,
    input.filters?.attemptState ?? 'all'
  )
  warnings.push(...stateWarnings)

  const examId = exam.id
  let order = 0
  const rows: { examId: string; questionId: string; order: number; section: string; sectionOrder: number }[] = []
  const usedIds = new Set<string>() // no duplicate questions within a test — ever

  for (let s = 0; s < sectionKeys.length; s++) {
    const sk = sectionKeys[s]
    let where = poolWhere(sk, input.filters, { chapterKey: input.chapterKey, year: input.year })
    if (excludeIds.length) {
      const existing = (where.id ?? {}) as { notIn?: string[] }
      where.id = { notIn: [...(existing.notIn ?? []), ...excludeIds] }
    }
    if (includeIds) {
      // restrict the pool to the user's own list (still filtered by subject
      // etc. — an honest intersection)
      const inSubject = includeIds
      where = { ...where, id: { in: inSubject } }
    }

    // Slim pool rows: subtopic/tags/chapter join are only read by the
    // out-of-syllabus filter, so only fetch them when it is on — otherwise
    // every compose drags a JSON tags blob + nested chapter object for
    // each of ~4.8k rows/subject through the Worker for nothing.
    const rawPool = input.filters?.excludeOutOfSyllabus
      ? await db.question.findMany({
          where,
          select: {
            id: true, type: true, difficulty: true, chapterId: true,
            subtopic: true, tags: true, chapter: { select: { key: true, name: true } },
          },
          take: 20_000,
        })
      : await db.question.findMany({
          where,
          select: { id: true, type: true, difficulty: true, chapterId: true },
          take: 20_000,
        })
    const pool: PoolQuestion[] = input.filters?.excludeOutOfSyllabus
      ? (rawPool as (PoolQuestion & { subtopic: string | null; tags: unknown; chapter: { key: string; name: string } })[])
          .filter((q) => !isOutOfSyllabusQuestion({
            chapterKey: q.chapter.key, chapterName: q.chapter.name, subtopic: q.subtopic, tags: q.tags,
          }))
      : rawPool
    if (input.filters?.excludeOutOfSyllabus && pool.length < rawPool.length) {
      warnings.push(`${sk}: excluded ${rawPool.length - pool.length} out-of-syllabus questions (best-effort chapter/subtopic/tag match).`)
    }
    // pool must cover the WHOLE matching bank: a small `take` without ORDER BY
    // returns rows in physical (insertion) order — with year-clustered imports
    // every mock would silently draw from the same oldest year.
    const want = countFor(sk)
    const useNta = input.composition === 'nta' || (input.composition !== 'any' && input.kind === 'full_length')
    let chosen: string[]
    if (useNta) {
      // NTA composition: 20 MCQ + 5 numerical per subject at full length
      // (scaled for other counts), difficulty mix, chapter spread.
      chosen = selectNtaComposition(pool, want, rand, sk, warnings)
    } else {
      const shuffled = pool.map((q) => ({ q, r: rand() })).sort((a, b) => a.r - b.r)
      chosen = shuffled.slice(0, want).map((x) => x.q.id)
    }
    if (chosen.length < want) {
      warnings.push(
        `${sk}: only ${chosen.length} questions available (wanted ${want}) — exam shortened honestly.`
      )
    }
    for (const qid of chosen) {
      if (usedIds.has(qid)) continue // duplicate guard across sections
      usedIds.add(qid)
      rows.push({ examId, questionId: qid, order: order++, section: sk, sectionOrder: s })
    }
  }

  const total = rows.length
  if (total === 0) {
    await db.exam.delete({ where: { id: examId } })
    throw new Error('No questions available for this exam configuration')
  }
  // Single multi-row INSERT: per-row create() calls blew past the Workers
  // subrequest cap (50/invocation) for full-length 75-question exams —
  // "Too many subrequests by single Worker invocation".
  await db.examQuestion.createMany({ data: rows })
  if (input.publish !== false) await db.exam.update({ where: { id: examId }, data: { isPublished: true } })
  return { examId, warnings }
}


/** Attempt-state id lists shared by generation and pool estimation. */
export async function resolveAttemptStateIds(
  userId: string | undefined,
  state: 'all' | 'unattempted' | 'incorrect' | 'bookmarked'
): Promise<{ excludeIds: string[]; includeIds: string[] | null; warnings: string[] }> {
  const warnings: string[] = []
  let excludeIds: string[] = []
  let includeIds: string[] | null = null
  if (state === 'all' || !userId) return { excludeIds, includeIds, warnings }
  if (state === 'unattempted' || state === 'incorrect') {
    // DISTINCT in SQL + both sources in parallel. The old shape fetched up
    // to 5k/8k raw rows (duplicates included — a retaken mock repeats every
    // question) sequentially, then deduped in JS; the caps could also cut
    // the list before dedupe, silently re-serving attempted questions.
    // Caps now bound DISTINCT ids, same worst-case list size as before.
    const wrongOnly = state === 'incorrect'
    const client = dbClient()
    const [practice, viaExam] = await Promise.all([
      client.$queryRawUnsafe(
        `select distinct question_id as "questionId" from attempts
          where user_id = $1 ${wrongOnly ? 'and is_correct = false' : ''} limit 5000`,
        userId
      ) as Promise<{ questionId: string }[]>,
      client.$queryRawUnsafe(
        `select distinct eq.question_id as "questionId"
           from exam_attempt_answers a
           join exam_attempts ea on ea.id = a.exam_attempt_id
           join exam_questions eq on eq.id = a.exam_question_id
          where ea.user_id = $1 ${wrongOnly ? 'and a.is_correct = false' : ''} limit 8000`,
        userId
      ) as Promise<{ questionId: string }[]>,
    ])
    const ids = [...new Set([...practice.map((a) => a.questionId), ...viaExam.map((v) => v.questionId)])]
    if (wrongOnly) includeIds = ids
    else excludeIds = ids
  }
  if (state === 'incorrect') {
    if (!includeIds?.length) warnings.push('No incorrect questions found for this account yet — test would be empty.')
  } else if (state === 'bookmarked') {
    const marks = await db.bookmark.findMany({
      where: { userId },
      select: { questionId: true },
      take: 5000,
    })
    includeIds = marks.map((m) => m.questionId)
    if (includeIds.length === 0) warnings.push('No bookmarked questions yet — bookmark some questions first.')
  }
  return { excludeIds, includeIds, warnings }
}

export interface PoolEstimate {
  /** Matching questions available per subject (after every filter). */
  poolBySubject: Partial<Record<SubjectKey, number>>
  poolTotal: number
  /** Questions the generated test would actually carry (pool-capped). */
  requestedBySubject: Partial<Record<SubjectKey, number>>
  requestedTotal: number
  warnings: string[]
}

/**
 * Dry-run pool estimate for the custom-test wizard preview: counts the
 * matching bank per subject without creating an exam. Uses the exact same
 * where-clause, attempt-state lists and out-of-syllabus filter as
 * generateExam, so the preview cannot promise questions generation lacks.
 */
export async function estimateExamPool(input: {
  filters?: BuilderFilters
  perSubjectCount?: number
  subjectCounts?: Partial<Record<SubjectKey, number>>
  totalQuestions?: number
  userId?: string
}): Promise<PoolEstimate> {
  const warnings: string[] = []
  const builderSubjects = input.filters?.subjectKeys?.filter((s) => VALID_SUBJECTS.includes(s)) ?? []
  const sectionKeys: SubjectKey[] = builderSubjects.length ? builderSubjects : [...VALID_SUBJECTS]
  const clampCount = (n: number) => Math.min(Math.max(Math.round(n), 1), 90)
  let perSubject = input.perSubjectCount ?? 25
  if (input.totalQuestions && input.perSubjectCount == null) {
    perSubject = Math.max(1, Math.ceil(Math.min(Math.max(input.totalQuestions, 1), 90) / sectionKeys.length))
  }
  const { excludeIds, includeIds, warnings: stateWarnings } = await resolveAttemptStateIds(
    input.userId,
    input.filters?.attemptState ?? 'all'
  )
  warnings.push(...stateWarnings)

  const poolBySubject: Partial<Record<SubjectKey, number>> = {}
  const requestedBySubject: Partial<Record<SubjectKey, number>> = {}
  // Subject counts are independent — fetch in parallel (wizard preview is
  // debounced but still fires per filter change), assemble in section
  // order so warnings/payload are unchanged.
  const counts = await Promise.all(sectionKeys.map(async (sk) => {
    let where = poolWhere(sk, input.filters, {})
    if (excludeIds.length) where.id = { notIn: excludeIds }
    if (includeIds) where = { ...where, id: { in: includeIds } }
    if (input.filters?.excludeOutOfSyllabus) {
      const rows = await db.question.findMany({
        where,
        select: { subtopic: true, tags: true, chapter: { select: { key: true, name: true } } },
        take: 20_000,
      })
      return rows.filter((q) => !isOutOfSyllabusQuestion({
        chapterKey: q.chapter.key, chapterName: q.chapter.name, subtopic: q.subtopic, tags: q.tags,
      })).length
    }
    return db.question.count({ where })
  }))
  for (let i = 0; i < sectionKeys.length; i++) {
    const sk = sectionKeys[i]
    const count = counts[i]
    poolBySubject[sk] = count
    const want = clampCount(input.subjectCounts?.[sk] ?? perSubject)
    requestedBySubject[sk] = Math.min(want, count)
    if (count < want) {
      warnings.push(`${sk}: only ${count} questions match (wanted ${want}) — the test will be shortened.`)
    }
  }
  return {
    poolBySubject,
    poolTotal: Object.values(poolBySubject).reduce((a, b) => a + (b ?? 0), 0),
    requestedBySubject,
    requestedTotal: Object.values(requestedBySubject).reduce((a, b) => a + (b ?? 0), 0),
    warnings,
  }
}

/** Compute a stable key so "default" exams aren't regenerated on every request */
export function stableExamKey(input: GenerateExamInput): string {
  return createHash('sha1').update(JSON.stringify(input)).digest('hex').slice(0, 12)
}

// ---------- Pause / resume (self-paced & custom tests) ----------
//
// SCHEMA NOTE: ExamAttempt has no pausedAt/Json column and its status string
// cannot safely encode "paused" — the result route's anti-cheat check only
// blocks status === 'in_progress', so a paused status would leak correct
// answers mid-attempt. Until the schema gains `pausedAt DateTime?` +
// `totalPausedSeconds Int @default(0)` (recommended), pause state lives in
// a sentinel SavedTestConfig row named `__exam_pause__:<attemptId>`, filtered
// out of the configs API. Status stays 'in_progress' throughout; resume
// shifts the server-authoritative endsAt by the paused duration.
export const PAUSE_CONFIG_PREFIX = '__exam_pause__:'

export interface PauseState {
  attemptId: string
  pausedAt: string
  pauseCount: number
  totalPausedSeconds: number
}

export function pauseConfigName(attemptId: string): string {
  return `${PAUSE_CONFIG_PREFIX}${attemptId}`
}

/** Pausable = self-paced/custom work, never a timed full mock or PYQ simulation. */
export function isPausableExam(exam: { kind: string; config: unknown }): boolean {
  const cfg = (exam.config ?? {}) as { mode?: string; selfPaced?: boolean }
  if (cfg.selfPaced === true || cfg.mode === 'full') return true
  return ['custom', 'chapter', 'subject'].includes(exam.kind)
}

export async function getPauseState(userId: string, attemptId: string): Promise<PauseState | null> {
  const row = await db.savedTestConfig.findFirst({
    where: { userId, name: pauseConfigName(attemptId) },
    select: { config: true },
  })
  if (!row) return null
  const c = row.config as Partial<PauseState>
  if (!c.pausedAt) return null
  return {
    attemptId,
    pausedAt: c.pausedAt,
    pauseCount: c.pauseCount ?? 1,
    totalPausedSeconds: c.totalPausedSeconds ?? 0,
  }
}

export async function listPauseStates(userId: string): Promise<PauseState[]> {
  const rows = await db.savedTestConfig.findMany({
    where: { userId, name: { startsWith: PAUSE_CONFIG_PREFIX } },
    select: { name: true, config: true },
    take: 50,
  })
  return rows.flatMap((r) => {
    const c = r.config as Partial<PauseState>
    if (!c.pausedAt) return []
    return [{
      attemptId: r.name.slice(PAUSE_CONFIG_PREFIX.length),
      pausedAt: c.pausedAt,
      pauseCount: c.pauseCount ?? 1,
      totalPausedSeconds: c.totalPausedSeconds ?? 0,
    }]
  })
}

/**
 * Resume a paused attempt: shift endsAt by the paused duration (capped at
 * 7 days per pause so a forgotten attempt cannot gain unbounded time) and
 * clear the sentinel. Returns seconds shifted, or null if not paused.
 */
export async function resumePausedAttempt(
  userId: string,
  attempt: { id: string; endsAt: Date }
): Promise<{ shiftedSeconds: number; endsAt: Date } | null> {
  const pause = await getPauseState(userId, attempt.id)
  if (!pause) return null
  const pausedMs = Date.now() - new Date(pause.pausedAt).getTime()
  const shiftedSeconds = Math.max(0, Math.min(Math.round(pausedMs / 1000), 7 * 24 * 3600))
  const endsAt = new Date(attempt.endsAt.getTime() + shiftedSeconds * 1000)
  const prisma = dbClient()
  await prisma.examAttempt.update({ where: { id: attempt.id }, data: { endsAt } })
  // Keep a tombstone (pausedAt: null) so pauseCount/totalPausedSeconds
  // survive across pauses and the per-attempt pause limit stays enforceable.
  await prisma.savedTestConfig.updateMany({
    where: { userId, name: pauseConfigName(attempt.id) },
    data: {
      config: {
        attemptId: attempt.id,
        pausedAt: null,
        pauseCount: pause.pauseCount,
        totalPausedSeconds: pause.totalPausedSeconds + shiftedSeconds,
      } as unknown as Prisma.InputJsonValue,
    },
  })
  return { shiftedSeconds, endsAt }
}

// ---------- Expired-attempt auto-grading ----------

/**
 * Grade the user's in-progress attempts whose deadline (+30s grace) has
 * passed, marking them 'expired'. Paused attempts are skipped (their clock
 * is frozen). Called opportunistically from exam list/start so abandoned
 * attempts stop showing as "in progress" forever and their scores land in
 * history. Bounded per call; best-effort — callers catch.
 */
export async function autoGradeExpiredAttempts(userId: string, limit = 5): Promise<string[]> {
  const cutoff = new Date(Date.now() - 30_000)
  const stale = await db.examAttempt.findMany({
    where: { userId, status: 'in_progress', endsAt: { lt: cutoff } },
    orderBy: { endsAt: 'asc' },
    take: limit,
    select: { id: true },
  })
  if (stale.length === 0) return []
  const pausedIds = new Set((await listPauseStates(userId)).map((p) => p.attemptId))

  const gradedIds: string[] = []
  for (const { id } of stale) {
    if (pausedIds.has(id)) continue
    // Slim select: grading reads only the fields below — question text/
    // options/tags-beyond-dropped-check etc. never leave the DB.
    const attempt = await db.examAttempt.findUnique({
      where: { id },
      select: {
        id: true, status: true, endsAt: true, startedAt: true,
        exam: {
          select: {
            year: true, config: true,
            pattern: { select: { config: true, durationMinutes: true } },
            examQuestions: {
              orderBy: { order: 'asc' },
              select: {
                id: true, section: true,
                question: {
                  select: {
                    type: true, correctOptions: true,
                    numericalAnswer: true, numericalTolerance: true, tags: true,
                  },
                },
              },
            },
          },
        },
        answers: {
          select: { id: true, examQuestionId: true, selectedOptions: true, numericalValue: true },
        },
      },
    })
    if (!attempt || attempt.status !== 'in_progress' || attempt.endsAt.getTime() + 30_000 >= Date.now()) continue

    const pattern = attempt.exam.pattern.config as unknown as ExtendedExamPatternConfig
    const examCfg = (attempt.exam.config ?? {}) as { year?: number }
    const answers = new Map(
      attempt.answers.map((a) => [
        a.examQuestionId,
        {
          selectedOptions: Array.isArray(a.selectedOptions) ? (a.selectedOptions as number[]) : null,
          numericalValue: a.numericalValue,
        },
      ])
    )
    const graded = gradeAttempt(
      attempt.exam.examQuestions.map((eq) => ({
        examQuestionId: eq.id,
        section: eq.section,
        type: eq.question.type,
        correctOptions: Array.isArray(eq.question.correctOptions) ? (eq.question.correctOptions as number[]) : null,
        numericalAnswer: eq.question.numericalAnswer ?? null,
        numericalTolerance: eq.question.numericalTolerance ?? 0.01,
        tags: eq.question.tags,
      })),
      answers,
      pattern,
      { examYear: attempt.exam.year ?? examCfg.year ?? null }
    )

    const answerIdByEq = new Map(attempt.answers.map((a) => [a.examQuestionId, a.id]))
    const updates = graded.questions.flatMap((g) => {
      const answerId = answerIdByEq.get(g.examQuestionId)
      return answerId ? [{ id: answerId, isCorrect: g.isCorrect, marks: g.marks }] : []
    })

    // Same batched-write pattern as the submit route (Workers subrequest cap).
    const prisma = dbClient()
    if (updates.length > 0) {
      const tuples: string[] = []
      const params: unknown[] = []
      updates.forEach((g, i) => {
        const b = i * 3
        tuples.push(`($${b + 1}::text, $${b + 2}::boolean, $${b + 3}::float8)`)
        params.push(g.id, g.isCorrect, g.marks)
      })
      await prisma.$executeRawUnsafe(
        `UPDATE exam_attempt_answers AS a
         SET is_correct = v.ic, marks_awarded = v.m
         FROM (VALUES ${tuples.join(', ')}) AS v(id, ic, m)
         WHERE a.id = v.id`,
        ...params
      )
    }
    // Guarded update: only expire if still in_progress (a submit may have raced us).
    const r = await prisma.examAttempt.updateMany({
      where: { id: attempt.id, status: 'in_progress' },
      data: {
        status: 'expired',
        submittedAt: attempt.endsAt,
        totalMarks: graded.totalMarks,
        maxMarks: graded.maxMarks,
        timeSpentSeconds: Math.max(
          0,
          Math.min(attempt.exam.pattern.durationMinutes * 60, Math.round((attempt.endsAt.getTime() - attempt.startedAt.getTime()) / 1000))
        ),
      },
    })
    if (r.count > 0) gradedIds.push(attempt.id)
  }
  return gradedIds
}

// ---------- Guest mock (no account) ----------
//
// SCHEMA NOTE: ExamAttempt.userId is a required FK, so a guest cannot own
// an attempt row. Instead each guest start generates its own Exam row
// (kind 'custom', createdById null — hidden from the catalog list) whose
// config carries a SHA-256 hash of a random guest token plus the deadline.
// Questions are served without answer keys; grading is one-shot and
// server-side via POST /api/exam/answer/guest-grade. If guest attempts
// should persist in history, the schema change is: make
// ExamAttempt.userId nullable + add guestTokenHash String? — then guests
// get real attempt rows. Until then nothing guest-side is saved.

export interface GuestExamConfig {
  guest: true
  guestTokenHash: string
  guestEndsAt: string
  guestDurationMinutes: number
  guestGradedAt?: string
  guestIpHash?: string
}

export function newGuestToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString('hex')
  return { token, tokenHash: createHash('sha256').update(token).digest('hex') }
}

export function verifyGuestToken(token: string, tokenHash: string): boolean {
  if (!token || !tokenHash) return false
  const candidate = createHash('sha256').update(token).digest()
  const expected = Buffer.from(tokenHash, 'hex')
  return candidate.length === expected.length && timingSafeEqual(candidate, expected)
}

export function guestConfigOf(exam: { config: unknown }): GuestExamConfig | null {
  const cfg = (exam.config ?? {}) as Partial<GuestExamConfig>
  return cfg.guest === true && typeof cfg.guestTokenHash === 'string'
    ? (cfg as GuestExamConfig)
    : null
}
