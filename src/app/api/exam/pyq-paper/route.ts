import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { requireUser, jsonError, HttpError, rateLimit } from '@/lib/auth'
import { ensureDefaultPatterns } from '@/lib/examService'
import type { Prisma } from '@prisma/client'

/**
 * POST /api/exam/pyq-paper { year, shift } — materialise an ORIGINAL previous
 * year paper (JEE Main year+shift) as a mock test Exam, then the client starts
 * it through the regular /api/exam/start flow.
 *
 * Properties:
 *  - Every question of that paper is included, in the authentic order
 *    (Physics → Chemistry → Mathematics, original question numbers).
 *  - Shared & race-safe: paper exams get a DETERMINISTIC id
 *    (`pyq-paper-<year>-<shift-slug>`), so concurrent "first clicks" collapse
 *    into one row (the loser of the create race re-reads the winner's exam).
 *  - Duration: NTA paper duration (180 min for both the 90-question 2019
 *    format and the 75-question 2020+ format) — clamped 5..240 at start like
 *    every other exam.
 */
const SUBJECT_ORDER = ['physics', 'chemistry', 'mathematics']
const PAPER_DURATION = 180

function paperExamId(year: number, shift: string): string {
  const slug = shift
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return `pyq-paper-${year}-${slug}`.slice(0, 60)
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireUser()
    // creating a paper writes Exam + N examQuestions rows — bound per user
    await rateLimit(`pyq-paper:${user.id}`, 10, 60_000)
    await ensureDefaultPatterns()

    const body = await req.json()
    const year = Number(body.year)
    const shift = String(body.shift ?? '').trim()
    if (!Number.isInteger(year) || year < 2015 || year > 2100) throw new HttpError(400, 'Valid year is required')
    if (!shift || shift.length > 40) throw new HttpError(400, 'Valid shift is required')

    const title = `JEE Main ${year} · ${shift} (PYQ paper)`
    const examId = paperExamId(year, shift)

    // ---- fast path: the shared paper exam already exists ----
    const existing = await db.exam.findUnique({
      where: { id: examId },
      include: { _count: { select: { examQuestions: true } } },
    })
    if (existing && existing.isPublished && existing._count.examQuestions > 0) {
      return Response.json({ examId: existing.id, questionCount: existing._count.examQuestions, reused: true })
    }

    // ---- gather the authentic paper (all verified questions of year+shift) ----
    const subjects = await db.subject.findMany({ select: { id: true, key: true } })
    const keyById = new Map(subjects.map((s) => [s.id, s.key]))
    const orderOfKey = new Map(SUBJECT_ORDER.map((k, i) => [k, i]))

    const questions = await db.question.findMany({
      where: {
        sourceYear: year,
        sourceShift: shift,
        verificationStatus: { not: 'rejected' },
      },
      select: { id: true, subjectId: true, sourceQuestionNumber: true },
      take: 20_000,
    })
    if (questions.length === 0) throw new HttpError(404, `No questions found for ${year} ${shift}`)

    // authentic order: section (P→C→M), then the original paper question number
    questions.sort((a, b) => {
      const sa = orderOfKey.get(keyById.get(a.subjectId) ?? 'other') ?? 99
      const sb = orderOfKey.get(keyById.get(b.subjectId) ?? 'other') ?? 99
      if (sa !== sb) return sa - sb
      const na = a.sourceQuestionNumber ?? 9999
      const nb = b.sourceQuestionNumber ?? 9999
      if (na !== nb) return na - nb
      return a.id.localeCompare(b.id)
    })

    const pattern = await db.examPattern.findUnique({ where: { key: 'jee-main-2025' } })
    if (!pattern) throw new HttpError(500, 'Exam pattern missing')

    // createMany rows for the paper (single multi-row INSERT — Workers
    // subrequest cap, see examService). Reused both for the fresh create and
    // for backfilling a half-created paper row (exam exists, questions don't).
    const questionRows = questions.map((q, i) => ({
      examId,
      questionId: q.id,
      order: i,
      section: keyById.get(q.subjectId) ?? 'physics',
      sectionOrder: orderOfKey.get(keyById.get(q.subjectId) ?? 'physics') ?? 0,
    }))

    let created = false
    if (!existing) {
      try {
        await db.exam.create({
          data: {
            id: examId,
            title,
            description: `Original JEE Main ${year} ${shift} question paper — ${questions.length} questions, exact paper order, NTA marking.`,
            kind: 'pyq_paper',
            patternId: pattern.id,
            year,
            config: {
              paperKey: examId,
              year,
              shift,
              durationMinutes: PAPER_DURATION,
              authentic: true,
            } as unknown as Prisma.InputJsonValue,
            isPublished: true,
            createdById: user.id,
          },
        })
        created = true
      } catch (e) {
        // lost a create race (unique id) OR genuine failure — distinguish
        const race = db.exam.findUnique({ where: { id: examId } })
        const winner = await race.catch(() => null)
        if (!winner) throw e // genuine failure
        created = false // use the winner's row below
      }
    }

    // backfill questions if the row came without them (race loser / legacy)
    const current = existing ?? (await db.exam.findUnique({ where: { id: examId } }))
    if (!current) throw new HttpError(500, 'Paper exam could not be created')

    try {
      await db.examQuestion.createMany({ data: questionRows, skipDuplicates: false })
    } catch (e) {
      // rows may already exist (race backfill) — verify before failing hard
      const have = await db.examQuestion.count({ where: { examId } })
      if (have < questions.length) {
        if (created) await db.exam.delete({ where: { id: examId } }).catch(() => {})
        throw new HttpError(500, 'Paper question rows could not be written')
      }
    }

    return Response.json({ examId, questionCount: questions.length, reused: !created })
  } catch (err) {
    return jsonError(err)
  }
}
