// JEE NEXUS — question serialization + selection services
import { createHash } from 'crypto'
import { db, dbClient } from '@/lib/db'
import { Prisma } from '@prisma/client'
import type { Difficulty, QuestionType } from '@prisma/client'
import type { PublicQuestion, QuestionSolution } from '@/lib/types'
import { canonicalPyqIdsFiltered, canonicalPyqRangeSpec } from '@/lib/canonicalPyq'
import { CURATED_SOLUTIONS, CURATED_PUBLIC_META } from '@/lib/curatedSolutions'

/** Json columns (jsonb) already arrive parsed — coerce safely to string[] */
function asStringArray(v: Prisma.JsonValue | null | undefined): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
}

/**
 * Presentation cleanup applied at the serialization boundary so EVERY view
 * (practice, PYQ, exam runner, review, bookmarks) gets the same fixed text:
 * - strip literal [IMG] markers — images are rendered separately from the
 *   images relation; the raw placeholder leaking into rendered text was the
 *   single most visible "text override/overlap" artifact on the live site
 * - collapse 3+ blank lines to one blank line (import corpus has noisy \n runs)
 */
export function cleanDisplayText(raw: string): string {
  return raw
    // leaked answer appended to stem by extraction ("Answer: (a) ...")
    .replace(/\s*(?:\*\*)?(?:correct\s+)?answer\s*(?::|is)\s*\(?[a-dA-D]\)?[\s\S]*$/i, (m, offset) => offset > 20 ? '' : m)
    .replace(/\\begin\{tabular\}\{[^}]*\}/g, '')
    .replace(/\\end\{tabular\}/g, '')
    .replace(/\\multicolumn\{\d+\}\{[^}]*\}\{([^{}]*)\}/g, '$1')
    .replace(/\\par\b/g, '\n')
    .replace(/^[pml]\{[^}]*\}[|lcr>\\a-z{} ]*\}\s*$/gim, '')
    .replace(/\[IMG\]/gi, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Structural minimum toPublicQuestion actually reads, so callers can use
 *  the slim publicQuestionSelect below instead of fetching full rows
 *  (answer columns, option isCorrect, image audit fields) through the
 *  Worker on every library/search/detail request. Full-include payloads
 *  from older call sites remain assignable. */
export type PublicQuestionInput = {
  id: string
  publicId: string
  subject: { key: string; name: string }
  chapter: { key: string; name: string; unit: string | null }
  subtopic: string | null
  type: string
  text: string
  difficulty: string
  sourceExam: string
  sourceYear: number | null
  sourceDate: string | null
  sourceShift: string | null
  sourceQuestionNumber: number | null
  verificationStatus: string
  tags: Prisma.JsonValue
  options: { idx: number; text: string }[]
  images: {
    kind: string
    url: string
    altText: string
    caption: string | null
    attribution: string | null
    isOriginalExamImage: boolean
    order: number
  }[]
  bookmarks?: unknown
  [k: string]: unknown
}

/**
 * Slim select matching PublicQuestionInput exactly. Deliberately excludes
 * correctOptions/numericalAnswer and option isCorrect (answers must not
 * even transit the Worker on read paths), solution-kind images (the card
 * only renders question figures pre-submit), and image audit columns.
 */
export function publicQuestionSelect(userId?: string): Prisma.QuestionSelect {
  return {
    id: true,
    publicId: true,
    subtopic: true,
    type: true,
    text: true,
    difficulty: true,
    sourceExam: true,
    sourceYear: true,
    sourceDate: true,
    sourceShift: true,
    sourceQuestionNumber: true,
    verificationStatus: true,
    tags: true,
    subject: { select: { key: true, name: true } },
    chapter: { select: { key: true, name: true, unit: true } },
    options: { select: { idx: true, text: true }, orderBy: { idx: 'asc' } },
    images: {
      where: { hidden: false, kind: 'question' },
      select: {
        kind: true,
        url: true,
        altText: true,
        caption: true,
        attribution: true,
        isOriginalExamImage: true,
        order: true,
      },
      orderBy: { order: 'asc' },
    },
    ...(userId
      ? { bookmarks: { where: { userId }, select: { id: true } } }
      : {}),
  }
}

export function toPublicQuestion(q: PublicQuestionInput): PublicQuestion {
  const bookmarked = Array.isArray(q.bookmarks) ? q.bookmarks.length > 0 : false
  const curatedMeta = CURATED_PUBLIC_META[q.publicId]
  return {
    id: q.id,
    publicId: q.publicId,
    subject: { key: q.subject.key as PublicQuestion['subject']['key'], name: q.subject.name },
    chapter: { key: q.chapter.key, name: q.chapter.name, unit: q.chapter.unit ?? undefined },
    subtopic: curatedMeta?.subtopic ?? q.subtopic ?? undefined,
    type: q.type as PublicQuestion['type'],
    text: cleanDisplayText(q.text),
    // Options WITHOUT isCorrect — the answer never ships to the client
    options: [...q.options]
      .sort((a, b) => a.idx - b.idx)
      .map((o) => ({ idx: o.idx, text: cleanDisplayText(o.text) })),
    difficulty: q.difficulty as PublicQuestion['difficulty'],
    sourceExam: q.sourceExam,
    sourceYear: q.sourceYear ?? undefined,
    sourceDate: q.sourceDate ?? undefined,
    sourceShift: q.sourceShift ?? undefined,
    sourceQuestionNumber: q.sourceQuestionNumber ?? undefined,
    verificationStatus: q.verificationStatus as PublicQuestion['verificationStatus'],
    // dual-answer tags encode the accepted answer(s) for grading — they
    // must never ship pre-submit (2026-12-25 audit answer leak).
    tags: [
      ...asStringArray(q.tags).filter(
        (t) => !t.startsWith('dual-answer:') && !t.startsWith('dual-answer-options:')
      ),
      ...(curatedMeta?.tags ?? []),
    ],
    images: [...q.images]
      .filter((i) => i.kind === 'question')
      .sort((a, b) => a.order - b.order)
      .map((i) => ({
        url: i.url,
        altText: i.altText,
        caption: i.caption ?? undefined,
        attribution: i.attribution ?? undefined,
        isOriginalExamImage: i.isOriginalExamImage,
      })),
    bookmarked,
  }
}

// Structural minimum toPublicSolution actually reads, so callers can use
// slim Prisma selects instead of fetching the full solution+question rows.
type SolutionWithImages = {
  keyConcept: string | null
  formulas: Prisma.JsonValue
  body: string
  commonMistakes: string | null
  alternativeMethod: string | null
  verification: string | null
  isAiGenerated: boolean
  reviewStatus: string
  sourceReferences: Prisma.JsonValue
  question: {
    publicId?: string
    images: { kind: string; url: string; altText: string; caption: string | null }[]
  }
}

export function toPublicSolution(s: SolutionWithImages): QuestionSolution {
  // Hand-curated structured solution wins while the stored body is thin.
  const curated =
    s.question.publicId && (s.body ?? '').trim().length < 240
      ? CURATED_SOLUTIONS[s.question.publicId]
      : undefined
  if (curated) {
    return {
      keyConcept: curated.keyConcept,
      formulas: curated.formulas ?? [],
      body: curated.body ?? cleanDisplayText(s.body),
      commonMistakes: curated.commonMistakes,
      alternativeMethod: curated.alternativeMethod,
      verification: curated.verification,
      isAiGenerated: curated.isAiGenerated ?? s.isAiGenerated,
      reviewStatus: curated.reviewStatus ?? s.reviewStatus,
      sourceReferences: asStringArray(s.sourceReferences),
      solutionImages: s.question.images
        .filter((i) => i.kind === 'solution')
        .map((i) => ({ url: i.url, altText: i.altText, caption: i.caption ?? undefined })),
    }
  }
  return {
    keyConcept: s.keyConcept ? cleanDisplayText(s.keyConcept) : undefined,
    formulas: asStringArray(s.formulas),
    body: cleanDisplayText(s.body),
    commonMistakes: s.commonMistakes ? cleanDisplayText(s.commonMistakes) : undefined,
    alternativeMethod: s.alternativeMethod ? cleanDisplayText(s.alternativeMethod) : undefined,
    verification: s.verification ? cleanDisplayText(s.verification) : undefined,
    isAiGenerated: s.isAiGenerated,
    reviewStatus: s.reviewStatus,
    sourceReferences: asStringArray(s.sourceReferences),
    solutionImages: s.question.images
      .filter((i) => i.kind === 'solution')
      .map((i) => ({ url: i.url, altText: i.altText, caption: i.caption ?? undefined })),
  }
}

/** Normalized content hash for duplicate detection (import pipeline + inserts) */
export function computeContentHash(text: string, subjectKey: string): string {
  const normalized = text
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[$\\{}]/g, '')
    .trim()
  return createHash('sha256')
    .update(`${subjectKey}::${normalized}`)
    .digest('hex')
}

export interface RandomFilters {
  subject?: string
  /** multi-subject selection (unified Practice); wins over `subject` */
  subjects?: string[]
  chapterKeys?: string[]
  /** exact topics: union with chapterKeys (whole chapters OR these topics) */
  topics?: { chapterKey: string; subtopic: string }[]
  years?: number[]
  shifts?: string[]
  difficulties?: string[]
  types?: string[]
  /** keyword search across stem / subtopic / chapter name (all tokens) */
  search?: string
  /** latest practice-attempt status; needs userId for correct/incorrect */
  status?: 'all' | 'fresh' | 'correct' | 'incorrect'
  count?: number
  excludeQuestionIds?: string[]
  userId?: string
  includeAttempted?: boolean
}

const VALID_DIFFICULTIES = ['easy', 'medium', 'hard'] as const
const VALID_TYPES = ['mcq_single', 'mcq_multi', 'numerical'] as const
const VALID_SUBJECTS = ['physics', 'chemistry', 'mathematics'] as const
const VALID_SHIFTS = ['Morning', 'Evening'] as const

const likePattern = (t: string) => `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%`

/**
 * Shared WHERE conditions for random selection + pool counting, so the
 * builder's live "N questions match" can never disagree with what Start
 * actually draws from.
 */
async function randomConditions(f: RandomFilters): Promise<{ conditions: Prisma.Sql[]; canonCte: Prisma.Sql | null; canonJoin: Prisma.Sql }> {
  const difficulties = f.difficulties?.filter((d): d is Difficulty =>
    (VALID_DIFFICULTIES as readonly string[]).includes(d)
  )
  const types = f.types?.filter((t): t is QuestionType => (VALID_TYPES as readonly string[]).includes(t))
  const subjects = (f.subjects?.length ? f.subjects : f.subject && f.subject !== 'all' ? [f.subject] : [])
    .filter((k) => (VALID_SUBJECTS as readonly string[]).includes(k))
  const shifts = f.shifts?.filter((k) => (VALID_SHIFTS as readonly string[]).includes(k))

  // Repeat avoidance for logged-in users (unless revision requested or an
  // explicit status filter already decides attempted-ness).
  let excludeIds = [...(f.excludeQuestionIds ?? [])]
  if (f.userId && f.includeAttempted === false && (!f.status || f.status === 'all')) {
    const prisma = dbClient()
    const since = new Date(Date.now() - 1000 * 60 * 60 * 24 * 14)
    const recentAttempts = await prisma.attempt.findMany({
      where: { userId: f.userId, createdAt: { gte: since } },
      select: { questionId: true },
      take: 800,
      orderBy: { createdAt: 'desc' },
    })
    excludeIds = [...new Set([...excludeIds, ...recentAttempts.map((a) => a.questionId)])]
  }

  // Canonical pool only: legacy DB duplicates carried placeholder options,
  // leaked answers and wrong chapters into practice (2025 SHM draw).
  // Single-subject draws keep the smaller canonical id list; multi-subject
  // uses the year-filtered list and narrows by subject key in SQL.
  // Compact range-spec join instead of a 13,950-id IN list (Workers CPU).
  const spec = canonicalPyqRangeSpec(
    f.years?.length === 1 ? f.years[0] : undefined,
    subjects.length === 1 ? subjects[0] : undefined
  )
  const conditions: Prisma.Sql[] = [Prisma.sql`q.verification_status != 'rejected'`]
  let canonCte: Prisma.Sql | null = null
  let canonJoin = Prisma.empty
  if (spec === '') {
    conditions.push(Prisma.sql`FALSE`)
  } else if (spec !== null) {
    canonCte = Prisma.sql`
      canon AS (
        SELECT split_part(grp, ':', 1) AS prefix,
               split_part(rng, '-', 1)::int AS lo,
               COALESCE(NULLIF(split_part(rng, '-', 2), ''), split_part(rng, '-', 1))::int AS hi
        FROM unnest(string_to_array(${spec}, ';')) AS g(grp)
        CROSS JOIN LATERAL unnest(string_to_array(split_part(grp, ':', 2), ',')) AS r(rng)
      )`
    canonJoin = Prisma.sql`
      JOIN canon c
        ON c.prefix = left(q.public_id, 14)
       AND length(q.public_id) = 17
       AND substring(q.public_id FROM '-([0-9][0-9])$')::int BETWEEN c.lo AND c.hi`
  } else {
    const canonicalIds = canonicalPyqIdsFiltered(f.years, subjects.length === 1 ? subjects[0] : undefined)
    conditions.push(Prisma.sql`q.public_id IN (${Prisma.join(canonicalIds)})`)
  }
  if (subjects.length) {
    conditions.push(Prisma.sql`s.key IN (${Prisma.join(subjects)})`)
  }
  // Whole chapters OR exact topics — selecting a topic in one chapter must
  // not widen to that whole chapter, and vice versa.
  const chapterKeys = f.chapterKeys ?? []
  const topics = (f.topics ?? []).filter((t) => t.chapterKey && t.subtopic)
  if (chapterKeys.length || topics.length) {
    const parts: Prisma.Sql[] = []
    if (chapterKeys.length) {
      parts.push(Prisma.sql`q.chapter_id IN (SELECT id FROM chapters WHERE key IN (${Prisma.join(chapterKeys)}))`)
    }
    for (const t of topics.slice(0, 200)) {
      parts.push(Prisma.sql`(q.chapter_id IN (SELECT id FROM chapters WHERE key = ${t.chapterKey}) AND q.subtopic = ${t.subtopic})`)
    }
    conditions.push(Prisma.sql`(${Prisma.join(parts, ' OR ')})`)
  }
  if (f.years?.length) conditions.push(Prisma.sql`q.source_year IN (${Prisma.join(f.years)})`)
  if (shifts?.length) conditions.push(Prisma.sql`q.source_shift IN (${Prisma.join(shifts)})`)
  if (difficulties?.length) conditions.push(Prisma.sql`q.difficulty IN (${Prisma.join(difficulties)})`)
  if (types?.length) conditions.push(Prisma.sql`q.type IN (${Prisma.join(types)})`)
  const search = (f.search ?? '').trim().slice(0, 80)
  if (search.length >= 3) {
    for (const token of search.split(/\s+/).filter(Boolean).slice(0, 6)) {
      const like = likePattern(token)
      conditions.push(Prisma.sql`(
        q.text ILIKE ${like} ESCAPE '\\'
        OR COALESCE(q.subtopic, '') ILIKE ${like} ESCAPE '\\'
        OR EXISTS (SELECT 1 FROM chapters ch WHERE ch.id = q.chapter_id AND ch.name ILIKE ${like} ESCAPE '\\')
      )`)
    }
  }
  // Attempt-status filter by LATEST graded practice attempt.
  if (f.status && f.status !== 'all') {
    if (f.status === 'fresh') {
      // Guests have no attempt history: everything is fresh for them.
      if (f.userId) {
        conditions.push(Prisma.sql`NOT EXISTS (
          SELECT 1 FROM attempts a WHERE a.question_id = q.id AND a.user_id = ${f.userId} AND a.is_correct IS NOT NULL
        )`)
      }
    } else if (f.userId) {
      const want = f.status === 'correct'
      conditions.push(Prisma.sql`EXISTS (
        SELECT 1 FROM attempts a
        WHERE a.question_id = q.id AND a.user_id = ${f.userId} AND a.is_correct = ${want}
          AND NOT EXISTS (
            SELECT 1 FROM attempts a2
            WHERE a2.question_id = q.id AND a2.user_id = ${f.userId}
              AND a2.is_correct IS NOT NULL AND a2.created_at > a.created_at
          )
      )`)
    } else {
      conditions.push(Prisma.sql`FALSE`)
    }
  }
  if (excludeIds.length) conditions.push(Prisma.sql`q.id NOT IN (${Prisma.join(excludeIds)})`)
  return { conditions, canonCte, canonJoin }
}

/** How many canonical questions match these filters (builder preview). */
export async function countRandomPool(f: RandomFilters): Promise<number> {
  const { conditions, canonCte, canonJoin } = await randomConditions(f)
  const prisma = dbClient()
  const rows = await prisma.$queryRaw<{ total: bigint | number }[]>(Prisma.sql`
    ${canonCte ? Prisma.sql`WITH ${canonCte}` : Prisma.empty}
    SELECT count(*) AS total FROM questions q
    JOIN subjects s ON s.id = q.subject_id
    ${canonJoin}
    WHERE ${Prisma.join(conditions, ' AND ')}
  `)
  return Number(rows[0]?.total ?? 0)
}

/**
 * Random question selection with repeat avoidance:
 * - excludes question ids passed by the client session (recently served)
 * - for logged-in users, optionally excludes recently attempted questions (last 14 days)
 * unless revision mode is requested.
 */
export async function selectRandomQuestions(f: RandomFilters): Promise<PublicQuestion[]> {
  // No user-facing question limit — practice sessions are unlimited and the
  // client streams questions in batches. This bound is ONLY a transport guard
  // so a hand-crafted API call cannot request a 50k-question JSON bomb.
  const count = Math.min(Math.max(Number.isFinite(f.count) ? (f.count as number) : 1, 1), 200)
  const { conditions, canonCte, canonJoin } = await randomConditions(f)
  const prisma = dbClient()

  // SQL-side random sampling: `ORDER BY random() LIMIT n` keeps the sampling
  // unbiased WITHOUT shipping the whole candidate pool through the Worker.
  const pool = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
    ${canonCte ? Prisma.sql`WITH ${canonCte}` : Prisma.empty}
    SELECT q.id FROM questions q
    JOIN subjects s ON s.id = q.subject_id
    ${canonJoin}
    WHERE ${Prisma.join(conditions, ' AND ')}
    ORDER BY random()
    LIMIT ${count}
  `)
  if (pool.length === 0) return []
  const shuffled = pool.map((x) => x.id)

  const questions = await prisma.question.findMany({
    where: { id: { in: shuffled } },
    include: {
      subject: true,
      chapter: true,
      options: true,
      images: { where: { hidden: false } },
      ...(f.userId ? { bookmarks: { where: { userId: f.userId }, select: { id: true } } } : {}),
    },
  })
  // preserve sampled order
  const byId = new Map(questions.map((q) => [q.id, q]))
  return shuffled.map((id) => byId.get(id)!).filter(Boolean).map(toPublicQuestion)
}
