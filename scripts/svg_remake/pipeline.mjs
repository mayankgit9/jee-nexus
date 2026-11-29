// JEE NEXUS — diagram remake + audit pipeline
//
// SUBCOMMANDS
//   make  <rel>   Remake ONE diagram as a clean vector-faithful image:
//                 VLM inventory -> SVG generation -> render -> 2-pass verify
//                 (detector + VLM fidelity) -> iterate <=3 rounds -> replace.
//   audit <rel>   Verify an already-cleaned image against its pristine
//                 original: watermark check + VLM content-fidelity verdict.
//   render <svg> <png> <w> <h>   Render an SVG file to PNG (helper).
//
// Every numeric label, axis value and text in the remake must be COPIED from
// the original image — never invented (no fabricated exam data).
//
// Usage: bun scripts/svg_remake/pipeline.mjs make "pyq/<paper>/<file>.png"
import { readFileSync, writeFileSync, existsSync, appendFileSync, mkdirSync } from 'fs'
import { execFileSync } from 'child_process'
import path from 'path'
import ZAI from 'z-ai-web-dev-sdk'

const BASE = '/home/z/my-project'
const BACKUP = `${BASE}/pyq_originals`
const DONE_LOG = `${BASE}/scripts/svg_remake/done.txt`
const FAIL_LOG = `${BASE}/scripts/svg_remake/failed.txt`
const AUDIT_LOG = `${BASE}/scripts/svg_remake/audit.txt`
const SUPABASE_REF = process.env.SUPABASE_REF ?? 'mxfiazcjcgqzqynmsefp'
const SUPABASE_PAT = process.env.SUPABASE_PAT ?? ''

const rel = process.argv[3]
const cmd = process.argv[2]

// ---------- shared helpers ----------

function srcPath(r) { return `${BASE}/public/${r}` }
function origPath(r) { return `${BACKUP}/${r}` }

function loadOriginal(r) {
  // pristine original wins; fall back to current file
  return existsSync(origPath(r)) ? origPath(r) : srcPath(r)
}

function imgSize(p) {
  const out = execFileSync('python3', ['-c', `from PIL import Image; im=Image.open('${p}'); print(im.size[0], im.size[1])`], { encoding: 'utf8', timeout: 30000 })
  const [w, h] = out.trim().split(/\s+/).map(Number)
  return { w, h }
}

function b64(p) { return readFileSync(p).toString('base64') }
function mime(p) { return p.endsWith('.jpg') || p.endsWith('.jpeg') ? 'image/jpeg' : p.endsWith('.webp') ? 'image/webp' : 'image/png' }

function dataUrl(p) { return `data:${mime(p)};base64,${b64(p)}` }

/** VLM call: array of {text} | {imagePath} items -> string */
async function vlm(zai, prompt, imagePaths, { maxTokens = 2000 } = {}) {
  const content = [{ type: 'text', text: prompt }]
  for (const p of imagePaths) content.push({ type: 'image_url', image_url: { url: dataUrl(p) } })
  for (let waits = 0; ; waits++) {
    try {
      const c = await zai.chat.completions.createVision({
        model: 'glm-4.6v',
        messages: [{ role: 'user', content }],
        thinking: { type: 'disabled' },
        max_tokens: maxTokens,
      })
      return c.choices[0]?.message?.content ?? ''
    } catch (e) {
      const msg = String(e?.message ?? e)
      if ((msg.includes('429') || msg.includes('Too many') || msg.includes('socket')) && waits < 6) {
        await new Promise(r => setTimeout(r, 30000 + Math.floor(Math.random() * 15000)))
        continue
      }
      throw e
    }
  }
}

/** python watermark detector -> class */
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
  } catch { return 'error' }
}

function looksDegenerate(absPath) {
  try { return readFileSync(absPath).length < 1200 } catch { return true }
}

function dbSync(r) {
  if (!SUPABASE_PAT) return
  const q = `UPDATE question_images SET hidden = false, status = 'ok', reconstructed = true, replaced_from_url = COALESCE(replaced_from_url, url), last_checked_at = now() WHERE url = '/${r}';`
  try {
    execFileSync('curl', ['-s', '-o', '/dev/null', '-X', 'POST',
      `https://api.supabase.com/v1/projects/${SUPABASE_REF}/database/query`,
      '-H', `Authorization: Bearer ${SUPABASE_PAT}`,
      '-H', 'Content-Type: application/json',
      '-d', JSON.stringify({ query: q })], { timeout: 30000 })
  } catch { /* best effort */ }
}

// ---------- render ----------

const CHROME = '/home/z/.cache/ms-playwright/chromium_headless_shell-1200/chrome-headless-shell-linux64/chrome-headless-shell'

export async function renderSvg(svgString, outPng, width, height) {
  const { chromium } = await import('playwright-core')
  const b = await chromium.launch({ headless: true, executablePath: CHROME, args: ['--no-sandbox'] })
  try {
    const p = await b.newPage({ viewport: { width, height } })
    const html = `<!doctype html><html><head><style>html,body{margin:0;padding:0;background:#fff;}svg{display:block}</style></head><body>${svgString}</body></html>`
    await p.setContent(html, { waitUntil: 'load' })
    await p.screenshot({ path: outPng, clip: { x: 0, y: 0, width, height } })
  } finally { await b.close() }
}

// ---------- make: full remake of one diagram ----------

const INVENTORY_PROMPT = `You are looking at an exam diagram (physics/chemistry/mathematics figure). It may contain watermark stamps (like "ExamGOAL.COM" logos, tiled text, dark theme tint) that must NOT be reproduced.
Produce a precise INVENTORY of the genuine diagram content only, ignoring any watermark text/logos/background tint:
1. Canvas: is it a dark-themed screenshot or a normal white figure?
2. Every geometric element: lines/arrows/axes (with orientation), curves/shapes (circle, block, ramp, pulley, circuit elements, chemical structures), hatching, dots, in their rough positions (top-left, centre, etc.).
3. Every text label EXACTLY as written (axis numbers, tick values, variable names like m/M/v, units like m/s, point names A/B/O). Copy strings character-by-character — do NOT invent or "fix" values.
4. Relative positions and rough proportions (e.g. "incline occupies lower-left half; block label m at its top").
5. Any colors used by genuine strokes.
Output as a compact structured list. Do not mention watermark strings in the inventory — just note where watermark areas sit so they can be excluded.`

function svgSystemPrompt(w, h, inventory, feedback) {
  return `You are rebuilding an exam diagram as a standalone SVG so students see a clean, faithful figure.
Canvas: viewBox="0 0 ${w} ${h}" (match original aspect), background pure white (#fff).
Inventory of the genuine content (from the original figure):
${inventory}
${feedback ? `The previous attempt had these problems found by verification — fix ALL of them:\n${feedback}\n` : ''}
HARD RULES:
- Include EVERY genuine element from the inventory at its relative position: axes with arrows + tick marks + their exact numeric labels, curves, shapes, hatching, arrows, chemical bonds/atoms, point markers.
- Copy every text label character-by-character from the inventory. Never invent numbers or change values/units.
- Reproduce proportions as close as the inventory allows.
- Do NOT add any watermark, logo, source line, title, caption, decorative grid or border that is not genuine content.
- Black strokes (#111) with 1.5-2.5 width for main content; colored strokes only if the inventory says the original used color.
- Text: font-family "Arial, DejaVu Sans, sans-serif", font-size 14-18 (scale with canvas), fill #111.
- Output ONLY the raw SVG starting with <svg and ending with </svg>. No markdown fences, no commentary.`
}

function extractSvg(text) {
  const m = text.match(/<svg[\s\S]*<\/svg>/i)
  return m ? m[0] : null
}

function fidelityPrompt() {
  return `Image 1 is the ORIGINAL exam figure (may contain watermark stamps to ignore). Image 2 is a CLEAN REMAKE of it. Compare ONLY the genuine diagram content.
Answer in exactly this JSON (no markdown):
{"watermark_in_remake": true/false,
 "all_genuine_elements_present": true/false,
 "missing_elements": ["..."],
 "wrong_or_altered_labels": ["..."],
 "position_problems": ["..."],
 "overall_faithful": true/false,
 "notes": "one line"}`
}

async function makeOne(zai, r) {
  const src = srcPath(r)
  if (!existsSync(src)) return { r, status: 'missing' }
  const orig = loadOriginal(r)
  const { w, h } = imgSize(orig)
  const log = []

  // 1) inventory of genuine content (from pristine original)
  const inventory = await vlm(zai, INVENTORY_PROMPT, [orig], { maxTokens: 1800 })
  if (!inventory.trim()) throw new Error('empty inventory')
  log.push(`inventory ${inventory.length}ch`)

  let feedback = ''
  for (let round = 1; round <= 3; round++) {
    // 2) generate SVG — model sees the original figure itself (watermarks are
    //    excluded by rule), so proportions/labels are copied, never invented
    const gen = await vlm(zai, svgSystemPrompt(w, h, inventory, feedback), [orig], { maxTokens: 6000 })
    const svg = extractSvg(gen)
    if (!svg) { log.push(`round${round}: no svg returned`); continue }

    // 3) render
    const tmpSvg = `/tmp/svg_remake_${process.pid}_${round}.svg`
    const tmpPng = `/tmp/svg_remake_${process.pid}_${round}.png`
    writeFileSync(tmpSvg, svg)
    await renderSvg(svg, tmpPng, Math.min(w, 1600), Math.round(Math.min(w, 1600) * h / w))

    // 4a) detector pass
    if (looksDegenerate(tmpPng)) { log.push(`round${round}: degenerate render`); feedback = 'Rendered image was blank/near-empty. Draw every element from the inventory.'; continue }
    const cls = detectOne(tmpPng)
    if (cls === 'heavy') { log.push(`round${round}: detector=heavy`); feedback = 'The render still contains watermark-like tiled text or a dark background. Output a clean white-canvas diagram only.'; continue }

    // 4b) VLM fidelity pass (original vs remake)
    const verdictRaw = await vlm(zai, fidelityPrompt(), [orig, tmpPng], { maxTokens: 700 })
    let verdict = null
    try { verdict = JSON.parse(verdictRaw.replace(/```json|```/g, '').trim()) } catch { }
    log.push(`round${round}: detect=${cls} faithful=${verdict?.overall_faithful ?? '?'}`)
    if (verdict && verdict.overall_faithful === true && verdict.watermark_in_remake !== true) {
      // 5) accept: backup pristine original, write remake at original size
      mkdirSync(path.dirname(origPath(r)), { recursive: true })
      if (!existsSync(origPath(r))) {
        execFileSync('python3', ['-c', `from PIL import Image; im=Image.open('${orig}'); im.save('${origPath(r)}', quality=95)`], { timeout: 60000 })
      }
      execFileSync('python3', ['-c', `
from PIL import Image
out = Image.open('${tmpPng}').convert('RGB')
orig = Image.open('${origPath(r)}')
if out.size != orig.size:
    out = out.resize(orig.size, Image.LANCZOS)
out.save('${src}', quality=92)
`], { timeout: 120000 })
      dbSync(r)
      appendFileSync(DONE_LOG, `${r}\tround${round}\t${cls}\n`)
      return { r, status: 'ok', rounds: round, cls, log }
    }
    if (verdict && verdict.overall_faithful === false) {
      const probs = [...(verdict.missing_elements ?? []), ...(verdict.wrong_or_altered_labels ?? []), ...(verdict.position_problems ?? [])]
      feedback = probs.length ? probs.join('; ') : 'Overall fidelity rejected. Re-check every element against the inventory.'
    } else if (!verdict) {
      feedback = 'Fidelity verification could not parse. Re-check all elements are present exactly as inventoried.'
    }
  }
  appendFileSync(FAIL_LOG, `${r}\tfidelity-after-3-rounds\n`)
  return { r, status: 'fail', log }
}

// ---------- audit: verify an already-cleaned file ----------

async function auditOne(zai, r) {
  const cur = srcPath(r)
  const orig = origPath(r)
  if (!existsSync(cur)) return { r, status: 'missing' }
  if (!existsSync(orig)) return { r, status: 'no-original' } // nothing to compare
  const cls = detectOne(cur)
  const verdictRaw = await vlm(zai, fidelityPrompt(), [orig, cur], { maxTokens: 700 })
  let verdict = null
  try { verdict = JSON.parse(verdictRaw.replace(/```json|```/g, '').trim()) } catch { }
  const ok = cls !== 'heavy' && verdict && verdict.overall_faithful === true && verdict.watermark_in_remake !== true
  appendFileSync(AUDIT_LOG, `${r}\t${cls}\t${verdict ? (verdict.overall_faithful ? 'faithful' : 'unfaithful') : 'parse-fail'}\t${ok ? 'PASS' : 'FAIL'}\t${(verdict?.missing_elements ?? []).concat(verdict?.wrong_or_altered_labels ?? []).join('|').slice(0, 200)}\n`)
  return { r, status: ok ? 'pass' : 'fail', cls, verdict }
}

// ---------- main ----------

async function main() {
  const zai = await ZAI.create()
  if (cmd === 'make') {
    if (!rel) { console.error('usage: pipeline.mjs make <rel>'); process.exit(2) }
    const out = await makeOne(zai, rel)
    console.log(JSON.stringify(out))
  } else if (cmd === 'audit') {
    if (!rel) { console.error('usage: pipeline.mjs audit <rel>'); process.exit(2) }
    const out = await auditOne(zai, rel)
    console.log(JSON.stringify(out))
  } else {
    console.error('unknown subcommand', cmd); process.exit(2)
  }
}

main().catch(e => {
  if (rel) appendFileSync(FAIL_LOG, `${rel}\t${String(e?.message ?? e).slice(0, 200)}\n`)
  console.error('PIPELINE FATAL', e?.message ?? e); process.exit(1)
})
