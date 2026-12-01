// JEE NEXUS — VLM transcription of Career Point PYQ scans.
// One call per question: clean question text, options, printed answer,
// figure bounding boxes, faithful solution transcription + detailed
// structured solution.
// Usage: bun transcribe.mjs <year> <subject> [seconds] [--model NAME] [--gap N]
import ZAI from 'z-ai-web-dev-sdk'
import { readFileSync, writeFileSync, existsSync, appendFileSync, mkdirSync } from 'fs'
import { readdirSync } from 'fs'
const A = process.argv.slice(2)
const YEAR = Number(A[0] ?? 2019)
const SUBJECT = A[1] ?? 'physics'
const SECONDS = Number(A[2] ?? 240)
const MODEL = A.includes('--model') ? A[A.indexOf('--model') + 1] : 'glm-4.6v'
const GAP = A.includes('--gap') ? Number(A[A.indexOf('--gap') + 1]) : 14
const BASE = '/home/z/my-project/pyq_out/clean'
const SCANS = `${BASE}/scans/${YEAR}/${SUBJECT}`
const OUT = `${BASE}/transcribe/${YEAR}/${SUBJECT}`
mkdirSync(OUT, { recursive: true })
const DONE_LOG = `${OUT}/done.txt`
const FAIL_LOG = `${OUT}/failed.txt`

// Global request pacer: every VLM request (any lane) takes a slot GAP
// seconds after the previous one STARTED — a polite sustained rate instead
// of 429 cascades. A 429 raises a global cooldown every lane respects.
let nextSlot = 0
let globalCooldownUntil = 0
async function slot() {
  for (;;) {
    const now = Date.now()
    const t = Math.max(now, nextSlot, globalCooldownUntil)
    if (t === now) {
      nextSlot = t + GAP * 1000
      return
    }
    await new Promise((r) => setTimeout(r, Math.min(t - now, 60_000)))
  }
}

const PROMPT = `You are a meticulous transcriber of JEE Main exam papers. You are given image 1 = the question (with its printed answer line like "Ans. [2]" sometimes included) and image 2 = the printed solution.

Transcribe them into STRICT JSON (no markdown fences, no commentary). Schema:

{
 "question": "clean question text. Inline math in $...$, display math in $$...$$. Omit the leading question number. Transcribe any table as a markdown table. Keep every sentence, value, and unit exactly.",
 "options": ["...", "..."],
 "answer": 2,
 "numericalAnswer": null,
 "questionFigures": [{"bbox": [1.2, 30.0, 45.5, 60.0], "type": "circuit", "description": "short alt text"}],
 "solutionPrinted": "the printed solution transcribed faithfully and COMPLETELY (every step, substitution and value), with LaTeX. Omit 'Ans.' / 'Sol.' markers.",
 "solution": {
   "keyConcept": "1-2 sentence concept recap",
   "formulas": ["E_k = \\tfrac12 m v^2", "..."],
   "body": "FULL step-by-step solution. Start from the given data, state each formula used, substitute values with units, show intermediate results, and end with the final answer matching the printed one. Each equation on its own line ($$...$$). Expand the printed solution wherever it skips steps — a student must be able to follow every line.",
   "commonMistakes": "1-2 sentences on the typical trap",
   "verification": "one-line sanity check of the final answer"
 },
 "solutionFigures": [{"bbox": [x1, y1, x2, y2], "type": "...", "description": "..."}]
}

Rules:
- "options": only the option content, WITHOUT the (1)/(2) markers, 4 items normally; empty array [] if the question is integer/numerical type (then fill "numericalAnswer" with the printed numeric answer).
- "answer": the 1-based printed correct option number; null if the printed answer is "Bonus" or absent.
- questionFigures/solutionFigures: every real diagram in the respective image (circuit, graph, geometry figure, chemical structure, ray diagram, table-like figure). bbox = [left, top, right, bottom] each in PERCENT of that image's width/height, tight around the diagram INCLUDING its labels and captions. Empty array if none. Do NOT include pure math expressions or text as figures.
- LaTeX: \\frac{a}{b}, x^{2}, V_{\\text{rms}}, \\vec{v}, \\sqrt{3}, \\Delta, \\theta, units like $5\\ \\text{m/s}$. Use \\text{} for multi-letter labels (e.g. \\text{cm}). Chemistry: use plain formulas like $\\text{CH}_3\\text{COOH}$ or \\ce{...}.
- Never invent values. If something is illegible write [?].
- The final answer in "solution.body" must match the printed answer.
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

function b64uri(path) {
  const ext = path.endsWith('.png') ? 'png' : 'webp'
  return `data:image/${ext};base64,${readFileSync(path).toString('base64')}`
}

async function callVlm(zai, images, prompt) {
  await slot()
  const res = await zai.chat.completions.createVision({
    model: MODEL,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          ...images.map((p) => ({ type: 'image_url', image_url: { url: b64uri(p) } })),
        ],
      },
    ],
    thinking: { type: 'disabled' },
  })
  return res.choices?.[0]?.message?.content ?? ''
}

async function processOne(zai, pid, names) {
  const qFiles = names.filter((f) => f.startsWith(pid + '-q')).map((f) => `${SCANS}/${f}`)
  const sFiles = names.filter((f) => f.startsWith(pid + '-s')).map((f) => `${SCANS}/${f}`)
  const images = [...qFiles, ...sFiles]
  if (!qFiles.length) throw new Error('no question scan')
  let last = ''
  for (let attempt = 0; attempt < 2; attempt++) {
    const txt = await callVlm(zai, images, attempt === 0 ? PROMPT : PROMPT + '\n\nYour previous reply was not valid JSON. Reply with STRICT JSON only.')
    last = txt
    try {
      const obj = parseJson(txt)
      if (!obj.question || obj.question.length < 15) throw new Error('question too short')
      writeFileSync(`${OUT}/${pid}.json`, JSON.stringify(obj, null, 1))
      return 'ok'
    } catch (e) {
      if (attempt === 1) throw new Error('parse: ' + String(e.message).slice(0, 90) + ' | tail: ' + last.slice(-90))
    }
  }
}

async function main() {
  console.log(`[transcribe] model=${MODEL} gap=${GAP}s seconds=${SECONDS}`)
  const done = new Set(existsSync(DONE_LOG) ? readFileSync(DONE_LOG, 'utf8').split('\n').filter(Boolean) : [])
  const files = readdirSync(SCANS)
  const pids = [...new Set(files.map((f) => f.slice(0, 17)))]
  const pending = pids.filter((p) => !done.has(p))
  console.log(`[transcribe] ${SUBJECT} ${YEAR}: ${pids.length} questions, pending ${pending.length}`)
  const deadline = Date.now() + SECONDS * 1000
  const zai = await ZAI.create()
  let idx = 0, ok = 0, fail = 0
  async function lane(id) {
    while (Date.now() < deadline) {
      const i = idx++
      if (i >= pending.length) return
      const pid = pending[i]
      const t0 = Date.now()
      try {
        await processOne(zai, pid, files)
        ok++
        appendFileSync(DONE_LOG, pid + '\n')
      } catch (e) {
        const msg = String(e?.message ?? e)
        if (/429|Too many|rate/i.test(msg)) {
          const wait = 75_000 + Math.random() * 30_000
          globalCooldownUntil = Math.max(globalCooldownUntil, Date.now() + wait)
          console.log(`[transcribe] 429 — global cooldown ${(wait / 1000).toFixed(0)}s`)
          await new Promise((r) => setTimeout(r, wait))
          idx = i // retry this one later
          continue
        }
        fail++
        appendFileSync(FAIL_LOG, `${pid}\t${msg.slice(0, 160)}\n`)
      }
      if (idx % 10 === 0 || i >= pending.length - 1) {
        console.log(`[transcribe w${id}] ${idx}/${pending.length} ok=${ok} fail=${fail}`)
      }
      void t0
    }
  }
  await Promise.all(Array.from({ length: 3 }, (_, k) => lane(k)))
  console.log(`[transcribe] slice done: ok=${ok} fail=${fail} (checkpoint: ${done.size + ok} total)`)
}

main().catch((e) => { console.error('[transcribe] FATAL', e?.message ?? e); process.exit(1) })
