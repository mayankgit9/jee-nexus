import { NextRequest } from 'next/server'
import { readJsonBody } from '@/lib/jsonBody'
import { db, dbClient } from '@/lib/db'
import { requireUser, jsonError, HttpError, rateLimit } from '@/lib/auth'
import { gradeAttempt } from '@/lib/exam'
import type { ExamPatternConfig } from '@/lib/types'


/**
 * POST /api/exam/submit — final submission.
 * Server-authoritative: uses the stored endsAt; grading happens entirely server-side.
 * Late submissions (past deadline + grace) are graded as-is (saved answers only) and marked expired.
 */
export async function POST(req: NextRequest) {
  try {
    const user = await requireUser()
    await rateLimit(`exam-submit:${user.id}`, 10, 60_000)
    const { attemptId } = await readJsonBody(req)

    // Slim select: grading reads only these fields. The old include pulled
    // full question rows (text, tags, hashes…) for all 75–90 questions.
    const attempt = await db.examAttempt.findUnique({
      where: { id: String(attemptId) },
      select: {
        id: true, userId: true, status: true, endsAt: true, startedAt: true,
        exam: {
          select: {
            year: true,
            pattern: { select: { config: true, durationMinutes: true } },
            examQuestions: {
              orderBy: { order: 'asc' },
              select: {
                id: true, section: true,
                question: {
                  select: {
                    id: true, type: true, correctOptions: true,
                    numericalAnswer: true, numericalTolerance: true, tags: true,
                  },
                },
              },
            },
          },
        },
        answers: {
          select: { id: true, examQuestionId: true, selectedOptions: true, numericalValue: true },
        },
      },
    })
    if (!attempt || attempt.userId !== user.id) throw new HttpError(404, 'Attempt not found')
    // 'expired' is also a final state — re-submitting it used to re-grade
    // (and would now double-count mistake entries), so any non-live
    // attempt is closed. The conditional claim below covers the race.
    if (attempt.status !== 'in_progress') throw new HttpError(409, 'Already submitted')

    const pattern = attempt.exam.pattern.config as unknown as ExamPatternConfig
    const byExamQuestionId = new Map(attempt.answers.map((a) => [a.examQuestionId, a]))

    const now = Date.now()
    const expired = attempt.endsAt.getTime() + 30_000 < now

    // Whole-attempt grading: enforces the optional-numerical cap on
    // 2021–2024 papers (attempt any 5 of 10 numericals per subject, max
    // 300 not 360) — per-question grading cannot, it needs cross-question
    // state. Uncounted numericals come back counted:false, isCorrect:null.
    const gradedAttempt = gradeAttempt(
      attempt.exam.examQuestions.map((eq) => ({
        examQuestionId: eq.id,
        section: eq.section,
        type: eq.question.type,
        correctOptions: Array.isArray(eq.question.correctOptions)
          ? (eq.question.correctOptions as number[]) : null,
        numericalAnswer: eq.question.numericalAnswer ?? null,
        numericalTolerance: eq.question.numericalTolerance ?? 0.01,
        tags: eq.question.tags,
      })),
      new Map(attempt.answers.map((a) => [a.examQuestionId, {
        selectedOptions: Array.isArray(a.selectedOptions) ? (a.selectedOptions as number[]) : null,
        numericalValue: a.numericalValue,
      }])),
      pattern,
      { examYear: attempt.exam.year }
    )
    const total = gradedAttempt.totalMarks
    const max = gradedAttempt.maxMarks
    const gradedByExamQuestionId = new Map(gradedAttempt.questions.map((g) => [g.examQuestionId, g]))

    const sectionTotals = new Map<string, { marks: number; max: number; correct: number; partial: number; wrong: number; unattempted: number }>()
    // Mock wrongs auto-enter the Mistake Notebook + revision queue (below).
    // Partial credit (mcq_multi, marks > 0, not fully correct) is NOT a
    // wrong answer and is excluded, matching result/analytics counting.
    // Uncounted optional numericals are excluded too — they were not scored.
    const wrongByQuestionId = new Map<string, { selectedOptions: number[]; numericalValue: string | null }>()
    // Grade updates are batched below: per-answer update calls each opened
    // a fresh Prisma client (Workers subrequest cap is 50/invocation — a
    // fully-answered 75-question mock could not submit).
    const gradeUpdates: { id: string; isCorrect: boolean | null; marks: number }[] = []

    for (const eq of attempt.exam.examQuestions) {
      const q = eq.question
      const ans = byExamQuestionId.get(eq.id)
      const graded = gradedByExamQuestionId.get(eq.id)!
      const selected = Array.isArray(ans?.selectedOptions) ? (ans.selectedOptions as number[]) : []

      const sec = sectionTotals.get(eq.section) ?? { marks: 0, max: 0, correct: 0, partial: 0, wrong: 0, unattempted: 0 }
      sec.marks += graded.marks
      sec.max += graded.maxMarks
      if (!graded.counted || !graded.attempted) sec.unattempted++
      else if (graded.isCorrect) sec.correct++
      else if (graded.marks > 0) sec.partial++
      else {
        sec.wrong++
        wrongByQuestionId.set(q.id, { selectedOptions: selected, numericalValue: ans?.numericalValue ?? null })
      }
      sectionTotals.set(eq.section, sec)

      if (ans) {
        gradeUpdates.push({ id: ans.id, isCorrect: graded.isCorrect, marks: graded.marks })
      }
    }

    const timeSpentSeconds = Math.max(
      0,
      Math.min(
        attempt.exam.pattern.durationMinutes * 60,
        Math.round((Math.min(now, attempt.endsAt.getTime()) - attempt.startedAt.getTime()) / 1000)
      )
    )

    // Single client, batched statements only (per-row writes through the db
    // Proxy each opened a fresh connection and would exceed the
    // 50-subrequest Workers cap on a fully-answered 75-question mock).
    // $executeRawUnsafe with numbered placeholders: Prisma.join() does not
    // expand inside $executeRaw on the WASM engine (renders as a single $1).
    const prisma = dbClient()

    // Idempotent claim FIRST: only the request that flips in_progress →
    // submitted/expired grades and records mistakes. A double-click or
    // retry loses the claim (count 0) and gets 409, so mistake counts can
    // never be incremented twice for one submission.
    const claim = await prisma.examAttempt.updateMany({
      where: { id: attempt.id, status: 'in_progress' },
      data: {
        status: expired ? 'expired' : 'submitted',
        submittedAt: new Date(),
        totalMarks: total,
        maxMarks: max,
        timeSpentSeconds,
      },
    })
    if (claim.count === 0) throw new HttpError(409, 'Already submitted')

    if (gradeUpdates.length > 0) {
      const tuples: string[] = []
      const params: unknown[] = []
      gradeUpdates.forEach((g, i) => {
        const b = i * 3
        tuples.push(`($${b + 1}::text, $${b + 2}::boolean, $${b + 3}::float8)`)
        params.push(g.id, g.isCorrect, g.marks)
      })
      await prisma.$executeRawUnsafe(
        `UPDATE exam_attempt_answers AS a
         SET is_correct = v.ic, marks_awarded = v.m
         FROM (VALUES ${tuples.join(', ')}) AS v(id, ic, m)
         WHERE a.id = v.id`,
        ...params
      )
    }
    // Auto-add mock wrongs to the Mistake Notebook + spaced-revision queue
    // (same behaviour practice already had; mocks were silently missing).
    // Two bulk upserts total, however many wrongs. Idempotent per
    // submission via the claim above; the unique (user_id, question_id)
    // keys mean re-wronging a known question bumps its count instead of
    // duplicating the entry, and an existing error tag / personal note /
    // active revision schedule is preserved untouched. Best-effort: a
    // notebook failure must not fail an otherwise-graded submission.
    let mistakesRecorded = 0
    const wrongIds = [...wrongByQuestionId.keys()]
    if (wrongIds.length > 0) {
      try {
        const at = new Date().toISOString()
        const mistakeTuples: string[] = []
        const mistakeParams: unknown[] = []
        wrongIds.forEach((qid, i) => {
          const b = i * 4
          mistakeTuples.push(`($${b + 1}::text, $${b + 2}::text, $${b + 3}::text, $${b + 4}::jsonb)`)
          const snap = wrongByQuestionId.get(qid)!
          mistakeParams.push(
            crypto.randomUUID(),
            user.id,
            qid,
            JSON.stringify({
              selectedOptions: snap.selectedOptions,
              numericalValue: snap.numericalValue ?? undefined,
              source: 'exam',
              attemptId: attempt.id,
              at,
            })
          )
        })
        await prisma.$executeRawUnsafe(
          `INSERT INTO mistake_entries
             (id, user_id, question_id, category, mistake_count, last_answer, last_mistake_at, created_at, updated_at)
           SELECT v.id, v.user_id, v.question_id, 'conceptual', 1, v.last_answer, now(), now(), now()
           FROM (VALUES ${mistakeTuples.join(', ')}) AS v(id, user_id, question_id, last_answer)
           ON CONFLICT (user_id, question_id) DO UPDATE SET
             mistake_count = mistake_entries.mistake_count + 1,
             last_mistake_at = now(),
             corrected_at = NULL,
             last_answer = EXCLUDED.last_answer,
             updated_at = now()`,
          ...mistakeParams
        )

        const revisionTuples: string[] = []
        const revisionParams: unknown[] = []
        wrongIds.forEach((qid, i) => {
          const b = i * 3
          revisionTuples.push(`($${b + 1}::text, $${b + 2}::text, $${b + 3}::text)`)
          revisionParams.push(crypto.randomUUID(), user.id, qid)
        })
        // due tomorrow (interval ladder rung 1, matching autoScheduleOnMistake);
        // an already-active schedule keeps its due date, an inactive one
        // is reactivated due now
        await prisma.$executeRawUnsafe(
          `INSERT INTO revision_schedule
             (id, user_id, question_id, source, due_at, interval_days, consecutive_correct, consecutive_wrong, active, created_at, updated_at)
           SELECT v.id, v.user_id, v.question_id, 'exam', now() + interval '1 day', 1, 0, 0, true, now(), now()
           FROM (VALUES ${revisionTuples.join(', ')}) AS v(id, user_id, question_id)
           ON CONFLICT (user_id, question_id) DO UPDATE SET
             active = true,
             due_at = CASE WHEN revision_schedule.active THEN revision_schedule.due_at ELSE now() END,
             interval_days = CASE WHEN revision_schedule.active THEN revision_schedule.interval_days ELSE 1 END,
             updated_at = now()`,
          ...revisionParams
        )
        mistakesRecorded = wrongIds.length
      } catch (e) {
        console.error('[exam/submit] mistake auto-add failed', e)
      }
    }

    return Response.json({
      attemptId: attempt.id,
      status: expired ? 'expired' : 'submitted',
      totalMarks: total,
      maxMarks: max,
      timeSpentSeconds,
      mistakesRecorded,
      warnings: gradedAttempt.warnings,
      sections: [...sectionTotals.entries()].map(([key, v]) => ({ key, ...v })),
    })
  } catch (err) {
    return jsonError(err)
  }
}
