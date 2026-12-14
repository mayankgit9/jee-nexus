// probe_vlm.mjs — time a single VLM call end to end
import ZAI from 'z-ai-web-dev-sdk'
import { readFileSync } from 'fs'

function b64uri(path) {
  return `data:image/png;base64,${readFileSync(path).toString('base64')}`
}

const t0 = Date.now()
const zai = await ZAI.create()
console.log('ZAI.create:', Date.now() - t0, 'ms')

const files = ['PYQ19-0109-E-C-10-q1.png', 'PYQ19-0109-E-C-10-q2.png']
  .map((f) => `/home/z/my-project/work/salvage/scans/${f}`)
  .filter((f) => { try { readFileSync(f); return true } catch { return false } })
console.log('images loaded:', Date.now() - t0, 'ms')

const t1 = Date.now()
const res = await zai.chat.completions.createVision({
  model: 'glm-4.6v',
  messages: [{
    role: 'user',
    content: [
      { type: 'text', text: 'Transcribe the question in image 1. Reply with one short paragraph only.' },
      ...files.map((p) => ({ type: 'image_url', image_url: { url: b64uri(p) } })),
    ],
  }],
  thinking: { type: 'disabled' },
})
console.log('vision call:', Date.now() - t1, 'ms')
console.log('output length:', (res.choices?.[0]?.message?.content ?? '').length)
