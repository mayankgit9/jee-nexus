// Scan production DB for ExamSIDE / MathonGo brand names in user-visible fields
import { readFileSync } from 'node:fs'
import pg from 'pg'

const brands = ['examside', 'mathongo', 'mathango', 'examgoal']
// prefer the dev-role URL stashed in .secrets over the retired SQLite .env one
let url = ''
try {
  url = readFileSync('.secrets', 'utf8').match(/DATABASE_URL=(\S+)/)?.[1] ?? ''
} catch { /* ignore */ }
url = url || process.env.DATABASE_URL
// sandbox + Supabase pooler: the pooler presents a self-signed chain; force no-verify
url = url.replace(/sslmode=[^&]*/g, 'sslmode=no-verify')
if (!/sslmode=/.test(url)) url += (url.includes('?') ? '&' : '?') + 'sslmode=no-verify'

const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } })
await client.connect()

const tables = [
  { name: 'questions', fields: ['text', 'source_exam', 'source_shift'] },
  { name: 'question_options', fields: ['text'] },
  { name: 'solutions', fields: ['key_concept', 'body', 'common_mistakes', 'alternative_method', 'verification', 'source_references'] },
  { name: 'question_images', fields: ['alt_text', 'caption', 'attribution'] },
]

for (const t of tables) {
  for (const f of t.fields) {
    const conditions = brands.map((b) => `"${f}"::text ILIKE ${'\'%' + b + '%\''}`).join(' OR ')
    const sql = `SELECT COUNT(*)::int AS n FROM "${t.name}" WHERE ${conditions}`
    const r = await client.query(sql)
    if (r.rows[0].n > 0) {
      console.log(`HIT ${t.name}.${f}: ${r.rows[0].n} rows`)
      const sample = await client.query(`SELECT id, LEFT("${f}"::text, 160) AS s FROM "${t.name}" WHERE ${conditions} LIMIT 3`)
      for (const row of sample.rows) console.log(`   [${row.id}] ${row.s}`)
    } else {
      console.log(`ok  ${t.name}.${f}`)
    }
  }
}
await client.end()
console.log('SCAN DONE')
