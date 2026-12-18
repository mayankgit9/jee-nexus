import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { requireUser, jsonError, HttpError } from '@/lib/auth'
import { autoGradeExpiredAttempts, resumePausedAttempt, isPausableExam } from '@/lib/examService'
import { assessPaper, resolveOptionalNumerical, JEE_MAIN_2025_PATTERN, type ExtendedExamPatternConfig } from '@/lib/exam'

/**
 * POST /api/exam/start — create an ExamAttempt for the user.
 * Returns the questions WITHOUT answers plus the server-authoritative deadline.
 */
export async function POST(req: NextRequest) {
  try {
    const user = await requireUser()
    const { examId } = await req.json()
    if (!examId) throw new HttpError(400, 'examId is required')

    const exam = await loadExam(String(examId))
    if (!exam || !exam.isPublished) throw new HttpError(404, 'Exam not found')

    // Which of this paper's questions the user already bookmarked, so the
    // runner can render correct initial bookmark state (not all-unbookmarked).
    const bookmarkRows = await db.bookmark.findMany({
      where: { userId: user.id, questionId: { in: exam.examQuestions.map((eq) => eq.question.id) } },
      select: { questionId: true },
    })
    const bookmarkedQuestionIds = bookmarkRows.map((b) => b.questionId)

    // Grade any expired attempts first (including a stale attempt on THIS
    // exam, which previously stayed 'in_progress' forever next to the new one).
    await autoGradeExpiredAttempts(user.id).catch(() => [])

    // Resume an in-progress attempt if still within time. A paused attempt
    // auto-resumes here: endsAt shifts by the paused duration first.
    const existing = await db.examAttempt.findFirst({
      where: { userId: user.id, examId: exam.id, status: 'in_progress' },
      include: { answers: true },
    })
    if (existing) {
      const unpaused = await resumePausedAttempt(user.id, existing).catch(() => null)
      if (unpaused) existing.endsAt = unpaused.endsAt
      if (existing.endsAt.getTime() > Date.now()) {
        const resumed = formatAttempt(exam, existing, bookmarkedQuestionIds)
        const cfgDur = ((exam.config ?? {}) as { durationMinutes?: number }).durationMinutes
        resumed.exam.durationMinutes = Math.min(240, Math.max(5, cfgDur ?? exam.pattern.durationMinutes))
        return Response.json({
          ...resumed,
          ...(unpaused ? { resumedFromPause: true, pausedSeconds: unpaused.shiftedSeconds } : {}),
        })
      }
      // Still expired after unpausing (deadline passed before the pause):
      // it was auto-graded above or will be on the next list/start call.
    }

    // Custom tests may override duration via their config; pattern duration is the fallback
    const examConfig = (exam.config ?? {}) as { durationMinutes?: number }
    const durationMinutes = Math.min(240, Math.max(5, examConfig.durationMinutes ?? exam.pattern.durationMinutes))
    const endsAt = new Date(Date.now() + durationMinutes * 60 * 1000)
    const attempt = await db.examAttempt.create({
      data: { userId: user.id, examId: exam.id, endsAt, status: 'in_progress' },
      include: { answers: true },
    })
    const payload = formatAttempt(exam, attempt, bookmarkedQuestionIds)
    // report the EFFECTIVE duration (config override wins), not the pattern default —
    // the timer itself is server-authoritative via endsAt/serverNow
    payload.exam.durationMinutes = durationMinutes
    return Response.json(payload)
  } catch (err) {
    return jsonError(err)
  }
}

async function loadExam(id: string) {
  return db.exam.findUnique({
    where: { id },
    include: {
      pattern: true,
      examQuestions: {
        orderBy: { order: 'asc' },
        include: { question: { include: { options: true, images: { where: { hidden: false } }, subject: true, chapter: true } } },
      },
    },
  })
}

type ExamWithQuestions = NonNullable<Awaited<ReturnType<typeof loadExam>>>

function formatAttempt(
  exam: ExamWithQuestions,
  attempt: {
    id: string
    endsAt: Date
    answers: { examQuestionId: string; selectedOptions: unknown; numericalValue: string | null; visited: boolean; markedForReview: boolean }[]
  },
  bookmarkedQuestionIds: string[] = []
) {
  const pattern = exam.pattern.config as Record<string, unknown>
  const savedAnswers: Record<string, { selectedOptions?: number[]; numericalValue?: string; visited: boolean; markedForReview?: boolean }> = {}
  for (const a of attempt.answers) {
    savedAnswers[a.examQuestionId] = {
      selectedOptions: Array.isArray(a.selectedOptions) ? (a.selectedOptions as number[]) : undefined,
      numericalValue: a.numericalValue ?? undefined,
      visited: a.visited,
      markedForReview: a.markedForReview,
    }
  }
  const examCfg = (exam.config ?? {}) as { year?: number; mode?: string }
  const examYear = exam.year ?? examCfg.year ?? null
  const optionalNumerical = resolveOptionalNumerical(
    pattern as unknown as ExtendedExamPatternConfig,
    examYear
  )
  const warnings =
    exam.kind === 'pyq_year' && examYear
      ? assessPaper(examYear, exam.examQuestions.length).warnings
      : optionalNumerical
        ? [
            `Optional numerical rule: attempt any ${optionalNumerical.attemptAny} of ${optionalNumerical.printedPerSubject} numerical questions per subject — only the first ${optionalNumerical.attemptAny} attempted per subject count.`,
          ]
        : []
  // Exact marking from the pattern config, with JEE defaults filling any
  // gaps in legacy pattern rows — the client must not hard-code +4/-1.
  const rawMarking = (pattern.marking ?? {}) as Partial<typeof JEE_MAIN_2025_PATTERN.marking>
  const marking = {
    mcqSingle: { ...JEE_MAIN_2025_PATTERN.marking.mcqSingle, ...rawMarking.mcqSingle },
    mcqMulti: { ...JEE_MAIN_2025_PATTERN.marking.mcqMulti, ...rawMarking.mcqMulti },
    numerical: { ...JEE_MAIN_2025_PATTERN.marking.numerical, ...rawMarking.numerical },
  }
  return {
    attemptId: attempt.id,
    bookmarkedQuestionIds,
    // Self-paced/custom attempts may pause (POST /api/exam/start/pause);
    // timed full mocks and PYQ simulations may not.
    pausable: isPausableExam(exam),
    optionalNumerical,
    warnings,
    exam: {
      id: exam.id,
      title: exam.title,
      durationMinutes: exam.pattern.durationMinutes,
      pattern: { name: exam.pattern.name, ...pattern, marking },
    },
    endsAt: attempt.endsAt.toISOString(),
    serverNow: new Date().toISOString(),
    savedAnswers,
    questions: exam.examQuestions.map((eq) => ({
      examQuestionId: eq.id,
      order: eq.order,
      section: eq.section,
      question: {
        id: eq.question.id,
        publicId: eq.question.publicId,
        type: eq.question.type,
        text: eq.question.text,
        options: [...eq.question.options].sort((a, b) => a.idx - b.idx).map((o) => ({ idx: o.idx, text: o.text })),
        images: eq.question.images
          .filter((i) => i.kind === 'question')
          .map((i) => ({ url: i.url, altText: i.altText, caption: i.caption ?? undefined, isOriginalExamImage: i.isOriginalExamImage })),
        difficulty: eq.question.difficulty,
        chapterName: eq.question.chapter.name,
        sourceYear: eq.question.sourceYear,
        sourceShift: eq.question.sourceShift,
      },
    })),
  }
}
