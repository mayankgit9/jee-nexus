import { NextRequest } from 'next/server'
import { db, dbClient } from '@/lib/db'
import { requireUser, jsonError, HttpError, rateLimit } from '@/lib/auth'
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
    await rateLimit(`exam-result:${user.id}`, 60, 60_000)
    const attemptId = req.nextUrl.searchParams.get('attemptId')

    if (!attemptId) {
      const attempts = await db.examAttempt.findMany({
        where: { userId: user.id },
        select: {
          id: true, status: true, totalMarks: true, maxMarks: true,
          timeSpentSeconds: true, startedAt: true, submittedAt: true,
          exam: { select: { title: true, kind: true } },
        },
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

    // Slim select: only fields the review payload reads (full question/
    // solution/option/image rows for 75–90 questions before).
    const attempt = await db.examAttempt.findUnique({
      where: { id: attemptId },
      select: {
        id: true, userId: true, status: true, startedAt: true, submittedAt: true,
        endsAt: true, totalMarks: true, maxMarks: true, timeSpentSeconds: true,
        exam: {
          select: {
            title: true, year: true, kind: true, config: true,
            pattern: { select: { name: true, config: true, durationMinutes: true } },
            examQuestions: {
              orderBy: { order: 'asc' },
              select: {
                id: true, order: true, section: true,
                question: {
                  select: {
                    id: true, publicId: true, type: true, text: true,
                    subtopic: true, difficulty: true, sourceYear: true,
                    numericalAnswer: true, numericalTolerance: true,
                    options: { select: { idx: true, text: true, isCorrect: true } },
                    images: {
                      where: { hidden: false },
                      select: { url: true, altText: true, kind: true },
                    },
                    chapter: { select: { name: true, key: true } },
                    solution: {
                      select: {
                        keyConcept: true, formulas: true, body: true,
                        commonMistakes: true, alternativeMethod: true,
                        verification: true, isAiGenerated: true,
                        reviewStatus: true, sourceReferences: true,
                        question: {
                          select: {
                            images: {
                              where: { hidden: false },
                              select: { kind: true, url: true, altText: true, caption: true },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        answers: {
          select: {
            examQuestionId: true, selectedOptions: true, numericalValue: true,
            isCorrect: true, marksAwarded: true, timeSpentSeconds: true,
            visited: true, markedForReview: true,
          },
        },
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
    const [bookmarks, mistakeEntries, peerRows] = await Promise.all([
      db.bookmark.findMany({
        where: { userId: user.id, questionId: { in: questionIds } },
        select: { questionId: true },
      }),
      db.mistakeEntry.findMany({
        where: { userId: user.id, questionId: { in: questionIds } },
        select: { questionId: true, category: true },
      }),
      // Peer aggregates in SQL: one row per exam question. Was up to
      // 10,000 raw peer answers folded in JS (and truncated past that).
      dbClient().$queryRawUnsafe(
        `select a.exam_question_id as "examQuestionId",
                count(*)::int as graded,
                count(*) filter (where a.is_correct = true)::int as correct,
                count(*) filter (where a.is_correct is distinct from true
                                   and coalesce(a.marks_awarded, 0) > 0)::int as partial,
                coalesce(sum(a.time_spent_seconds) filter (where a.time_spent_seconds > 0), 0)::int
                  as "timeSum",
                count(*) filter (where a.time_spent_seconds > 0)::int as "timeN"
           from exam_attempt_answers a
           join exam_attempts ea on ea.id = a.exam_attempt_id
          where a.exam_question_id = any($1::text[])
            and a.exam_attempt_id <> $2
            and a.is_correct is not null
            and ea.status in ('submitted', 'expired')
            and ea.user_id <> $3
          group by a.exam_question_id`,
        examQuestionIds,
        attempt.id,
        user.id
      ) as Promise<{
        examQuestionId: string; graded: number; correct: number
        partial: number; timeSum: number; timeN: number
      }[]>,
    ])
    const bookmarkedIds = new Set(bookmarks.map((b) => b.questionId))
    const mistakeCategoryByQuestionId = new Map(mistakeEntries.map((m) => [m.questionId, m.category]))
    const peerByExamQuestionId = new Map(peerRows.map((p) => [p.examQuestionId, p]))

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
          chapterKey: q.chapter.key,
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
        examKind: attempt.exam.kind,
        durationMinutes:
          ((attempt.exam.config ?? {}) as { durationMinutes?: number }).durationMinutes ??
          attempt.exam.pattern.durationMinutes,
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
