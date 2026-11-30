import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { requireUser, jsonError, HttpError, rateLimit } from '@/lib/auth'
import { ensureDefaultPatterns } from '@/lib/examService'
import type { Prisma } from '@prisma/client'

/**
 * POST /api/exam/pyq-paper { year, shift, mode } — turn an ORIGINAL previous
 * year JEE Main session (year + attempt) into a startable mock test.
 *
 * Two formats (the PDF corpus merges a session's actual shifts, so a single
 * true 75-question shift cannot be reconstructed — question numbers repeat):
 *
 *  - mode "simulated" (default): an NTA-format mock — first 25 questions per
 *    subject in original question-number order (25×3 = 75), 180 minutes.
 *    Deterministic: the same session always yields the same mock.
 *  - mode "full": the ENTIRE session (641-920 questions) as self-paced
 *    practice with the platform's 240-minute ceiling.
 *
 * Race-safety: paper exams get a DETERMINISTIC id (`pyq-paper-<year>-<slug>`);
 * concurrent first clicks collapse into one shared row.
 */
const SUBJECT_ORDER = ['physics', 'chemistry', 'mathematics']
const SIM_DURATION = 180
const FULL_DURATION = 240
const SIM_PER_SUBJECT = 25

function paperExamId(year: number, shift: string, mode: 'simulated' | 'full'): string {
  const slug = shift
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return `pyq-paper-${year}-${slug}-${mode === 'simulated' ? 'sim' : 'full'}`.slice(0, 60)
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireUser()
    // creating a paper writes Exam + N examQuestions rows — bound per user
    await rateLimit(`pyq-paper:${user.id}`, 12, 60_000)
    await ensureDefaultPatterns()

    const body = await req.json()
    const year = Number(body.year)
    const shift = String(body.shift ?? '').trim()
    const mode: 'simulated' | 'full' = body.mode === 'full' ? 'full' : 'simulated'
    if (!Number.isInteger(year) || year < 2015 || year > 2100) throw new HttpError(400, 'Valid year is required')
    if (!shift || shift.length > 40) throw new HttpError(400, 'Valid shift is required')

    const title = mode === 'simulated'
      ? `JEE Main ${year} · ${shift} — NTA Mock (75Q)`
      : `JEE Main ${year} · ${shift} — Full Session`
    const examId = paperExamId(year, shift, mode)

    // ---- fast path: the shared paper exam already exists ----
    const existing = await db.exam.findUnique({
      where: { id: examId },
      include: { _count: { select: { examQuestions: true } } },
    })
    if (existing && existing.isPublished && existing._count.examQuestions > 0) {
      return Response.json({ examId: existing.id, questionCount: existing._count.examQuestions, reused: true })
    }

    // ---- gather the session (all verified questions of year+shift) ----
    const subjects = await db.subject.findMany({ select: { id: true, key: true } })
    const keyById = new Map(subjects.map((s) => [s.id, s.key]))
    const orderOfKey = new Map(SUBJECT_ORDER.map((k, i) => [k, i]))

    const all = await db.question.findMany({
      where: {
        sourceYear: year,
        sourceShift: shift,
        verificationStatus: { not: 'rejected' },
      },
      select: { id: true, subjectId: true, sourceQuestionNumber: true },
      take: 20_000,
    })
    if (all.length === 0) throw new HttpError(404, `No questions found for ${year} ${shift}`)

    // authentic order: section (P→C→M), then the original paper question number
    all.sort((a, b) => {
      const sa = orderOfKey.get(keyById.get(a.subjectId) ?? 'other') ?? 99
      const sb = orderOfKey.get(keyById.get(b.subjectId) ?? 'other') ?? 99
      if (sa !== sb) return sa - sb
      const na = a.sourceQuestionNumber ?? 9999
      const nb = b.sourceQuestionNumber ?? 9999
      if (na !== nb) return na - nb
      return a.id.localeCompare(b.id)
    })

    // simulated mode: first 25 per subject in the authentic order (25×3 = 75)
    const perSubjectCount = new Map<string, number>()
    const selected = mode === 'simulated'
      ? all.filter((q) => {
          const sk = keyById.get(q.subjectId) ?? 'other'
          const n = perSubjectCount.get(sk) ?? 0
          if (n >= SIM_PER_SUBJECT) return false
          perSubjectCount.set(sk, n + 1)
          return true
        })
      : all

    const pattern = await db.examPattern.findUnique({ where: { key: 'jee-main-2025' } })
    if (!pattern) throw new HttpError(500, 'Exam pattern missing')

    const durationMinutes = mode === 'simulated' ? SIM_DURATION : FULL_DURATION
    const questionRows = selected.map((q, i) => ({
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
            description: mode === 'simulated'
              ? `NTA-format mock built from the original JEE Main ${year} ${shift} session — 25×3 questions in authentic order, 180 minutes, +4/−1.`
              : `Every question from the original JEE Main ${year} ${shift} session — ${all.length} questions, authentic order, self-paced.`,
            kind: 'pyq_year',
            patternId: pattern.id,
            year,
            config: {
              paperKey: examId,
              year,
              shift,
              mode,
              durationMinutes,
              authentic: true,
            } as unknown as Prisma.InputJsonValue,
            isPublished: true,
            createdById: user.id,
          },
        })
        created = true
      } catch (e) {
        // lost a create race (unique id) OR genuine failure — distinguish
        const winner = await db.exam.findUnique({ where: { id: examId } }).catch(() => null)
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
      if (have < questionRows.length) {
        if (created) await db.exam.delete({ where: { id: examId } }).catch(() => {})
        throw new HttpError(500, 'Paper question rows could not be written')
      }
    }

    return Response.json({
      examId,
      questionCount: questionRows.length,
      reused: !created,
      mode,
    })
  } catch (err) {
    return jsonError(err)
  }
}
