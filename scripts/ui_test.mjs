// JEE NEXUS — full UI sweep in ONE process: screenshots + console errors +
// core flows (signup, practice submit, chat) against the local dev server.
// Server must already be running on :3000 (started in the same Bash call).
import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'

const BASE = 'http://localhost:3000'
const OUT = '/tmp/ui_test'
mkdirSync(OUT, { recursive: true })

const consoleErrors = []
const pageErrors = []
const failedRequests = []

async function shoot(page, name, fullPage = false) {
  await page.waitForTimeout(600)
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage })
  console.log(`shot: ${name}`)
}

async function newPage(ctx, label, { mobile = false } = {}) {
  const page = await ctx.newPage()
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(`[${label}] ${m.text().slice(0, 300)}`)
  })
  page.on('pageerror', (e) => pageErrors.push(`[${label}] ${String(e).slice(0, 300)}`))
  page.on('requestfailed', (r) => failedRequests.push(`[${label}] ${r.url().slice(0, 120)} → ${r.failure()?.errorText}`))
  return page
}

const CHROME = '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome'
const run = async () => {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true })
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

  // ---------- desktop sweep ----------
  const page = await newPage(desktop, 'desktop')
  await page.goto(`${BASE}/#/home`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(3500)
  await shoot(page, 'd01-home')

  // taxonomy visible?
  const bodyText = await page.locator('body').innerText()
  console.log('home has "Good":', /Good (morning|afternoon|evening)|Welcome/.test(bodyText))
  console.log('home question count token:', /\d{1,3}(,\d{3})+/.test(bodyText))

  // signup flow (username + password, optional email)
  await page.goto(`${BASE}/#/login`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2000)
  await shoot(page, 'd02-login')
  const signupTab = page.locator('button:has-text("Sign up"), button:has-text("Create"), [role="tab"]:has-text("Sign up")').first()
  if (await signupTab.count()) {
    await signupTab.click().catch(() => {})
    await page.waitForTimeout(800)
  }
  const uname = `uitest_${Math.floor(Math.random() * 100000)}`
  const emailVisible = await page.locator('input[type="email"]').count()
  if (emailVisible) await page.fill('input[type="email"]', `${uname}@test.dev`).catch(() => {})
  await page.fill('input[autocomplete="username"], input[name="username"]', uname).catch(() => {})
  await page.fill('input[type="password"]', 'TestPass!234')
  await shoot(page, 'd03-signup-filled')
  const submitBtn = page.locator('button[type="submit"], button:has-text("Sign up"), button:has-text("Create account")').first()
  await submitBtn.click().catch(() => {})
  await page.waitForTimeout(2500)
  await shoot(page, 'd04-after-signup')
  console.log('signup done for', uname)

  // practice setup
  await page.goto(`${BASE}/#/practice`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(3000)
  await shoot(page, 'd05-practice-setup')

  // start a physics drill: click subject chip physics, then start button
  const physChip = page.locator('button:has-text("Physics")').first()
  if (await physChip.count()) {
    await physChip.click().catch(() => {})
    await page.waitForTimeout(400)
  }
  const startBtn = page.locator('button:has-text("question drill")').first()
  if (await startBtn.count()) {
    await startBtn.click()
    await page.waitForTimeout(5000)
    await shoot(page, 'd06-practice-question')
    // try answering: click first option (radio-like button) then submit
    const opt = page.locator('button:has-text("A)")').first()
    const opt2 = page.locator('[class*="option"], label').first()
    const numerical = page.locator('input[type="number"], input[placeholder*="answer" i]').first()
    const hasNumerical = (await numerical.count()) > 0 && (await opt.count()) === 0
    if (hasNumerical) {
      await numerical.fill('1')
    } else if (await opt.count()) {
      await opt.click().catch(() => {})
    } else if (await opt2.count()) {
      await opt2.click().catch(() => {})
    }
    await page.waitForTimeout(400)
    await shoot(page, 'd07-answered')
    const submit = page.locator('button:has-text("Submit"), button:has-text("Check")').first()
    if (await submit.count()) {
      await submit.click().catch(() => {})
      await page.waitForTimeout(3000)
      await shoot(page, 'd08-graded')
    }
    // session HUD + finish
    const finish = page.locator('button:has-text("Finish")').first()
    if (await finish.count()) {
      await finish.click().catch(() => {})
      await page.waitForTimeout(2500)
      await shoot(page, 'd09-summary')
    }
  }

  // pyq
  await page.goto(`${BASE}/#/pyq`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(3500)
  await shoot(page, 'd10-pyq-years')
  const yearCard = page.locator('button:has-text("2024")').first()
  if (await yearCard.count()) {
    await yearCard.click().catch(() => {})
    await page.waitForTimeout(3500)
    await shoot(page, 'd11-pyq-breakdown')
    // open first chapter card
    const chap = page.locator('button:has-text("questions")').first()
    if (await chap.count()) {
      await chap.click().catch(() => {})
      await page.waitForTimeout(3500)
      await shoot(page, 'd12-pyq-list')
      // open first question
      const q = page.locator('button:has-text("tap to open")').first()
      if (await q.count()) {
        await q.click().catch(() => {})
        await page.waitForTimeout(2500)
        await shoot(page, 'd13-pyq-detail')
        await page.keyboard.press('Escape').catch(() => {})
      }
    }
  }

  // mock
  await page.goto(`${BASE}/#/mock`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(3000)
  await shoot(page, 'd14-mock')

  // leaderboard
  await page.goto(`${BASE}/#/leaderboard`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(3000)
  await shoot(page, 'd15-leaderboard')

  // performance
  await page.goto(`${BASE}/#/performance`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(3500)
  await shoot(page, 'd16-performance')

  // community (lobby = general chat, guests can post)
  await page.goto(`${BASE}/#/community`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(4000)
  await shoot(page, 'd17-community')

  // bookmarks
  await page.goto(`${BASE}/#/bookmarks`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2500)
  await shoot(page, 'd18-bookmarks')

  // ---------- mobile spot-check ----------
  const mpage = await newPage(mobile, 'mobile')
  await mpage.goto(`${BASE}/#/home`, { waitUntil: 'domcontentloaded' })
  await mpage.waitForTimeout(3500)
  await shoot(mpage, 'm01-home')
  await mpage.goto(`${BASE}/#/practice`, { waitUntil: 'domcontentloaded' })
  await mpage.waitForTimeout(3000)
  await shoot(mpage, 'm02-practice')
  await mpage.goto(`${BASE}/#/community`, { waitUntil: 'domcontentloaded' })
  await mpage.waitForTimeout(3500)
  await shoot(mpage, 'm03-community')

  await browser.close()

  console.log('\n===== REPORT =====')
  console.log('console errors:', consoleErrors.length)
  consoleErrors.slice(0, 12).forEach((e) => console.log('  CE:', e))
  console.log('page errors:', pageErrors.length)
  pageErrors.slice(0, 12).forEach((e) => console.log('  PE:', e))
  console.log('failed requests:', failedRequests.length)
  failedRequests.slice(0, 10).forEach((e) => console.log('  FR:', e))
}

run().catch((e) => { console.error('RUNNER FAILED:', e); process.exit(1) })
