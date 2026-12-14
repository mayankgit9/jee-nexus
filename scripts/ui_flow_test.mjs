// Functional drill: practice session (answer → grade → summary) + mock CBT
// (start → answer → submit → result). Asserts via DOM text, few screenshots.
import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'

const BASE = 'http://localhost:3000'
const OUT = '/tmp/ui_test'
mkdirSync(OUT, { recursive: true })
const CHROME = '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome'

const run = async () => {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true })
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)))

  // ---------- sign up (practice run works as guest too, but CBT needs auth) ----------
  const uname = `flow_${Math.floor(Math.random() * 100000)}`
  await page.goto(`${BASE}/#/login`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2000)
  await page.locator('button:has-text("Create account")').first().click().catch(() => {})
  await page.waitForTimeout(800)
  await page.fill('input[autocomplete="username"], input[name="username"]', uname).catch(() => {})
  await page.fill('input[type="password"]', 'TestPass!234')
  await page.locator('button[type="submit"]').first().click().catch(() => {})
  await page.waitForTimeout(2500)
  console.log('signed up as', uname)

  // ---------- practice drill ----------
  await page.goto(`${BASE}/#/practice`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2500)
  // the whole "Surprise me" card is one button (sidebar "Start your streak" also matches
  // "Start" — so anchor on the card text)
  const surprise = page.locator('motion-button:has-text("Surprise me"), button:has-text("Surprise me")').first()
  await surprise.click()
  await page.waitForTimeout(5000)
  const runText = await page.locator('body').innerText()
  console.log('RUN VIEW: has question text:', runText.length > 400, '| has Submit:', /Submit/i.test(runText))
  await page.screenshot({ path: `${OUT}/f01-run.png` })

  // answer: QuestionCard renders options as <label> rows wrapping radio/checkbox
  // inputs; numerical renders a numeric input
  const anyNum = page.locator('input[inputmode="decimal"], input[type="number"], input[placeholder*="12.5"]').first()
  const optLabel = page.locator('[role="radio"], [role="checkbox"]').first()
  if ((await anyNum.count()) > 0 && !(await optLabel.count())) {
    await anyNum.fill('3')
    console.log('filled numerical 3')
  } else {
    await optLabel.click()
    console.log('clicked option A')
  }
  await page.waitForTimeout(500)
  const submitBtn = page.locator('button:has-text("Submit"), button:has-text("Check")').first()
  if (await submitBtn.count()) {
    await submitBtn.click()
    await page.waitForTimeout(3000)
    const graded = await page.locator('body').innerText()
    console.log('GRADED: correct/wrong shown:', /Correct|Incorrect|Wrong/i.test(graded))
    await page.screenshot({ path: `${OUT}/f02-graded.png` })
  } else {
    console.log('NO SUBMIT BUTTON FOUND')
  }
  // next → keep going until Finish appears or 6 steps
  for (let i = 0; i < 6; i++) {
    const finish = page.locator('button:has-text("Finish")')
    if (await finish.count()) break
    const next = page.locator('button:has-text("Next")').first()
    if (!(await next.count())) break
    await next.click().catch(() => {})
    await page.waitForTimeout(1200)
    // answer if possible
    const oA = page.locator('[role="radio"], [role="checkbox"]').first()
    const nIn = page.locator('input[inputmode="decimal"], input[type="number"], input[placeholder*="12.5"]').first()
    if ((await nIn.count()) > 0 && !(await oA.count())) await nIn.fill('1').catch(() => {})
    else if ((await oA.count()) > 0) await oA.click().catch(() => {})
    const sb = page.locator('button:has-text("Submit"), button:has-text("Check")').first()
    if (await sb.count()) { await sb.click().catch(() => {}); await page.waitForTimeout(1500) }
  }
  const fin = page.locator('button:has-text("Finish")').first()
  if (await fin.count()) {
    await fin.click()
    await page.waitForTimeout(2500)
    const summary = await page.locator('body').innerText()
    console.log('SUMMARY: accuracy present:', /accuracy|Accuracy/.test(summary))
    await page.screenshot({ path: `${OUT}/f03-summary.png` })
  }

  // ---------- mock CBT ----------
  await page.goto(`${BASE}/#/mock`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(3000)
  // collapsible custom mock builder: trigger is the button with the sliders icon
  const buildBtn = page.locator('button:has-text("Custom"), button:has-text("Build"), button:has-text("custom mock")').first()
  if (await buildBtn.count()) {
    await buildBtn.click()
    await page.waitForTimeout(1200)
    const gen = page.locator('button:has-text("Generate"), button:has-text("generate"), button[type="submit"]').first()
    if (await gen.count()) {
      await gen.click()
      await page.waitForTimeout(6000)
      const runBody = await page.locator('body').innerText()
      console.log('CBT RUNNER: palette present:', /Save & Next|Mark for Review|Question Palette|palette/i.test(runBody))
      await page.screenshot({ path: `${OUT}/f04-cbt.png` })
      // answer first question: ExamRunner option = <label> with radio/checkbox
      const a = page.locator('[role="radio"], [role="checkbox"]').first()
      const nIn = page.locator('input[inputmode="decimal"], input[type="number"], input[placeholder*="12.5"]').first()
      if ((await a.count()) > 0) await a.click().catch(() => {})
      else if ((await nIn.count()) > 0) await nIn.fill('2').catch(() => {})
      // save & next once
      const sn = page.locator('button:has-text("Save & Next")').first()
      if (await sn.count()) { await sn.click().catch(() => {}); await page.waitForTimeout(1000) }
      // submit
      const submit = page.locator('button:has-text("Submit")').first()
      if (await submit.count()) {
        await submit.click().catch(() => {})
        await page.waitForTimeout(1200)
        const yes = page.locator('button:has-text("Yes, submit")').first()
        if (await yes.count()) await yes.click().catch(() => {})
        await page.waitForTimeout(4000)
        const res = await page.locator('body').innerText()
        console.log('CBT RESULT: score shown:', /Score|marks|Total/i.test(res))
        await page.screenshot({ path: `${OUT}/f05-cbt-result.png` })
      }
    }
  } else {
    console.log('no build button')
  }

  console.log('pageerrors:', errors.length)
  await browser.close()
}
run().catch((e) => { console.error('FAIL:', e); process.exit(1) })
