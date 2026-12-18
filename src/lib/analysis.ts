// JEE NEXUS — mock-test analytics engine (Part E)
// All observations are computed from the user's OWN attempt data — no
// invented statistics, no generic statements. Built on top of the existing
// CBT engine's records (exam_attempts + exam_attempt_answers with per-question
// time already tracked).
import { db } from '@/lib/db'
import { resolveOptionalNumerical } from '@/lib/exam'
import type { ExamPatternConfig } from '@/lib/types'
import type { Prisma } from '@prisma/client'

type AnswerRow = {
  isCorrect: boolean | null
  marksAwarded: number | null
  timeSpentSeconds: number
  visited: boolean
  markedForReview: boolean
  selectedOptions: Prisma.JsonValue | null
  numericalValue: string | null
  examQuestion: {
    order: number
    section: string
    question: {
      id: string
      publicId: string
      type: string
      difficulty: string
      subtopic: string | null
      chapter: { key: string; name: string }
      subject: { key: string }
    }
  }
}

/**
 * One consistent outcome classification used by result, analytics and submit:
 *  - correct:   fully correct (isCorrect === true)
 *  - partial:   attempted, not fully correct, but marks > 0
 *               (mcq_multi partial credit — gradeMcqMulti returns
 *               isCorrect=false with positive marks for these)
 *  - incorrect: attempted, not correct, marks <= 0
 *  - unattempted: everything else, including never-visited questions
 * Partial is NEVER folded into correct or incorrect.
 */
export type Outcome = 'correct' | 'partial' | 'incorrect' | 'unattempted'
export function classifyOutcome(isCorrect: boolean | null, marksAwarded: number | null): Outcome {
  if (isCorrect === null || marksAwarded === null) return 'unattempted'
  if (isCorrect === true) return 'correct'
  return marksAwarded > 0 ? 'partial' : 'incorrect'
}

interface Agg {
  total: number; correct: number; partial: number; incorrect: number
  marks: number; negative: number; time: number; answerRows: number
}
const emptyAgg = (): Agg => ({ total: 0, correct: 0, partial: 0, incorrect: 0, marks: 0, negative: 0, time: 0, answerRows: 0 })
function aggOut(a: Agg) {
  const graded = a.correct + a.partial + a.incorrect
  return {
    total: a.total,
    correct: a.correct,
    partial: a.partial,
    incorrect: a.incorrect,
    // derived from the full exam composition, so visited-but-skipped AND
    // never-visited questions both land here
    unattempted: Math.max(0, a.total - graded),
    unvisited: Math.max(0, a.total - a.answerRows),
    marks: Math.round(a.marks * 100) / 100,
    negative: Math.round(a.negative * 100) / 100,
    time: a.time,
    // full-correct share of graded answers; partial credit is not "correct"
    accuracy: graded > 0 ? Math.round((100 * a.correct) / graded) : null,
  }
}

export interface SelectionObservation {
  questionId: string
  publicId: string
  section: string
  chapterName: string
  order: number
  timeSpentSeconds: number
  yourAverageSeconds: number | null
  problem: 'slow_and_wrong' | 'slow_but_right' | 'fast_and_wrong'
  message: string
}

/** Aggregate analytics for one submitted exam attempt. */
export async function computeExamAnalytics(userId: string, attemptId: string) {
  const attempt = await db.examAttempt.findUnique({
    where: { id: attemptId },
    include: {
      exam: {
        select: {
          title: true, kind: true, config: true, year: true,
          pattern: { select: { config: true } },
        },
      },
      answers: {
        include: {
          examQuestion: {
            include: {
              question: {
                select: {
                  id: true, publicId: true, type: true, difficulty: true, subtopic: true,
                  chapter: { select: { key: true, name: true } },
                  subject: { select: { key: true } },
                },
              },
            },
          },
        },
      },
    },
  })
  if (!attempt || attempt.userId !== userId) return null
  if (attempt.status === 'in_progress') return { inProgress: true as const }

  const answers = attempt.answers as unknown as AnswerRow[]

  // Full exam composition — totals must come from the exam itself, otherwise
  // never-visited questions (no answer row) are silently missing from max/total.
  const examComposition = await db.examQuestion.findMany({
    where: { examId: attempt.examId },
    select: {
      section: true,
      question: {
        select: {
          id: true, type: true, difficulty: true, subtopic: true,
          chapter: { select: { key: true, name: true } },
        },
      },
    },
  })
  const examQuestionCount = examComposition.length

  // ---------- score analysis ----------
  // Every breakdown is seeded from the FULL exam composition first, so
  // chapters/difficulties/topics whose questions were never visited still
  // appear in the tables (as unattempted/unvisited) instead of vanishing.
  const subjectAgg: Record<string, Agg> = {}
  const chapterAgg: Record<string, Agg & { name: string; subject: string }> = {}
  const difficultyAgg: Record<string, Agg> = {}
  const topicAgg: Record<string, Agg & { name: string; chapterName: string; subject: string }> = {}
  const topicKey = (sec: string, chapterKey: string, subtopic: string | null) =>
    `${sec}|${chapterKey}|${subtopic ?? ''}`

  // Subject max honours the optional-numerical cap (2021–2024: attempt
  // any 5 of 10 numericals per subject → subject max 100, not 120).
  const patternConfig = attempt.exam.pattern.config as unknown as ExamPatternConfig
  const optionalRule = resolveOptionalNumerical(patternConfig, attempt.exam.year)
  const subjectMax: Record<string, number> = {}
  const numericalSlotsUsed: Record<string, number> = {}

  for (const eq of examComposition) {
    const q = eq.question
    subjectAgg[eq.section] = subjectAgg[eq.section] ?? emptyAgg()
    subjectAgg[eq.section].total++
    const qCorrectMarks =
      q.type === 'mcq_single' ? patternConfig.marking.mcqSingle.correct
        : q.type === 'mcq_multi' ? patternConfig.marking.mcqMulti.correct
          : patternConfig.marking.numerical.correct
    if (q.type === 'numerical' && optionalRule) {
      const used = numericalSlotsUsed[eq.section] ?? 0
      if (used < optionalRule.attemptAny) {
        subjectMax[eq.section] = (subjectMax[eq.section] ?? 0) + qCorrectMarks
        numericalSlotsUsed[eq.section] = used + 1
      }
    } else {
      subjectMax[eq.section] = (subjectMax[eq.section] ?? 0) + qCorrectMarks
    }
    const ck = q.chapter.key
    chapterAgg[ck] = chapterAgg[ck] ?? { ...emptyAgg(), name: q.chapter.name, subject: eq.section }
    chapterAgg[ck].total++
    difficultyAgg[q.difficulty] = difficultyAgg[q.difficulty] ?? emptyAgg()
    difficultyAgg[q.difficulty].total++
    const tk = topicKey(eq.section, ck, q.subtopic)
    topicAgg[tk] = topicAgg[tk] ?? {
      ...emptyAgg(),
      name: q.subtopic ?? 'Untagged subtopic',
      chapterName: q.chapter.name,
      subject: eq.section,
    }
    topicAgg[tk].total++
  }

  let totalMarks = 0
  let totalCorrect = 0
  let totalPartial = 0
  let totalIncorrect = 0
  let totalNegative = 0

  for (const a of answers) {
    const sec = a.examQuestion.section
    const q = a.examQuestion.question
    const chKey = q.chapter.key
    // defensive: an answer row whose question is missing from the
    // composition snapshot still gets counted, never dropped
    subjectAgg[sec] = subjectAgg[sec] ?? emptyAgg()
    chapterAgg[chKey] = chapterAgg[chKey] ?? { ...emptyAgg(), name: q.chapter.name, subject: sec }
    difficultyAgg[q.difficulty] = difficultyAgg[q.difficulty] ?? emptyAgg()
    const tk = topicKey(sec, chKey, q.subtopic)
    topicAgg[tk] = topicAgg[tk] ?? {
      ...emptyAgg(), name: q.subtopic ?? 'Untagged subtopic', chapterName: q.chapter.name, subject: sec,
    }
    const buckets = [subjectAgg[sec], chapterAgg[chKey], difficultyAgg[q.difficulty], topicAgg[tk]]

    const marks = a.marksAwarded ?? 0
    const outcome = classifyOutcome(a.isCorrect, a.marksAwarded)
    totalMarks += marks
    if (outcome === 'correct') totalCorrect++
    else if (outcome === 'partial') totalPartial++
    else if (outcome === 'incorrect') {
      totalIncorrect++
      if (marks < 0) totalNegative += marks
    }
    for (const b of buckets) {
      b.answerRows++
      b.marks += marks
      b.time += a.timeSpentSeconds
      if (outcome !== 'unattempted') b[outcome]++
      if (outcome === 'incorrect' && marks < 0) b.negative += marks
    }
  }

  const maxMarks = (attempt.maxMarks ?? Object.values(subjectMax).reduce((s, v) => s + v, 0)) || 0
  const attempted = totalCorrect + totalPartial + totalIncorrect
  const totalUnattempted = Math.max(0, (examQuestionCount || answers.length) - attempted)
  const accuracy = attempted > 0 ? Math.round((100 * totalCorrect) / attempted) : 0
  const percentage = maxMarks > 0 ? Math.round((100 * totalMarks) / maxMarks) : 0

  // ---------- time analysis ----------
  const perQuestion = answers.map((a) => ({
    questionId: a.examQuestion.question.id,
    publicId: a.examQuestion.question.publicId,
    order: a.examQuestion.order,
    section: a.examQuestion.section,
    chapterName: a.examQuestion.question.chapter.name,
    type: a.examQuestion.question.type,
    difficulty: a.examQuestion.question.difficulty,
    subtopic: a.examQuestion.question.subtopic,
    seconds: a.timeSpentSeconds,
    isCorrect: a.isCorrect,
    outcome: classifyOutcome(a.isCorrect, a.marksAwarded),
    marksAwarded: a.marksAwarded ?? 0,
    attempted: a.isCorrect !== null,
  }))
  const avgSeconds = perQuestion.length ? Math.round(perQuestion.reduce((s, q) => s + q.seconds, 0) / perQuestion.length) : 0
  const totalTime = perQuestion.reduce((s, q) => s + q.seconds, 0)

  // The user's own historical average per (type, difficulty) from practice +
  // every graded mock — the honest baseline for "question type" comparisons.
  const [practiceTimes, examTimes] = await Promise.all([
    db.attempt.findMany({
      where: { userId, isCorrect: { not: null } },
      select: { timeSpentSeconds: true, question: { select: { type: true, difficulty: true } } },
      take: 2000,
      orderBy: { createdAt: 'desc' },
    }),
    db.examAttemptAnswer.findMany({
      where: { examAttempt: { userId, status: { not: 'in_progress' } }, isCorrect: { not: null } },
      select: { timeSpentSeconds: true, examQuestion: { select: { question: { select: { type: true, difficulty: true } } } } },
      take: 3000,
    }),
  ])
  const typeStats: Record<string, { sum: number; n: number }> = {}
  for (const p of practiceTimes) {
    const k = `${p.question.type}|${p.question.difficulty}`
    typeStats[k] = typeStats[k] ?? { sum: 0, n: 0 }
    typeStats[k].sum += p.timeSpentSeconds
    typeStats[k].n++
  }
  for (const e of examTimes) {
    const k = `${e.examQuestion.question.type}|${e.examQuestion.question.difficulty}`
    typeStats[k] = typeStats[k] ?? { sum: 0, n: 0 }
    typeStats[k].sum += e.timeSpentSeconds
    typeStats[k].n++
  }
  const typeAverage = Object.fromEntries(
    Object.entries(typeStats).map(([k, v]) => [k, v.n > 0 ? Math.round(v.sum / v.n) : null])
  )
  // pooled mean per type (sum over all difficulties / n) — NOT the sum of
  // per-(type,difficulty) averages, which inflated the baseline
  const typePool: Record<string, { sum: number; n: number }> = {}
  for (const [k, v] of Object.entries(typeStats)) {
    const type = k.split('|')[0]
    typePool[type] = typePool[type] ?? { sum: 0, n: 0 }
    typePool[type].sum += v.sum
    typePool[type].n += v.n
  }
  const avgByType: Record<string, number> = {}
  for (const [type, v] of Object.entries(typePool)) {
    avgByType[type] = v.n > 0 ? Math.round(v.sum / v.n) : 0
  }

  // Question selection analysis: flag genuinely inefficient choices.
  // Slow: 2.5× the user's own average for that question type AND at least
  // 90 s spent. Fast-and-wrong: answered incorrectly (partial credit does
  // not count as wrong) in ≤30 s AND at most half the user's own average
  // for that type, where that average is at least 45 s — a rushed guess,
  // not a quick solve. Every observation quotes real numbers.
  const slowObs: SelectionObservation[] = []
  const fastObs: SelectionObservation[] = []
  for (const q of perQuestion) {
    if (!q.attempted) continue
    const avgForType = avgByType[q.type] || null
    if (!avgForType) continue
    const base = {
      questionId: q.questionId,
      publicId: q.publicId,
      section: q.section,
      chapterName: q.chapterName,
      order: q.order,
      timeSpentSeconds: q.seconds,
      yourAverageSeconds: avgForType,
    }
    if (q.seconds >= 90 && avgForType >= 20 && q.seconds >= avgForType * 2.5) {
      const kind: SelectionObservation['problem'] =
        q.outcome === 'incorrect' ? 'slow_and_wrong' : 'slow_but_right'
      const min = Math.round(q.seconds / 60)
      const avgMin = Math.max(1, Math.round(avgForType / 60))
      slowObs.push({
        ...base,
        problem: kind,
        message:
          kind === 'slow_and_wrong'
            ? `You spent ${min} min on this question but answered it incorrectly — your own average for this question type is about ${avgMin} min.`
            : `Correct, but this took ${min} min versus your ~${avgMin} min average for this question type — consider deferring it.`,
      })
    } else if (
      q.outcome === 'incorrect' && q.seconds > 0 && q.seconds <= 30 &&
      avgForType >= 45 && q.seconds <= avgForType * 0.5
    ) {
      fastObs.push({
        ...base,
        problem: 'fast_and_wrong',
        message: `You answered in ${q.seconds}s but got it wrong — your own average for this question type is about ${Math.round(avgForType)}s. A quick re-read before locking in might have caught it.`,
      })
    }
  }
  slowObs.sort((a, b) => b.timeSpentSeconds - a.timeSpentSeconds)
  fastObs.sort((a, b) => a.timeSpentSeconds - b.timeSpentSeconds)
  // keep both kinds visible: neither list may crowd the other out entirely
  const observations =
    slowObs.length && fastObs.length
      ? [...slowObs.slice(0, 5), ...fastObs.slice(0, 3)]
      : [...slowObs, ...fastObs].slice(0, 8)

  // ---------- chapter / difficulty / topic analysis ----------
  // chapters.all covers every chapter in the exam, including chapters
  // whose questions were never visited (unvisited > 0, accuracy null).
  const chapters = Object.entries(chapterAgg)
    .map(([key, c]) => ({ key, name: c.name, subject: c.subject, ...aggOut(c) }))
    .sort((a, b) => a.subject.localeCompare(b.subject) || a.name.localeCompare(b.name))
  const difficultyOrder = ['easy', 'medium', 'hard']
  const difficulties = Object.entries(difficultyAgg)
    .map(([key, d]) => ({ key, ...aggOut(d) }))
    .sort((a, b) => {
      const ia = difficultyOrder.indexOf(a.key)
      const ib = difficultyOrder.indexOf(b.key)
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib)
    })
  // weakest topics first (null accuracy — nothing graded — last)
  const topics = Object.entries(topicAgg)
    .map(([key, t]) => ({ key, name: t.name, chapterName: t.chapterName, subject: t.subject, ...aggOut(t) }))
    .sort((a, b) =>
      (a.accuracy ?? 101) - (b.accuracy ?? 101) || b.total - a.total || a.name.localeCompare(b.name))
  const graded = chapters.filter((c) => c.correct + c.partial + c.incorrect >= 2)
  const byAccuracy = [...graded].sort((a, b) => (a.accuracy ?? 0) - (b.accuracy ?? 0))
  const byNegative = [...graded].sort((a, b) => a.negative - b.negative)
  const weakest = byAccuracy.slice(0, 3)
  const strongest = [...byAccuracy].reverse().slice(0, 3)
  const mostNegative = byNegative.filter((c) => c.negative < 0).slice(0, 3)

  // ---------- site-cohort comparison (same exam only) ----------
  // Honest scope: submitted/expired attempts of THIS exam on JEE Nexus.
  // Attempts, not unique students (retakes count again), and nothing is
  // shown until at least 5 attempts exist — a percentile over 2 attempts
  // would be noise dressed as a statistic.
  const yourScore = Math.round((attempt.totalMarks ?? totalMarks) * 100) / 100
  const cohortWhere = {
    examId: attempt.examId,
    status: { in: ['submitted', 'expired'] },
    totalMarks: { not: null },
  }
  const [cohortCount, cohortAgg, cohortBelow] = await Promise.all([
    db.examAttempt.count({ where: cohortWhere }),
    db.examAttempt.aggregate({
      where: cohortWhere,
      _avg: { totalMarks: true },
      _max: { totalMarks: true },
    }),
    db.examAttempt.count({ where: { ...cohortWhere, totalMarks: { lt: yourScore } } }),
  ])
  const cohortSufficient = cohortCount >= 5
  const cohort = {
    sufficient: cohortSufficient,
    attempts: cohortCount,
    minAttempts: 5,
    yourScore,
    maxMarks,
    // percentile = share of site attempts on this exam scoring strictly
    // below you (your own attempt included in the denominator)
    percentile: cohortSufficient ? Math.round((100 * cohortBelow) / cohortCount) : null,
    averageScore:
      cohortSufficient && cohortAgg._avg.totalMarks !== null
        ? Math.round(cohortAgg._avg.totalMarks * 10) / 10
        : null,
    topScore: cohortSufficient ? cohortAgg._max.totalMarks : null,
    label: 'JEE Nexus site cohort — submitted attempts of this same exam (retakes count as separate attempts)',
  }

  return {
    inProgress: false as const,
    attempt: {
      id: attempt.id,
      examTitle: attempt.exam.title,
      kind: attempt.exam.kind,
      submittedAt: attempt.submittedAt,
      timeSpentSeconds: attempt.timeSpentSeconds,
    },
    score: {
      totalMarks: Math.round(totalMarks * 100) / 100,
      maxMarks,
      percentage,
      accuracy,
      correct: totalCorrect,
      partial: totalPartial,
      incorrect: totalIncorrect,
      unattempted: totalUnattempted,
      negative: Math.round(totalNegative * 100) / 100,
      subjects: Object.entries(subjectAgg).map(([key, s]) => ({
        key,
        max: subjectMax[key] ?? s.total * 4,
        ...aggOut(s),
        // subjects keep a numeric accuracy (0 when nothing graded) for the UI
        accuracy: aggOut(s).accuracy ?? 0,
      })),
    },
    cohort,
    breakdowns: { difficulties, topics },
    time: {
      total: totalTime,
      averagePerQuestion: avgSeconds,
      perQuestion,
      typeAverage,
      slowest: [...perQuestion].sort((a, b) => b.seconds - a.seconds).slice(0, 5),
    },
    chapters: { all: chapters, weakest, strongest, mostNegative, needsRevision: weakest },
    selection: { observations: observations.slice(0, 8) },
  }
}

/** Cross-mock historical trends for the signed-in student. */
export async function computeHistoryTrends(userId: string) {
  const attempts = await db.examAttempt.findMany({
    where: { userId, status: { not: 'in_progress' } },
    orderBy: { submittedAt: 'desc' },
    take: 60,
    include: {
      answers: { select: { isCorrect: true, marksAwarded: true, timeSpentSeconds: true, examQuestion: { select: { section: true, question: { select: { chapter: { select: { key: true, name: true } } } } } } } },
      exam: { select: { title: true, kind: true } },
    },
  })

  const ordered = [...attempts].reverse()
  const timeline = ordered.map((a, i) => {
    const graded = a.answers.filter((x) => x.isCorrect !== null)
    const correct = a.answers.filter((x) => classifyOutcome(x.isCorrect, x.marksAwarded) === 'correct').length
    // partial credit (mcq_multi, marks > 0, not fully correct) is its own
    // bucket — previously folded into "incorrect" here but into "correct"
    // in the result sections
    const partial = a.answers.filter((x) => classifyOutcome(x.isCorrect, x.marksAwarded) === 'partial').length
    const incorrect = graded.length - correct - partial
    const negative = a.answers.reduce((s, x) => s + (x.marksAwarded !== null && x.marksAwarded < 0 ? x.marksAwarded : 0), 0)
    const time = a.answers.reduce((s, x) => s + x.timeSpentSeconds, 0)
    return {
      index: i + 1,
      attemptId: a.id,
      title: a.exam.title,
      kind: a.exam.kind,
      submittedAt: a.submittedAt,
      totalMarks: a.totalMarks ?? 0,
      maxMarks: a.maxMarks ?? 0,
      accuracy: graded.length > 0 ? Math.round((100 * correct) / graded.length) : null,
      correct,
      partial,
      incorrect,
      negative: Math.round(negative * 100) / 100,
      avgSecondsPerQuestion: a.answers.length > 0 ? Math.round(time / a.answers.length) : null,
      subjects: ['physics', 'chemistry', 'mathematics'].map((sk) => {
        const rows = a.answers.filter((x) => x.examQuestion.section === sk)
        const g = rows.filter((x) => x.isCorrect !== null)
        const c = rows.filter((x) => x.isCorrect === true).length
        return {
          key: sk,
          marks: Math.round(rows.reduce((s, x) => s + (x.marksAwarded ?? 0), 0) * 100) / 100,
          accuracy: g.length > 0 ? Math.round((100 * c) / g.length) : null,
        }
      }),
    }
  })

  // chapter performance over time (chapter → per-attempt accuracy)
  const chapterTrends: Record<string, { name: string; points: { attemptIndex: number; accuracy: number | null }[] }> = {}
  attempts.forEach((a, i) => {
    const byChapter = new Map<string, { c: number; g: number }>()
    for (const ans of a.answers) {
      const key = ans.examQuestion.question.chapter.key
      const e = byChapter.get(key) ?? { c: 0, g: 0 }
      if (ans.isCorrect !== null) e.g++
      if (ans.isCorrect === true) e.c++
      byChapter.set(key, e)
    }
    for (const [key, e] of byChapter) {
      chapterTrends[key] = chapterTrends[key] ?? { name: key, points: [] }
      chapterTrends[key].points.push({ attemptIndex: i + 1, accuracy: e.g > 0 ? Math.round((100 * e.c) / e.g) : null })
    }
  })
  // resolve chapter display names once
  const chapterNames = await db.chapter.findMany({ select: { key: true, name: true } })
  const nameById = new Map(chapterNames.map((c) => [c.key, c.name]))
  for (const t of Object.values(chapterTrends)) t.name = nameById.get(t.name) ?? t.name

  return { timeline, chapterTrends }
}
