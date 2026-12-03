// JEE NEXUS — single-question VLM transcription fallback.
// Processes pids one-by-one (2 images per call) for the questions whose
// 3-per-call batch output kept failing validation.
// Usage: bun transcribe_single.mjs <year> <subject> [seconds] [--pids file]
import ZAI from 'z-ai-web-dev-sdk'
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'fs'

const A = process.argv.slice(2)
const YEAR = Number(A[0] ?? 2020)
const SUBJECT = A[1] ?? 'physics'
const SECONDS = Number(A[2] ?? 1800)
const BASE = '/home/z/my-project/pyq_out/clean'
const SCANS = `${BASE}/scans/${YEAR}/${SUBJECT}`
const OUT = `${BASE}/transcribe/${YEAR}/${SUBJECT}`
mkdirSync(OUT, { recursive: true })

let allow = null
if (A.includes('--pids')) {
  allow = new Set(readFileSync(A[A.indexOf('--pids') + 1], 'utf8').split('\n').filter(Boolean))
}
const pidsFile = `${OUT}/pids_answered.txt`
if (allow === null && existsSync(pidsFile)) {
  allow = new Set(readFileSync(pidsFile, 'utf8').split('\n').filter(Boolean))
}

const pending = [...new Set(readdirSync(SCANS)
  .filter((f) => f.endsWith('-q1.webp'))
  .map((f) => f.slice(0, -8)))]
  .filter((p) => !existsSync(`${OUT}/${p}.json`))
  .filter((p) => allow === null || allow.has(p))

console.log(`[tsingle] ${SUBJECT} ${YEAR}: pending ${pending.length}`)

let nextSlot = 0
const slot = (gapMs = 12_000) => new Promise((r) => {
  const t = Math.max(Date.now(), nextSlot)
  nextSlot = t + gapMs
  setTimeout(r, Math.max(0, t - Date.now()))
})

const SCHEMA = `{
 "question": "clean question text. Inline math in $...$, display math in $$...$$. Omit the leading question number. Keep every value and unit exactly. NEVER describe a figure in the text.",
 "options": ["...", "...", "...", "..."],
 "answer": 2,
 "numericalAnswer": 25.0,
 "questionFigures": [{"bbox": [1.2, 30.0, 45.5, 60.0], "type": "circuit", "description": "short alt text"}],
 "solutionPrinted": "the printed solution transcribed faithfully and COMPLETELY, with LaTeX. Omit 'Ans.'/'Sol.' markers.",
 "solution": {
   "keyConcept": "1-2 sentence concept recap",
   "formulas": ["\\\\tfrac12 m v^2", "..."],
   "body": "FULL step-by-step solution: start from given data, substitute values with units, each equation on its own line ($$...$$), end with the final answer matching the printed one.",
   "commonMistakes": "1-2 sentences on the typical trap",
   "verification": "one-line sanity check"
 },
 "solutionFigures": []
}`

const PROMPT = `You are a meticulous transcriber of JEE Main exam papers. You are given 1 QUESTION: the first image is its question, the second image is its printed solution.

Transcribe it into STRICT JSON (no markdown fences): ONE JSON object with this schema:

${SCHEMA}

Rules:
- "options": the option contents WITHOUT the (1)/(2)/(A)/(B) markers, EXACTLY 4 items (or as printed) in the ORIGINAL PRINTED ORDER. Empty array [] if integer/numerical type (then fill "numericalAnswer" with the printed value).
- "answer": the 1-based printed correct option number from "Ans. [x]"; null if "Bonus" or numerical.
- questionFigures / solutionFigures: every real diagram (circuit, graph, geometry, chemical structure, ray diagram) in the respective image. bbox = [left, top, right, bottom] in PERCENT of that image, tight around the diagram INCLUDING labels. Empty array if none. Pure math expressions are NOT figures.
- LaTeX: \\\\frac{a}{b}, x^{2}, units as $5\\\\ \\\\text{m/s}$. Chemistry: \\\\ce{...}.
- Never invent values; if illegible write [?].
- Output ONLY the JSON object.`

function parseJson(txt) {
  let t = txt.trim()
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/)
  if (fence) t = fence[1].trim()
  const first = t.indexOf('{')
  const last = t.lastIndexOf('}')
  if (first >= 0 && last > first) t = t.slice(first, last + 1)
  return JSON.parse(t)
}

const validObj = (o) =>
  o && typeof o.question === 'string' && o.question.length >= 15 &&
  Array.isArray(o.options) && (o.options.length >= 2 || (o.options.length === 0 && o.numericalAnswer != null)) &&
  o.solution && typeof o.solution.body === 'string' && o.solution.body.length >= 60

async function callOne(zai, pid) {
  await slot()
  const res = await zai.chat.completions.createVision({
    model: 'glm-4.6v',
    messages: [{
      role: 'user',
      content: [
        { type: 'text', text: PROMPT },
        { type: 'image_url', image_url: { url: `data:image/webp;base64,${readFileSync(`${SCANS}/${pid}-q1.webp`).toString('base64')}` } },
        { type: 'image_url', image_url: { url: `data:image/webp;base64,${readFileSync(`${SCANS}/${pid}-s1.webp`).toString('base64')}` } },
      ],
    }],
    thinking: { type: 'disabled' },
  })
  return res.choices?.[0]?.message?.content ?? ''
}

async function main() {
  const zai = await ZAI.create()
  const deadline = Date.now() + SECONDS * 1000
  let ok = 0
  const failed = []
  for (const pid of pending) {
    if (Date.now() >= deadline) break
    try {
      const o = parseJson(await callOne(zai, pid))
      if (!validObj(o)) throw new Error('invalid object')
      writeFileSync(`${OUT}/${pid}.json`, JSON.stringify(o, null, 1))
      ok++
      console.log(`[tsingle] ${ok}/${pending.length} ${pid} ok`)
    } catch (e) {
      const msg = String(e?.message ?? e)
      failed.push(pid)
      console.log(`[tsingle] ${pid} failed: ${msg.slice(0, 90)}`)
      if (/429|Too many/i.test(msg)) {
        const wait = 60_000 + Math.random() * 30_000
        await new Promise((r) => setTimeout(r, wait))
      }
    }
  }
  // one retry pass over failures (fresh slot pacing)
  for (const pid of failed) {
    if (Date.now() >= deadline) break
    if (existsSync(`${OUT}/${pid}.json`)) continue
    try {
      const o = parseJson(await callOne(zai, pid))
      if (!validObj(o)) throw new Error('invalid object (retry)')
      writeFileSync(`${OUT}/${pid}.json`, JSON.stringify(o, null, 1))
      ok++
      console.log(`[tsingle] retry ${pid} ok`)
    } catch {
      // stays failed; the supervisor re-runs
    }
  }
  console.log(`[tsingle] done: ok=${ok} fail=${pending.length - ok}`)
}

main().catch((e) => { console.error('[tsingle] FATAL', e?.message ?? e); process.exit(1) })
