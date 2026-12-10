// render-check driver — drives the live /render-check harness through real
// Chromium with an admin session, one browser context per (year, subject).
// Usage: node render_sweep.mjs <pairsFile> [contexts]
//   pairsFile: JSON array like [["2021","physics"], ...]
import { chromium } from 'playwright-core'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'fs'

const CHROME = '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome'
const BASE = 'https://jee-nexus-app.jee-nexus.workers.dev'
const CREDS = { username: 'agent18', password: 'NxAg20!pipelineRestart' }
const OUT = '/home/z/my-project/work/verify/render'
mkdirSync(OUT, { recursive: true })

const pairsFile = process.argv[2]
const MAXCTX = Number(process.argv[3] ?? 4)
const pairs = JSON.parse(readFileSync(pairsFile, 'utf-8'))

async function adminLogin(context) {
  // in-page fetch login (context.request hits a bun set-cookie parse bug)
  const page = await context.newPage()
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60_000 })
      const st = await page.evaluate(async (creds) => {
        const r = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(creds),
        })
        return r.status
      }, CREDS)
      if (st === 200) { await page.close(); return }
    } catch (e) { /* retry */ }
    await new Promise((r) => setTimeout(r, 20000 + attempt * 15000))
  }
  await page.close()
  throw new Error('login failed after retries')
}

async function runPair(pair) {
  const [year, subject] = pair
  const outfile = `${OUT}/${year}_${subject}.json`
  if (existsSync(outfile)) {
    const prev = JSON.parse(readFileSync(outfile, 'utf-8'))
    if (prev.done) return prev
  }
  const browser = await chromium.launch({ headless: true, executablePath: CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } })
  try {
    await adminLogin(context)
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push('pageerror: ' + String(e).slice(0, 120)))
    // poll IN-PAGE for hydration + auth (never reload mid-poll — a reload
    // resets the /api/auth/me retry state and the app never shows 'auth: admin')
    let loaded = false
    for (let attempt = 0; attempt < 4 && !loaded; attempt++) {
      try {
        await page.goto(`${BASE}/render-check?year=${year}&subject=${subject}`, { waitUntil: 'domcontentloaded', timeout: 90_000 })
        const t0 = Date.now()
        while (Date.now() - t0 < 120_000) {
          const s = await page.evaluate(() => document.body.innerText.slice(0, 400)).catch(() => '')
          if (s.includes('auth: admin')) { loaded = true; break }
          if (s.includes('auth: denied')) break // login problem → outer retry
          await new Promise((r) => setTimeout(r, 5000))
        }
      } catch (e) {
        await new Promise((r) => setTimeout(r, 20000))
      }
    }
    if (!loaded) throw new Error('render-check did not load (auth or API flap)')
    // poll until done
    const t0 = Date.now()
    let state
    for (;;) {
      state = await page.evaluate(() => {
        const w = window
        return (w.__renderCheck && w.__renderCheck.state) || null
      }).catch(() => null)
      if (state && state.done) break
      if (Date.now() - t0 > 1000 * 60 * 120) { // 2h hard cap per unit
        state = { ...(state ?? {}), fatal: 'timeout' }
        break
      }
      await new Promise((r) => setTimeout(r, 4000))
    }
    const result = { year, subject, done: true, checked: state.checked, failed: state.failed, issues: state.issues ?? [], jsErrors: errors.slice(0, 20) }
    writeFileSync(outfile, JSON.stringify(result, null, 1))
    console.log(`[sweep] ${year}/${subject}: checked=${result.checked} failed=${result.failed} issues=${(state.issues ?? []).length}`)
    return result
  } finally {
    await browser.close().catch(() => {})
  }
}

async function main() {
  const queue = [...pairs]
  const results = []
  async function worker(wid) {
    for (;;) {
      const p = queue.shift()
      if (!p) return
      try {
        results.push(await runPair(p))
      } catch (e) {
        console.log(`[w${wid}] FATAL ${p[0]}/${p[1]}: ${String(e).slice(0, 140)}`)
        results.push({ year: p[0], subject: p[1], done: false, error: String(e).slice(0, 200) })
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(MAXCTX, pairs.length) }, (_, w) => worker(w)))
  const sum = results.reduce((a, r) => ({ checked: a.checked + (r.checked ?? 0), failed: a.failed + (r.failed ?? 0) }), { checked: 0, failed: 0 })
  console.log(`[sweep] TOTAL checked=${sum.checked} withIssues=${sum.failed}`)
  const allIssues = results.flatMap((r) => r.issues ?? [])
  writeFileSync(`${OUT}/_all_issues.json`, JSON.stringify(allIssues, null, 1))
  console.log('[sweep] issues:', allIssues.length)
}

main().catch((e) => { console.error('SWEEP FATAL', String(e).slice(0, 300)); process.exit(1) })
