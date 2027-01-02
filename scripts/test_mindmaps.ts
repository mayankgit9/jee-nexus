import { PHYSICS_MINDMAPS } from '../src/lib/mindmaps/physics.ts'
import { CHEMISTRY_MINDMAPS } from '../src/lib/mindmaps/chemistry.ts'
import { MATHEMATICS_MINDMAPS } from '../src/lib/mindmaps/mathematics.ts'
import { topicBranchIn } from '../src/lib/mindmaps/match.ts'
const ALL_MINDMAPS = [...PHYSICS_MINDMAPS, ...CHEMISTRY_MINDMAPS, ...MATHEMATICS_MINDMAPS]
const topicBranchFor = (ck?: string | null, sub?: string | null, stem?: string | null) =>
  topicBranchIn(ALL_MINDMAPS, ck, sub, stem)
import { CANONICAL_SUBTOPIC_COUNTS } from '../src/lib/canonicalChapterCounts.ts'
import taxonomy from '../data/taxonomy.json' with { type: 'json' }

let fail = 0
const check = (name: string, ok: boolean) => { console.log(ok ? 'PASS' : 'FAIL', name); if (!ok) fail++ }
const expected = (taxonomy as any).subjects.flatMap((s: any) => s.chapters.map((c: any) => c.key))
check(`coverage ${ALL_MINDMAPS.length}/${expected.length}`, ALL_MINDMAPS.length === expected.length)
for (const k of expected) check(`chapter ${k}`, ALL_MINDMAPS.some((c) => c.chapterKey === k))

let branches = 0, points = 0, formulas = 0, traps = 0
for (const c of ALL_MINDMAPS) {
  branches += c.branches.length; formulas += c.formulas.length; traps += c.traps.length
  for (const b of c.branches) points += b.points.length
  check(`${c.chapterKey} branches>=6`, c.branches.length >= 6)
  check(`${c.chapterKey} detailed points>=12/branch`, c.branches.every((b) => b.points.length >= 12 && (b.keywords?.length ?? 0) >= 3))
  check(`${c.chapterKey} formulas>=10 traps>=7`, c.formulas.length >= 10 && c.traps.length >= 7)
  const titles = c.branches.map((b) => b.title)
  check(`${c.chapterKey} unique branch titles`, new Set(titles).size === titles.length)
  const allPoints = c.branches.flatMap((b) => b.points)
  check(`${c.chapterKey} unique points`, new Set(allPoints).size === allPoints.length)
}
console.log(`TOTALS chapters=${ALL_MINDMAPS.length} branches=${branches} points=${points} formulas=${formulas} traps=${traps}`)
check('points >= 6500 (4x the old 1620)', points >= 6500)

// Exact-subtopic coverage: every non-generic taxonomy subtopic must be a
// registered keyword on exactly the branch the matcher returns, exact.
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
let subTotal = 0, subExact = 0, genericQ = 0, totalQ = 0
const misses: string[] = []
for (const c of ALL_MINDMAPS) {
  const chapterWords = new Set(norm(c.title).split(' '))
  for (const st of CANONICAL_SUBTOPIC_COUNTS[c.chapterKey] ?? []) {
    totalQ += st.questionCount
    const words = norm(st.name).split(' ').filter((w) => w.length > 2)
    const GENERIC = new Set(['moving charges and magnetism', 'semiconductor electronics', 'structure of atom', 'organic basics (goc)', 'vectors'])
    const generic = GENERIC.has(st.name.toLowerCase()) || norm(st.name) === norm(c.title) || (words.length > 0 && words.every((w) => chapterWords.has(w)))
    if (generic) { genericQ += st.questionCount; continue }
    subTotal += st.questionCount
    const hit = topicBranchFor(c.chapterKey, st.name)
    if (hit?.confidence === 'exact') subExact += st.questionCount
    else if (misses.length < 30) misses.push(`${c.chapterKey} :: ${st.name} (${st.questionCount}) -> ${hit?.branch.title} [${hit?.confidence}]`)
  }
}
console.log(`SUBTOPICS non-generic questions=${subTotal} exact=${subExact} (${Math.round(subExact / subTotal * 100)}%) generic-tag questions=${genericQ}/${totalQ}`)
for (const m of misses) console.log(' MISS', m)
check('exact subtopic coverage >= 97% of non-generic', subExact / subTotal >= 0.97)

// Generic tag + stem evidence must find the right branch, not branch #1.
const stemCases: [string, string, string, RegExp][] = [
  ['chemistry:haloalkanes', 'Haloalkanes', 'n-Butane on monochlorination gives how many monochloro products?', /preparation/i],
  ['physics:kinematics', 'Kinematics', 'A projectile is launched at 45 degrees, find its range and maximum height', /projectile/i],
  ['physics:units-and-measurements', 'Units and Measurements', 'The least count of a screw gauge and vernier calipers reading', /instrument|vernier|screw/i],
  ['mathematics:trigonometry', 'Trigonometry', 'Solve the trigonometric equation sin x = cos x in [0, 2pi]', /equation/i],
]
for (const [ck, sub, stem, re] of stemCases) {
  const hit = topicBranchFor(ck, sub, stem)
  check(`stem match ${ck} -> ${hit?.branch.title} [${hit?.confidence}]`, !!hit && re.test(hit.branch.title + ' ' + (hit.branch.keywords ?? []).join(' ')))
}
// No evidence at all must NOT claim exact topic.
const noEvidence = topicBranchFor('chemistry:haloalkanes', 'Haloalkanes', 'Which of the following is correct?')
check(`no-evidence confidence is chapter (got ${noEvidence?.confidence})`, noEvidence?.confidence === 'chapter')

console.log(fail ? `${fail} FAILURES` : 'ALL PASS')
process.exit(fail ? 1 : 0)
