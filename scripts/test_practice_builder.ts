// Unified Practice regression checks: one Practice nav entry, legacy
// PYQ Library / PYQ Practice (CBT) views gone, builder i18n parity.
import { readFileSync, existsSync } from 'fs'

let fail = 0
const check = (name: string, ok: boolean) => { console.log(ok ? 'PASS' : 'FAIL', name); if (!ok) fail++ }

const page = readFileSync('src/app/page.tsx', 'utf8')
check('no PYQ Library nav', !page.includes('nav.pyqLibrary'))
check('no PYQ Practice nav', !page.includes('nav.pyqPractice'))
check('legacy routes fold into practice', page.includes("route.view === 'pyq' || route.view === 'pyq-practice' ? 'practice'"))
check('PyqView deleted', !existsSync('src/components/views/PyqView.tsx'))
check('PyqPracticeView deleted', !existsSync('src/components/views/PyqPracticeView.tsx'))

const practice = readFileSync('src/components/views/PracticeView.tsx', 'utf8')
for (const needle of ['subjects', 'topics', 'poolCount', 'modeTimed', 'toggleTopic', 'toggleChapter', 'toggleSubject']) {
  check(`builder has ${needle}`, practice.includes(needle))
}

const questions = readFileSync('src/lib/questions.ts', 'utf8')
for (const needle of ['countRandomPool', 'topics?:', 'subjects?:', 'shifts?:', 'status?:']) {
  check(`backend filter ${needle}`, questions.includes(needle))
}

// i18n: every practice.* key exists in both dictionaries, no Devanagari
const i18n = readFileSync('src/lib/i18n.tsx', 'utf8')
const enKeys = [...i18n.matchAll(/'(practice\.[a-zA-Z]+)':/g)].map((m) => m[1])
const hiKeys = new Set([...i18n.matchAll(/"(practice\.[a-zA-Z]+)":/g)].map((m) => m[1]))
check(`practice keys EN=${enKeys.length}`, enKeys.length > 40)
for (const k of enKeys) check(`hinglish parity ${k}`, hiKeys.has(k))
check('no Devanagari', !/[\u0900-\u097F]/.test(i18n))

console.log(fail ? `${fail} FAILURES` : 'ALL PASS')
process.exit(fail ? 1 : 0)
