// JEE NEXUS — original PYQ paper → shared Exam row (extracted from
// POST /api/exam/pyq-paper so peer mock rooms can create the same paper
// for a guest host; the route keeps its auth + rate limit and delegates).
//
// Every dated shift is a complete real paper (~75-90 questions) with
// authentic question numbers, so both modes use the paper's REAL questions
// in authentic order:
//  - mode "simulated" (default): NTA-style timed mock, 180 minutes, +4/−1.
//  - mode "full": same real paper, self-paced (240-minute ceiling).
//
// Race-safety: paper exams get a DETERMINISTIC id
// (`pyq-<year><date>-<shift>-sim|full`); concurrent first clicks collapse
// into one shared row — which is also what makes "same paper for the whole
// room" free: every seat points at this one exam.
import { db } from '@/lib/db'
import { HttpError } from '@/lib/auth'
import { ensureDefaultPatterns } from '@/lib/examService'
import { assessPaper, isCanonicalPyqId, yearHasOptionalNumerical, type PaperAssessment } from '@/lib/exam'
import type { Prisma } from '@prisma/client'

const SUBJECT_ORDER = ['physics', 'chemistry', 'mathematics']
const SIM_DURATION = 180
const FULL_DURATION = 240
const SUBJECT_SIM_DURATION = 60
const SUBJECT_FULL_DURATION = 80
export type PyqPaperSubject = 'physics' | 'chemistry' | 'mathematics'
const SUBJECT_LABELS: Record<PyqPaperSubject, string> = { physics: 'Physics', chemistry: 'Chemistry', mathematics: 'Mathematics' }

export function paperExamId(year: number, date: string, shift: string, mode: 'simulated' | 'full', subjectKey?: PyqPaperSubject | null): string {
  const dateSlug = (date || 'na').replace(/[^0-9]+/g, '')
  const slug = shift.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  return `pyq-${year}${dateSlug}-${slug}-${mode === 'simulated' ? 'sim' : 'full'}${subjectKey ? `-${subjectKey}` : ''}`.slice(0, 60)
}

export interface EnsurePyqPaperInput {
  year: number
  date: string
  shift: string
  mode?: 'simulated' | 'full'
  /** Optional: only this subject's questions from the exact shift. */
  subjectKey?: PyqPaperSubject | null
  /** Inflated papers (>90q, duplicates) need explicit confirmation. */
  allowInflated?: boolean
  /** Null for guest-created (peer room host without an account). */
  createdById?: string | null
}

export interface EnsurePyqPaperResult extends PaperAssessment {
  examId: string
  title: string
  questionCount: number
  reused: boolean
  mode: 'simulated' | 'full'
  subjectKey: PyqPaperSubject | null
  durationMinutes: number
}

export async function ensurePyqPaperExam(input: EnsurePyqPaperInput): Promise<EnsurePyqPaperResult> {
  await ensureDefaultPatterns()
  const year = input.year
  const date = String(input.date ?? '').trim().slice(0, 10)
  const shift = String(input.shift ?? '').trim()
  const mode: 'simulated' | 'full' = input.mode === 'full' ? 'full' : 'simulated'
  const subjectKey = input.subjectKey && SUBJECT_ORDER.includes(input.subjectKey) ? input.subjectKey : null
  const subjectLabel = subjectKey ? SUBJECT_LABELS[subjectKey] : null
  const allowInflated = input.allowInflated === true
  if (!Number.isInteger(year) || year < 2015 || year > 2100) throw new HttpError(400, 'Valid year is required')
  if (!shift || shift.length > 40) throw new HttpError(400, 'Valid shift is required')

  const dateLabel = date || year
  const title = subjectLabel
    ? `JEE Main ${dateLabel} · ${shift} — ${subjectLabel} Only${mode === 'full' ? ' (self-paced)' : ''}`
    : mode === 'simulated'
      ? `JEE Main ${dateLabel} · ${shift} — Real Paper Mock`
      : `JEE Main ${dateLabel} · ${shift} — Full Paper (self-paced)`
  const examId = paperExamId(year, date, shift, mode, subjectKey)

  const existing = await db.exam.findUnique({
    where: { id: examId },
    include: { _count: { select: { examQuestions: true } } },
  })

  // ---- gather the real paper (this year+date+shift) ----
  const subjects = await db.subject.findMany({ select: { id: true, key: true } })
  const keyById = new Map(subjects.map((s) => [s.id, s.key]))

  const all = await db.question.findMany({
    where: {
      sourceYear: year,
      sourceShift: shift,
      ...(date ? { OR: [{ sourceDate: { startsWith: date } }, { sourceDate: date }] } : {}),
      verificationStatus: { not: 'rejected' },
      publicId: { startsWith: 'PYQ' },
    },
    select: { id: true, publicId: true, subjectId: true, sourceQuestionNumber: true },
    take: 20_000,
  })
  const canonical = all.filter((q) => isCanonicalPyqId(q.publicId))
  all.length = 0
  all.push(...canonical)
  if (all.length === 0) throw new HttpError(404, `No questions found for ${dateLabel} ${shift}`)

  const subjectCounts: Record<string, number> = {}
  for (const q of all) {
    const sk = keyById.get(q.subjectId) ?? 'other'
    subjectCounts[sk] = (subjectCounts[sk] ?? 0) + 1
  }
  const fullAssessment = assessPaper(year, all.length, subjectCounts)
  const assessment: PaperAssessment = subjectKey
    ? {
        completeness: (subjectCounts[subjectKey] ?? 0) > fullAssessment.expectedTotal / 3
          ? 'inflated'
          : (subjectCounts[subjectKey] ?? 0) < fullAssessment.expectedTotal / 3
            ? 'incomplete'
            : 'complete',
        expectedTotal: Math.round(fullAssessment.expectedTotal / 3),
        optionalNumerical: fullAssessment.optionalNumerical,
        maxMarks: 100,
        warnings: fullAssessment.warnings.filter((w) => w.startsWith(subjectKey) || w.startsWith('Optional numerical')),
      }
    : fullAssessment
  if (all.length > 90 && !allowInflated) {
    throw new HttpError(
      422,
      `This shift has ${all.length} questions in the bank — more than any real JEE Main paper (max 90). ` +
        'Duplicates are included. Confirm to take it as-is, or pick another shift.'
    )
  }

  // Authentic order: continuous papers are globally numbered (1-90 / 1-75),
  // so the question number IS the paper order. Per-subject papers number each
  // subject 1-30, so fall back to the section order P -> C -> M.
  const perSubjectMins = new Map<string, number>()
  for (const q of all) {
    const sk = keyById.get(q.subjectId) ?? 'other'
    const n = q.sourceQuestionNumber ?? 9999
    perSubjectMins.set(sk, Math.min(perSubjectMins.get(sk) ?? 9999, n))
  }
  const continuous = [...perSubjectMins.values()].filter((m) => m <= 5).length <= 1

  const orderOfKey = new Map(SUBJECT_ORDER.map((k, i) => [k, i]))
  all.sort((a, b) => {
    if (continuous) {
      const na = a.sourceQuestionNumber ?? 9999
      const nb = b.sourceQuestionNumber ?? 9999
      if (na !== nb) return na - nb
      return a.id.localeCompare(b.id)
    }
    const sa = orderOfKey.get(keyById.get(a.subjectId) ?? 'other') ?? 99
    const sb = orderOfKey.get(keyById.get(b.subjectId) ?? 'other') ?? 99
    if (sa !== sb) return sa - sb
    const na = a.sourceQuestionNumber ?? 9999
    const nb = b.sourceQuestionNumber ?? 9999
    if (na !== nb) return na - nb
    return a.id.localeCompare(b.id)
  })

  const selected = subjectKey ? all.filter((q) => keyById.get(q.subjectId) === subjectKey) : all
  if (selected.length === 0) throw new HttpError(404, `No ${subjectLabel} questions found for ${dateLabel} ${shift}`)

  // 2021–2024 papers carry the optional-numerical rule in their pattern
  // (attempt any 5 of 10 numericals per subject, max 300).
  const patternKey = yearHasOptionalNumerical(year) ? 'jee-main-pre2025' : 'jee-main-2025'
  const pattern =
    (await db.examPattern.findUnique({ where: { key: patternKey } })) ??
    (await db.examPattern.findUnique({ where: { key: 'jee-main-2025' } }))
  if (!pattern) throw new HttpError(500, 'Exam pattern missing')

  const durationMinutes = subjectKey
    ? (mode === 'simulated' ? SUBJECT_SIM_DURATION : SUBJECT_FULL_DURATION)
    : (mode === 'simulated' ? SIM_DURATION : FULL_DURATION)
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
          description: subjectLabel
            ? `Only the ${subjectLabel} questions from the REAL JEE Main ${dateLabel} ${shift} shift — ${selected.length} authentic questions in original order, ${durationMinutes} minutes, +4/−1.`
            : mode === 'simulated'
              ? `The REAL original JEE Main ${dateLabel} ${shift} paper — ${all.length} authentic questions in original order, 180 minutes, +4/−1.`
              : `The REAL original JEE Main ${dateLabel} ${shift} paper — ${all.length} authentic questions, self-paced.`,
          kind: 'pyq_year',
          subjectKey,
          patternId: pattern.id,
          year,
          config: {
            paperKey: examId,
            year,
            date,
            shift,
            mode,
            subjectKey,
            durationMinutes,
            authentic: true,
            completeness: assessment.completeness,
            expectedTotal: assessment.expectedTotal,
            optionalNumerical: assessment.optionalNumerical,
            selfPaced: mode === 'full',
          } as unknown as Prisma.InputJsonValue,
          isPublished: true,
          createdById: input.createdById ?? null,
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

  // Rebuild question rows when the shared exam predates the canonical
  // composition fix (inflated duplicate sets / missing questions).
  // Attempts keep their answers via examQuestion cascade only when rows
  // are replaced, so only rebuild when the set actually differs and no
  // attempt has answers yet; otherwise serve the existing set.
  const current = existing ?? (await db.exam.findUnique({ where: { id: examId } }))
  if (!current) throw new HttpError(500, 'Paper exam could not be created')
  const haveRows = await db.examQuestion.findMany({
    where: { examId },
    select: { questionId: true },
  })
  const haveIds = new Set(haveRows.map((r) => r.questionId))
  const wantIds = new Set(questionRows.map((r) => r.questionId))
  const sameSet = haveIds.size === wantIds.size && [...wantIds].every((id) => haveIds.has(id))
  if (!sameSet) {
    const answered = await db.examAttemptAnswer.count({
      where: { examQuestion: { examId } },
    })
    if (haveRows.length === 0 || answered === 0) {
      await db.examQuestion.deleteMany({ where: { examId } })
      await db.examQuestion.createMany({ data: questionRows, skipDuplicates: false })
    } else {
      return {
        examId,
        title: current.title,
        questionCount: haveRows.length,
        reused: true,
        mode,
        subjectKey,
        durationMinutes,
        ...assessPaper(year, haveRows.length),
      }
    }
  }

  return {
    examId,
    title,
    questionCount: questionRows.length,
    reused: !created,
    mode,
    subjectKey,
    durationMinutes,
    ...assessment,
  }
}
