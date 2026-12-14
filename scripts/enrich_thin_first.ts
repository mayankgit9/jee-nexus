// JEE NEXUS — targeted thin-solution enrichment (short bodies first)
// Prioritises solutions whose body is genuinely short (<400 chars) so the
// 7k+ already-detailed ones are never re-generated. Run: bun scripts/enrich_thin_first.ts [limit]
import { readFileSync, writeFileSync, existsSync } from 'fs'
import { PrismaClient } from '@prisma/client'
import { enrichSolution } from '../src/lib/enrich'

const prisma = new PrismaClient()
const LIMIT = Number(process.argv[2] ?? 300)
const CHECKPOINT_FILE = 'scripts/enrich_thin_checkpoint.json'

function loadCheckpoint(): { done: string[]; failed: { id: string; error: string }[] } {
  if (!existsSync(CHECKPOINT_FILE)) return { done: [], failed: [] }
  try {
    return JSON.parse(readFileSync(CHECKPOINT_FILE, 'utf-8'))
  } catch {
    return { done: [], failed: [] }
  }
}

async function main() {
  const cp = loadCheckpoint()
  console.log(`[enrich-thin] checkpoint: ${cp.done.length} done, ${cp.failed.length} failed`)
  const rows = await prisma.$queryRawUnsafe<{ id: string; len: number; year: number | null }[]>(
    `SELECT s.question_id AS id, length(s.body) AS len, q.source_year AS year
     FROM solutions s JOIN questions q ON q.id = s.question_id
     WHERE q.verification_status <> 'rejected'
     ORDER BY length(s.body) ASC, q.source_year DESC NULLS LAST
     LIMIT 6000`
  )
  const targets = rows.filter((r) => !cp.done.includes(r.id)).slice(0, LIMIT)
  console.log(`[enrich-thin] ${rows.length} candidates, processing up to ${targets.length} (shortest bodies first)`)
  let ok = 0
  let fail = 0
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i]
    const t0 = Date.now()
    try {
      // skipWeb: LLM-only enrichment — standard JEE PYQs are expert-grade
      // without live search, and the search endpoint shares a rate pool
      const res = await enrichSolution(t.id, { skipWeb: true })
      if (res.ok) {
        ok++
        cp.done.push(t.id)
      } else {
        fail++
        cp.failed.push({ id: t.id, error: res.error ?? 'unknown' })
        if (cp.failed.length > 500) cp.failed = cp.failed.slice(-300)
      }
      process.stdout.write(
        `[enrich-thin] ${i + 1}/${targets.length} ok=${ok} fail=${fail} ${((Date.now() - t0) / 1000).toFixed(1)}s src=${res.source} ${res.error ?? ''}\n`
      )
    } catch (e) {
      fail++
      cp.failed.push({ id: t.id, error: String((e as Error)?.message ?? e).slice(0, 200) })
    }
    if ((i + 1) % 5 === 0) {
      writeFileSync(CHECKPOINT_FILE, JSON.stringify(cp))
    }
    await new Promise((r) => setTimeout(r, 400))
  }
  writeFileSync(CHECKPOINT_FILE, JSON.stringify(cp))
  console.log(`[enrich-thin] batch complete: ok=${ok} fail=${fail}`)
  await prisma.$disconnect()
}

main()
