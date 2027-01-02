import { dbClient } from '@/lib/db'
import { requireUser, jsonError, rateLimit } from '@/lib/auth'

/**
 * Performance statistics dashboard data — merges practice attempts AND
 * exam (CBT/mock) answers so mock-only students still get analytics.
 *
 * CPU shape: every aggregation runs in SQL and returns grouped rows
 * (≤ chapters, ≤ distinct days, ≤ 10 recent, ≤ 20 mocks). The previous
 * version pulled up to 5,000 practice rows + 5,000 exam answers (plus
 * three more scans) into the Worker and aggregated in JS — and silently
 * truncated every total at those caps for heavy users. Payload fields
 * and semantics are unchanged; totals are now exact past the old caps.
 *
 * Answered (exam) = selected_options / numerical_value present, with
 * JSON null excluded explicitly (Prisma reads DB NULL and 'null'::jsonb
 * both as JS null; the old JS filter skipped both).
 */
const ANSWERED = `not ((a.selected_options is null or a.selected_options = 'null'::jsonb)
                   and a.numerical_value is null)`

interface SubjectChapterAgg {
  subjectKey: string
  subjectName: string
  chapterKey: string
  chapterName: string
  attempted: number
  correct: number
  answered: number
  timeSeconds: number
}

export async function GET() {
  try {
    const user = await requireUser()
    await rateLimit(`stats:${user.id}`, 60, 60_000)
    // one client for the whole dashboard payload
    const prisma = dbClient()
    const now = Date.now()
    const dailySince = new Date(now - 1000 * 60 * 60 * 24 * 14).toISOString()
    const streakSince = new Date(now - 120 * 24 * 60 * 60 * 1000).toISOString()

    const [practiceAgg, examAgg, scalars, finishedAttempts, dailyRows, streakRows, recentMerged] =
      await Promise.all([
        prisma.$queryRawUnsafe(
          `select s.key as "subjectKey", s.name as "subjectName",
                  c.key as "chapterKey", c.name as "chapterName",
                  count(*)::int as attempted,
                  count(*) filter (where a.is_correct = true)::int as correct,
                  count(*) filter (where a.is_correct is not null)::int as answered,
                  coalesce(sum(a.time_spent_seconds), 0)::int as "timeSeconds"
             from attempts a
             join questions q on q.id = a.question_id
             join subjects s on s.id = q.subject_id
             join chapters c on c.id = q.chapter_id
            where a.user_id = $1
            group by s.key, s.name, s.sort_order, c.key, c.name
            order by s.sort_order, c.key`,
          user.id
        ) as Promise<SubjectChapterAgg[]>,
        prisma.$queryRawUnsafe(
          `select s.key as "subjectKey", s.name as "subjectName",
                  c.key as "chapterKey", c.name as "chapterName",
                  count(*)::int as attempted,
                  count(*) filter (where a.is_correct = true)::int as correct,
                  count(*)::int as answered,
                  coalesce(sum(a.time_spent_seconds), 0)::int as "timeSeconds"
             from exam_attempt_answers a
             join exam_attempts ea on ea.id = a.exam_attempt_id
             join exam_questions eq on eq.id = a.exam_question_id
             join questions q on q.id = eq.question_id
             join subjects s on s.id = q.subject_id
             join chapters c on c.id = q.chapter_id
            where ea.user_id = $1
              and ea.status in ('submitted', 'expired')
              -- XP anti-farm: first submitted attempt per user+exam only
              -- (retakes still show in mock history/activity below)
              and ea.id = (select ea2.id from exam_attempts ea2
                           where ea2.user_id = ea.user_id and ea2.exam_id = ea.exam_id
                             and ea2.status in ('submitted', 'expired')
                           order by coalesce(ea2.submitted_at, ea2.started_at) asc, ea2.id asc
                           limit 1)
              and ${ANSWERED}
            group by s.key, s.name, s.sort_order, c.key, c.name
            order by s.sort_order, c.key`,
          user.id
        ) as Promise<SubjectChapterAgg[]>,
        prisma.$queryRawUnsafe(
          `select
             (select count(*)::int from bookmarks where user_id = $1) as "bookmarkCount",
             (select count(*)::int from (
                select question_id from attempts where user_id = $1 and is_correct = false
                union
                select eq.question_id
                  from exam_attempt_answers a
                  join exam_attempts ea on ea.id = a.exam_attempt_id
                  join exam_questions eq on eq.id = a.exam_question_id
                 where ea.user_id = $1 and a.is_correct = false
              ) w) as "incorrectQuestions",
             (select count(*)::int from exam_attempts
               where user_id = $1 and status in ('submitted', 'expired')) as "examAttempts",
             (select count(distinct question_id)::int from (
                select question_id from attempts where user_id = $1
                union
                select eq.question_id
                  from exam_attempt_answers a
                  join exam_attempts ea on ea.id = a.exam_attempt_id
                  join exam_questions eq on eq.id = a.exam_question_id
                 where ea.user_id = $1
                   and ea.status in ('submitted', 'expired')
                   and ${ANSWERED}
              ) d) as "distinctQuestions"`,
          user.id
        ) as Promise<{ bookmarkCount: number; incorrectQuestions: number; examAttempts: number; distinctQuestions: number }[]>,
        // per-mock breakdown: the 20 most recent finished CBT attempts;
        // answered/correct/total per attempt aggregated below by attempt id
        prisma.examAttempt.findMany({
          where: { userId: user.id, status: { in: ['submitted', 'expired'] } },
          orderBy: { startedAt: 'desc' },
          take: 20,
          select: {
            id: true,
            examId: true,
            startedAt: true,
            status: true,
            totalMarks: true,
            maxMarks: true,
            timeSpentSeconds: true,
            exam: { select: { title: true, kind: true, year: true } },
          },
        }),
        // daily activity: practice last 14 days + graded exam answers,
        // UTC days (same boundary the JS toISOString().slice(0,10) used)
        prisma.$queryRawUnsafe(
          `select day, sum(n)::int as count from (
             select to_char(a.created_at at time zone 'UTC', 'YYYY-MM-DD') as day, count(*) as n
               from attempts a
              where a.user_id = $1 and a.created_at >= $2::timestamptz
              group by day
             union all
             select to_char(a.updated_at at time zone 'UTC', 'YYYY-MM-DD') as day, count(*) as n
               from exam_attempt_answers a
               join exam_attempts ea on ea.id = a.exam_attempt_id
              where ea.user_id = $1
                and ea.status in ('submitted', 'expired')
                and ${ANSWERED}
              group by day
           ) t group by day order by day`,
          user.id,
          dailySince
        ) as Promise<{ day: string; count: number }[]>,
        // streak days on IST boundaries: practice last 120 days + graded
        // exam answers (distinct days only — a handful of rows)
        prisma.$queryRawUnsafe(
          `select distinct day from (
             select to_char(a.created_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD') as day
               from attempts a
              where a.user_id = $1 and a.created_at >= $2::timestamptz
             union
             select to_char(a.updated_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD') as day
               from exam_attempt_answers a
               join exam_attempts ea on ea.id = a.exam_attempt_id
              where ea.user_id = $1
                and ea.status in ('submitted', 'expired')
                and ${ANSWERED}
           ) t`,
          user.id,
          streakSince
        ) as Promise<{ day: string }[]>,
        // merged recent activity: overall top 10 across both sources
        prisma.$queryRawUnsafe(
          `select * from (
             select a.id, a.is_correct as "isCorrect", a.created_at as "createdAt",
                    s.name as subject, c.name as chapter, q.public_id as "publicId",
                    'practice' as source
               from attempts a
               join questions q on q.id = a.question_id
               join subjects s on s.id = q.subject_id
               join chapters c on c.id = q.chapter_id
              where a.user_id = $1
             union all
             select 'exam-' || a.id, a.is_correct, a.updated_at,
                    s.name, c.name, q.public_id, 'exam'
               from exam_attempt_answers a
               join exam_attempts ea on ea.id = a.exam_attempt_id
               join exam_questions eq on eq.id = a.exam_question_id
               join questions q on q.id = eq.question_id
               join subjects s on s.id = q.subject_id
               join chapters c on c.id = q.chapter_id
              where ea.user_id = $1
                and ea.status in ('submitted', 'expired')
                and ${ANSWERED}
           ) t order by "createdAt" desc limit 10`,
          user.id
        ) as Promise<{
          id: string
          isCorrect: boolean | null
          createdAt: Date | string
          subject: string
          chapter: string
          publicId: string
          source: 'practice' | 'exam'
        }[]>,
      ])

    // Merge practice + exam chapter aggregates (same maps as before)
    const subjects = new Map<string, { name: string; attempted: number; correct: number }>()
    const chapters = new Map<string, { name: string; subject: string; attempted: number; correct: number }>()
    let total = 0
    let correct = 0
    let answeredCount = 0
    let examAnswered = 0
    let examCorrect = 0
    let totalTime = 0
    const mergeAgg = (rows: SubjectChapterAgg[], isExam: boolean) => {
      for (const r of rows) {
        const s = subjects.get(r.subjectKey) ?? { name: r.subjectName, attempted: 0, correct: 0 }
        s.attempted += r.attempted
        s.correct += r.correct
        subjects.set(r.subjectKey, s)
        const c = chapters.get(r.chapterKey) ?? {
          name: r.chapterName,
          subject: r.subjectName,
          attempted: 0,
          correct: 0,
        }
        c.attempted += r.attempted
        c.correct += r.correct
        chapters.set(r.chapterKey, c)
        totalTime += r.timeSeconds
        if (isExam) {
          examAnswered += r.attempted
          examCorrect += r.correct
        } else {
          total += r.attempted
          correct += r.correct
          answeredCount += r.answered
        }
      }
    }
    mergeAgg(practiceAgg, false)
    mergeAgg(examAgg, true)

    // per-mock answered/correct/total for just the 20 listed attempts
    const perAttempt = new Map<string, { answered: number; correct: number; totalQuestions: number }>()
    if (finishedAttempts.length > 0) {
      const rows = (await prisma.$queryRawUnsafe(
        `select ea.id as "attemptId",
                (select count(*)::int from exam_questions eq where eq.exam_id = ea.exam_id)
                  as "totalQuestions",
                count(a.id) filter (where ${ANSWERED})::int as answered,
                count(a.id) filter (where ${ANSWERED} and a.is_correct = true)::int as correct
           from exam_attempts ea
           left join exam_attempt_answers a on a.exam_attempt_id = ea.id
          where ea.id = any($1::text[])
          group by ea.id, ea.exam_id`,
        finishedAttempts.map((a) => a.id)
      )) as { attemptId: string; totalQuestions: number; answered: number; correct: number }[]
      for (const r of rows) {
        perAttempt.set(r.attemptId, {
          answered: r.answered,
          correct: r.correct,
          totalQuestions: r.totalQuestions,
        })
      }
    }
    const mocks = finishedAttempts.map((a) => {
      const agg = perAttempt.get(a.id)
      const answered = agg?.answered ?? 0
      const correctN = agg?.correct ?? 0
      return {
        id: a.id,
        title: a.exam.title,
        kind: a.exam.kind,
        year: a.exam.year,
        startedAt: a.startedAt.toISOString(),
        status: a.status,
        totalQuestions: agg?.totalQuestions ?? 0,
        answered,
        correct: correctN,
        accuracy: answered > 0 ? Math.round((correctN / answered) * 100) : 0,
        score: a.totalMarks,
        maxMarks: a.maxMarks,
        timeSpentSeconds: a.timeSpentSeconds ?? 0,
      }
    })

    const subjectStats = [...subjects.entries()].map(([key, v]) => ({
      key,
      name: v.name,
      attempted: v.attempted,
      correct: v.correct,
      accuracy: v.attempted > 0 ? Math.round((v.correct / v.attempted) * 100) : 0,
    }))

    const chapterStats = [...chapters.entries()]
      .map(([key, v]) => ({
        key,
        name: v.name,
        subject: v.subject,
        attempted: v.attempted,
        correct: v.correct,
        accuracy: v.attempted > 0 ? Math.round((v.correct / v.attempted) * 100) : 0,
      }))
      .sort((a, b) => a.accuracy - b.accuracy) // weakest first

    const daily = dailyRows.map((r) => ({ date: r.day, count: r.count }))

    // streak (consecutive active IST days)
    const istDay = (d: Date) => new Date(d.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10)
    const streakDays = new Set(streakRows.map((r) => r.day))
    let streakCurrent = 0
    let cursor = new Date(Date.now() + 5.5 * 3600 * 1000) // "now" in IST
    cursor = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth(), cursor.getUTCDate()))
    if (!streakDays.has(cursor.toISOString().slice(0, 10))) cursor = new Date(cursor.getTime() - 86400 * 1000)
    while (streakDays.has(cursor.toISOString().slice(0, 10))) {
      streakCurrent++
      cursor = new Date(cursor.getTime() - 86400 * 1000)
    }
    let streakBest = 0
    let run = 0
    let prevDay: number | null = null
    for (const d of [...streakDays].sort()) {
      const t = Date.parse(`${d}T00:00:00Z`)
      run = prevDay !== null && t - prevDay === 86400 * 1000 ? run + 1 : 1
      if (run > streakBest) streakBest = run
      prevDay = t
    }
    const streak = {
      current: streakCurrent,
      best: Math.max(streakBest, streakCurrent),
      activeToday: streakDays.has(istDay(new Date())),
    }

    const mergedTotal = total + examAnswered
    const mergedCorrect = correct + examCorrect

    return Response.json({
      stats: {
        totalAttempts: mergedTotal,
        correct: mergedCorrect,
        accuracy: mergedTotal > 0 ? Math.round((mergedCorrect / mergedTotal) * 100) : 0,
        answeredCount: answeredCount + examAnswered,
        totalTimeSeconds: totalTime,
        bookmarkCount: scalars[0]?.bookmarkCount ?? 0,
        incorrectQuestions: scalars[0]?.incorrectQuestions ?? 0,
        distinctQuestions: scalars[0]?.distinctQuestions ?? 0,
        subjects: subjectStats,
        chapters: chapterStats,
        daily,
        streak,
        examAttempts: scalars[0]?.examAttempts ?? 0,
        mocks,
        recent: recentMerged.map((a) => ({
          id: a.id,
          isCorrect: a.isCorrect,
          createdAt: new Date(a.createdAt).toISOString(),
          subject: a.subject,
          chapter: a.chapter,
          publicId: a.publicId,
          source: a.source,
        })),
      },
    })
  } catch (err) {
    return jsonError(err)
  }
}
