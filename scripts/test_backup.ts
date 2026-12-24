// Self-test for backup crypto/validation helpers (no DB, no KV, no network).
// Run: bun scripts/test_backup.ts
import {
  BACKUP_TABLES,
  assertBackupKey,
  bearerMatches,
  decryptPayload,
  encryptPayload,
  parseBackupKey,
} from '../src/lib/backup'

let failures = 0
function check(name: string, cond: boolean) {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}`)
  if (!cond) failures++
}
async function checkThrows(name: string, fn: () => unknown | Promise<unknown>) {
  try {
    await fn()
    check(name, false)
  } catch {
    check(name, true)
  }
}

const keyB64 = Buffer.from(new Uint8Array(32).fill(7)).toString('base64')
const keyHex = 'ab'.repeat(32)
check('parse base64 32-byte key', parseBackupKey(keyB64).length === 32)
check('parse hex 32-byte key', parseBackupKey(keyHex).length === 32)
await checkThrows('missing key fails closed', () => parseBackupKey(undefined))
await checkThrows('short key rejected', () => parseBackupKey(Buffer.from('short').toString('base64')))

const plaintext = new TextEncoder().encode(JSON.stringify({ hello: 'world', rows: [1, 2, 3] }))
const aad = 'jee-backup:v1:2026-12-25T01-00-00Z'
const enc = await encryptPayload(plaintext, keyB64, aad)
check('ciphertext is not plaintext', !enc.ciphertextB64.includes('hello'))
const dec = await decryptPayload(enc.ciphertextB64, enc.ivB64, enc.gzipped, keyB64, aad)
check('round-trip decrypts', new TextDecoder().decode(dec) === new TextDecoder().decode(plaintext))
await checkThrows('wrong key rejected', () =>
  decryptPayload(enc.ciphertextB64, enc.ivB64, enc.gzipped, keyHex, aad)
)
await checkThrows('wrong AAD (swapped backup) rejected', () =>
  decryptPayload(enc.ciphertextB64, enc.ivB64, enc.gzipped, keyB64, 'jee-backup:v1:other')
)
const tampered = (enc.ciphertextB64[0] === 'A' ? 'B' : 'A') + enc.ciphertextB64.slice(1)
await checkThrows('tampered ciphertext rejected', () =>
  decryptPayload(tampered, enc.ivB64, enc.gzipped, keyB64, aad)
)

check('bearer match', await bearerMatches('Bearer s3cret', 's3cret'))
check('bearer mismatch', !(await bearerMatches('Bearer wrong', 's3cret')))
check('bearer unset secret never matches', !(await bearerMatches('Bearer s3cret', undefined)))
check('bearer missing header', !(await bearerMatches(null, 's3cret')))

assertBackupKey(aad)
check('valid backup key accepted', true)
await checkThrows('manifest key rejected as backup key', () => assertBackupKey(`${aad}:manifest`))
await checkThrows('foreign KV key rejected', () => assertBackupKey('some-cache-key'))

const keys = BACKUP_TABLES.map((t) => t.key)
check('users/attempts/bookmarks/progress included',
  ['users', 'attempts', 'examAttempts', 'bookmarks', 'chapterProgress', 'formulaProgress'].every((k) => keys.includes(k)))
check('question bank excluded',
  !keys.some((k) => ['questions', 'questionOptions', 'solutions', 'questionImages'].includes(k)))
check('sessions/tokens excluded', !keys.includes('sessions') && !keys.includes('passwordResets'))
check('users exported before attempts (FK order)', keys.indexOf('users') < keys.indexOf('attempts'))

if (failures) {
  console.error(`${failures} failure(s)`)
  process.exit(1)
}
console.log('All backup self-tests passed')
