// Purge ExamSIDE/MathonGo brand names from user-visible DB fields (idempotent)
import { readFileSync } from 'node:fs'
import pg from 'pg'

let url = readFileSync('.secrets', 'utf8').match(/DATABASE_URL=(\S+)/)?.[1] ?? ''
url = url.replace(/sslmode=[^&]*/g, 'sslmode=no-verify')
if (!/sslmode=/.test(url)) url += (url.includes('?') ? '&' : '?') + 'sslmode=no-verify'
const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } })
await client.connect()

// 1) solutions.source_references: "ExamSIDE explanation for JEE Main ..." -> "Official JEE Main ..."
const r1 = await client.query(`
  UPDATE solutions
  SET source_references = (
    regexp_replace(
      regexp_replace(source_references::text, 'ExamSIDE explanation for', 'Official', 'g'),
      'ExamSIDE', 'official paper', 'g'
    )
  )::jsonb
  WHERE source_references::text ILIKE '%examside%' OR source_references::text ILIKE '%mathongo%' OR source_references::text ILIKE '%mathango%'
`)
console.log('solutions.source_references updated:', r1.rowCount)

// 2) question_images.attribution: strip "via ExamSIDE" tail
const r2 = await client.query(`
  UPDATE question_images
  SET attribution = trim(regexp_replace(attribution, ',?\\s*(via\\s+)?(ExamSIDE|MathonGo|Mathango|ExamGOAL)\\s*.?$', '', 'g'))
  WHERE attribution ILIKE '%examside%' OR attribution ILIKE '%mathongo%' OR attribution ILIKE '%mathango%' OR attribution ILIKE '%examgoal%'
`)
console.log('question_images.attribution updated:', r2.rowCount)

// verify: zero remaining hits anywhere visible
const checks = [
  ["solutions", "source_references::text"],
  ["solutions", "body"],
  ["question_images", "attribution"],
  ["question_images", "caption"],
  ["question_images", "alt_text"],
  ["questions", "text"],
  ["questions", "source_exam"],
  ["question_options", "text"],
]
let remaining = 0
for (const [t, f] of checks) {
  const r = await client.query(`SELECT COUNT(*)::int AS n FROM "${t}" WHERE ${f} ILIKE '%examside%' OR ${f} ILIKE '%mathongo%' OR ${f} ILIKE '%mathango%' OR ${f} ILIKE '%examgoal%'`)
  remaining += r.rows[0].n
  console.log(`${t}.${f} remaining brand hits:`, r.rows[0].n)
}
console.log(remaining === 0 ? 'PURGE COMPLETE — DB CLEAN' : `WARNING: ${remaining} rows still mention brands`)
await client.end()
