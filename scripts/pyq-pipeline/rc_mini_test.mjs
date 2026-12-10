// rc_mini_test.mjs — smoke test of the live render-check harness
import { chromium } from 'playwright-core'

const CHROME = '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome'
const BASE = 'https://jee-nexus-app.jee-nexus.workers.dev'

const b = await chromium.launch({ headless: true, executablePath: CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
const ctx = await b.newContext({ viewport: { width: 1366, height: 900 } })
const page = await ctx.newPage()
page.on('pageerror', (e) => console.log('PAGEERROR:', String(e).slice(0, 160)))

// login via in-page fetch (cookies land in the browser context natively)
await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 })
const login = await page.evaluate(async () => {
  const r = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'agent18', password: 'NxAg20!pipelineRestart' }),
  })
  return r.status
})
console.log('login:', login)

await page.goto(`${BASE}/render-check?year=2023&subject=physics&pages=1`, { waitUntil: 'domcontentloaded', timeout: 60000 })
for (let i = 0; i < 50; i++) {
  await new Promise((res) => setTimeout(res, 3000))
  const s = await page.evaluate(() => (window.__renderCheck && window.__renderCheck.state) || null).catch(() => null)
  if (s) {
    console.log(JSON.stringify({ done: s.done, checked: s.checked, failed: s.failed, issues: (s.issues ?? []).slice(0, 5) }))
    if (s.done) break
  } else {
    console.log('state not ready yet')
  }
}
await page.screenshot({ path: '/tmp/rctest/shot.png' }).catch(() => {})
await b.close()
