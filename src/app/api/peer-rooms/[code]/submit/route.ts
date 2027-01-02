import { NextRequest } from 'next/server'
import { readJsonBody } from '@/lib/jsonBody'
import { db } from '@/lib/db'
import { jsonError, HttpError, rateLimit } from '@/lib/auth'
import { gradeAttempt, type ExtendedExamPatternConfig, type GradeableAnswer } from '@/lib/exam'
import {
  ROOM_SUBMIT_GRACE_MS,
  effectiveRoomStatus,
  getRoomByCode,
  listParticipants,
  normalizeRoomCode,
  seatForToken,
  submitSeat,
} from '@/lib/peerRooms'

/**
 * POST /api/peer-rooms/[code]/submit { answers: [{examQuestionId,
 * selectedOptions, numericalValue}] } — one-shot server-side grading for
 * the seat (same gradeAttempt + optional-numerical cap as guest grading,
 * with the paper year so 2021–2024 papers max at 300). The score lands on
 * the room leaderboard immediately; correct answers are revealed only in
 * this response, to this seat. A second submit is 409.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  try {
    const code = normalizeRoomCode((await params).code)
    const room = await getRoomByCode(code)
    if (!room) throw new HttpError(404, 'Room not found — it may have expired.')
    const participants = await listParticipants(room.id)
    const seat = seatForToken(participants, req.headers.get('x-peer-token'))
    if (seat.status === 'submitted') {
      throw new HttpError(409, 'You already submitted in this room — your score is on the leaderboard.')
    }
    if (effectiveRoomStatus(room) === 'lobby') {
      throw new HttpError(409, 'The host has not started the test yet.')
    }
    const endsAtMs = room.ends_at ? new Date(room.ends_at).getTime() : null
    const late = endsAtMs !== null && Date.now() > endsAtMs
    if (endsAtMs !== null && Date.now() > endsAtMs + ROOM_SUBMIT_GRACE_MS) {
      throw new HttpError(410, 'The submission window for this room has closed.')
    }
    await rateLimit(`peer-room-submit:${seat.id}`, 6, 60_000)
    const body = await readJsonBody(req, { allowEmpty: true })

    const exam = await db.exam.findUnique({
      where: { id: room.exam_id },
      select: {
        id: true, year: true, config: true,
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
    if (!exam) throw new HttpError(500, 'Room paper could not be loaded')

    const validIds = new Set(exam.examQuestions.map((eq) => eq.id))
    const answers = new Map<string, GradeableAnswer>()
    const snapshot: { examQuestionId: string; selectedOptions: number[] | null; numericalValue: string | null }[] = []
    for (const a of Array.isArray(body.answers) ? body.answers.slice(0, 200) : []) {
      const id = String(a?.examQuestionId ?? '')
      if (!validIds.has(id) || answers.has(id)) continue
      const entry = {
        selectedOptions: Array.isArray(a.selectedOptions)
          ? a.selectedOptions.map(Number).filter((n: number) => Number.isInteger(n) && n >= 0 && n < 8).slice(0, 8)
          : null,
        numericalValue:
          a.numericalValue !== undefined && a.numericalValue !== null && String(a.numericalValue).trim() !== ''
            ? String(a.numericalValue).slice(0, 32)
            : null,
      }
      answers.set(id, entry)
      snapshot.push({ examQuestionId: id, ...entry })
    }

    const pattern = exam.pattern.config as unknown as ExtendedExamPatternConfig
    const examCfg = (exam.config ?? {}) as { year?: number }
    const graded = gradeAttempt(
      exam.examQuestions.map((eq) => ({
        examQuestionId: eq.id,
        section: eq.section,
        type: eq.question.type,
        correctOptions: Array.isArray(eq.question.correctOptions) ? (eq.question.correctOptions as number[]) : null,
        // Grade with the REAL numerical answer always — withholding it
        // pre-deadline marked every numerical wrong (score + leaderboard
        // were wrong until a late submit). Reveal stays late-only below.
        numericalAnswer: eq.question.numericalAnswer ?? null,
        numericalTolerance: eq.question.numericalTolerance ?? 0.01,
        tags: eq.question.tags,
      })),
      answers,
      pattern,
      { examYear: exam.year ?? examCfg.year ?? null }
    )
    const correctCount = graded.questions.filter((g) => g.isCorrect === true).length
    const attemptedCount = graded.questions.filter((g) => g.attempted).length

    const won = await submitSeat(seat.id, {
      totalMarks: graded.totalMarks,
      maxMarks: graded.maxMarks,
      correctCount,
      attemptedCount,
      answeredCount: attemptedCount,
      answersJson: JSON.stringify(snapshot),
    })
    if (!won) {
      throw new HttpError(409, 'You already submitted in this room — your score is on the leaderboard.')
    }

    const byEq = new Map(exam.examQuestions.map((eq) => [eq.id, eq]))
    return Response.json({
      totalMarks: graded.totalMarks,
      maxMarks: graded.maxMarks,
      sections: graded.sections,
      warnings: graded.warnings,
      correctCount,
      attemptedCount,
      late,
      questions: graded.questions.map((g) => {
        const eq = byEq.get(g.examQuestionId)!
        const a = answers.get(g.examQuestionId)
        return {
          examQuestionId: g.examQuestionId,
          section: g.section,
          type: g.type,
          attempted: g.attempted,
          // Per-question verdict withheld until the room deadline passes:
          // an early submitter must not be able to relay which answers
          // were right to teammates still playing. Total/sections (the
          // leaderboard score) still ship immediately.
          isCorrect: late ? g.isCorrect : null,
          marks: late ? g.marks : null,
          maxMarks: g.maxMarks,
          counted: g.counted,
          selectedOptions: a?.selectedOptions ?? null,
          numericalValue: a?.numericalValue ?? null,
          // revealed only after submission, to this seat
          correctOptions: late && Array.isArray(eq.question.correctOptions) ? eq.question.correctOptions : null,
          numericalAnswer: late ? eq.question.numericalAnswer ?? null : null,
        }
      }),
    })
  } catch (err) {
    return jsonError(err)
  }
}
