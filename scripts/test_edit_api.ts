// Test the z-ai-web-dev-sdk image EDIT API on a watermarked exam figure.
// Verifies the correct request shape (image: data-url) before mass processing.
import { readFileSync, writeFileSync } from 'fs'
import ZAI from 'z-ai-web-dev-sdk'

const IN = process.argv[2] ?? '/tmp/wm_test_in.png'
const OUT = '/tmp/wm_test_out.png'

const PROMPT = `This exam figure still contains watermark text stamps. Erase ALL watermark text and logos completely, filling with plain white. Keep every genuine geometric element exactly as-is: all lines, curves, circles, arrows, axis marks, points, atom letters and small numeric labels must remain unchanged in position, size and shape. Output the same figure, watermark-free.`

async function main() {
  const zai = await ZAI.create()
  const buf = readFileSync(IN)
  console.log('input bytes:', buf.length)
  const t0 = Date.now()
  const response = await zai.images.generations.edit({
    prompt: PROMPT,
    images: [{ url: `data:image/png;base64,${buf.toString('base64')}` }],
    size: '1152x864',
  } as never)
  const b64 = response?.data?.[0]?.base64
  if (!b64) throw new Error('no image in response: ' + JSON.stringify(response).slice(0, 300))
  writeFileSync(OUT, Buffer.from(b64, 'base64'))
  console.log(`ok in ${((Date.now() - t0) / 1000).toFixed(1)}s -> ${OUT} (${Buffer.from(b64, 'base64').length} bytes)`)
}
main().catch((e) => { console.error('FAIL', e?.message ?? e); process.exit(1) })
