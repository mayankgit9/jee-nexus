// JEE NEXUS — salvage VLM fleet for gate-fail PYQ questions.
// One call per question: render the printed question (with options + printed
// answer line) and the printed solution; transcribe into strict JSON with a
// detailed step-by-step solution, CROSS-CHECKED against the printed official
// key parsed deterministically from the paper.
// Usage: bun salvage_vlm.mjs [seconds] [--workers N] [--gap N] [--model NAME]
import ZAI from 'z-ai-web-dev-sdk'
import { readFileSync, writeFileSync, existsSync, appendFileSync, mkdirSync } from 'fs'

const A = process.argv.slice(2)
const SECONDS = Number(A.find((x) => /^\d+$/.test(x)) ?? 3600)
const WORKERS = A.includes('--workers') ? Number(A[A.indexOf('--workers') + 1]) : 2
const GAP = A.includes('--gap') ? Number(A[A.indexOf('--gap') + 1]) : 16
const MODEL = A.includes('--model') ? A[A.indexOf('--model') + 1] : 'glm-4.6v'

const BASE = '/home/z/my-project/work/salvage'
const SCANS = `${BASE}/scans`
const OUT = `${BASE}/fleet`
mkdirSync(OUT, { recursive: true })
const DONE_LOG = `${OUT}/done.txt`
const FAIL_LOG = `${OUT}/failed.txt`

// global pacer shared by all workers
let nextSlot = 0
let globalCooldownUntil = 0
async function slot() {
  for (;;) {
    const now = Date.now()
    const t = Math.max(now, nextSlot, globalCooldownUntil)
    if (t === now) { nextSlot = t + GAP * 1000; return }
    await new Promise((r) => setTimeout(r, Math.min(t - now, 60_000)))
  }
}

function keyLine(m) {
  if (m.printedKind === 'mcq') return `The printed official answer key for this question is: option (${m.printedKey}).`
  if (m.printedKind === 'multi') return `The printed official answer key for this question is: options (${m.printedKey.join('), (')}).`
  return `The printed official answer key for this question is the numerical value: ${m.printedKey}.`
}

const PROMPT = (m) => `You are a meticulous JEE Main exam transcriber and teacher. Image 1 = the printed question (stem, options, and the printed answer line). Image 2 (when present) = the printed solution from the official paper.

${keyLine(m)}

Transcribe into STRICT JSON (no markdown fences, no commentary):

{
 "question": "clean question text, math in $...$ / $$...$$, no leading question number. Transcribe tables as markdown tables. Keep every value, condition and unit exactly.",
 "options": ["option content only, no (1)/(2) markers", "..."],
 "answerMatchesPrintedKey": true/false,
 "solutionPrintedExists": true/false,
 "solutionPrinted": "faithful transcription of the printed solution (every step, substitution, value) with LaTeX, or empty string if there is no printed solution",
 "solution": {
   "keyConcept": "1-2 sentence concept recap",
   "formulas": ["$...$", "..."],
   "body": "FULL step-by-step solution a student can follow line by line. Start from the given data, state each formula, substitute values with units, show intermediate results, and conclude with the final answer — which MUST equal the printed official key stated above. Equations on their own lines in $$...$$. If the printed solution skips steps, expand them.",
   "commonMistakes": "1-2 sentences on the typical trap",
   "verification": "one-line sanity check of the final answer"
 }
}

Rules:
- "options": 4 items normally; [] if the question is numerical/integer type.
- If your independent reasoning reaches a different answer than the printed key, set "answerMatchesPrintedKey": false and still write the body consistent with the printed key (flag it in "commonMistakes" if the key looks wrong).
- Never invent question values. If something is illegible write [?].
- Output ONLY the JSON object.`

function parseJson(txt) {
  let t = txt.trim()
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/)
  if (fence) t = fence[1].trim()
  const first = t.indexOf('{')
  const last = t.lastIndexOf('}')
  if (first >= 0 && last > first) t = t.slice(first, last + 1)
  try {
    return JSON.parse(t)
  } catch {
    // repair invalid JSON escapes from LaTeX (\c \s \p ... -> \\c) — but
    // keep valid JSON escapes (\" \\ \/ \b \f \n \r \t \uXXXX) intact
    const repaired = t.replace(/\\(?!["\\\/bfnrtu])/g, '\\\\')
    return JSON.parse(repaired)
  }
}

function b64uri(path) {
  return `data:image/png;base64,${readFileSync(path).toString('base64')}`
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

async function processOne(zai, pid, m, files) {
  const qFiles = files.filter((f) => /-q\d+\.png$/.test(f)).map((f) => `${SCANS}/${f}`)
  const sFiles = files.filter((f) => /-s\d+\.png$/.test(f)).map((f) => `${SCANS}/${f}`)
  if (!qFiles.length) throw new Error('no question scan')
  const images = [...qFiles, ...sFiles].slice(0, 4)
  let last = ''
  for (let attempt = 0; attempt < 2; attempt++) {
    const txt = await callVlm(zai, images, attempt === 0 ? PROMPT(m) : PROMPT(m) + '\n\nYour previous reply was not valid JSON. Reply with STRICT JSON only.')
    last = txt
    try {
      const obj = parseJson(txt)
      if (!obj.question || obj.question.length < 15) throw new Error('question too short')
      if (!obj.solution?.body || obj.solution.body.length < 60) throw new Error('solution body too short')
      writeFileSync(`${OUT}/${pid}.json`, JSON.stringify(obj, null, 1))
      return 'ok'
    } catch (e) {
      if (attempt === 1) throw new Error('parse: ' + String(e.message).slice(0, 90) + ' | tail: ' + last.slice(-90))
    }
  }
}

async function main() {
  console.log(`[salvage-vlm] model=${MODEL} gap=${GAP}s workers=${WORKERS} seconds=${SECONDS}`)
  const manifest = JSON.parse(readFileSync(`${BASE}/manifest.json`, 'utf-8'))
  const done = new Set(existsSync(DONE_LOG) ? readFileSync(DONE_LOG, 'utf8').split('\n').filter(Boolean) : [])
  const failed = new Set(existsSync(FAIL_LOG) ? readFileSync(FAIL_LOG, 'utf8').split('\n').filter(Boolean) : [])
  const pending = Object.keys(manifest).filter((p) => !done.has(p) && !failed.has(p))
  console.log(`[salvage-vlm] targets=${Object.keys(manifest).length} done=${done.size} failed=${failed.size} pending=${pending.length}`)
  const deadline = Date.now() + SECONDS * 1000
  const zai = await ZAI.create()
  let idx = 0
  let okCount = 0
  const worker = async (wid) => {
    for (;;) {
      if (Date.now() > deadline) return
      const i = idx++
      if (i >= pending.length) return
      const pid = pending[i]
      try {
        const r = await processOne(zai, pid, manifest[pid], manifest[pid].files)
        if (r === 'ok') { appendFileSync(DONE_LOG, pid + '\n'); okCount++ }
      } catch (e) {
        const msg = String(e.message ?? e)
        if (/429|rate|Too Many/i.test(msg)) {
          globalCooldownUntil = Date.now() + 90_000 // cool down, retry later
          pending.push(pid) // requeue at the end
          continue
        }
        appendFileSync(FAIL_LOG, pid + '\t' + msg.slice(0, 120) + '\n')
        console.log(`[w${wid}] FAIL ${pid}: ${msg.slice(0, 110)}`)
      }
      if ((i + 1) % 25 === 0) {
        console.log(`[salvage-vlm] progress ${i + 1}/${pending.length} (ok this run: ${okCount}) ${new Date().toISOString().slice(11, 19)}`)
      }
    }
  }
  await Promise.all(Array.from({ length: WORKERS }, (_, w) => worker(w)))
  console.log(`[salvage-vlm] finished run: ok=${okCount} pending-left=${Math.max(0, pending.length - idx)}`)
}

main().catch((e) => { console.error('FATAL', String(e).slice(0, 300)); process.exit(1) })
