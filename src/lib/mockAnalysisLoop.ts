// JEE NEXUS — Marks-style mock analysis loop (pure, testable).
//
// The loop Marks-style products teach, applied to a submitted mock:
//   1. See where the marks went (recoverable marks, not just the score)
//   2. Classify every error by cause (concept / calculation / misread / time…)
//   3. Revisit the weakest chapters (practice + formulas + revision)
//   4. Re-test the wrong/skipped set, then compare mock-to-mock
//
// Everything here is derived from the attempt's own review rows — no
// invented peer numbers, no fabricated potential. "Recoverable" is honest
// arithmetic on this paper: what skipping the wrong ones would have saved,
// and what the easy questions left blank were worth.

export interface LoopReviewRow {
  section: string
  chapterName: string
  chapterKey?: string | null
  difficulty: string
  /** correct | partial | wrong | skipped */
  outcome: 'correct' | 'partial' | 'wrong' | 'skipped'
  marksAwarded: number
  timeSpentSeconds: number
  visited?: boolean
  markedForReview?: boolean
  mistakeCategory?: string | null
}

export interface WeakChapterFocus {
  chapterName: string
  chapterKey: string | null
  section: string
  total: number
  correct: number
  wrong: number
  skipped: number
  /** marks this chapter cost vs answering everything right (4/question) */
  marksLost: number
  timeSpentSeconds: number
}

export interface MockLoopReport {
  totalQuestions: number
  attempted: number
  correct: number
  partial: number
  wrong: number
  skipped: number
  /** attempt rate % and accuracy % (of attempted) */
  attemptRate: number
  accuracy: number
  /** total negative marks taken (positive number) */
  negativeMarks: number
  /** score if every wrong answer had been skipped instead */
  scoreIfWrongSkippedGain: number
  /** easy questions left skipped — the cheapest marks on the paper */
  easySkipped: number
  easySkippedMarks: number
  /** hard questions attempted and lost — selection cost */
  hardAttemptedWrong: number
  /** wrong answers that also ate >3 minutes — time sinks */
  slowWrong: number
  slowWrongSeconds: number
  /** correct answers that took >3 minutes — right, but expensive */
  slowCorrect: number
  /** skipped without ever visiting */
  neverVisited: number
  markedForReview: number
  /** error-cause tagging progress over wrong answers */
  taggedWrong: number
  untaggedWrong: number
  categoryCounts: { key: string; count: number }[]
  /** weakest chapters by marks lost (wrong + skipped), top 3 with any loss */
  weakChapters: WeakChapterFocus[]
  /** wider weak set (top 6) used to build the Focus on weak areas set */
  focusChapters: WeakChapterFocus[]
  /** subject with the worst accuracy among attempted (null if none attempted) */
  weakestSubject: { section: string; accuracy: number; attempted: number } | null
  /** the single biggest lever, in priority order */
  topLever: 'tag_errors' | 'easy_skipped' | 'negative' | 'slow_wrong' | 'weak_chapter' | 'clean'
}

const FULL_MARKS = 4
const SLOW_SECONDS = 180

function isEasy(d: string): boolean {
  return /easy/i.test(d)
}
function isHard(d: string): boolean {
  return /hard|tough|difficult/i.test(d)
}

export function buildMockLoop(rows: LoopReviewRow[]): MockLoopReport {
  const totalQuestions = rows.length
  const correct = rows.filter((r) => r.outcome === 'correct').length
  const partial = rows.filter((r) => r.outcome === 'partial').length
  const wrongRows = rows.filter((r) => r.outcome === 'wrong')
  const skippedRows = rows.filter((r) => r.outcome === 'skipped')
  const wrong = wrongRows.length
  const skipped = skippedRows.length
  const attempted = correct + partial + wrong

  const negativeMarks = rows.reduce((a, r) => a + (r.marksAwarded < 0 ? -r.marksAwarded : 0), 0)
  const easySkippedRows = skippedRows.filter((r) => isEasy(r.difficulty))
  const slowWrongRows = wrongRows.filter((r) => r.timeSpentSeconds > SLOW_SECONDS)

  const categoryMap = new Map<string, number>()
  let taggedWrong = 0
  for (const r of wrongRows) {
    if (r.mistakeCategory) {
      taggedWrong++
      categoryMap.set(r.mistakeCategory, (categoryMap.get(r.mistakeCategory) ?? 0) + 1)
    }
  }

  // Weak chapters: group by chapter, rank by marks lost vs a perfect paper.
  const byChapter = new Map<string, WeakChapterFocus>()
  for (const r of rows) {
    const key = `${r.section}::${r.chapterKey ?? r.chapterName}`
    const c = byChapter.get(key) ?? {
      chapterName: r.chapterName,
      chapterKey: r.chapterKey ?? null,
      section: r.section,
      total: 0, correct: 0, wrong: 0, skipped: 0,
      marksLost: 0, timeSpentSeconds: 0,
    }
    c.total++
    if (r.outcome === 'correct') c.correct++
    if (r.outcome === 'wrong') c.wrong++
    if (r.outcome === 'skipped') c.skipped++
    c.marksLost += Math.max(0, FULL_MARKS - r.marksAwarded)
    c.timeSpentSeconds += r.timeSpentSeconds
    byChapter.set(key, c)
  }
  const rankedWeak = [...byChapter.values()]
    .filter((c) => c.wrong + c.skipped > 0)
    .sort((a, b) => b.marksLost - a.marksLost || b.wrong - a.wrong)
  const weakChapters = rankedWeak.slice(0, 3)
  const focusChapters = rankedWeak.slice(0, 6)

  // Weakest subject by accuracy (only subjects actually attempted).
  const bySubject = new Map<string, { attempted: number; correct: number }>()
  for (const r of rows) {
    if (r.outcome === 'skipped') continue
    const s = bySubject.get(r.section) ?? { attempted: 0, correct: 0 }
    s.attempted++
    if (r.outcome === 'correct') s.correct++
    bySubject.set(r.section, s)
  }
  let weakestSubject: MockLoopReport['weakestSubject'] = null
  for (const [section, s] of bySubject) {
    if (s.attempted === 0) continue
    const accuracy = Math.round((s.correct / s.attempted) * 100)
    if (!weakestSubject || accuracy < weakestSubject.accuracy) {
      weakestSubject = { section, accuracy, attempted: s.attempted }
    }
  }

  const untaggedWrong = wrong - taggedWrong
  const topLever: MockLoopReport['topLever'] =
    wrong > 0 && untaggedWrong > 0 ? 'tag_errors'
      : easySkippedRows.length >= 3 ? 'easy_skipped'
        : negativeMarks >= 8 ? 'negative'
          : slowWrongRows.length >= 2 ? 'slow_wrong'
            : weakChapters.length > 0 ? 'weak_chapter'
              : 'clean'

  return {
    totalQuestions,
    attempted,
    correct,
    partial,
    wrong,
    skipped,
    attemptRate: totalQuestions > 0 ? Math.round((attempted / totalQuestions) * 100) : 0,
    accuracy: attempted > 0 ? Math.round((correct / attempted) * 100) : 0,
    negativeMarks,
    scoreIfWrongSkippedGain: negativeMarks,
    easySkipped: easySkippedRows.length,
    easySkippedMarks: easySkippedRows.length * FULL_MARKS,
    hardAttemptedWrong: wrongRows.filter((r) => isHard(r.difficulty)).length,
    slowWrong: slowWrongRows.length,
    slowWrongSeconds: slowWrongRows.reduce((a, r) => a + r.timeSpentSeconds, 0),
    slowCorrect: rows.filter((r) => r.outcome === 'correct' && r.timeSpentSeconds > SLOW_SECONDS).length,
    neverVisited: skippedRows.filter((r) => r.visited === false).length,
    markedForReview: rows.filter((r) => r.markedForReview).length,
    taggedWrong,
    untaggedWrong,
    categoryCounts: [...categoryMap.entries()]
      .map(([key, count]) => ({ key, count }))
      .sort((a, b) => b.count - a.count),
    weakChapters,
    focusChapters,
    weakestSubject,
    topLever,
  }
}

// ---------- Focus on weak areas set planner ----------

export const WEAK_FOCUS_MIN = 5
export const WEAK_FOCUS_MAX = 90
export const WEAK_FOCUS_DEFAULT = 30

export interface WeakFocusPlan {
  /** clamped total actually requested */
  total: number
  /** exact per-subject question counts (sum === total) */
  subjectCounts: Record<string, number>
  /** weak chapter keys to draw from, per subject */
  chaptersBySubject: Record<string, string[]>
  /** chapters included, weakest first */
  chapters: WeakChapterFocus[]
}

/**
 * Plan a "Focus on weak areas" set: `total` fresh questions drawn only
 * from the weakest chapters of this mock, split across subjects in
 * proportion to the marks each subject's weak chapters lost. The user
 * picks the size (20 / 30 / 40 / any number); it is clamped to 5–90,
 * the exam generator's own cap. Chapters without a chapterKey cannot
 * be filtered on, so they are left out honestly rather than widening
 * the pool to the whole subject. Returns null when nothing is weak.
 */
export function planWeakFocus(
  focusChapters: WeakChapterFocus[],
  requestedTotal: number,
): WeakFocusPlan | null {
  const usable = focusChapters.filter((c) => c.chapterKey)
  if (usable.length === 0) return null
  const total = Math.min(
    WEAK_FOCUS_MAX,
    Math.max(WEAK_FOCUS_MIN, Math.round(requestedTotal) || WEAK_FOCUS_DEFAULT),
  )
  const weightBySubject = new Map<string, number>()
  const chaptersBySubject: Record<string, string[]> = {}
  for (const c of usable) {
    weightBySubject.set(c.section, (weightBySubject.get(c.section) ?? 0) + Math.max(1, c.marksLost))
    ;(chaptersBySubject[c.section] ??= []).push(c.chapterKey!)
  }
  const subjects = [...weightBySubject.keys()]
  const weightSum = subjects.reduce((a, s) => a + (weightBySubject.get(s) ?? 0), 0)
  // Largest-remainder split so the counts sum to exactly `total`.
  const exact = subjects.map((s) => ({ s, v: (total * (weightBySubject.get(s) ?? 0)) / weightSum }))
  const subjectCounts: Record<string, number> = {}
  let assigned = 0
  for (const { s, v } of exact) {
    subjectCounts[s] = Math.floor(v)
    assigned += subjectCounts[s]
  }
  const byRemainder = [...exact].sort((a, b) => (b.v % 1) - (a.v % 1))
  for (let i = 0; assigned < total; i++, assigned++) {
    subjectCounts[byRemainder[i % byRemainder.length].s]++
  }
  // Every weak subject gets at least one question when the set is big
  // enough to cover them all — steal from the largest allocation.
  if (total >= subjects.length) {
    for (const s of subjects) {
      if (subjectCounts[s] > 0) continue
      const donor = subjects.reduce((a, b) => (subjectCounts[b] > subjectCounts[a] ? b : a))
      if (subjectCounts[donor] > 1) {
        subjectCounts[donor]--
        subjectCounts[s] = 1
      }
    }
  }
  for (const s of subjects) if (subjectCounts[s] === 0) delete subjectCounts[s]
  return { total, subjectCounts, chaptersBySubject, chapters: usable }
}
