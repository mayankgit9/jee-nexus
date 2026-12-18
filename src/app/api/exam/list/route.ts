import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { jsonError, requireUser, rateLimit, getSessionUser, HttpError } from '@/lib/auth'
import {
  generateExam, ensureDefaultPatterns, autoGradeExpiredAttempts,
  listPauseStates, isPausableExam, estimateExamPool, type PauseState,
} from '@/lib/examService'

/**
 * GET /api/exam/list — published exams + the user's attempt history for each.
 * POST /api/exam/list — generate a new exam (student-usable; questions come only from the bank).
 */
export async function GET() {
  try {
    await ensureDefaultPatterns()
    // Custom builder exams are personal — only list your own. Shared presets
    // (full_length / subject / chapter) stay public for everyone.
    const me = await getSessionUser().catch(() => null)
    // Expired in-progress attempts auto-grade here (best-effort) so history
    // and scores are never stuck on "in progress" after the deadline.
    if (me) await autoGradeExpiredAttempts(me.id).catch(() => [])
    const exams = await db.exam.findMany({
      where: {
        isPublished: true,
        kind: { not: 'pyq_year' },
        OR: [
          { kind: { not: 'custom' } },
          ...(me ? [{ createdById: me.id }] : []),
        ],
      },
      include: {
        pattern: true,
        _count: { select: { examQuestions: true, attempts: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    })
    // The caller's live attempts (for resume/pause UI) — paused attempts
    // keep status 'in_progress' with pause state in a sentinel config row.
    let myAttempts: {
      attemptId: string; examId: string; endsAt: string
      pausable: boolean; paused: boolean; pausedAt: string | null
    }[] = []
    if (me) {
      const [live, pauses] = await Promise.all([
        db.examAttempt.findMany({
          where: { userId: me.id, status: 'in_progress' },
          orderBy: { startedAt: 'desc' },
          take: 20,
          select: { id: true, examId: true, endsAt: true, exam: { select: { kind: true, config: true } } },
        }),
        listPauseStates(me.id).catch((): PauseState[] => []),
      ])
      const pauseByAttempt = new Map(pauses.map((p) => [p.attemptId, p]))
      myAttempts = live.map((a) => ({
        attemptId: a.id,
        examId: a.examId,
        endsAt: a.endsAt.toISOString(),
        pausable: isPausableExam(a.exam),
        paused: pauseByAttempt.has(a.id),
        pausedAt: pauseByAttempt.get(a.id)?.pausedAt ?? null,
      }))
    }

    // Per-exam summary of MY attempts (custom-test list: attempted state,
    // best score, reattempt) — one bounded query for the listed exams.
    const mySummary = new Map<string, {
      attemptCount: number; bestMarks: number | null; bestMaxMarks: number | null
      lastAttemptAt: string | null; inProgress: boolean
    }>()
    if (me && exams.length) {
      const mine = await db.examAttempt.findMany({
        where: { userId: me.id, examId: { in: exams.map((e) => e.id) } },
        orderBy: { startedAt: 'desc' },
        take: 500,
        select: { examId: true, status: true, totalMarks: true, maxMarks: true, startedAt: true },
      })
      for (const a of mine) {
        const cur = mySummary.get(a.examId) ?? {
          attemptCount: 0, bestMarks: null, bestMaxMarks: null, lastAttemptAt: null, inProgress: false,
        }
        cur.attemptCount++
        if (!cur.lastAttemptAt) cur.lastAttemptAt = a.startedAt.toISOString()
        if (a.status === 'in_progress') cur.inProgress = true
        if (a.totalMarks != null && (cur.bestMarks == null || a.totalMarks > cur.bestMarks)) {
          cur.bestMarks = a.totalMarks
          cur.bestMaxMarks = a.maxMarks
        }
        mySummary.set(a.examId, cur)
      }
    }

    return Response.json({
      myAttempts,
      exams: exams.map((e) => {
        // Custom-timed exams store their duration in config.durationMinutes
        // (same source the start route uses); the pattern value is only the
        // default for full-length attempts.
        const cfg = (e.config ?? {}) as {
          durationMinutes?: number; composition?: string; perSubjectCount?: number
          filters?: {
            subjectKeys?: string[]; chapterKeys?: string[]; years?: number[]
            yearRanges?: { from: number; to: number }[]; attemptState?: string
            excludeOutOfSyllabus?: boolean
          }
        }
        const warnings: string[] = []
        if (e.kind === 'full_length' && e._count.examQuestions !== 75) {
          warnings.push(
            `This full-length mock has ${e._count.examQuestions} questions instead of the NTA 75 — the bank was short when it was generated.`
          )
        }
        return {
          id: e.id,
          title: e.title,
          description: e.description,
          kind: e.kind,
          durationMinutes:
            typeof cfg.durationMinutes === 'number' ? cfg.durationMinutes : e.pattern.durationMinutes,
          questionCount: e._count.examQuestions,
          attemptCount: e._count.attempts,
          composition: cfg.composition ?? null,
          warnings,
          createdAt: e.createdAt,
          createdByMe: !!me && e.createdById === me.id,
          myAttemptCount: mySummary.get(e.id)?.attemptCount ?? 0,
          myBestMarks: mySummary.get(e.id)?.bestMarks ?? null,
          myBestMaxMarks: mySummary.get(e.id)?.bestMaxMarks ?? null,
          myLastAttemptAt: mySummary.get(e.id)?.lastAttemptAt ?? null,
          myInProgress: mySummary.get(e.id)?.inProgress ?? false,
          summary: {
            subjectKeys: cfg.filters?.subjectKeys ?? (e.subjectKey ? [e.subjectKey] : []),
            chapterCount: cfg.filters?.chapterKeys?.length ?? 0,
            perSubjectCount: cfg.perSubjectCount ?? null,
            years: cfg.filters?.years ?? [],
            yearRanges: cfg.filters?.yearRanges ?? [],
            attemptState: cfg.filters?.attemptState ?? 'all',
            excludeOutOfSyllabus: cfg.filters?.excludeOutOfSyllabus ?? false,
          },
        }
      }),
    })
  } catch (err) {
    return jsonError(err)
  }
}

export async function POST(req: Request) {
  try {
    // exam generation writes an Exam + N examQuestion rows — abuse guard
    // (unlimited generation would flood the shared exam list)
    const user = await requireUser()
    const body = await req.json()
    const dryRun = body.dryRun === true || body.estimate === true
    await rateLimit(dryRun ? `exam-estimate:${user.id}` : `exam-gen:${user.id}`, dryRun ? 60 : 10, 60_000)
    await ensureDefaultPatterns()
    const title = String(body.title ?? 'Custom mock test').slice(0, 120)
    const kind = ['full_length', 'subject', 'chapter', 'custom'].includes(body.kind) ? body.kind : 'custom'
    const subjectKey = ['physics', 'chemistry', 'mathematics'].includes(body.subjectKey) ? body.subjectKey : undefined
    const chapterKey = body.chapterKey ? String(body.chapterKey) : undefined
    const year = body.year ? Number(body.year) : undefined
    const questionsPerSubject = body.questionsPerSubject ? Math.min(Math.max(Number(body.questionsPerSubject), 1), 25) : undefined
    const rawCounts = (body.subjectCounts ?? {}) as Record<string, unknown>
    const subjectCounts = Object.fromEntries(
      Object.entries(rawCounts)
        .filter(([k, v]) => ['physics', 'chemistry', 'mathematics'].includes(k) && v != null && Number(v) > 0)
        .map(([k, v]) => [k, Math.min(Math.max(Math.round(Number(v)), 1), 90)])
    )
    const durationMinutes = body.durationMinutes ? Math.min(Math.max(Number(body.durationMinutes), 5), 240) : undefined

    // ---- Custom Test Builder filters (0019, Part F) ----
    const f = (body.filters ?? {}) as Record<string, unknown>
    const subjectKeys = Array.isArray(f.subjectKeys)
      ? f.subjectKeys.filter((s) => ['physics', 'chemistry', 'mathematics'].includes(String(s)))
      : undefined
    const chapterKeys = Array.isArray(f.chapterKeys) ? f.chapterKeys.map(String).slice(0, 120) : undefined
    const topics = Array.isArray(f.topics) ? f.topics.map(String).slice(0, 30) : undefined
    const difficulties = Array.isArray(f.difficulties) ? f.difficulties.filter((d) => ['easy', 'medium', 'hard'].includes(String(d))) : undefined
    const types = Array.isArray(f.types) ? f.types.filter((t) => ['mcq_single', 'mcq_multi', 'numerical'].includes(String(t))) : undefined
    const shift = typeof f.shift === 'string' && f.shift.trim() ? f.shift.trim() : undefined
    const attemptState = ['all', 'unattempted', 'incorrect', 'bookmarked'].includes(String(f.attemptState))
      ? (f.attemptState as 'all' | 'unattempted' | 'incorrect' | 'bookmarked')
      : undefined
    const years = Array.isArray(f.years)
      ? [...new Set(f.years.map(Number).filter((y) => Number.isInteger(y) && y >= 2000 && y <= 2100))].slice(0, 20)
      : undefined
    const yearRanges = Array.isArray(f.yearRanges)
      ? f.yearRanges
          .map((r) => {
            const o = (r ?? {}) as Record<string, unknown>
            const from = Number(o.from ?? o.start ?? o.min)
            const to = Number(o.to ?? o.end ?? o.max)
            return { from: Math.min(from, to), to: Math.max(from, to) }
          })
          .filter((r) => Number.isInteger(r.from) && Number.isInteger(r.to) && r.from >= 2000 && r.to <= 2100)
          .slice(0, 5)
      : undefined
    const excludeOutOfSyllabus = f.excludeOutOfSyllabus === true ? true : undefined
    const filters = {
      ...(subjectKeys ? { subjectKeys } : {}),
      ...(chapterKeys ? { chapterKeys } : {}),
      ...(topics ? { topics } : {}),
      ...(difficulties ? { difficulties } : {}),
      ...(types ? { types } : {}),
      ...(shift ? { shift } : {}),
      ...(attemptState ? { attemptState } : {}),
      ...(years?.length ? { years } : {}),
      ...(yearRanges?.length ? { yearRanges } : {}),
      ...(excludeOutOfSyllabus ? { excludeOutOfSyllabus } : {}),
      ...(f.year ? { year: Number(f.year) } : {}),
    }
    const hasBuilderFilters = Object.keys(filters).length > 0
    const totalQuestions = body.totalQuestions ? Math.min(Math.max(Number(body.totalQuestions), 1), 90) : undefined

    const composition = body.composition === 'nta' ? 'nta' : body.composition === 'any' ? 'any' : undefined
    const perSubjectCount = body.perSubjectCount
      ? Math.min(Math.max(Math.round(Number(body.perSubjectCount)), 1), 90)
      : undefined
    const subjectCountsArg = Object.keys(subjectCounts).length
      ? (subjectCounts as Partial<Record<'physics' | 'chemistry' | 'mathematics', number>>)
      : undefined

    // Dry-run pool estimate for the wizard preview — creates nothing.
    if (dryRun) {
      const estimate = await estimateExamPool({
        ...(hasBuilderFilters ? { filters } : {}),
        ...(perSubjectCount ? { perSubjectCount } : {}),
        ...(subjectCountsArg ? { subjectCounts: subjectCountsArg } : {}),
        ...(totalQuestions ? { totalQuestions } : {}),
        userId: user.id,
      })
      return Response.json({ estimate })
    }

    const r = await generateExam({
      title,
      kind,
      subjectKey,
      chapterKey,
      year,
      questionsPerSubject,
      durationMinutes,
      ...(composition ? { composition } : {}),
      ...(hasBuilderFilters ? { filters } : {}),
      ...(totalQuestions ? { totalQuestions } : {}),
      ...(perSubjectCount ? { perSubjectCount } : {}),
      ...(subjectCountsArg ? { subjectCounts: subjectCountsArg } : {}),
      userId: user.id,
    })
    return Response.json(r)
  } catch (err) {
    return jsonError(err)
  }
}

/**
 * DELETE /api/exam/list?id= — delete one of YOUR generated tests (custom /
 * chapter / subject). Attempts and questions cascade. Shared presets, the
 * test series and PYQ papers cannot be deleted here.
 */
export async function DELETE(req: NextRequest) {
  try {
    const user = await requireUser()
    const id = req.nextUrl.searchParams.get('id')
    if (!id) throw new HttpError(400, 'id is required')
    const r = await db.exam.deleteMany({
      where: { id, createdById: user.id, kind: { in: ['custom', 'chapter', 'subject'] } },
    })
    if (r.count === 0) throw new HttpError(404, 'Test not found or not yours to delete')
    return Response.json({ ok: true })
  } catch (err) {
    return jsonError(err)
  }
}
