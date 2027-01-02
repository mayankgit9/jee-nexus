// Marks-style mock analysis loop tests. Run: npx tsx scripts/test_mock_loop.ts
import { buildMockLoop, planWeakFocus, type LoopReviewRow } from '../src/lib/mockAnalysisLoop'
import { difficultyTag } from '../src/lib/types'

let pass = 0
let fail = 0
function check(name: string, cond: boolean) {
  if (cond) { pass++; console.log(`ok - ${name}`) }
  else { fail++; console.error(`FAIL - ${name}`) }
}

const row = (p: Partial<LoopReviewRow>): LoopReviewRow => ({
  section: 'physics', chapterName: 'Optics', chapterKey: 'optics',
  difficulty: 'medium', outcome: 'correct', marksAwarded: 4,
  timeSpentSeconds: 90, visited: true, markedForReview: false,
  mistakeCategory: null, ...p,
})

const rows: LoopReviewRow[] = [
  row({}),
  row({ outcome: 'wrong', marksAwarded: -1, timeSpentSeconds: 240, mistakeCategory: 'calculation' }),
  row({ outcome: 'wrong', marksAwarded: -1, difficulty: 'hard', chapterName: 'Rotation', chapterKey: 'rotation' }),
  row({ outcome: 'skipped', marksAwarded: 0, difficulty: 'easy', section: 'chemistry', chapterName: 'Mole Concept', chapterKey: 'mole-concept', visited: false }),
  row({ outcome: 'skipped', marksAwarded: 0, difficulty: 'easy', section: 'chemistry', chapterName: 'Mole Concept', chapterKey: 'mole-concept' }),
  row({ outcome: 'skipped', marksAwarded: 0, difficulty: 'easy', section: 'mathematics', chapterName: 'Limits', chapterKey: 'limits' }),
  row({ outcome: 'correct', timeSpentSeconds: 300, section: 'mathematics', chapterName: 'Limits', chapterKey: 'limits' }),
]
const r = buildMockLoop(rows)
check('counts', r.totalQuestions === 7 && r.correct === 2 && r.wrong === 2 && r.skipped === 3 && r.attempted === 4)
check('attempt rate + accuracy', r.attemptRate === 57 && r.accuracy === 50)
check('negative marks honest', r.negativeMarks === 2 && r.scoreIfWrongSkippedGain === 2)
check('easy skipped worth 4 each', r.easySkipped === 3 && r.easySkippedMarks === 12)
check('hard attempted wrong', r.hardAttemptedWrong === 1)
check('slow wrong + slow correct', r.slowWrong === 1 && r.slowWrongSeconds === 240 && r.slowCorrect === 1)
check('never visited', r.neverVisited === 1)
check('tagging progress', r.taggedWrong === 1 && r.untaggedWrong === 1 && r.categoryCounts[0]?.key === 'calculation')
check('top lever is tagging while untagged errors remain', r.topLever === 'tag_errors')
check('weak chapter ranked by marks lost', r.weakChapters[0]?.chapterName === 'Mole Concept' && r.weakChapters[0]?.marksLost === 8)
check('weak chapter carries key for practice deep-link', r.weakChapters[0]?.chapterKey === 'mole-concept')
check('weakest subject', r.weakestSubject?.section === 'physics' && r.weakestSubject?.accuracy === 33)

// All tagged -> next lever surfaces.
const tagged = buildMockLoop(rows.map((x) => x.outcome === 'wrong' ? { ...x, mistakeCategory: 'conceptual' } : x))
check('lever moves to easy-skipped after tagging', tagged.topLever === 'easy_skipped')

// Clean paper -> clean lever, no invented weak chapters.
const clean = buildMockLoop([row({}), row({ section: 'chemistry' })])
check('clean paper', clean.topLever === 'clean' && clean.weakChapters.length === 0 && clean.negativeMarks === 0)

// Empty attempt does not crash or divide by zero.
const empty = buildMockLoop([])
check('empty attempt safe', empty.attemptRate === 0 && empty.accuracy === 0 && empty.weakestSubject === null)

// Focus on weak areas planner: default 30, adjustable 20/40/any, clamped.
const focus = r.focusChapters
check('focus chapters wider than top-3 display', focus.length >= r.weakChapters.length && focus[0]?.chapterName === 'Mole Concept')
const plan30 = planWeakFocus(focus, 30)
check('focus default-size plan sums to 30', !!plan30 && plan30.total === 30 &&
  Object.values(plan30.subjectCounts).reduce((a, b) => a + b, 0) === 30)
check('focus split weighted to biggest loss (physics 10 > chemistry 8)', !!plan30 &&
  (plan30.subjectCounts.physics ?? 0) > (plan30.subjectCounts.chemistry ?? 0))
check('focus chapters only from weak chapters', !!plan30 &&
  Object.values(plan30.chaptersBySubject).flat().every((k) => focus.some((c) => c.chapterKey === k)))
for (const n of [20, 40, 37]) {
  const plan = planWeakFocus(focus, n)
  check(`focus adjustable to ${n}`, !!plan && plan.total === n &&
    Object.values(plan.subjectCounts).reduce((a, b) => a + b, 0) === n)
}
check('focus clamps tiny/huge requests', planWeakFocus(focus, 1)?.total === 5 && planWeakFocus(focus, 500)?.total === 90)
check('focus every weak subject represented at 30', !!plan30 &&
  ['physics', 'chemistry', 'mathematics'].every((sk) => (plan30.subjectCounts[sk] ?? 0) >= 1))
check('focus null on clean paper', planWeakFocus(clean.focusChapters, 30) === null)
check('focus null when no chapter keys', planWeakFocus(focus.map((c) => ({ ...c, chapterKey: null })), 30) === null)

check('difficulty tags are Easy/Medium/Tough', difficultyTag('easy').label === 'Easy' &&
  difficultyTag('medium').label === 'Medium' && difficultyTag('hard').label === 'Tough' &&
  difficultyTag('tough').label === 'Tough' && difficultyTag('').label === 'Medium' &&
  difficultyTag(null).label === 'Medium')

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
