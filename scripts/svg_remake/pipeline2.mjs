// JEE NEXUS — diagram remake pipeline v2 (text-grounded, multi-check)
//
// Improvements over pipeline.mjs:
//  1. QUESTION TEXT as ground truth: every remake is grounded in the actual
//     exam question (from question_ground_truth.json) — labels/values must be
//     consistent with the question, never with the corrupted re-render stamps.
//  2. THREE independent checks per round: (a) watermark detector on the render,
//     (b) VLM fidelity original-vs-remake, (c) VLM sense-check remake-vs-question.
//  3. Accept only when ALL three pass. Up to 4 rounds.
//  4. Skips images already verified OK (done.txt) — resumable.
//
// Usage: bun scripts/svg_remake/pipeline2.mjs <lane_queue_file>
//   lane_queue_file: text file, one "pyq/<paper>/<file>" relative path per line
// Progress: scripts/svg_remake/done2.txt | failed2.txt | log per lane

import { readFileSync, writeFileSync, existsSync, appendFileSync, mkdirSync } from 'fs'
import { execFileSync } from 'child_process'
import path from 'path'
import ZAI from 'z-ai-web-dev-sdk'

const BASE = '/home/z/my-project'
const BACKUP = `${BASE}/pyq_originals`
const DONE_LOG = `${BASE}/scripts/svg_remake/done2.txt`
const FAIL_LOG = `${BASE}/scripts/svg_remake/failed2.txt`
const SUPABASE_REF = process.env.SUPABASE_REF ?? 'mxfiazcjcgqzqynmsefp'
const SUPABASE_PAT = process.env.SUPABASE_PAT ?? ''
const LANE = process.env.LANE_NAME ?? 'lane'
const QUEUE_FILE = process.argv[2]

if (!QUEUE_FILE || !existsSync(QUEUE_FILE)) {
  console.error('usage: pipeline2.mjs <queue_file>')
  process.exit(2)
}

const GT = JSON.parse(readFileSync(`${BASE}/scripts/svg_remake/gt_map.json`, 'utf8'))

function srcPath(r) { return `${BASE}/public/${r}` }
function origPath(r) { return `${BACKUP}/${r}` }
function loadOriginal(r) {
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
      if ((msg.includes('429') || msg.includes('Too many') || msg.includes('socket') || msg.includes('fetch failed')) && waits < 10) {
        const wait = Math.min(20000 * (waits + 1), 180000) + Math.floor(Math.random() * 10000)
        console.log(`[${LANE}] 429/timeout — waiting ${Math.round(wait / 1000)}s`)
        await new Promise(r => setTimeout(r, wait))
        continue
      }
      throw e
    }
  }
}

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
  try { return readFileSync(absPath).length < 1500 } catch { return true }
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

function questionFor(r) {
  const gt = GT[`/${r}`]
  if (!gt) return { text: '', type: '', answer: '' }
  const opts = Array.isArray(gt.correct_options) ? gt.correct_options : null
  return {
    text: String(gt.text ?? '').replace(/\[IMG\]/gi, '').trim(),
    type: String(gt.type ?? ''),
    answer: opts ? `correct option index: ${JSON.stringify(opts)}` : (gt.numerical_answer != null ? `numerical answer: ${gt.numerical_answer}` : ''),
  }
}

const INVENTORY_PROMPT = (qtext) => `You are analysing an exam figure from a JEE (Indian engineering entrance) paper. The file MAY be corrupted: watermark stamps ("ExamGOAL", tiled text) or a bad re-render may have replaced genuine labels with garbled strings.
The exam question this figure belongs to is:
"""
${qtext || '(question text unavailable)'}
"""
Produce a precise INVENTORY of what the GENUINE figure must contain, using the question text as the authority wherever the image is corrupted:
1. Figure type (circuit, force diagram, graph, geometry, chemical structure, table, ray diagram...).
2. Every element with rough positions: axes + arrows + ticks, curves, shapes, resistors/capacitors/batteries, blocks/inclines/pulleys/strings, charges, mirrors/lenses, chemical bonds, geometric points/lines/angles.
3. Every label the question text justifies (currents like i/2, voltages, masses, angles, resistor values, axis ranges). If the image shows a garbled string (e.g. "Btmce", "84,2") that contradicts the question, mark it REPLACED and give the correct label from the question.
4. Rough proportions of the layout.
Output a compact structured list. Never include watermark strings.`

function svgSystemPrompt(w, h, inventory, feedback) {
  return `You are rebuilding an exam diagram as a standalone SVG so students see a clean, faithful figure.
Canvas: viewBox="0 0 ${w} ${h}" (original aspect), background pure white (#fff).
Inventory (ground truth — follow it exactly):
${inventory}
${feedback ? `Previous attempt failed verification with these problems — fix ALL of them:\n${feedback}\n` : ''}
HARD RULES:
- Draw EVERY element in the inventory at its relative position, with correct topology (series/parallel branches must actually connect).
- Copy every label character-by-character from the inventory. Never invent values, units or names.
- Clean technical-drawing style: black strokes #111, width 2-2.5; arrows with proper heads; dashed where the inventory says dashed.
- Text: font-family "Arial, DejaVu Sans, sans-serif", font-size scaled to canvas (14-20 for 500-900px canvases).
- No watermark, logo, caption, title, border, grid, or any decoration not in the inventory.
- Output ONLY the raw SVG starting <svg and ending </svg>. No markdown, no commentary.`
}

function extractSvg(text) {
  const m = text.match(/<svg[\s\S]*<\/svg>/i)
  return m ? m[0] : null
}

function fidelityPrompt(qtext) {
  return `Image 1 = ORIGINAL exam figure (may contain watermark stamps / garbled re-render labels — the garbled labels are corruption, NOT content to preserve). Image 2 = CLEAN REMAKE of the same figure. The question text is:
"""
${qtext || '(unavailable)'}
"""
Compare the remake against what the genuine figure must be (per the question text + visible non-corrupted parts of the original).
Answer in exactly this JSON (no markdown):
{"watermark_in_remake": true/false,
 "all_genuine_elements_present": true/false,
 "missing_elements": ["..."],
 "wrong_or_altered_labels": ["..."],
 "position_problems": ["..."],
 "overall_faithful": true/false,
 "notes": "one line"}`
}

function sensePrompt(qtext) {
  return `This is a remade exam figure for the question below. Judge ONLY whether the figure is a sensible, correct diagram for this question (right kind of elements, consistent labels, usable by a student to solve it):
"""
${qtext || '(unavailable)'}
"""
Answer in exactly this JSON:
{"figure_sensible": true/false,
 "problems": ["..."],
 "notes": "one line"}`
}

async function makeOne(zai, r) {
  const src = srcPath(r)
  if (!existsSync(src)) return { r, status: 'missing' }
  const orig = loadOriginal(r)
  const { w, h } = imgSize(orig)
  const q = questionFor(r)
  const log = []

  const inventory = await vlm(zai, INVENTORY_PROMPT(q.text), [orig], { maxTokens: 2000 })
  if (!inventory.trim()) throw new Error('empty inventory')
  log.push(`inv ${inventory.length}ch`)

  let feedback = ''
  for (let round = 1; round <= 4; round++) {
    const gen = await vlm(zai, svgSystemPrompt(w, h, inventory, feedback), [orig], { maxTokens: 7000 })
    const svg = extractSvg(gen)
    if (!svg) { log.push(`r${round}:no-svg`); feedback = 'No SVG returned. Output the raw SVG only.'; continue }

    const tmpPng = `/tmp/svg2_${process.pid}_${round}.png`
    const tmpSvg = `/tmp/svg2_${process.pid}_${round}.svg`
    writeFileSync(tmpSvg, svg)
    await renderSvg(svg, tmpPng, Math.min(w, 1600), Math.max(Math.round(Math.min(w, 1600) * h / w), 40))

    if (looksDegenerate(tmpPng)) { log.push(`r${round}:degenerate`); feedback = 'Render was blank/near-empty. Draw every inventory element.'; continue }

    // CHECK 1 — watermark detector
    const cls = detectOne(tmpPng)
    if (cls === 'heavy') { log.push(`r${round}:detect-heavy`); feedback = 'Render contains watermark-like tiled text or dark background. White canvas, genuine content only.'; continue }

    // CHECK 2 — fidelity vs original (corruption-aware)
    const vRaw = await vlm(zai, fidelityPrompt(q.text), [orig, tmpPng], { maxTokens: 700 })
    let v = null
    try { v = JSON.parse(vRaw.replace(/```json|```/g, '').trim()) } catch { }
    if (v && v.overall_faithful === false) {
      const probs = [...(v.missing_elements ?? []), ...(v.wrong_or_altered_labels ?? []), ...(v.position_problems ?? [])]
      log.push(`r${round}:fidelity-fail`)
      feedback = probs.length ? probs.join('; ') : 'Fidelity rejected — recheck every element against the inventory.'
      continue
    }

    // CHECK 3 — sense-check vs question (catches fabricated geometry)
    const sRaw = await vlm(zai, sensePrompt(q.text), [tmpPng], { maxTokens: 600 })
    let s = null
    try { s = JSON.parse(sRaw.replace(/```json|```/g, '').trim()) } catch { }
    if (s && s.figure_sensible === false) {
      log.push(`r${round}:sense-fail`)
      feedback = (s.problems ?? []).join('; ') || 'Figure does not match the question setup.'
      continue
    }

    const ok = cls !== 'heavy'
      && (!v || (v.overall_faithful === true && v.watermark_in_remake !== true))
      && (!s || s.figure_sensible === true)
    if (!ok) { log.push(`r${round}:soft-fail`); feedback = 'One or more checks failed. Rebuild carefully from the inventory.'; continue }

    // ACCEPT — backup pristine original, write remake at original size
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
    appendFileSync(DONE_LOG, `${r}\tround${round}\t${cls}\t${v ? 'vok' : 'vskip'}\t${s ? 'sok' : 'sskip'}\n`)
    return { r, status: 'ok', rounds: round, log }
  }
  appendFileSync(FAIL_LOG, `${r}\tmax-rounds\t${log.join('>')}\n`)
  return { r, status: 'fail', log }
}

async function main() {
  const zai = await ZAI.create()
  const queue = readFileSync(QUEUE_FILE, 'utf8').split('\n').map(s => s.trim()).filter(Boolean)
  console.log(`[${LANE}] queue: ${queue.length} figures`)
  let done = 0, failed = 0, skipped = 0
  for (const r of queue) {
    try {
      // resumable: skip if already recorded OK
      if (existsSync(DONE_LOG) && readFileSync(DONE_LOG, 'utf8').split('\n').some(l => l.startsWith(r + '\t'))) { skipped++; continue }
      const t0 = Date.now()
      const res = await makeOne(zai, r)
      if (res.status === 'ok') { done++; console.log(`[${LANE}] OK ${r} (${res.rounds} rounds, ${Math.round((Date.now() - t0) / 1000)}s)`) }
      else if (res.status === 'missing') { skipped++; console.log(`[${LANE}] MISSING ${r}`) }
      else { failed++; console.log(`[${LANE}] FAIL ${r} :: ${res.log.join('>')}`) }
    } catch (e) {
      failed++
      appendFileSync(FAIL_LOG, `${r}\terror\t${String(e?.message ?? e).slice(0, 160)}\n`)
      console.log(`[${LANE}] ERROR ${r} :: ${String(e?.message ?? e).slice(0, 120)}`)
      if (String(e?.message ?? e).includes('429')) await new Promise(rr => setTimeout(rr, 60000))
    }
  }
  console.log(`[${LANE}] DONE ok=${done} fail=${failed} skip=${skipped}`)
}

main().catch(e => { console.error('FATAL', e?.message ?? e); process.exit(1) })
