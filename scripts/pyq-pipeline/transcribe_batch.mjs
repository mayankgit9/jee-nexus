// JEE NEXUS — batched VLM transcription of official PYQ scans.
// 3 questions per call (6 images) to cut request count 3x; falls back to
// single-question calls (transcribe.mjs) for any group that fails.
// Usage: bun transcribe_batch.mjs <year> <subject> [seconds] [--group 3] [--gap 14]
import ZAI from 'z-ai-web-dev-sdk'
import { readFileSync, writeFileSync, existsSync, appendFileSync, mkdirSync, readdirSync, statSync } from 'fs'

const A = process.argv.slice(2)
const YEAR = Number(A[0] ?? 2019)
const SUBJECT = A[1] ?? 'physics'
const SECONDS = Number(A[2] ?? 240)
const GROUP = A.includes('--group') ? Number(A[A.indexOf('--group') + 1]) : 3
const GAP = A.includes('--gap') ? Number(A[A.indexOf('--gap') + 1]) : 14
const BASE = '/home/z/my-project/pyq_out/clean'
const SCANS = `${BASE}/scans/${YEAR}/${SUBJECT}`
const OUT = `${BASE}/transcribe/${YEAR}/${SUBJECT}`
mkdirSync(OUT, { recursive: true })
const DONE_LOG = `${OUT}/done.txt`
const FAIL_LOG = `${OUT}/failed.txt`
const MODEL = 'glm-4.6v'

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

const SCHEMA = `{
 "question": "clean question text. Inline math in $...$, display math in $$...$$. Omit the leading question number. Transcribe any table as a markdown table. Keep every sentence, value, and unit exactly. NEVER describe a figure in the text — figures are transcribed separately.",
 "options": ["...", "...", "...", "..."],
 "answer": 2,
 "questionFigures": [{"bbox": [1.2, 30.0, 45.5, 60.0], "type": "circuit", "description": "short alt text"}],
 "solutionPrinted": "the printed solution transcribed faithfully and COMPLETELY (every step, substitution and value), with LaTeX. Omit 'Ans.' / 'Sol.' markers.",
 "solution": {
   "keyConcept": "1-2 sentence concept recap",
   "formulas": ["\\\\tfrac12 m v^2", "..."],
   "body": "FULL step-by-step solution: start from given data, state each formula, substitute values with units, show intermediate results, end with the final answer matching the printed one. Each equation on its own line ($$...$$). Expand the printed solution wherever it skips steps — a student must follow every line.",
   "commonMistakes": "1-2 sentences on the typical trap",
   "verification": "one-line sanity check of the final answer"
 },
 "solutionFigures": []
}`

const PROMPT = (n) => `You are a meticulous transcriber of JEE Main exam papers. You are given ${n} QUESTIONS. For question i, the first image is its question and the immediately following image is its printed solution (images come in pairs: question 1, solution 1, question 2, solution 2, ...).

Transcribe ALL ${n} questions into STRICT JSON (no markdown fences): an ARRAY of ${n} objects, one per question in order. Each object's schema:

${SCHEMA}

Rules:
- "options": the option contents WITHOUT the (1)/(2) markers, EXACTLY 4 items in the ORIGINAL PRINTED ORDER (the answer key refers to that order — never reorder, never skip). Empty array [] if integer/numerical type (then fill "numericalAnswer" with the printed numeric answer).
- "answer": the 1-based printed correct option number from the printed answer ("Ans. [x]"); null if "Bonus".
- questionFigures / solutionFigures: every real diagram in the respective image (circuit, graph, geometry figure, chemical structure, ray diagram). bbox = [left, top, right, bottom] in PERCENT of that image's width/height, tight around the diagram INCLUDING its labels. Empty array if none. Pure math expressions are NOT figures.
- LaTeX: \\\\frac{a}{b}, x^{2}, V_{\\\\text{rms}}, \\\\vec{v}, \\\\sqrt{3}, units as $5\\\\ \\\\text{m/s}$. Chemistry: $\\\\text{CH}_3\\\\text{COOH}$ or \\\\ce{...}.
- Never invent values; if illegible write [?].
- The final answer in "solution.body" must match the printed answer.
- Output ONLY the JSON array.`

function parseJson(txt) {
  let t = txt.trim()
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/)
  if (fence) t = fence[1].trim()
  const firstArr = t.indexOf('[')
  const lastArr = t.lastIndexOf(']')
  const firstObj = t.indexOf('{')
  const lastObj = t.lastIndexOf('}')
  if (firstArr >= 0 && lastArr > firstArr) t = t.slice(firstArr, lastArr + 1)
  else if (firstObj >= 0 && lastObj > firstObj) t = '[' + t.slice(firstObj, lastObj + 1) + ']'
  return JSON.parse(t)
}

const b64 = (p) => `data:image/webp;base64,${readFileSync(p).toString('base64')}`

async function callVlm(zai, images, prompt) {
  await slot()
  const res = await zai.chat.completions.createVision({
    model: MODEL,
    messages: [{
      role: 'user',
      content: [
        { type: 'text', text: prompt },
        ...images.map((p) => ({ type: 'image_url', image_url: { url: b64(p) } })),
      ],
    }],
    thinking: { type: 'disabled' },
  })
  return res.choices?.[0]?.message?.content ?? ''
}

function filesFor(pid, files) {
  const q = [pid + '-q1.webp']
  const s = [pid + '-s1.webp']
  return { q, s }
}

function validObj(o) {
  return o && typeof o.question === 'string' && o.question.length >= 15 &&
    Array.isArray(o.options) && o.options.length >= 2 &&
    o.solution && typeof o.solution.body === 'string' && o.solution.body.length >= 60
}

async function processGroup(zai, group, files) {
  // skip groups with multi-page scans (ambiguous pairing) -> single fallback
  const imgs = []
  const ok = []
  for (const pid of group) {
    const { q, s } = filesFor(pid, files)
    if (q.length !== 1 || s.length !== 1) return null // fallback to singles
    imgs.push(`${SCANS}/${q[0]}`, `${SCANS}/${s[0]}`)
    ok.push(pid)
  }
  const txt = await callVlm(zai, imgs, PROMPT(ok.length))
  const arr = parseJson(txt)
  if (!Array.isArray(arr) || arr.length !== ok.length) throw new Error('wrong array length ' + (Array.isArray(arr) ? arr.length : typeof arr))
  arr.forEach((o, i) => {
    if (!validObj(o)) throw new Error(`item ${i} invalid`)
    writeFileSync(`${OUT}/${ok[i]}.json`, JSON.stringify(o, null, 1))
  })
  return ok.length
}

async function main() {
  // resume: done.txt checkpoint OR an already-written transcription JSON
  // (the parallel agent fleet writes {pid}.json files directly)
  const done = new Set(existsSync(DONE_LOG) ? readFileSync(DONE_LOG, 'utf8').split('\n').filter(Boolean) : [])
  // optional --pids file: restrict to this list (e.g. a VLM-recovery list);
  // without it, every scan pid lacking an output file is (re)transcribed
  let allow = null
  if (A.includes('--pids')) {
    allow = new Set(readFileSync(A[A.indexOf('--pids') + 1], 'utf8').split('\n').filter(Boolean))
  }
  const files = readdirSync(SCANS)
  const pids = [...new Set(files.map((f) => f.slice(0, 17)))]
    .filter((p) => !done.has(p) && !existsSync(`${OUT}/${p}.json`))
    .filter((p) => allow === null || allow.has(p))
  // stable order: by scan mtime so re-runs process deterministically
  pids.sort((a, b) => statSync(`${SCANS}/${a}-q1.webp`).mtimeMs - statSync(`${SCANS}/${b}-q1.webp`).mtimeMs)
  const groups = []
  for (let i = 0; i < pids.length; i += GROUP) groups.push(pids.slice(i, i + GROUP))
  console.log(`[tbatch] ${SUBJECT} ${YEAR}: pending ${pids.length} in ${groups.length} groups (x${GROUP})`)
  const deadline = Date.now() + SECONDS * 1000
  const zai = await ZAI.create()
  let gi = 0, ok = 0, fail = 0, singles = 0
  async function lane(id) {
    for (;;) {
      if (Date.now() >= deadline) return
      const my = gi++
      if (my >= groups.length) return
      const group = groups[my]
      try {
        const n = await processGroup(zai, group, files)
        if (n) {
          ok += n
          for (const pid of group) appendFileSync(DONE_LOG, pid + '\n')
          console.log(`[tbatch w${id}] ${ok}/${pids.length} (group of ${n} ok)`)
        } else {
          singles += group.length
          appendFileSync(FAIL_LOG, group.join(',') + '\tsingle-fallback\n')
          console.log(`[tbatch w${id}] group needs single fallback: ${group.join(',')}`)
        }
      } catch (e) {
        const msg = String(e?.message ?? e)
        if (/429|Too many|rate/i.test(msg)) {
          const wait = 75_000 + Math.random() * 30_000
          globalCooldownUntil = Math.max(globalCooldownUntil, Date.now() + wait)
          console.log(`[tbatch] 429 — global cooldown ${(wait / 1000).toFixed(0)}s`)
          await new Promise((r) => setTimeout(r, wait))
          gi = my // retry this group
          continue
        }
        fail++
        appendFileSync(FAIL_LOG, group.join(',') + `\t${msg.slice(0, 160)}\n`)
        console.log(`[tbatch w${id}] group failed: ${msg.slice(0, 90)}`)
      }
    }
  }
  await Promise.all(Array.from({ length: 2 }, (_, k) => lane(k)))
  console.log(`[tbatch] slice done: ok=${ok} fail=${fail} singlesNeeded=${singles} (checkpoint: ${done.size + ok})`)
}

main().catch((e) => { console.error('[tbatch] FATAL', e?.message ?? e); process.exit(1) })
