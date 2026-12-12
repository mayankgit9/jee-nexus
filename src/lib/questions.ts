// JEE NEXUS — question serialization + selection services
import { createHash } from 'crypto'
import { db, dbClient } from '@/lib/db'
import { Prisma } from '@prisma/client'
import type { Difficulty, QuestionType } from '@prisma/client'
import type { PublicQuestion, QuestionSolution } from '@/lib/types'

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
    .replace(/\[IMG\]/gi, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

type QuestionWithRelations = Prisma.QuestionGetPayload<{
  include: {
    subject: true
    chapter: true
    options: true
    images: { where: { hidden: false } }
    bookmarks?: boolean
  }
}>

/** Loose input shape: any superset of these fields is accepted (extra
 *  includes like solution/revisionSchedules ride along harmlessly; bookmark
 *  rows may be partial since call sites select id-only). */
export type PublicQuestionInput = Omit<QuestionWithRelations, 'bookmarks'> & {
  bookmarks?: unknown
  [k: string]: unknown
}

export function toPublicQuestion(q: PublicQuestionInput): PublicQuestion {
  const bookmarked = Array.isArray(q.bookmarks) ? q.bookmarks.length > 0 : false
  return {
    id: q.id,
    publicId: q.publicId,
    subject: { key: q.subject.key as PublicQuestion['subject']['key'], name: q.subject.name },
    chapter: { key: q.chapter.key, name: q.chapter.name, unit: q.chapter.unit ?? undefined },
    subtopic: q.subtopic ?? undefined,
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
    tags: asStringArray(q.tags),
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

type SolutionWithImages = Prisma.SolutionGetPayload<{
  include: { question: { include: { images: { where: { hidden: false } } } } }
}>

export function toPublicSolution(s: SolutionWithImages): QuestionSolution {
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
  chapterKeys?: string[]
  years?: number[]
  difficulties?: string[]
  types?: string[]
  count?: number
  excludeQuestionIds?: string[]
  userId?: string
  includeAttempted?: boolean
}

const VALID_DIFFICULTIES = ['easy', 'medium', 'hard'] as const
const VALID_TYPES = ['mcq_single', 'mcq_multi', 'numerical'] as const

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

  // drop invalid enum values instead of letting Postgres reject the whole query
  const difficulties = f.difficulties?.filter((d): d is Difficulty =>
    (VALID_DIFFICULTIES as readonly string[]).includes(d)
  )
  const types = f.types?.filter((t): t is QuestionType => (VALID_TYPES as readonly string[]).includes(t))

  const where: Prisma.QuestionWhereInput = {
    verificationStatus: { not: 'rejected' },
  }
  if (f.subject && f.subject !== 'all') where.subject = { key: f.subject }
  if (f.chapterKeys?.length) where.chapter = { key: { in: f.chapterKeys } }
  if (f.years?.length) where.sourceYear = { in: f.years }
  if (difficulties?.length) where.difficulty = { in: difficulties }
  if (types?.length) where.type = { in: types }

  if (f.excludeQuestionIds?.length) {
    where.id = { notIn: f.excludeQuestionIds }
  }

  // One client/connection for the whole selection (the db Proxy opens a
  // fresh connection per access — ~300ms each through Hyperdrive; this
  // function makes up to 3 sequential queries).
  const prisma = dbClient()

  // Repeat avoidance for logged-in users (unless revision requested)
  if (f.userId && f.includeAttempted === false) {
    const since = new Date(Date.now() - 1000 * 60 * 60 * 24 * 14)
    const recentAttempts = await prisma.attempt.findMany({
      where: { userId: f.userId, createdAt: { gte: since } },
      select: { questionId: true },
      take: 800,
      orderBy: { createdAt: 'desc' },
    })
    const attemptedIds = recentAttempts.map((a) => a.questionId)
    const merged = [...new Set([...(f.excludeQuestionIds ?? []), ...attemptedIds])]
    if (merged.length) {
      const existing = (where.id ?? {}) as { notIn?: string[] }
      where.id = { notIn: [...(existing.notIn ?? []), ...merged] }
    }
  }

  // SQL-side random sampling: `ORDER BY random() LIMIT n` keeps the sampling
  // unbiased WITHOUT shipping the whole candidate pool through the Worker.
  // The bank grew to 12k questions — the old fetch-all-ids + JS Fisher-Yates
  // shuffle burned the Workers free-plan CPU budget (10ms) and tripped
  // Cloudflare 1102 "Worker exceeded resource limits" on ~25% of requests.
  // DB time is I/O (free), only Worker CPU counts, so push the shuffle down.
  const chapterIn = (where.chapter as { key?: { in?: string[] } } | undefined)?.key?.in
  const yearIn = (where.sourceYear as { in?: number[] } | undefined)?.in
  const diffIn = (where.difficulty as { in?: string[] } | undefined)?.in
  const typeIn = (where.type as { in?: string[] } | undefined)?.in
  const subjectKey = where.subject?.key
  const notIn = ((where.id ?? {}) as { notIn?: string[] }).notIn

  const conditions: Prisma.Sql[] = [Prisma.sql`q.verification_status != 'rejected'`]
  if (subjectKey) conditions.push(Prisma.sql`s.key = ${subjectKey}`)
  if (chapterIn?.length) conditions.push(Prisma.sql`q.chapter_id IN (SELECT id FROM chapters WHERE key IN (${Prisma.join(chapterIn)}))`)
  if (yearIn?.length) conditions.push(Prisma.sql`q.source_year IN (${Prisma.join(yearIn)})`)
  if (diffIn?.length) conditions.push(Prisma.sql`q.difficulty IN (${Prisma.join(diffIn)})`)
  if (typeIn?.length) conditions.push(Prisma.sql`q.type IN (${Prisma.join(typeIn)})`)
  if (notIn?.length) conditions.push(Prisma.sql`q.id NOT IN (${Prisma.join(notIn)})`)

  const pool = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT q.id FROM questions q
    JOIN subjects s ON s.id = q.subject_id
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
