import { NextRequest } from 'next/server'
import { readJsonBody } from '@/lib/jsonBody'
import { db, dbClient } from '@/lib/db'
import { jsonError, HttpError, rateLimit, clientIp } from '@/lib/auth'
import { guestConfigOf, verifyGuestToken } from '@/lib/examService'
import { gradeAttempt, type ExtendedExamPatternConfig, type GradeableAnswer } from '@/lib/exam'
import { clearGuestMockCookie } from '@/lib/inTest'

/**
 * POST /api/exam/answer/guest-grade { examId, guestToken, answers: [...] }
 *
 * One-shot server-side grading for a guest mock. The token must match the
 * hash stored in the exam config; only exams flagged guest:true can be
 * graded here (a real catalog exam id + guessed token gets nowhere).
 * Answer keys are revealed only in this post-submit response, same as the
 * signed-in result screen. A second grading call is rejected (409).
 */
export async function POST(req: NextRequest) {
  try {
    await rateLimit(`guest-grade:${clientIp(req)}`, 12, 60_000)
    const body = await readJsonBody(req)
    const examId = String(body.examId ?? '')
    const token = String(body.guestToken ?? '')
    if (!examId || !token) throw new HttpError(400, 'examId and guestToken are required')

    const exam = await db.exam.findUnique({
      where: { id: examId },
      select: {
        id: true, config: true,
        pattern: { select: { config: true } },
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
    })
    const guestCfg = exam ? guestConfigOf(exam) : null
    if (!exam || !guestCfg || !verifyGuestToken(token, guestCfg.guestTokenHash)) {
      throw new HttpError(404, 'Guest mock not found')
    }
    if (guestCfg.guestGradedAt) {
      throw new HttpError(409, 'This guest mock was already graded — start a fresh sample to try again.')
    }

    const validIds = new Set(exam.examQuestions.map((eq) => eq.id))
    const answers = new Map<string, GradeableAnswer>()
    for (const a of Array.isArray(body.answers) ? body.answers.slice(0, 100) : []) {
      const id = String(a?.examQuestionId ?? '')
      if (!validIds.has(id)) continue
      answers.set(id, {
        selectedOptions: Array.isArray(a.selectedOptions)
          ? a.selectedOptions.map(Number).filter((n: number) => !isNaN(n)).slice(0, 8)
          : null,
        numericalValue:
          a.numericalValue !== undefined && a.numericalValue !== null
            ? String(a.numericalValue).slice(0, 32)
            : null,
      })
    }

    const pattern = exam.pattern.config as unknown as ExtendedExamPatternConfig
    const graded = gradeAttempt(
      exam.examQuestions.map((eq) => ({
        examQuestionId: eq.id,
        section: eq.section,
        type: eq.question.type,
        correctOptions: Array.isArray(eq.question.correctOptions) ? (eq.question.correctOptions as number[]) : null,
        numericalAnswer: eq.question.numericalAnswer ?? null,
        numericalTolerance: eq.question.numericalTolerance ?? 0.01,
        tags: eq.question.tags,
      })),
      answers,
      pattern
    )

    // Atomically claim the one-shot grading BEFORE keys are revealed:
    // two concurrent calls used to both pass the guestGradedAt check, so
    // the second could re-grade with corrected answers. The conditional
    // UPDATE only wins for the first caller.
    const late = Date.now() > new Date(guestCfg.guestEndsAt).getTime() + 5 * 60_000
    const claimed = await dbClient().$executeRaw`
      update exams
         set config = coalesce(config, '{}'::jsonb) || jsonb_build_object('guestGradedAt', ${new Date().toISOString()}::text)
       where id = ${exam.id} and not (coalesce(config, '{}'::jsonb) ? 'guestGradedAt')`
    if (claimed === 0) {
      throw new HttpError(409, 'This guest mock was already graded — start a fresh sample to try again.')
    }

    const byEq = new Map(exam.examQuestions.map((eq) => [eq.id, eq]))
    const res = Response.json({
      guest: true,
      totalMarks: graded.totalMarks,
      maxMarks: graded.maxMarks,
      sections: graded.sections,
      warnings: graded.warnings,
      late,
      questions: graded.questions.map((g) => {
        const eq = byEq.get(g.examQuestionId)!
        const a = answers.get(g.examQuestionId)
        return {
          examQuestionId: g.examQuestionId,
          section: g.section,
          type: g.type,
          attempted: g.attempted,
          isCorrect: g.isCorrect,
          marks: g.marks,
          maxMarks: g.maxMarks,
          selectedOptions: a?.selectedOptions ?? null,
          numericalValue: a?.numericalValue ?? null,
          // revealed only after submission, like the signed-in result screen
          correctOptions: Array.isArray(eq.question.correctOptions) ? eq.question.correctOptions : null,
          numericalAnswer: eq.question.numericalAnswer ?? null,
        }
      }),
    })
    res.headers.append('Set-Cookie', clearGuestMockCookie())
    return res
  } catch (err) {
    return jsonError(err)
  }
}
