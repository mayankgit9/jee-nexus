import { NextRequest } from 'next/server'
import { readJsonBody } from '@/lib/jsonBody'
import { dbClient } from '@/lib/db'
import { clientIp, getSessionUser, jsonError, HttpError, rateLimit } from '@/lib/auth'
import { toPublicSolution } from '@/lib/questions'
import { dualAnswerTag } from '@/lib/exam'
import { autoScheduleOnMistake, recordReview } from '@/lib/revision'
import { Prisma } from '@prisma/client'
import { assertGuestNotInMock, assertNotInTest } from '@/lib/inTest'
import { recordPracticeAttempt } from '@/lib/attempts'

function isCorrectMcqSingle(selected: number[], correct: number[]): boolean {
  return selected.length === 1 && correct.length === 1 && selected[0] === correct[0]
}

function isCorrectMcqMulti(selected: number[], correct: number[]): boolean {
  return selected.length !== correct.length ? false : (
    (() => {
      const s = [...new Set(selected)].sort()
      const c = [...new Set(correct)].sort()
      return s.length === selected.length && s.every((v, i) => v === c[i])
    })()
  )
}

const MISTAKE_CATEGORIES = [
  'conceptual', 'calculation', 'formula_forgotten', 'misread', 'time_management', 'incorrect_guess', 'other',
] as const

/**
 * Slim grading select. The old include fetched the full question row, all
 * option rows, the full solution, then the question AGAIN nested under
 * solution.question with every image row (audit columns included) — on
 * every submit and every library "Just show solution" reveal. Only the
 * fields grading + toPublicSolution read are selected now; option rows
 * collapse to a count (bounds check), images to visible solution figures.
 */
const gradingSelect = {
  id: true,
  type: true,
  correctOptions: true,
  numericalAnswer: true,
  numericalTolerance: true,
  tags: true,
  _count: { select: { options: true } },
  solution: {
    select: {
      keyConcept: true,
      formulas: true,
      body: true,
      commonMistakes: true,
      alternativeMethod: true,
      verification: true,
      isAiGenerated: true,
      reviewStatus: true,
      sourceReferences: true,
      question: {
        select: {
          publicId: true,
          images: {
            where: { hidden: false, kind: 'solution' },
            select: { kind: true, url: true, altText: true, caption: true },
          },
        },
      },
    },
  },
} satisfies Prisma.QuestionSelect


const PEER_MIN_SAMPLE = 10

/** Real peer distribution from recorded practice attempts. Percentages are
 *  only computed at/above the minimum sample — below it the client shows an
 *  honest "not enough attempts yet" instead of invented numbers. */
async function peerStatsFor(prisma: ReturnType<typeof dbClient>, questionId: string, optionCount: number) {
  const attempts = await prisma.attempt.findMany({
    where: { questionId, isCorrect: { not: null } },
    orderBy: { createdAt: 'desc' },
    take: 2000,
    select: { selectedOptions: true, isCorrect: true, timeSpentSeconds: true },
  }).catch(() => [])
  const total = attempts.length
  const enoughData = total >= PEER_MIN_SAMPLE
  if (!enoughData) {
    return { totalAttempts: total, enoughData: false, optionPercents: null, correctPercent: null, avgTimeSeconds: null }
  }
  const counts = new Array(Math.max(optionCount, 0)).fill(0)
  let correct = 0
  const times: number[] = []
  for (const a of attempts) {
    if (a.isCorrect) correct++
    if (Array.isArray(a.selectedOptions)) {
      for (const i of a.selectedOptions as number[]) if (i >= 0 && i < counts.length) counts[i]++
    }
    if (a.timeSpentSeconds > 0 && a.timeSpentSeconds <= 1800) times.push(a.timeSpentSeconds)
  }
  return {
    totalAttempts: total,
    enoughData: true,
    optionPercents: counts.map((c) => Math.round((c / total) * 100)),
    correctPercent: Math.round((correct / total) * 100),
    avgTimeSeconds: times.length >= PEER_MIN_SAMPLE
      ? Math.round(times.reduce((x, y) => x + y, 0) / times.length)
      : null,
  }
}

/** Submit an answer for a practice question: grade it server-side, record attempt, return solution.
 *  0019 additions: hintsUsed tracking, offline sync idempotency (clientKey),
 *  mistake-notebook auto-save, spaced-repetition hooks (revision mode). */
export async function POST(req: NextRequest) {
  try {
    const prisma = dbClient()
    const ip = clientIp(req)
    await rateLimit(`submit:${ip}`, 60, 60_000, prisma)

    const body = await readJsonBody(req)
    const questionId = String(body.questionId ?? '')
    const timeSpentSeconds = Math.max(0, Math.min(3600, Number(body.timeSpentSeconds ?? 0)))
    const hintsUsed = Math.max(0, Math.min(10, Number(body.hintsUsed ?? 0)))
    const mode = String(body.mode ?? 'practice') // practice | revision | notebook_retry
    const selfRating = ['easy', 'medium', 'difficult'].includes(body.selfRating) ? body.selfRating : null
    const clientKey = typeof body.clientKey === 'string' && body.clientKey.length >= 8 ? body.clientKey.slice(0, 64) : null

    const user = await getSessionUser()
    // Anti-cheat: no practice grading / solution reveal during a live
    // test (exam payloads carry question ids — this was a direct answer
    // oracle mid-mock). Guests are covered by the guest-mock cookie/IP
    // guard for the questions in their live sample mock.
    if (user) await assertNotInTest()
    else await assertGuestNotInMock(req, questionId)

    // OFFLINE SYNC IDEMPOTENCY: a client key already present means this exact
    // submission was synced before — return the graded result WITHOUT writing
    // a duplicate attempt (never lose nor double-record an offline attempt).
    if (user && clientKey) {
      const existing = await prisma.attempt.findFirst({ where: { clientKey, userId: user.id, questionId }, select: { id: true, isCorrect: true } })
      if (existing) {
        const question = await prisma.question.findUnique({
          where: { id: questionId },
          select: gradingSelect,
        })
        if (question) {
          return Response.json({
            result: {
              isCorrect: existing.isCorrect,
              correctOptions: Array.isArray(question.correctOptions) ? (question.correctOptions as number[]) : undefined,
              numericalAnswer: question.numericalAnswer ? Number(question.numericalAnswer) : undefined,
              numericalTolerance: question.numericalTolerance ? Number(question.numericalTolerance) : undefined,
              solution: question.solution ? toPublicSolution(question.solution) : null,
              peerStats: await peerStatsFor(prisma, question.id, question._count.options),
            },
            alreadySynced: true,
          })
        }
      }
    }

    const question = await prisma.question.findUnique({
      where: { id: questionId },
      select: gradingSelect,
    })
    if (!question) throw new HttpError(404, 'Question not found')

    // Bounds-check option indices against the question's actual options
    // (out-of-range indices were graded with 200 instead of a 400).
    if (Array.isArray(body.selectedOptions)) {
      const bad = body.selectedOptions.map(Number).some((n) => isNaN(n) || n < 0 || n >= question._count.options)
      if (bad) throw new HttpError(400, 'selectedOptions contains an out-of-range option index')
    }

    const ntaDropped = Array.isArray(question.tags) && question.tags.includes('nta-dropped')
    let isCorrect: boolean | null = null
    let submittedSomething = false
    let selectedOptions: number[] | null = null
    let numericalValue: string | null = null

    if (question.type === 'numerical') {
      const raw = String(body.numericalValue ?? '').trim()
      if (raw !== '') {
        submittedSomething = true
        numericalValue = raw
        const value = Number(raw)
        if (!isNaN(value) && question.numericalAnswer !== null) {
          const expected = Number(question.numericalAnswer)
          const tol = question.numericalTolerance !== null ? Number(question.numericalTolerance) : 0.01
          const dual = dualAnswerTag(question.tags)
          if (dual?.startsWith('dual-answer:')) {
            const spec = dual.slice('dual-answer:'.length)
            isCorrect = spec === 'any-non-negative-integer'
              ? Number.isInteger(value) && value >= 0
              : spec.split(',').some((a) => Math.abs(value - Number(a)) <= Math.max(tol, 1e-9))
          } else if (!isNaN(expected)) isCorrect = Math.abs(value - expected) <= Math.max(tol, 1e-9)
        }
      }
    } else {
      const selected = Array.isArray(body.selectedOptions) ? body.selectedOptions.map(Number).filter((n) => !isNaN(n)) : []
      if (selected.length > 0) {
        submittedSomething = true
        selectedOptions = selected
        const correct = Array.isArray(question.correctOptions) ? (question.correctOptions as number[]) : []
        const dual = dualAnswerTag(question.tags)
        isCorrect = dual?.startsWith('dual-answer-options:')
          ? selected.length === 1 && dual.slice('dual-answer-options:'.length).split(',').map(Number).includes(selected[0])
          : question.type === 'mcq_single' ? isCorrectMcqSingle(selected, correct) : isCorrectMcqMulti(selected, correct)
      }
    }

    if (ntaDropped && submittedSomething) isCorrect = true // NTA bonus: full marks to all
    const answerSnapshot = {
      selectedOptions: selectedOptions ?? undefined,
      numericalValue: numericalValue ?? undefined,
      at: new Date().toISOString(),
    } as unknown as Prisma.InputJsonValue

    // Record attempt for logged-in users ONLY when an actual answer was submitted
    // (browse-mode solution reveals pass no answer and must not pollute history).
    // One counted attempt per question per IST day (lib/attempts): a same-day
    // repeat still grades/reveals below and runs the revision hooks, it just
    // mints no extra XP-bearing row.
    let counted = false
    if (user && submittedSomething) {
      counted = await recordPracticeAttempt(prisma, {
        userId: user.id,
        questionId: question.id,
        selectedOptions,
        numericalValue,
        isCorrect,
        timeSpentSeconds,
        hintsUsed,
        clientKey,
      })

      // SPACED REPETITION: revision mode grades move the interval ladder for
      // every answer (correct stretches, wrong collapses). Practice mode only
      // schedules on mistakes (auto-add to the revision queue due tomorrow).
      if (mode === 'revision') {
        await recordReview(user.id, question.id, { wasCorrect: isCorrect === true, selfRating }, {
          hintsUsed,
          timeSpentSeconds,
        }).catch(() => {})
      } else if (isCorrect === false) {
        await autoScheduleOnMistake(user.id, question.id).catch(() => {})

        // MISTAKE NOTEBOOK auto-save: a wrong answer belongs in the notebook
        // (category editable later by the student). Not removed on later
        // correct answers — only mistakeCount/correctedAt are updated.
        const manualCategory = MISTAKE_CATEGORIES.includes(body.mistakeCategory) ? body.mistakeCategory : null
        await prisma.mistakeEntry.upsert({
          where: { userId_questionId: { userId: user.id, questionId: question.id } },
          update: {
            mistakeCount: { increment: 1 },
            lastMistakeAt: new Date(),
            correctedAt: null,
            lastAnswer: answerSnapshot,
            ...(manualCategory ? { category: manualCategory } : {}),
          },
          create: {
            userId: user.id,
            questionId: question.id,
            category: manualCategory ?? 'conceptual',
            lastAnswer: answerSnapshot,
          },
        }).catch(() => {})
      } else if (mode === 'notebook_retry' && isCorrect === true) {
        // Successful retry: mark the correction WITHOUT removing the entry
        // (the notebook keeps it for spaced repetition and history).
        await prisma.mistakeEntry.updateMany({
          where: { userId: user.id, questionId: question.id },
          data: { correctedAt: new Date() },
        }).catch(() => {})
        await recordReview(user.id, question.id, { wasCorrect: true, selfRating }, {
          hintsUsed,
          timeSpentSeconds,
        }).catch(() => {})
      }
    }

    // Guests get the answer + solution AFTER submitting an answer (or an
    // explicit library "Just show solution" reveal) — never before, so the
    // question payload itself stays leak-free. Rate limit above caps scraping.
    //
    // Retry-before-reveal (Marks-style, practice/PYQ/daily only — exam flows
    // never call this route): when the client asks to defer and the first
    // answer is wrong, return ONLY the verdict. No correct option, no
    // solution, no peer distribution in the payload until the student
    // retries correctly or explicitly reveals.
    const deferReveal =
      body.deferReveal === true && submittedSomething && isCorrect === false && body.revealSolution !== true
    if (deferReveal) {
      return Response.json({
        result: { isCorrect: false, counted, retryAvailable: true, solution: null, peerStats: null },
      })
    }
    const revealAnswers = submittedSomething || body.revealSolution === true
    return Response.json({
      result: {
        isCorrect: submittedSomething ? isCorrect : null,
        // false = same question already counted today (XP anti-farm) or guest
        counted,
        ...(revealAnswers ? {
          correctOptions: Array.isArray(question.correctOptions) ? (question.correctOptions as number[]) : undefined,
          numericalAnswer: question.numericalAnswer ? Number(question.numericalAnswer) : undefined,
          numericalTolerance: question.numericalTolerance ? Number(question.numericalTolerance) : undefined,
          solution: question.solution ? toPublicSolution(question.solution) : null,
          peerStats: await peerStatsFor(prisma, question.id, question._count.options),
        } : { solution: null, peerStats: null }),
      },
    })
  } catch (err) {
    return jsonError(err)
  }
}
