// Planner core-logic checks (Task C). Run: node scripts/test_planner.mjs
// Imports the TS source directly (Node type-stripping, erasable syntax only).
import assert from 'node:assert'
import {
  buildDailyPlan, daysBetween, nextSrs, planPhase, rankWeakChapters,
  untouchedByWeight, weightageCells,
} from '../src/lib/planner.ts'

const ch = (key, subject, pyqCount, attempted = 0, correct = 0, mistakes = 0) => ({
  key, name: key, subject, subjectName: subject, unit: null, pyqCount, attempted, correct, mistakes,
})

// SRS ladder
let s = nextSrs(null, 'good', '2026-12-24')
assert.equal(s.intervalDays, 3); assert.equal(s.dueAt, '2026-12-27')
s = nextSrs(s, 'good', '2026-12-27')
assert.equal(s.intervalDays, 8) // round(3 * 2.5)
s = nextSrs(s, 'again', '2027-01-04')
assert.equal(s.intervalDays, 1); assert.equal(s.lapses, 1); assert.ok(s.ease < 2.5)
assert.equal(nextSrs(null, 'easy', '2026-12-24').intervalDays, 7)
assert.equal(nextSrs(null, 'hard', '2026-12-24').intervalDays, 2)

// weak ranking: heavy + inaccurate + mistakes beats light + accurate;
// untouched chapters never rank as weak; due chapters float to the top
const chapters = [
  ch('physics:rotational', 'physics', 400, 20, 6, 8),
  ch('physics:units', 'physics', 60, 20, 19, 0),
  ch('chemistry:mole', 'chemistry', 500, 0, 0, 0),
  ch('mathematics:vectors', 'mathematics', 230, 10, 5, 2),
]
let weak = rankWeakChapters(chapters, {}, '2026-12-24')
assert.equal(weak.length, 3)
assert.equal(weak[0].key, 'physics:rotational')
assert.ok(weak[0].weakScore > weak[weak.length - 1].weakScore)
assert.equal(untouchedByWeight(chapters)[0].key, 'chemistry:mole')
weak = rankWeakChapters(chapters, {
  'physics:units': { intervalDays: 1, ease: 2.3, dueAt: '2026-12-20', reps: 2, lapses: 1, lastRating: 'again', updatedAt: '' },
}, '2026-12-24')
assert.equal(weak[0].key, 'physics:units'); assert.equal(weak[0].due, true)

// weightage shares sum to 1 per subject; heat peaks at 1
const cells = weightageCells(chapters)
const physShare = cells.filter((c) => c.subject === 'physics').reduce((a, c) => a + c.subjectShare, 0)
assert.ok(Math.abs(physShare - 1) < 1e-9)
assert.equal(Math.max(...cells.filter((c) => c.subject === 'physics').map((c) => c.heat)), 1)
assert.ok(cells.find((c) => c.key === 'physics:rotational').estMarks > 80)

// countdown phases + plan shape
assert.equal(daysBetween('2026-12-24', '2027-01-23'), 30)
assert.equal(planPhase(120), 'foundation'); assert.equal(planPhase(45), 'consolidation')
assert.equal(planPhase(30), 'revision'); assert.equal(planPhase(7), 'final-week')
assert.equal(planPhase(0), 'exam-day'); assert.equal(planPhase(-1), 'past')

const plan = buildDailyPlan({
  todayKey: '2026-12-24',
  settings: { examDate: '2027-01-23', hoursPerDay: 6 },
  priorityChapters: chapters,
  weakCount: 3,
  horizonDays: 7,
})
assert.equal(plan.length, 7)
assert.equal(plan[0].dateKey, '2026-12-24'); assert.equal(plan[0].daysLeft, 30)
assert.ok(plan.every((d) => d.tasks.length >= 4 && d.totalMinutes > 0))
assert.ok(plan[0].tasks.some((t) => t.kind === 'flashcards'))
assert.ok(plan.flatMap((d) => d.tasks).some((t) => t.kind === 'mock')) // T-30 % 3 == 0
// deterministic
assert.deepEqual(
  buildDailyPlan({ todayKey: '2026-12-24', settings: { examDate: '2027-01-23', hoursPerDay: 6 }, priorityChapters: chapters, weakCount: 3, horizonDays: 7 }),
  plan,
)
// final week is light; exam day is a single gentle task; past date → empty
const finalWeek = buildDailyPlan({
  todayKey: '2027-01-20', settings: { examDate: '2027-01-23', hoursPerDay: 10 },
  priorityChapters: chapters, weakCount: 3, horizonDays: 7,
})
assert.equal(finalWeek.length, 4) // 20,21,22,23 then past stops
assert.equal(finalWeek[3].phase, 'exam-day'); assert.equal(finalWeek[3].tasks.length, 1)
assert.ok(finalWeek[0].totalMinutes < 300)
assert.equal(buildDailyPlan({
  todayKey: '2027-02-01', settings: { examDate: '2027-01-23', hoursPerDay: 6 },
  priorityChapters: chapters, weakCount: 0,
}).length, 0)

console.log('planner: all checks passed')
