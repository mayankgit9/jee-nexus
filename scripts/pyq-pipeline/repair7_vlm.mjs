// repair7_vlm.mjs — transcribe the 7 live-broken questions via VLM.
// Same contract as salvage_vlm.mjs but reads work/repair/fleet2/manifest7.json
// and writes work/repair/fleet2/<pid>.json
import ZAI from 'z-ai-web-dev-sdk'
import { readFileSync, writeFileSync } from 'fs'

const BASE = '/home/z/my-project/work/repair/fleet2'
const manifest = JSON.parse(readFileSync(`${BASE}/manifest7.json`, 'utf-8'))

function keyLine(m) {
  if (m.printedKind === 'mcq') return `The printed official answer key for this question is: option (${m.liveKey}).`
  if (m.printedKind === 'multi') return `The printed official answer key for this question is: options (${m.liveKey.join('), (')}).`
  return `The printed official answer key for this question is the numerical value: ${m.liveKey}.`
}

const PROMPT = (m) => `You are a meticulous JEE Main exam transcriber and teacher. Image 1 = the printed question (stem, options, and the printed answer line). Image 2 (when present) = the printed solution from the official paper.

${keyLine(m)}

Transcribe into STRICT JSON (no markdown fences, no commentary):

{
 "question": "clean question text, math in $...$ / $$...$$, no leading question number. Transcribe tables as markdown tables. Keep every value, condition and unit exactly.",
 "options": ["option content only, no (1)/(2) markers", "..."],
 "answerMatchesPrintedKey": true/false,
 "solutionPrintedExists": true/false,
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
  try { return JSON.parse(t) } catch {
    return JSON.parse(t.replace(/\\(?!["\\\/bfnrtu])/g, '\\\\'))
  }
}

const zai = await ZAI.create()
for (const [pid, m] of Object.entries(manifest)) {
  const files = m.files
  const qFiles = files.filter((f) => /-q\d+\.png$/.test(f)).map((f) => `${BASE}/${f}`)
  const sFiles = files.filter((f) => /-s\d+\.png$/.test(f)).map((f) => `${BASE}/${f}`)
  const images = [...qFiles, ...sFiles].slice(0, 4)
  let done = false
  for (let attempt = 0; attempt < 3 && !done; attempt++) {
    try {
      const res = await zai.chat.completions.createVision({
        model: 'glm-4.6v',
        messages: [{ role: 'user', content: [
          { type: 'text', text: PROMPT(m) + (attempt ? '\n\nPrevious reply was invalid JSON. STRICT JSON only.' : '') },
          ...images.map((p) => ({ type: 'image_url', image_url: { url: `data:image/png;base64,${readFileSync(p).toString('base64')}` } })),
        ] }],
        thinking: { type: 'disabled' },
      })
      const obj = parseJson(res.choices?.[0]?.message?.content ?? '')
      if (!obj.question || obj.question.length < 15) throw new Error('question short')
      if (!obj.solution?.body || obj.solution.body.length < 60) throw new Error('body short')
      writeFileSync(`${BASE}/${pid}.json`, JSON.stringify(obj, null, 1))
      console.log(`OK ${pid}: q=${obj.question.length}ch opts=${obj.options?.length ?? 0} keyMatches=${obj.answerMatchesPrintedKey}`)
      done = true
    } catch (e) {
      console.log(`retry ${pid}: ${String(e.message).slice(0, 100)}`)
      await new Promise((r) => setTimeout(r, 12000))
    }
  }
  if (!done) console.log(`FAILED ${pid}`)
  await new Promise((r) => setTimeout(r, 9000))
}
