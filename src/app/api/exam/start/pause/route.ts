import { NextRequest } from 'next/server'
import { readJsonBody } from '@/lib/jsonBody'
import { db } from '@/lib/db'
import { requireUser, jsonError, HttpError, rateLimit } from '@/lib/auth'
import {
  getPauseState, pauseConfigName, resumePausedAttempt, isPausableExam,
  type PauseState,
} from '@/lib/examService'
import type { Prisma } from '@prisma/client'

/**
 * POST /api/exam/start/pause { attemptId, action: 'pause' | 'resume' }
 *
 * Pause/resume for self-paced & custom tests only (timed full mocks and
 * PYQ simulations reject with 403). Pausing freezes the clock: the pause
 * instant is stored server-side and resume shifts the authoritative
 * endsAt by the paused duration. Pressing Start on a paused exam also
 * auto-resumes it (see ../route.ts).
 *
 * Storage is a sentinel SavedTestConfig row until ExamAttempt gains
 * pausedAt/totalPausedSeconds columns — see examService pause notes.
 * Limits: 10 pauses per attempt, 7 days max shift per pause.
 */
const MAX_PAUSES = 10

export async function POST(req: NextRequest) {
  try {
    const user = await requireUser()
    await rateLimit(`exam-pause:${user.id}`, 30, 60_000)
    const body = await readJsonBody(req)
    const attemptId = String(body.attemptId ?? '')
    const action = body.action === 'resume' ? 'resume' : body.action === 'pause' ? 'pause' : null
    if (!attemptId || !action) throw new HttpError(400, 'attemptId and action (pause|resume) are required')

    const attempt = await db.examAttempt.findUnique({
      where: { id: attemptId },
      include: { exam: { select: { kind: true, config: true, title: true } } },
    })
    if (!attempt || attempt.userId !== user.id) throw new HttpError(404, 'Attempt not found')
    if (attempt.status !== 'in_progress') throw new HttpError(409, 'Attempt is not in progress')
    if (!isPausableExam(attempt.exam)) {
      throw new HttpError(403, 'Only self-paced and custom tests can be paused — timed mocks run to the deadline.')
    }

    if (action === 'resume') {
      const resumed = await resumePausedAttempt(user.id, attempt)
      if (!resumed) throw new HttpError(409, 'Attempt is not paused')
      return Response.json({
        ok: true,
        paused: false,
        attemptId,
        endsAt: resumed.endsAt.toISOString(),
        shiftedSeconds: resumed.shiftedSeconds,
        remainingSeconds: Math.max(0, Math.round((resumed.endsAt.getTime() - Date.now()) / 1000)),
      })
    }

    // action === 'pause'
    const existing = await getPauseState(user.id, attemptId)
    if (existing) {
      return Response.json({ ok: true, paused: true, attemptId, pausedAt: existing.pausedAt, alreadyPaused: true })
    }
    if (attempt.endsAt.getTime() <= Date.now()) {
      throw new HttpError(409, 'Exam time is already over — it will be auto-graded.')
    }
    const prior = await db.savedTestConfig.findFirst({
      where: { userId: user.id, name: pauseConfigName(attemptId) },
      select: { id: true, config: true },
    })
    const priorCount = ((prior?.config ?? {}) as Partial<PauseState>).pauseCount ?? 0
    if (priorCount >= MAX_PAUSES) throw new HttpError(429, `Pause limit reached (${MAX_PAUSES} per attempt).`)

    const state: PauseState = {
      attemptId,
      pausedAt: new Date().toISOString(),
      pauseCount: priorCount + 1,
      totalPausedSeconds: ((prior?.config ?? {}) as Partial<PauseState>).totalPausedSeconds ?? 0,
    }
    if (prior) {
      await db.savedTestConfig.update({
        where: { id: prior.id },
        data: { config: state as unknown as Prisma.InputJsonValue },
      })
    } else {
      await db.savedTestConfig.create({
        data: {
          userId: user.id,
          name: pauseConfigName(attemptId),
          config: state as unknown as Prisma.InputJsonValue,
        },
      })
    }
    return Response.json({
      ok: true,
      paused: true,
      attemptId,
      pausedAt: state.pausedAt,
      pauseCount: state.pauseCount,
      remainingSeconds: Math.max(0, Math.round((attempt.endsAt.getTime() - Date.now()) / 1000)),
    })
  } catch (err) {
    return jsonError(err)
  }
}
