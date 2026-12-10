import ZAI from 'z-ai-web-dev-sdk'
import { readFileSync } from 'fs'

const zai = await ZAI.create()

// pages rendered by the inline python below are passed as args
const args = process.argv.slice(2) // [pngPath, year, pageIdx, ...]
for (let i = 0; i < args.length; i += 3) {
  const png = args[i], year = args[i + 1], pg = args[i + 2]
  for (let a = 0; a < 5; a++) {
    try {
      const res = await zai.chat.completions.createVision({
        model: 'glm-4.6v',
        messages: [{ role: 'user', content: [
          { type: 'text', text: 'This is a full page from a JEE Main paper-with-solutions PDF. List EVERY question block visible on the page in order. For each: the printed question number, the first 10 words of its text, and its printed official answer line if visible (e.g. "Ans. [2]", "Official Ans. by NTA (4)", "Correct Answer: 3"). Output one line per question, format: <Qnum> | <start of text> | <answer line or ->' },
          { type: 'image_url', image_url: { url: `data:image/png;base64,${readFileSync(png).toString('base64')}` } },
        ] }],
        thinking: { type: 'disabled' },
      })
      console.log(`===== ${year} page ${pg} =====`)
      console.log(res.choices?.[0]?.message?.content ?? '')
      break
    } catch (e) {
      console.log(`retry ${a} ${png}: ${String(e.message).slice(0, 60)}`)
      await new Promise((r) => setTimeout(r, 25000))
    }
  }
  await new Promise((r) => setTimeout(r, 10000))
}
