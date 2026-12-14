// JEE NEXUS — batch audit runner: verifies AI-cleaned images against their
// pristine originals (detector + VLM fidelity). Reads paths from a queue file
// (one per line), appends PASS/FAIL to audit.txt, writes failures to
// audit_failed.txt (which feed the svg remake queue).
//
// Usage: bun scripts/svg_remake/audit_batch.mjs --queue FILE [--start N] [--end N]
import { readFileSync, existsSync, appendFileSync } from 'fs'
import { execFileSync } from 'child_process'

const BASE = '/home/z/my-project'
const args = process.argv.slice(2)
let queueFile = '', start = 0, end = Infinity
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--queue') queueFile = args[i + 1]
  if (args[i] === '--start') start = Number(args[i + 1])
  if (args[i] === '--end') end = Number(args[i + 1])
}
if (!queueFile) { console.error('need --queue'); process.exit(2) }

const lines = readFileSync(queueFile, 'utf-8').split('\n').map(s => s.trim()).filter(Boolean)
// done.txt format: <rel>\troundN\tcls — audit needs the rel column
const items = lines.map(l => l.split('\t')[0]).slice(start, end)
// resume support: skip rels already audited (PASS or FAIL verdict recorded)
let already = new Set()
try {
  already = new Set(readFileSync(`${BASE}/scripts/svg_remake/audit.txt`, 'utf-8').split('\n').map(l => l.split('\t')[0].trim()).filter(Boolean))
} catch { }
const pending = items.filter(r => !already.has(r))
console.log(`[audit] ${pending.length} pending of ${items.length} (skipped ${items.length - pending.length} already audited)`)

for (const rel of pending) {
  if (!existsSync(`${BASE}/public/${rel}`)) { console.log(`[audit] skip missing ${rel}`); continue }
  try {
    const out = execFileSync('bun', ['scripts/svg_remake/pipeline.mjs', 'audit', rel], { encoding: 'utf8', cwd: BASE, timeout: 300000 })
    const last = out.trim().split('\n').pop() ?? ''
    let status = 'unknown'
    try { status = JSON.parse(last).status } catch { }
    console.log(`[audit] ${status.toUpperCase()} ${rel}`)
    if (status === 'fail') appendFileSync(`${BASE}/scripts/svg_remake/audit_failed.txt`, `${rel}\n`)
  } catch (e) {
    console.log(`[audit] ERROR ${rel}: ${String(e?.message ?? e).slice(0, 120)}`)
    appendFileSync(`${BASE}/scripts/svg_remake/audit_failed.txt`, `${rel}\n`)
  }
}
console.log('[audit] batch complete')
