import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'
const OUT = '/tmp/ui_test'
mkdirSync(OUT, { recursive: true })
const CHROME = '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome'
const run = async () => {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true })
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await ctx.newPage()
  await page.goto('https://jee-nexus-app.jee-nexus.workers.dev/#/home', { waitUntil: 'domcontentloaded', timeout: 60000 })
  await page.waitForTimeout(9000)
  await page.screenshot({ path: `${OUT}/live-home.png` })
  await page.goto('https://jee-nexus-app.jee-nexus.workers.dev/#/pyq', { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(7000)
  await page.screenshot({ path: `${OUT}/live-pyq.png` })
  console.log('live shots done')
  await browser.close()
}
run().catch((e) => { console.error('FAIL', e); process.exit(1) })
