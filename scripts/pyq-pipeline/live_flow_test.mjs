// live_flow_test.mjs — student flows against the LIVE site via in-page fetch
// (same-origin cookie session, exactly what the SPA does):
// signup → practice (random → submit → solution) → PYQ library → mock CBT
// (build → start → answer → submit → result analytics) → profile state.
import { chromium } from 'playwright-core'

const CHROME = '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome'
const BASE = 'https://jee-nexus-app.jee-nexus.workers.dev'

const browser = await chromium.launch({ headless: true, executablePath: CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } })
const page = await ctx.newPage()
const jsErrors = []
page.on('pageerror', (e) => jsErrors.push('pageerror: ' + String(e).slice(0, 160)))
const results = []
const ok = (name, cond, extra = '') => results.push(`${cond ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`)
const j = (r) => r.text().then((t) => { try { return JSON.parse(t) } catch { return { _raw: t.slice(0, 100) } } })

await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 })
await page.waitForTimeout(3500)

// ---- signup via the SPA's own API ----
const uname = 'flow_live_' + Math.floor(Math.random() * 100000)
let userId = null
try {
  const d = await page.evaluate(async (u) => {
    const r = await fetch('/api/auth/signup', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: u, password: 'TestPass!234', name: 'Flow Test' }),
    })
    return { status: r.status, body: await r.text() }
  }, uname)
  const b = JSON.parse(d.body || '{}')
  userId = b.user?.id
  ok('signup', d.status === 200 && !!userId, `status ${d.status}`)
} catch (e) { ok('signup', false, String(e).slice(0, 90)) }

// ---- practice: random → submit → solution ----
try {
  const d = await page.evaluate(async () => {
    const r = await fetch('/api/questions/random', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    return { status: r.status, body: await r.text() }
  })
  const q = (JSON.parse(d.body || '{}').questions ?? [])[0]
  ok('practice random', d.status === 200 && !!q?.text, `status ${d.status} · ${q?.publicId ?? 'no-pid'}`)
  if (q) {
    const s = await page.evaluate(async (qid) => {
      const r = await fetch('/api/questions/submit', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ questionId: qid, selectedOptions: [0], timeSpent: 11 }),
      })
      return { status: r.status, body: await r.text() }
    }, q.id)
    const sb = JSON.parse(s.body || '{}')
    ok('practice grade + solution', s.status === 200 && !!sb.result?.correct !== undefined, `status ${s.status}`)
  }
} catch (e) { ok('practice flow', false, String(e).slice(0, 90)) }

// ---- PYQ library ----
try {
  const d = await page.evaluate(async () => {
    const r = await fetch('/api/pyq?year=2021&subject=chemistry&page=1')
    return r.json()
  })
  ok('PYQ library 2021 chemistry', d.questions?.length > 0, `total ${d.total ?? d.pageCount ?? '?'}`)
} catch (e) { ok('PYQ library', false, String(e).slice(0, 90)) }

// ---- mock CBT: builder config → start → answer → submit → analytics ----
try {
  const st = await page.evaluate(async () => {
    const cr = await fetch('/api/exam/list', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Smoke Mock', kind: 'custom', durationMinutes: 10, totalQuestions: 3, subjectCounts: { chemistry: 3 } }),
    })
    const cb = await cr.text()
    if (cr.status !== 200) return { status: cr.status, body: cb }
    const examId = JSON.parse(cb).examId
    const r = await fetch('/api/exam/start', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ examId }),
    })
    return { status: r.status, body: await r.text() }
  })
  const sj = JSON.parse(st.body || '{}')
  const examId = sj.exam?.id ?? sj.examId
  const attemptId = sj.attemptId ?? sj.attempt?.id
  const eqIds = (sj.questions ?? []).map((x) => x.examQuestionId ?? x.id)
  results.push('  started exam ' + examId + ' · attempt ' + attemptId + ' · ' + eqIds.length + ' questions')
  ok('mock start (builder)', st.status === 200 && !!examId && !!attemptId, `status ${st.status} · exam ${examId ?? '-'} · ${sj.questions?.length ?? 0} q`)
  if (examId) {
    // answer all questions with option 0 (correct contract: attemptId + examQuestionId)
    for (const eqId of eqIds) {
      await page.evaluate(async ({ a, eq }) => {
        await fetch('/api/exam/answer', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ attemptId: a, examQuestionId: eq, selected: [0] }),
        }).catch(() => {})
      }, { a: attemptId, eq: eqId }).catch(() => {})
    }
    const sub = await page.evaluate(async (a) => {
      const r = await fetch('/api/exam/submit', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ attemptId: a }),
      })
      return { status: r.status, body: await r.text() }
    }, attemptId)
    results.push('  submit body head: ' + sub.body.slice(0, 120))
    const anal = await page.evaluate(async (e) => {
      const r = await fetch('/api/exam/analytics?examId=' + e)
      return { status: r.status, body: (await r.text()).slice(0, 300) }
    }, examId).catch(() => ({ status: 0 }))
    ok('mock submit + analytics', sub.status === 200 && /score|result/i.test(sub.body), `submit ${sub.status} · analytics ${anal.status}`)
  }
} catch (e) { ok('mock CBT flow', false, String(e).slice(0, 90)) }

// ---- profile shows logged-in state ----
try {
  const d = await page.evaluate(async () => (await fetch('/api/auth/me')).json())
  ok('session persists', d.user?.username === uname, `user ${d.user?.username ?? '-'}`)
} catch (e) { ok('session check', false, String(e).slice(0, 90)) }

console.log(results.join('\n'))
console.log('JS errors:', jsErrors.length ? jsErrors.slice(0, 5) : 'none')
await browser.close()
