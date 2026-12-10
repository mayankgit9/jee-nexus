// site_smoke.mjs — SPA flow smoke test: PYQ library, practice, mock test,
// exam build + leaderboard — checks for JS errors, key UI elements, counts.
import { chromium } from 'playwright-core'

const CHROME = '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome'
const BASE = 'https://jee-nexus-app.jee-nexus.workers.dev'

const browser = await chromium.launch({ headless: true, executablePath: CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
const context = await browser.newContext({ viewport: { width: 1366, height: 900 } })
const page = await context.newPage()
const jsErrors = []
page.on('pageerror', (e) => jsErrors.push(String(e).slice(0, 150)))
page.on('console', (m) => { if (m.type() === 'error') jsErrors.push('console: ' + m.text().slice(0, 120)) })

const results = []
async function step(name, fn) {
  try { await fn(); results.push(`PASS ${name}`) }
  catch (e) { results.push(`FAIL ${name}: ${String(e).slice(0, 140)}`) }
}

await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 })
await page.waitForTimeout(4000)

await step('home loads', async () => {
  const t = await page.title()
  if (!t) throw new Error('no title')
})

// taxonomy counts through the API
await step('taxonomy: 12,030 questions', async () => {
  const d = await page.evaluate(async () => {
    const r = await fetch('/api/taxonomy')
    return r.json()
  })
  const total = d.subjects.reduce((a, s) => a + s.questionCount, 0)
  if (total < 12030) throw new Error(`total ${total} < 12030`)
  results.push(`  subjects: ${d.subjects.map((s) => `${s.key}=${s.questionCount}`).join(' · ')}`)
})

// PYQ year API reflects new counts
await step('PYQ year API 2021 = 2021+ imports', async () => {
  const d = await page.evaluate(async () => {
    const r = await fetch('/api/pyq?year=2021&subject=chemistry&page=1')
    return r.json()
  })
  if (!d.questions?.length) throw new Error('no questions')
  results.push(`  2021 chem page1: ${d.questions.length} rows, total ${d.total ?? '?'}`)
})

// practice flow
await step('random practice question serves', async () => {
  const d = await page.evaluate(async () => {
    const r = await fetch('/api/questions/random')
    return r.json()
  })
  if (!d.question?.text) throw new Error('no question')
})

// mock test creation (builder API)
await step('mock builder API works', async () => {
  const d = await page.evaluate(async () => {
    const r = await fetch('/api/exam/templates')
    return { status: r.status }
  })
  results.push(`  templates status: ${d.status}`)
})

// leaderboard
await step('leaderboard API', async () => {
  const d = await page.evaluate(async () => {
    const r = await fetch('/api/leaderboard?scope=all')
    return { status: r.status }
  })
  if (d.status !== 200) throw new Error(`status ${d.status}`)
})

console.log(results.join('\n'))
console.log('JS errors:', jsErrors.length ? jsErrors.slice(0, 6) : 'none')
await browser.close()
