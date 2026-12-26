import { NextRequest } from 'next/server'
import { dbClient } from '@/lib/db'
import { clientIp, getSessionUser, jsonError, rateLimit } from '@/lib/auth'
import { publicQuestionSelect, toPublicQuestion, toPublicSolution } from '@/lib/questions'
import {
  DAILY_QUESTION_COUNT, getDailyQuestionSet, getDailyQuestionSets, isValidDateKey,
  istDateKey, istDayWindow, pointsForResult, recentIstDateKeys,
} from '@/lib/daily'

/**
 * 10 Questions of the Day — one shared deterministic set per IST date,
 * identical for guests and signed-in users (no personalization).
 *
 * GET /api/daily                 -> today's set + my progress (auth)
 * GET /api/daily?date=YYYY-MM-DD -> that day's set (today or past 30 days)
 * GET /api/daily?archive=7       -> last N days: set metadata + my score
 *
 * Answers/solutions never ship pre-submit: questions use the slim public
 * select, and a solution is included only for a signed-in user who already
 * answered that question inside that IST day window.
 */

const istDay = (d: Date) => new Date(d.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10)

type Answered = {
  isCorrect: boolean | null
  selectedOptions?: number[]
  numericalValue?: string
  submittedAt: string
}

function progressOf(answered: (Answered | null)[], total: number) {
  const done = answered.filter(Boolean) as Answered[]
  const correct = done.filter((a) => a.isCorrect === true).length
  const wrong = done.filter((a) => a.isCorrect === false).length
  return {
    total,
    attempted: done.length,
    correct,
    wrong,
    score: correct,
    pointsEarned: done.reduce((sum, a) => sum + pointsForResult(a.isCorrect), 0),
    maxPoints: total * pointsForResult(true),
    complete: total > 0 && done.length >= total,
  }
}

/** Latest attempt per question for a user inside one IST day window. */
async function myAnswers(userId: string, qids: string[], date: string): Promise<Map<string, Answered>> {
  const prisma = dbClient()
  const w = istDayWindow(date)
  const rows = await prisma.attempt.findMany({
    where: { userId, questionId: { in: qids }, createdAt: { gte: w.start, lt: w.end } },
    orderBy: { createdAt: 'desc' },
    select: { questionId: true, isCorrect: true, selectedOptions: true, numericalValue: true, createdAt: true },
  })
  const map = new Map<string, Answered>()
  for (const a of rows) {
    if (map.has(a.questionId)) continue
    map.set(a.questionId, {
      isCorrect: a.isCorrect,
      ...(Array.isArray(a.selectedOptions)
        ? { selectedOptions: (a.selectedOptions as unknown[]).map(Number) }
        : {}),
      ...(a.numericalValue ? { numericalValue: a.numericalValue } : {}),
      submittedAt: a.createdAt.toISOString(),
    })
  }
  return map
}

/** Daily-10 streak: consecutive IST days (ending today/yesterday) with all 10 answered. */
async function dailyStreak(userId: string): Promise<{ current: number; completedToday: boolean }> {
  const prisma = dbClient()
  const days = recentIstDateKeys(31)
  const sets = await getDailyQuestionSets(days)
  const allIds = [...new Set(sets.flat())]
  const rows = await prisma.attempt.findMany({
    where: { userId, questionId: { in: allIds }, createdAt: { gte: istDayWindow(days[0]).start } },
    select: { questionId: true, createdAt: true },
  })
  const answeredByDay = new Map<string, Set<string>>()
  for (const r of rows) {
    const d = istDay(r.createdAt)
    if (!answeredByDay.has(d)) answeredByDay.set(d, new Set())
    answeredByDay.get(d)!.add(r.questionId)
  }
  const complete = days.map((d, i) => {
    const set = sets[i]
    const mine = answeredByDay.get(d)
    return set.length > 0 && set.every((id) => mine?.has(id))
  })
  let current = 0
  let i = complete.length - 1
  const completedToday = complete[i] ?? false
  if (!completedToday) i-- // today still in progress doesn't break the streak
  while (i >= 0 && complete[i]) {
    current++
    i--
  }
  return { current, completedToday }
}

export async function GET(req: NextRequest) {
  try {
    await rateLimit(`daily:${clientIp(req)}`, 60, 60_000)
    const prisma = dbClient()
    const today = istDateKey()
    const user = await getSessionUser()
    const sp = req.nextUrl.searchParams

    if (sp.has('archive')) {
      const raw = Number(sp.get('archive'))
      const days = Number.isInteger(raw) && raw >= 1 && raw <= 30 ? raw : 7
      return Response.json({ archive: await buildArchive(user?.id ?? null, recentIstDateKeys(days)) })
    }

    const dateParam = sp.get('date')
    let date = today
    if (dateParam) {
      if (!isValidDateKey(dateParam)) {
        return Response.json({ error: 'Invalid date — expected YYYY-MM-DD' }, { status: 400 })
      }
      if (dateParam > today) {
        return Response.json({ error: 'That daily set has not happened yet' }, { status: 400 })
      }
      if (dateParam < recentIstDateKeys(31)[0]) {
        return Response.json({ error: 'Daily archive only goes back 30 days' }, { status: 400 })
      }
      date = dateParam
    }

    const qids = await getDailyQuestionSet(date)
    const window = istDayWindow(date)

    const [questions, attemptAgg, mine, streak] = await Promise.all([
      prisma.question.findMany({
        where: { id: { in: qids } },
        select: {
          ...publicQuestionSelect(user?.id),
          ...(user
            ? {
                solution: {
                  select: {
                    keyConcept: true, formulas: true, body: true, commonMistakes: true,
                    alternativeMethod: true, verification: true, isAiGenerated: true,
                    reviewStatus: true, sourceReferences: true,
                    question: {
                      select: {
                        images: {
                          where: { hidden: false, kind: 'solution' },
                          select: { kind: true, url: true, altText: true, caption: true },
                        },
                      },
                    },
                  },
                },
              }
            : {}),
        },
      }),
      prisma.attempt.groupBy({
        by: ['userId'],
        where: { questionId: { in: qids }, createdAt: { gte: window.start, lt: window.end } },
        _count: { _all: true },
      }),
      user ? myAnswers(user.id, qids, date) : Promise.resolve(new Map<string, Answered>()),
      user ? dailyStreak(user.id) : Promise.resolve(null),
    ])

    const byId = new Map(questions.map((q) => [q.id, q]))
    const items = qids
      .map((qid, i) => {
        const q = byId.get(qid)
        if (!q || q.verificationStatus === 'rejected') return null
        const answered = mine.get(qid) ?? null
        const solution =
          answered && 'solution' in q && q.solution
            ? toPublicSolution(q.solution as unknown as Parameters<typeof toPublicSolution>[0])
            : null
        return {
          position: i + 1,
          question: toPublicQuestion(q),
          answered,
          ...(solution ? { solution } : {}),
        }
      })
      .filter(Boolean) as {
      position: number
      question: ReturnType<typeof toPublicQuestion>
      answered: Answered | null
      solution?: ReturnType<typeof toPublicSolution>
    }[]

    return Response.json({
      date,
      isToday: date === today,
      total: DAILY_QUESTION_COUNT,
      questions: items,
      // distinct signed-in aspirants who attempted any of today's set
      attemptedCount: attemptAgg.length,
      progress: progressOf(items.map((it) => it.answered), items.length),
      points: { correct: pointsForResult(true), incorrect: pointsForResult(false) },
      ...(streak ? { streak } : {}),
    })
  } catch (err) {
    return jsonError(err)
  }
}

async function buildArchive(userId: string | null, dateKeys: string[]) {
  const prisma = dbClient()
  const today = istDateKey()
  const sets = await getDailyQuestionSets(dateKeys)
  const allIds = [...new Set(sets.flat())]

  const [questions, attemptRows, myRows] = await Promise.all([
    // Archive chips only render id/subject/chapter/difficulty — do not
    // drag options/images/text for 70 questions through the Worker.
    prisma.question.findMany({
      where: { id: { in: allIds } },
      select: {
        id: true,
        difficulty: true,
        subject: { select: { key: true, name: true } },
        chapter: { select: { key: true, name: true, unit: true } },
      },
    }),
    prisma.attempt.findMany({
      where: { questionId: { in: allIds }, createdAt: { gte: istDayWindow(dateKeys[0]).start } },
      select: { userId: true, questionId: true, createdAt: true },
    }),
    userId
      ? prisma.attempt.findMany({
          where: {
            userId,
            questionId: { in: allIds },
            createdAt: { gte: istDayWindow(dateKeys[0]).start },
          },
          orderBy: { createdAt: 'desc' },
          select: { questionId: true, isCorrect: true, createdAt: true },
        })
      : Promise.resolve([] as { questionId: string; isCorrect: boolean | null; createdAt: Date }[]),
  ])

  const byId = new Map(questions.map((q) => [q.id, q]))

  // distinct aspirants per day (only attempts inside that day's window count)
  const playersByDay = new Map<string, Set<string>>()
  const setByDay = new Map(dateKeys.map((d, i) => [d, new Set(sets[i])]))
  for (const r of attemptRows) {
    const d = istDay(r.createdAt)
    if (!setByDay.get(d)?.has(r.questionId)) continue
    if (!playersByDay.has(d)) playersByDay.set(d, new Set())
    playersByDay.get(d)!.add(r.userId)
  }

  // my latest result per (day, question)
  const mineByDay = new Map<string, Map<string, boolean | null>>()
  for (const a of myRows) {
    const d = istDay(a.createdAt)
    if (!setByDay.get(d)?.has(a.questionId)) continue
    if (!mineByDay.has(d)) mineByDay.set(d, new Map())
    const m = mineByDay.get(d)!
    if (!m.has(a.questionId)) m.set(a.questionId, a.isCorrect)
  }

  return dateKeys.map((date, i) => {
    const ids = sets[i]
    const mine = mineByDay.get(date)
    const answeredList = ids.map((id) =>
      mine?.has(id)
        ? ({ isCorrect: mine.get(id) ?? null, submittedAt: '' } as Answered)
        : null
    )
    return {
      date,
      isToday: date === today,
      total: ids.length,
      attemptedCount: playersByDay.get(date)?.size ?? 0,
      progress: progressOf(answeredList, ids.length),
      questions: ids
        .map((id, j) => {
          const q = byId.get(id)
          if (!q) return null
          return {
            position: j + 1,
            id: q.id,
            subject: q.subject,
            chapter: { key: q.chapter.key, name: q.chapter.name, unit: q.chapter.unit ?? undefined },
            difficulty: q.difficulty,
            answered: mine?.has(id) ? { isCorrect: mine.get(id) ?? null } : null,
          }
        })
        .filter(Boolean),
    }
  })
}
