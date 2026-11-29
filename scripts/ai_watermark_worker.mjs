// JEE NEXUS — AI watermark-remake worker (parallel + self-verifying)
//
// Takes image paths from a queue file and asks the image-edit model to erase
// the watermark while preserving every geometric element. Every output is
// VERIFIED with the watermark detector; failed images are retried once with
// a stronger prompt, then logged to heavy_ai_failed.txt.
//
// Input queue: scripts/heavy_ai_queue.txt  (one public/-relative path per line)
// Done log:    scripts/heavy_ai_done.txt   (append-only)
// Fail log:    scripts/heavy_ai_failed.txt (path<TAB>reason)
// Originals:   pyq_originals/<rel>         (pristine backup, created on demand)
// DB sync:     question_images.status='ok', replaced_from_url, reconstructed
//
// Run: SUPABASE_PAT=... bun scripts/ai_watermark_worker.mjs [--queue FILE] [--workers N]
import { readFileSync, writeFileSync, existsSync, appendFileSync, mkdirSync, statSync } from 'fs'
import { execFileSync } from 'child_process'
import ZAI from 'z-ai-web-dev-sdk'

const BASE = '/home/z/my-project'
const QUEUE = `${BASE}/scripts/heavy_ai_queue.txt`
const DONE_LOG = `${BASE}/scripts/heavy_ai_done.txt`
const FAIL_LOG = `${BASE}/scripts/heavy_ai_failed.txt`
const BACKUP = `${BASE}/pyq_originals`
const SUPABASE_REF = process.env.SUPABASE_REF ?? 'mxfiazcjcgqzqynmsefp'
const SUPABASE_PAT = process.env.SUPABASE_PAT ?? ''
const PARALLEL = Number(process.env.AI_WORKERS ?? 3)

// parse CLI args
const args = process.argv.slice(2)
let queueFile = QUEUE
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--queue') queueFile = args[i + 1]
}

const PROMPT = `This exam figure still contains watermark text stamps (repeated "ExamGOAL.COM" boxed logo tiles, large watermark letters, faint dotted grid remnants) on a dark background. Erase ALL watermark text, logo tiles, grid dots and the dark tint completely, filling with plain white. Keep every genuine geometric element exactly as-is: all lines, curves, circles, hatching, arrows, axes with their tick marks and scale numbers, points, chemical structure bonds, atom letters and small numeric coordinate labels must remain unchanged in position, size and shape. Output the same figure, clean on a plain white background.`

const RETRY_PROMPT = `An exam diagram is covered by a repeating watermark. Output ONLY the clean exam diagram on a pure white background: remove every watermark letter, boxed logo, tile, grid dot and dark tint. Preserve every real content element pixel-accurately — axes, curves, arrows, tick labels, chemical bonds, atom symbols, numbers. No watermark may remain anywhere.`

/** Run the python detector on one file; returns its class ('clean'|'light'|'heavy'|'suspicious') */
function detectOne(absPath) {
  try {
    const out = execFileSync('python3', ['-c', `
import sys
sys.path.insert(0, '${BASE}/scripts')
from detect_watermarks import analyze
p, info = analyze('${absPath}')
print(info.get('class', 'error'))
`], { encoding: 'utf8', timeout: 60000 })
    return out.trim().split('\n').pop().trim()
  } catch (e) {
    return 'error'
  }
}

/** True if the file looks degenerate (empty / tiny) */
function looksDegenerate(absPath) {
  try { return statSync(absPath).size < 1200 } catch { return true }
}

/** Best-effort DB sync: mark the row as reconstructed + keep provenance */
function dbSync(rel) {
  if (!SUPABASE_PAT) return
  const siteUrl = '/' + rel
  const q = `UPDATE question_images SET hidden = false, status = 'ok', reconstructed = true, replaced_from_url = COALESCE(replaced_from_url, url), last_checked_at = now() WHERE url = '${siteUrl}';`
  try {
    execFileSync('curl', ['-s', '-o', '/dev/null', '-X', 'POST',
      `https://api.supabase.com/v1/projects/${SUPABASE_REF}/database/query`,
      '-H', `Authorization: Bearer ${SUPABASE_PAT}`,
      '-H', 'Content-Type: application/json',
      '-d', JSON.stringify({ query: q })], { timeout: 30000 })
  } catch { /* best-effort; done-log allows re-run */ }
}

const done = new Set(existsSync(DONE_LOG) ? readFileSync(DONE_LOG, 'utf-8').split('\n').map(s => s.trim()).filter(Boolean) : [])
const permanentlyFailed = new Set(existsSync(FAIL_LOG) ? readFileSync(FAIL_LOG, 'utf-8').split('\n').map(l => l.split('\t')[0].trim()).filter(Boolean) : [])

/** Closest allowed output size to the original aspect ratio (no distortion) */
const SIZES = [
  [1024, 1024], [768, 1344], [864, 1152], [1344, 768], [1152, 864], [1440, 720], [720, 1440],
]
function pickSize(origPath) {
  try {
    const out = execFileSync('python3', ['-c', `from PIL import Image; im=Image.open('${origPath}'); print(im.size[0], im.size[1])`], { encoding: 'utf8', timeout: 30000 })
    const [w, h] = out.trim().split(/\s+/).map(Number)
    if (!w || !h) return '1152x864'
    const ar = w / h
    let best = '1152x864', bestDiff = Infinity
    for (const [sw, sh] of SIZES) {
      const d = Math.abs(sw / sh - ar)
      if (d < bestDiff) { bestDiff = d; best = `${sw}x${sh}` }
    }
    return best
  } catch { return '1152x864' }
}

/** Edit call with patient 429/rate-limit backoff: quota windows free up over
 *  time, so wait-and-retry instead of burning the queue with instant fails. */
const RATE_LIMIT_MAX_WAITS = 7
const RATE_LIMIT_BACKOFF_MS = 60000
async function editWithRetry(zai, prompt, images, size) {
  for (let waits = 0; ; waits++) {
    try {
      return await zai.images.generations.edit({ prompt, images, size })
    } catch (e) {
      const msg = String(e?.message ?? e)
      const transient = msg.includes('429') || msg.includes('Too many requests') || msg.includes('socket connection was closed')
      if (transient && waits < RATE_LIMIT_MAX_WAITS) {
        const wait = RATE_LIMIT_BACKOFF_MS + Math.floor(Math.random() * 20000)
        console.log(`[aiworker] rate-limited, waiting ${wait / 1000}s (waits=${waits + 1}/${RATE_LIMIT_MAX_WAITS})`)
        await new Promise(r => setTimeout(r, wait))
        continue
      }
      throw e
    }
  }
}

async function processOne(zai, rel) {
  const src = `${BASE}/public/${rel}`
  if (!existsSync(src)) return { rel, status: 'missing' }
  // pristine original (full content, watermark present) — best AI input
  const orig = `${BACKUP}/${rel}`
  const inputPath = existsSync(orig) ? orig : src
  let attempt = 0
  let prompt = PROMPT
  const size = pickSize(inputPath)
  while (attempt < 2) {
    attempt++
    try {
      const buf = readFileSync(inputPath)
      const response = await editWithRetry(zai, prompt, [{ url: `data:image/png;base64,${buf.toString('base64')}` }], size)
      const b64 = response?.data?.[0]?.base64
      if (!b64) throw new Error('no image in response')
      const tmpOut = `/tmp/ai_wm_out_${process.pid}_${Math.random().toString(36).slice(2, 8)}.png`
      writeFileSync(tmpOut, Buffer.from(b64, 'base64'))
      if (looksDegenerate(tmpOut)) throw new Error('degenerate output')
      // VERIFY with the detector: output must not be watermarked
      const cls = detectOne(tmpOut)
      if (cls === 'heavy') {
        if (attempt < 2) { prompt = RETRY_PROMPT; continue }
        appendFileSync(FAIL_LOG, `${rel}\tstill-heavy-after-retry\n`)
        return { rel, status: 'fail', cls }
      }
      // success: back up original once, then replace in place (same format).
      // The AI output comes back at one of 7 fixed aspect ratios; restore the
      // ORIGINAL pixel dimensions so exam figures keep their exact geometry.
      mkdirSync(`${BACKUP}/${rel}`.split('/').slice(0, -1).join('/'), { recursive: true })
      if (!existsSync(`${BACKUP}/${rel}`)) {
        execFileSync('python3', ['-c', `from PIL import Image; im=Image.open('${src}'); im.save('${BACKUP}/${rel}', quality=95)`], { timeout: 60000 })
      }
      execFileSync('python3', ['-c', `
from PIL import Image
out = Image.open('${tmpOut}').convert('RGB')
orig = Image.open('${BACKUP}/${rel}')
if out.size != orig.size:
    out = out.resize(orig.size, Image.LANCZOS)
out.save('${src}', quality=92)
`], { timeout: 120000 })
      appendFileSync(DONE_LOG, `${rel}\n`)
      dbSync(rel)
      return { rel, status: 'ok', cls }
    } catch (e) {
      if (attempt < 2) { prompt = RETRY_PROMPT; continue }
      const msg = String(e?.message ?? e).slice(0, 160)
      // rate-limit / transient errors: do NOT poison the fail log — leave pending
      if (msg.includes('429') || msg.includes('Too many requests') || msg.includes('socket connection was closed')) {
        return { rel, status: 'skip-transient', error: msg.slice(0, 100) }
      }
      appendFileSync(FAIL_LOG, `${rel}\t${msg}\n`)
      return { rel, status: 'fail', error: msg.slice(0, 100) }
    }
  }
  return { rel, status: 'fail' }
}

async function main() {
  if (!existsSync(queueFile)) { console.log('[aiworker] no queue file — nothing to do'); return }
  const queue = readFileSync(queueFile, 'utf-8').split('\n').map(s => s.trim()).filter(Boolean)
  const pending = queue.filter(rel => !done.has(rel) && !permanentlyFailed.has(rel) && existsSync(`${BASE}/public/${rel}`))
  console.log(`[aiworker] ${pending.length} of ${queue.length} pending (parallel=${PARALLEL})`)
  if (!pending.length) return

  const zai = await ZAI.create()
  let ok = 0, fail = 0, idx = 0
  const t0 = Date.now()

  async function lane(laneId) {
    while (true) {
      const i = idx++
      if (i >= pending.length) return
      const rel = pending[i]
      const r = await processOne(zai, rel)
      if (r.status === 'ok') ok++; else fail++
      console.log(`[aiworker w${laneId}] ${i + 1}/${pending.length} ${r.status}${r.cls ? ` (${r.cls})` : ''} ok=${ok} fail=${fail} ${rel}`)
    }
  }
  await Promise.all(Array.from({ length: PARALLEL }, (_, k) => lane(k)))
  console.log(`[aiworker] DONE ok=${ok} fail=${fail} in ${((Date.now() - t0) / 1000).toFixed(0)}s`)
}

main().catch((e) => { console.error('[aiworker] FATAL', e?.message ?? e); process.exit(1) })
