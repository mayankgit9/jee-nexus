import ZAI from 'z-ai-web-dev-sdk'
import { readFileSync, writeFileSync } from 'fs'
const B = '/home/z/my-project/work/repair/fleet2'
const zai = await ZAI.create()

function keyLine(kind, key) {
  if (kind === 'mcq') return `The printed official answer key for this question is: option (${key}).`
  return `The printed official answer key for this question is the numerical value: ${key}.`
}

const PROMPT = (kind, key) => `You are a meticulous JEE Main exam transcriber and teacher. Image 1 = the printed question (stem + options). Image 2 (when present) = the printed solution.

${keyLine(kind, key)}

Transcribe into STRICT JSON (no markdown fences, no commentary):
{
 "question": "clean question text, math in $...$ / $$...$$, no leading question number. Keep every value, condition and unit exactly.",
 "options": ["option content only, no (1)/(2) markers", "..."],
 "answerMatchesPrintedKey": true/false,
 "solutionPrintedExists": true/false,
 "solution": {
   "keyConcept": "1-2 sentence concept recap",
   "formulas": ["$...$", "..."],
   "body": "FULL step-by-step solution a student can follow line by line. State each formula, substitute values with units, show intermediate results, and conclude with the final answer — which MUST equal the printed official key stated above. Equations on their own lines in $$...$$. If the printed solution skips steps, expand them.",
   "commonMistakes": "1-2 sentences on the typical trap",
   "verification": "one-line sanity check of the final answer"
 }
}
Rules: "options": 4 items for MCQ; [] for numerical. If your independent reasoning differs from the printed key, set "answerMatchesPrintedKey": false and still write the body consistent with the printed key. Never invent values; write [?] if illegible. Output ONLY the JSON object.`

function parseJson(txt) {
  let t = txt.trim()
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/)
  if (fence) t = fence[1].trim()
  const first = t.indexOf('{'), last = t.lastIndexOf('}')
  if (first >= 0 && last > first) t = t.slice(first, last + 1)
  try { return JSON.parse(t) } catch { return JSON.parse(t.replace(/\\(?!["\\\/bfnrtu])/g, '\\\\')) }
}

const JOBS = [
  { pid: 'PYQ21-0722-E-C-20', kind: 'mcq', key: 1, files: [`${B}/PYQ21-0722-E-C-20-q50c.png`, `${B}/PYQ21-0722-E-C-20-s50.png`] },
  { pid: 'PYQ25-0407-E-P-23', kind: 'numerical', key: 15, files: [`${B}/PYQ25-0407-E-P-23-q1.png`, `${B}/PYQ25-0407-E-P-23-s1.png`] },
  { pid: 'PYQ25-0407-M-C-25', kind: 'numerical', key: 65, files: [`${B}/PYQ25-0407-M-C-25-q1.png`, `${B}/PYQ25-0407-M-C-25-s1.png`, `${B}/PYQ25-0407-M-C-25-s2.png`] },
]

for (const job of JOBS) {
  let done = false
  for (let a = 0; a < 5 && !done; a++) {
    try {
      const res = await zai.chat.completions.createVision({
        model: 'glm-4.6v',
        messages: [{ role: 'user', content: [
          { type: 'text', text: PROMPT(job.kind, job.key) + (a ? '\n\nPrevious reply was invalid JSON. STRICT JSON only.' : '') },
          ...job.files.map((p) => ({ type: 'image_url', image_url: { url: `data:image/png;base64,${readFileSync(p).toString('base64')}` } })),
        ] }],
        thinking: { type: 'disabled' },
      })
      const obj = parseJson(res.choices?.[0]?.message?.content ?? '')
      if (!obj.question || obj.question.length < 15) throw new Error('question short')
      if (!obj.solution?.body || obj.solution.body.length < 60) throw new Error('body short')
      writeFileSync(`${B}/${job.pid}.json`, JSON.stringify(obj, null, 1))
      console.log(`OK ${job.pid}: q=${obj.question.length}ch opts=${obj.options?.length ?? 0} keyMatch=${obj.answerMatchesPrintedKey}`)
      done = true
    } catch (e) {
      console.log(`retry ${job.pid} (a=${a}): ${String(e.message).slice(0, 70)}`)
      await new Promise((r) => setTimeout(r, 20000))
    }
  }
  await new Promise((r) => setTimeout(r, 12000))
}
