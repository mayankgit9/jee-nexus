// Pure-logic security tests (no DB): CSRF origin rules, IST day bounds
// for the one-counted-attempt rule, token hashing, mention candidates.
// Run: bun run scripts/test_security.ts
import assert from 'node:assert'
import { isCrossSiteMutation } from '../src/lib/csrf'
import { istDayBounds } from '../src/lib/attempts'
import { hashToken } from '../src/lib/auth'
import { mentionNameCandidates, parseMentions } from '../src/lib/chat'

let passed = 0
function check(name: string, fn: () => void) {
  fn()
  passed++
  console.log(`ok - ${name}`)
}

// ---- CSRF ----
const base = {
  method: 'POST',
  origin: null,
  referer: null,
  secFetchSite: null,
  host: 'jee-nexus-app.jee-nexus.workers.dev',
}
check('csrf: safe methods always pass', () => {
  assert.equal(isCrossSiteMutation({ ...base, method: 'GET', origin: 'https://evil.example' }), false)
})
check('csrf: same-origin POST passes', () => {
  assert.equal(
    isCrossSiteMutation({ ...base, origin: 'https://jee-nexus-app.jee-nexus.workers.dev' }),
    false
  )
})
check('csrf: cross-site Origin blocked', () => {
  assert.equal(isCrossSiteMutation({ ...base, origin: 'https://evil.example' }), true)
})
check('csrf: sibling subdomain Origin blocked', () => {
  assert.equal(
    isCrossSiteMutation({ ...base, origin: 'https://other.jee-nexus.workers.dev', secFetchSite: 'same-site' }),
    true
  )
})
check('csrf: Origin null (sandboxed) blocked', () => {
  assert.equal(isCrossSiteMutation({ ...base, origin: 'null' }), true)
})
check('csrf: Sec-Fetch-Site cross-site blocked even without Origin', () => {
  assert.equal(isCrossSiteMutation({ ...base, secFetchSite: 'cross-site' }), true)
})
check('csrf: no origin headers (cron/bearer) passes', () => {
  assert.equal(isCrossSiteMutation({ ...base }), false)
})
check('csrf: cross-site Referer fallback blocked', () => {
  assert.equal(isCrossSiteMutation({ ...base, referer: 'https://evil.example/page' }), true)
})
check('csrf: DELETE cross-site blocked, PATCH same-origin passes', () => {
  assert.equal(isCrossSiteMutation({ ...base, method: 'DELETE', origin: 'https://evil.example' }), true)
  assert.equal(
    isCrossSiteMutation({ ...base, method: 'PATCH', origin: 'https://jee-nexus-app.jee-nexus.workers.dev' }),
    false
  )
})

// ---- IST day bounds (XP one-counted-attempt-per-day) ----
check('ist bounds: midday IST', () => {
  const { start, end } = istDayBounds(new Date('2026-12-27T06:30:00Z')) // 12:00 IST
  assert.equal(start.toISOString(), '2026-12-26T18:30:00.000Z')
  assert.equal(end.toISOString(), '2026-12-27T18:30:00.000Z')
})
check('ist bounds: just after IST midnight belongs to the new day', () => {
  const { start } = istDayBounds(new Date('2026-12-27T18:31:00Z')) // 00:01 IST next day
  assert.equal(start.toISOString(), '2026-12-27T18:30:00.000Z')
})
check('ist bounds: just before IST midnight stays in the old day', () => {
  const { start, end } = istDayBounds(new Date('2026-12-27T18:29:00Z')) // 23:59 IST
  assert.equal(start.toISOString(), '2026-12-26T18:30:00.000Z')
  assert.equal(end.toISOString(), '2026-12-27T18:30:00.000Z')
})

// ---- token hashing ----
check('hashToken: deterministic sha256 hex, not the token', () => {
  const h = hashToken('abc123')
  assert.match(h, /^[0-9a-f]{64}$/)
  assert.equal(h, hashToken('abc123'))
  assert.notEqual(h, hashToken('abc124'))
  assert.ok(!h.includes('abc123'))
})

// ---- mention candidates ----
check('mentions: no @ means no candidates (no roster query)', () => {
  assert.deepEqual(mentionNameCandidates('hello everyone, doubt in rotation'), [])
})
check('mentions: multi-word name prefixes are candidates', () => {
  const c = mentionNameCandidates('@Mayank Kumar check this')
  assert.ok(c.includes('mayank'))
  assert.ok(c.includes('mayank kumar'))
})
check('mentions: trailing punctuation stripped variant included', () => {
  const c = mentionNameCandidates('thanks @Priya, great solution')
  assert.ok(c.includes('priya'))
})
check('mentions: candidate lookup + parseMentions still exact', () => {
  const rows = [
    { id: 'u1', name: 'Mayank Kumar' },
    { id: 'u2', name: 'Mayank' },
    { id: 'u3', name: 'Priya' },
  ]
  const candidates = mentionNameCandidates('@Mayank Kumar hi')
  const matched = rows.filter((r) => candidates.includes(r.name.toLowerCase()))
  assert.deepEqual(parseMentions('@Mayank Kumar hi', matched, 'me'), ['u1'])
})

console.log(`\n${passed} security checks passed`)
