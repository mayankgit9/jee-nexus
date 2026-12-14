import ZAI from 'z-ai-web-dev-sdk'
import { readFileSync } from 'fs'
const B = '/home/z/my-project/work/repair/fleet2'
const zai = await ZAI.create()
for (const pid of ['PYQ25-0407-M-P-15', 'PYQ21-0722-E-C-20']) {
  for (let a = 0; a < 4; a++) {
    try {
      const res = await zai.chat.completions.createVision({
        model: 'glm-4.6v',
        messages: [{ role: 'user', content: [
          { type: 'text', text: 'This is a full exam question block, bottom part may contain a printed official answer line like "Ans. [2]" or "Official Ans. by NTA (3)". Transcribe EXACTLY: (1) the printed question number at the very top of the block (the standalone number above the question text), (2) the full printed answer line at the bottom, (3) the first 15 words of the question text. Format: QNUM: <n>\\nANS: <exact line>\\nSTART: <text>' },
          { type: 'image_url', image_url: { url: `data:image/png;base64,${readFileSync(`${B}/${pid}-block.png`).toString('base64')}` } },
        ] }],
        thinking: { type: 'disabled' },
      })
      console.log(pid, '=>', (res.choices?.[0]?.message?.content ?? '').replace(/\n/g, ' | '))
      break
    } catch (e) {
      console.log(`retry ${a}: ${String(e.message).slice(0, 60)}`)
      await new Promise((r) => setTimeout(r, 25000))
    }
  }
  await new Promise((r) => setTimeout(r, 12000))
}
