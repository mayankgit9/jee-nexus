// Resilient browser E2E for JEE Nexus — tolerates the sandbox's periodic
// dev-server kills by restarting the server between steps and retrying.
import { chromium } from 'playwright-core'
import { spawn, execSync } from 'child_process'

const CHROME = '/home/z/.cache/ms-playwright/chromium_headless_shell-1200/chrome-headless-shell-linux64/chrome-headless-shell'
const BASE = 'http://localhost:3000'

function serverUp() {
  try {
    const code = execSync(`curl -s -o /dev/null -w "%{http_code}" -m 90 ${BASE}/`, { encoding: 'utf8' }).trim()
    return code === '200'
  } catch { return false }
}

function startServer() {
  try { execSync('pkill -f "next dev" || true', { shell: '/bin/bash' }) } catch {}
  const child = spawn('node_modules/.bin/next', ['dev', '-p', '3000'], {
    cwd: '/home/z/my-project',
    env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=1280' },
    detached: true,
    stdio: 'ignore',
  })
  child.unref()
  // wait for warm (compile can take 20-60s)
  for (let i = 0; i < 30; i++) {
    if (serverUp()) return true
    try { execSync('sleep 5') } catch {}
  }
  return false
}

async function ensureUp() {
  if (serverUp()) return
  if (!startServer()) throw new Error('server could not start')
}

async function main() {
  await ensureUp()
  const b = await chromium.launch({ headless: true, executablePath: CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
  const page = await (await b.newContext({ viewport: { width: 1366, height: 850 } })).newPage()
  const results = []
  const ok = (n, c) => results.push(`${c ? 'PASS' : 'FAIL'} ${n}`)

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await ensureUp()
      await page.goto(`${BASE}/#/practice`, { waitUntil: 'domcontentloaded', timeout: 45000 })
      await page.waitForTimeout(9000)
      await page.locator('button').filter({ hasText: /Start practicing/i }).first().click({ timeout: 9000 })
      await page.waitForTimeout(15000)
      const t = await page.locator('main').innerText().catch(() => '')
      const hasQuestion = /Question\s*\d+|Submit|Check|option A|answers?$/im.test(t) || (await page.locator('img').count()) > 0
      const setupGone = !/Session setup/i.test(t)
      ok(`session starts and shows question (attempt ${attempt})`, hasQuestion && setupGone)
      console.log('SESSION TEXT:', t.slice(0, 300).replace(/\n+/g, ' | '))
      await page.screenshot({ path: `/tmp/v_session_a${attempt}.png` }).catch(() => {})
      if (hasQuestion) break
    } catch (e) {
      console.log(`attempt ${attempt} error:`, String(e).slice(0, 100))
      await ensureUp()
    }
  }

  console.log(results.join('\n'))
  await b.close()
}

main().catch(e => { console.error('FATAL', String(e).slice(0, 200)); process.exit(1) })
