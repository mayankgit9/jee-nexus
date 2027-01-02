import { ALL_MINDMAPS, topicBranchFor } from '../src/lib/mindmaps'
import taxonomy from '../data/taxonomy.json'

let fail = 0
const check = (name: string, ok: boolean) => { console.log(ok ? 'PASS' : 'FAIL', name); if (!ok) fail++ }
const expected = (taxonomy as any).subjects.flatMap((s: any) => s.chapters.map((c: any) => c.key))
check(`coverage ${ALL_MINDMAPS.length}/${expected.length}`, ALL_MINDMAPS.length === expected.length)
for (const k of expected) check(`chapter ${k}`, ALL_MINDMAPS.some((c) => c.chapterKey === k))
for (const c of ALL_MINDMAPS) {
  check(`${c.chapterKey} branches>=5`, c.branches.length >= 5)
  check(`${c.chapterKey} points`, c.branches.every((b) => b.points.length >= 3 && (b.keywords?.length ?? 0) >= 1))
  check(`${c.chapterKey} formulas+traps`, c.formulas.length >= 3 && c.traps.length >= 2)
}
const hit = topicBranchFor('chemistry:haloalkanes', 'Free radical chlorination')
check('exact topic match haloalkanes', !!hit && /radical|chlorination|alkane/i.test(hit.branch.title + (hit.branch.keywords ?? []).join(' ')))
console.log(fail ? `${fail} FAILURES` : 'ALL PASS')
process.exit(fail ? 1 : 0)
