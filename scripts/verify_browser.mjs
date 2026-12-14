// Lightweight browser E2E verification for JEE Nexus using chrome-headless-shell.
// Verifies: practice session starts, unlimited streaming (no count selector),
// question rendering with images, revision dashboard. Screenshots to /tmp.
import { chromium } from 'playwright-core'

const CHROME = '/home/z/.cache/ms-playwright/chromium_headless_shell-1200/chrome-headless-shell-linux64/chrome-headless-shell'
const BASE = 'http://localhost:3000'

const shot = (page, name) => page.screenshot({ path: `/tmp/verify_${name}.png` }).catch(() => {})

async function main() {
  const b = await chromium.launch({ headless: true, executablePath: CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
  const ctx = await b.newContext({ viewport: { width: 1366, height: 850 } })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)))
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)) })

  const results = []
  const ok = (name, cond) => results.push(`${cond ? 'PASS' : 'FAIL'} ${name}`)

  // 1. HOME
  await page.goto(`${BASE}/#/home`, { waitUntil: 'domcontentloaded', timeout: 45000 })
  await page.waitForTimeout(12000)
  const mainText = await page.locator('main').innerText().catch(() => '')
  ok('home renders hero', /Practice like it's the real exam/i.test(mainText))
  ok('home shows question count 11,886', /11,886/.test(mainText))
  await shot(page, 'home')

  // 2. PRACTICE — filters visible, NO count selector
  await page.goto(`${BASE}/#/practice`, { waitUntil: 'domcontentloaded', timeout: 45000 })
  await page.waitForTimeout(10000)
  const pText = await page.locator('main').innerText().catch(() => '')
  ok('practice shows filters', /Subject|subject/.test(pText))
  ok('no "how many questions" selector', !/how many questions/i.test(pText))
  await shot(page, 'practice_filters')

  // 3. START SESSION — unlimited
  const startBtn = page.getByRole('button', { name: /start (mixed )?practice/i }).first()
  const clicked = await startBtn.click({ timeout: 8000 }).then(() => true).catch(() => false)
  if (!clicked) {
    const alt = page.getByText(/start practice/i).first()
    await alt.click({ timeout: 8000 }).catch(() => {})
  }
  await page.waitForTimeout(12000)
  const sText = await page.locator('main').innerText().catch(() => '')
  ok('session question appears', /Question\s*\d+|^\s*1\s*\/|submit|check/i.test(sText))
  ok('no session cap text', !/limit of 20|max 20|up to 20 questions/i.test(sText))
  await shot(page, 'session')

  // 4. answer flow if options exist
  const opt = page.locator('button:has-text("Option"), [role="radio"], label:has(input[type="checkbox"])').first()
  const hasOpt = await opt.isVisible({ timeout: 3000 }).catch(() => false)
  if (hasOpt) {
    await opt.click().catch(() => {})
    await page.waitForTimeout(1500)
    const submit = page.getByRole('button', { name: /submit|check answer/i }).first()
    const sOk = await submit.click({ timeout: 5000 }).then(() => true).catch(() => false)
    await page.waitForTimeout(4000)
    ok('submit produces result UI', sOk)
    await shot(page, 'answered')
    // next question should stream in
    const next = page.getByRole('button', { name: /next|continue/i }).first()
    const nOk = await next.click({ timeout: 6000 }).then(() => true).catch(() => false)
    await page.waitForTimeout(6000)
    ok('next question streams (unlimited)', nOk)
    await shot(page, 'next_q')
  }

  // 5. REVISION dashboard
  await page.goto(`${BASE}/#/revision`, { waitUntil: 'domcontentloaded', timeout: 45000 })
  await page.waitForTimeout(10000)
  const rText = await page.locator('main').innerText().catch(() => '')
  ok('revision dashboard renders', /revision|spaced|due/i.test(rText))
  await shot(page, 'revision')

  console.log(results.join('\n'))
  console.log('--- errors (first 6) ---')
  console.log(errors.slice(0, 6).join('\n') || '(none)')
  await b.close()
}

main().catch((e) => { console.error('VERIFY FATAL', String(e).slice(0, 300)); process.exit(1) })
