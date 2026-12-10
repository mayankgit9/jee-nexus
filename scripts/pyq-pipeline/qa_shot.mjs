// qa_shot.mjs — screenshot single questions through the real site (render-check ?pid= mode).
// Usage: node qa_shot.mjs pid1 pid2 ... -> /home/z/my-project/work/verify/shots/<pid>.png
import { chromium } from 'playwright-core'
import { readFileSync, mkdirSync } from 'fs'

const CHROME = '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome'
const BASE = 'https://jee-nexus-app.jee-nexus.workers.dev'
const CREDS = { username: 'agent18', password: 'NxAg20!pipelineRestart' }
const OUT = '/home/z/my-project/work/verify/shots'
mkdirSync(OUT, { recursive: true })

const pids = process.argv.slice(2)
const browser = await chromium.launch({ headless: true, executablePath: CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
const context = await browser.newContext({ viewport: { width: 1280, height: 1400 } })
const page = await context.newPage()
await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 })
await page.evaluate(async (creds) => {
  await fetch('/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(creds),
  })
}, CREDS)

for (const pid of pids) {
  try {
    await page.goto(`${BASE}/render-check?pid=${pid}&solutions=1`, { waitUntil: 'domcontentloaded', timeout: 90000 })
    // wait for done state (max 90s)
    const t0 = Date.now()
    let state = null
    while (Date.now() - t0 < 90000) {
      state = await page.evaluate(() => (window.__renderCheck && window.__renderCheck.state) || null).catch(() => null)
      if (state && state.done) break
      await page.waitForTimeout(3000)
    }
    const el = await page.$('#rc-card')
    if (el) {
      await el.screenshot({ path: `${OUT}/${pid}-card.png` })
      const sol = await page.$('#rc-sol')
      if (sol) await sol.screenshot({ path: `${OUT}/${pid}-sol.png` })
      console.log(`OK ${pid}: issues=${JSON.stringify(state?.issues ?? [])}`)
    } else {
      console.log(`MISS ${pid}: no card mounted (state=${JSON.stringify(state).slice(0, 120)})`)
    }
  } catch (e) {
    console.log(`ERR ${pid}: ${String(e).slice(0, 120)}`)
  }
  await page.waitForTimeout(1500)
}
await browser.close()
