import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { requireUser, jsonError, HttpError } from '@/lib/auth'
import { toPublicSolution } from '@/lib/questions'
import { resolveOptionalNumerical } from '@/lib/exam'
import type { ExamPatternConfig } from '@/lib/types'

/**
 * GET /api/exam/result?attemptId=... — full result + question-wise review with solutions.
 * GET /api/exam/result — list the user's attempt history.
 */
export async function GET(req: NextRequest) {
  try {
    const user = await requireUser()
    const attemptId = req.nextUrl.searchParams.get('attemptId')

    if (!attemptId) {
      const attempts = await db.examAttempt.findMany({
        where: { userId: user.id },
        include: { exam: { select: { title: true, kind: true } } },
        orderBy: { startedAt: 'desc' },
        take: 50,
      })
      return Response.json({
        attempts: attempts.map((a) => ({
          id: a.id,
          examTitle: a.exam.title,
          kind: a.exam.kind,
          status: a.status,
          totalMarks: a.totalMarks,
          maxMarks: a.maxMarks,
          timeSpentSeconds: a.timeSpentSeconds,
          startedAt: a.startedAt,
          submittedAt: a.submittedAt,
        })),
      })
    }

    const attempt = await db.examAttempt.findUnique({
      where: { id: attemptId },
      include: {
        exam: {
          include: {
            pattern: true,
            examQuestions: {
              orderBy: { order: 'asc' },
              include: {
                question: {
                  include: {
                    options: true,
                    images: { where: { hidden: false } },
                    subject: true,
                    chapter: true,
                    solution: { include: { question: { include: { images: { where: { hidden: false } } } } } },
                  },
                },
              },
            },
          },
        },
        answers: true,
      },
    })
    if (!attempt || attempt.userId !== user.id) throw new HttpError(404, 'Attempt not found')
    // Anti-cheat: a live (in_progress) attempt must never expose correct
    // options, marks or solutions — the client could fetch answers mid-exam
    // and submit them through /api/exam/answer. Review is only available
    // once the attempt is graded (submitted/expired).
    if (attempt.status === 'in_progress') {
      throw new HttpError(409, 'Attempt still in progress — review opens after submission')
    }

    const byExamQuestionId = new Map(attempt.answers.map((a) => [a.examQuestionId, a]))
    const questionIds = attempt.exam.examQuestions.map((eq) => eq.question.id)
    const examQuestionIds = attempt.exam.examQuestions.map((eq) => eq.id)

    // Review extras in three batched queries: the student's bookmarks and
    // mistake tags for these questions, plus peer performance on the same
    // exam questions (other submitted attempts of this exam; own attempt
    // excluded). Peer stats are only surfaced with >= 3 graded peer
    // answers — below that the payload says so instead of inventing a %.
    const [bookmarks, mistakeEntries, peerAnswers] = await Promise.all([
      db.bookmark.findMany({
        where: { userId: user.id, questionId: { in: questionIds } },
        select: { questionId: true },
      }),
      db.mistakeEntry.findMany({
        where: { userId: user.id, questionId: { in: questionIds } },
        select: { questionId: true, category: true },
      }),
      db.examAttemptAnswer.findMany({
        where: {
          examQuestionId: { in: examQuestionIds },
          examAttemptId: { not: attempt.id },
          isCorrect: { not: null },
          // peers = other students; own retakes of the same exam excluded
          examAttempt: { status: { in: ['submitted', 'expired'] }, userId: { not: user.id } },
        },
        select: { examQuestionId: true, isCorrect: true, marksAwarded: true, timeSpentSeconds: true },
        orderBy: { updatedAt: 'desc' },
        take: 10000,
      }),
    ])
    const bookmarkedIds = new Set(bookmarks.map((b) => b.questionId))
    const mistakeCategoryByQuestionId = new Map(mistakeEntries.map((m) => [m.questionId, m.category]))
    const peerByExamQuestionId = new Map<string, { graded: number; correct: number; partial: number; timeSum: number; timeN: number }>()
    for (const p of peerAnswers) {
      const e = peerByExamQuestionId.get(p.examQuestionId) ??
        { graded: 0, correct: 0, partial: 0, timeSum: 0, timeN: 0 }
      e.graded++
      if (p.isCorrect === true) e.correct++
      else if ((p.marksAwarded ?? 0) > 0) e.partial++
      if (p.timeSpentSeconds > 0) { e.timeSum += p.timeSpentSeconds; e.timeN++ }
      peerByExamQuestionId.set(p.examQuestionId, e)
    }

    const sectionTotals = new Map<string, { marks: number; max: number; correct: number; partial: number; wrong: number; unattempted: number }>()
    // Section max honours the optional-numerical cap (2021–2024 papers:
    // only attemptAny numericals per subject count toward the max, so a
    // 30-question subject maxes at 100, not 120) — same rule submit uses.
    const patternConfig = attempt.exam.pattern.config as unknown as ExamPatternConfig
    const optionalRule = resolveOptionalNumerical(patternConfig, attempt.exam.year)
    const numericalSlotsUsed = new Map<string, number>()

    const review = attempt.exam.examQuestions.map((eq) => {
      const q = eq.question
      const ans = byExamQuestionId.get(eq.id)
      const sec = sectionTotals.get(eq.section) ?? { marks: 0, max: 0, correct: 0, partial: 0, wrong: 0, unattempted: 0 }
      sec.marks += ans?.marksAwarded ?? 0
      const graded = ans != null && ans.isCorrect !== null
      const qCorrectMarks =
        q.type === 'mcq_single' ? patternConfig.marking.mcqSingle.correct
          : q.type === 'mcq_multi' ? patternConfig.marking.mcqMulti.correct
            : patternConfig.marking.numerical.correct
      if (q.type === 'numerical' && optionalRule) {
        const used = numericalSlotsUsed.get(eq.section) ?? 0
        if (used < optionalRule.attemptAny) {
          sec.max += qCorrectMarks
          numericalSlotsUsed.set(eq.section, used + 1)
        }
      } else {
        sec.max += qCorrectMarks
      }
      // Partial credit (mcq_multi, marks > 0, not fully correct) is its own
      // bucket — it used to count as "correct" here but "incorrect" in
      // analytics and the result header.
      if (graded && ans.isCorrect === true) {
        sec.correct++
      } else if (graded && (ans.marksAwarded ?? 0) > 0) {
        sec.partial++
      } else if (graded) {
        sec.wrong++
      } else {
        // no graded answer row: either visited-but-skipped or never visited —
        // both are honestly unattempted
        sec.unattempted++
      }
      sectionTotals.set(eq.section, sec)

      const peer = peerByExamQuestionId.get(eq.id)
      const peerGraded = peer?.graded ?? 0
      const peerSufficient = peerGraded >= 3

      return {
        examQuestionId: eq.id,
        order: eq.order,
        section: eq.section,
        question: {
          id: q.id,
          publicId: q.publicId,
          type: q.type,
          text: q.text,
          options: [...q.options].sort((a, b) => a.idx - b.idx).map((o) => ({ idx: o.idx, text: o.text, isCorrect: o.isCorrect })),
          images: q.images.filter((i) => i.kind === 'question').map((i) => ({ url: i.url, altText: i.altText })),
          chapterName: q.chapter.name,
          subtopic: q.subtopic,
          difficulty: q.difficulty,
          sourceYear: q.sourceYear,
          numericalAnswer: q.numericalAnswer,
          numericalTolerance: q.numericalTolerance,
        },
        yourAnswer: {
          selectedOptions: Array.isArray(ans?.selectedOptions) ? (ans.selectedOptions as number[]) : [],
          numericalValue: ans?.numericalValue ?? null,
          isCorrect: ans?.isCorrect ?? null,
          marksAwarded: ans?.marksAwarded ?? 0,
          timeSpentSeconds: ans?.timeSpentSeconds ?? 0,
          visited: ans?.visited ?? false,
          markedForReview: ans?.markedForReview ?? false,
        },
        bookmarked: bookmarkedIds.has(q.id),
        mistakeCategory: mistakeCategoryByQuestionId.get(q.id) ?? null,
        peer: {
          attempts: peerGraded,
          sufficient: peerSufficient,
          percentCorrect: peerSufficient ? Math.round((100 * (peer?.correct ?? 0)) / peerGraded) : null,
          percentPartial: peerSufficient ? Math.round((100 * (peer?.partial ?? 0)) / peerGraded) : null,
          avgTimeSeconds:
            peerSufficient && peer && peer.timeN > 0 ? Math.round(peer.timeSum / peer.timeN) : null,
        },
        solution: q.solution ? toPublicSolution(q.solution) : null,
      }
    })

    return Response.json({
      attempt: {
        id: attempt.id,
        examTitle: attempt.exam.title,
        patternName: attempt.exam.pattern.name,
        status: attempt.status,
        startedAt: attempt.startedAt,
        submittedAt: attempt.submittedAt,
        endsAt: attempt.endsAt,
        totalMarks: attempt.totalMarks,
        maxMarks: attempt.maxMarks,
        timeSpentSeconds: attempt.timeSpentSeconds,
      },
      sections: [...sectionTotals.entries()].map(([key, v]) => ({ key, ...v })),
      review,
    })
  } catch (err) {
    return jsonError(err)
  }
}
