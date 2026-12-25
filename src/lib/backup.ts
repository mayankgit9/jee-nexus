// JEE NEXUS — daily user-data backup / restore (Task A, 2026-12-24).
//
// WHAT IS BACKED UP: user-generated state only — accounts (incl. password
// hashes), practice/exam attempts, bookmarks, mistakes, revision, progress,
// saved test configs, reports, chat, weekly winners, peer group — plus the small
// reference rows those FKs point at (subjects/chapters/formula cards/exam
// patterns/exams/exam-question id mappings) so a restore into an empty DB
// satisfies foreign keys. The 13,950-question bank (questions/options/
// images/solutions/hints) is NOT included: it lives in the repo/seed.
// Sessions, password-reset tokens, rate-limit counters and chat-typing rows
// are deliberately excluded (ephemeral; a restore forces re-login, which is
// the safe behaviour after an incident).
//
// WHERE: Cloudflare KV. Binding BACKUP_KV if present, else the existing
// NEXT_INC_CACHE_KV namespace under the isolated `jee-backup:v1:` prefix
// (R2 is not enabled on this account — see open-next.config.ts). A dedicated
// BACKUP_KV namespace is recommended; see docs/BACKUP.md.
//
// ENCRYPTION: mandatory, fail-closed. Payload is gzipped then AES-256-GCM
// encrypted with the BACKUP_ENCRYPTION_KEY worker secret (base64 or hex,
// 32 bytes). Without the secret, backup creation and restore both refuse —
// password hashes / emails must never land in KV in plaintext. The manifest
// stored beside the ciphertext contains only counts/sizes/hashes, no PII.
// Ciphertext is base64-chunked (8 MiB parts) under the KV 25 MiB value cap.
//
// RETENTION: newest 14 backups + first backup of each month for 90 days;
// older parts+manifests are deleted after each successful backup.
//
// RESTORE: merge-only, never deletes. mode "merge" (default) inserts
// missing rows (createMany skipDuplicates — idempotent, safe to re-run);
// mode "overwrite" additionally upserts existing PKs back to backed-up
// values. dryRun validates/decrypts and reports per-table would-insert
// counts + missing FK references without writing anything.
import { dbClient } from '@/lib/db'
import { HttpError } from '@/lib/auth'

export const BACKUP_PREFIX = 'jee-backup:v1:'
export const RETENTION_KEEP_NEWEST = 14
export const RETENTION_MONTHLY_DAYS = 90
const PART_CHARS = 8 * 1024 * 1024 // base64 chars per KV value (< 25 MiB cap)
const PAGE = 1000

type Row = Record<string, unknown>

interface TableSpec {
  /** key in the backup payload */
  key: string
  /** Prisma delegate name on the client (existing tables) */
  delegate?: string
  /**
   * Raw-SQL table (migration 0021 peer group): the generated worker client
   * has no delegates for these tables and cannot be regenerated offline
   * (lib/peerRooms.ts precedent), so export/restore go through
   * $queryRawUnsafe/$executeRawUnsafe. `columns` maps backup-payload field
   * names (identical to what a delegate export would produce) to DB column
   * names, in payload order.
   */
  raw?: { table: string; columns: [field: string, column: string][] }
  /** PK fields (Prisma field names), in order */
  pk: string[]
  /** compound-unique input name for upsert where-clause, if composite PK */
  compound?: string
}

/** FK-safe order: parents before children. */
export const BACKUP_TABLES: TableSpec[] = [
  { key: 'subjects', delegate: 'subject', pk: ['id'] },
  { key: 'chapters', delegate: 'chapter', pk: ['id'] },
  { key: 'formulaCards', delegate: 'formulaCard', pk: ['id'] },
  { key: 'examPatterns', delegate: 'examPattern', pk: ['id'] },
  { key: 'users', delegate: 'user', pk: ['id'] },
  { key: 'exams', delegate: 'exam', pk: ['id'] },
  { key: 'examQuestions', delegate: 'examQuestion', pk: ['id'] },
  { key: 'attempts', delegate: 'attempt', pk: ['id'] },
  { key: 'examAttempts', delegate: 'examAttempt', pk: ['id'] },
  { key: 'examAttemptAnswers', delegate: 'examAttemptAnswer', pk: ['id'] },
  { key: 'bookmarks', delegate: 'bookmark', pk: ['id'] },
  { key: 'mistakeEntries', delegate: 'mistakeEntry', pk: ['id'] },
  { key: 'revisionSchedules', delegate: 'revisionSchedule', pk: ['id'] },
  { key: 'revisionAttempts', delegate: 'revisionAttempt', pk: ['id'] },
  { key: 'savedTestConfigs', delegate: 'savedTestConfig', pk: ['id'] },
  { key: 'formulaProgress', delegate: 'formulaProgress', pk: ['userId', 'cardId'], compound: 'userId_cardId' },
  { key: 'chapterProgress', delegate: 'chapterProgress', pk: ['userId', 'chapterId'], compound: 'userId_chapterId' },
  { key: 'dailyTargets', delegate: 'dailyTarget', pk: ['userId'] },
  { key: 'reports', delegate: 'report', pk: ['id'] },
  { key: 'chatConversations', delegate: 'chatConversation', pk: ['id'] },
  { key: 'chatMembers', delegate: 'chatMember', pk: ['id'] },
  { key: 'chatMessages', delegate: 'chatMessage', pk: ['id'] },
  { key: 'chatMentions', delegate: 'chatMention', pk: ['messageId', 'userId'], compound: 'messageId_userId' },
  { key: 'chatReactions', delegate: 'chatReaction', pk: ['messageId', 'userId', 'emoji'], compound: 'messageId_userId_emoji' },
  // Chat plus (0024, raw SQL): poll votes/reports FK into chat_messages /
  // chat_conversations (above); blocks FK into users. NOTE: the new 0024
  // COLUMNS on chat_conversations/members/messages (description, emoji,
  // muted_until, archived_at, edited_at, pinned_at/by) ride along with
  // the delegate exports above only once the Prisma client is regenerated
  // from the updated schema — until then they are not in the payload.
  {
    key: 'chatPollVotes',
    pk: ['messageId', 'userId'],
    raw: {
      table: 'chat_poll_votes',
      columns: [
        ['messageId', 'message_id'],
        ['userId', 'user_id'],
        ['optionIndex', 'option_index'],
        ['createdAt', 'created_at'],
      ],
    },
  },
  {
    key: 'chatBlocks',
    pk: ['blockerId', 'blockedId'],
    raw: {
      table: 'chat_blocks',
      columns: [
        ['blockerId', 'blocker_id'],
        ['blockedId', 'blocked_id'],
        ['createdAt', 'created_at'],
      ],
    },
  },
  {
    key: 'chatReports',
    pk: ['id'],
    raw: {
      table: 'chat_reports',
      columns: [
        ['id', 'id'],
        ['reporterId', 'reporter_id'],
        ['messageId', 'message_id'],
        ['conversationId', 'conversation_id'],
        ['reason', 'reason'],
        ['status', 'status'],
        ['createdAt', 'created_at'],
      ],
    },
  },
  { key: 'weeklyWinners', delegate: 'weeklyWinner', pk: ['id'] },
  // Peer group (0021, raw SQL — see TableSpec.raw): all FKs point at users
  // (already restored above), except challenge participants, which must
  // follow peer challenges.
  {
    key: 'peerPrivacy',
    pk: ['userId'],
    raw: {
      table: 'peer_privacy',
      columns: [
        ['userId', 'user_id'],
        ['discoverable', 'discoverable'],
        ['sharePractice', 'share_practice'],
        ['shareMocks', 'share_mocks'],
        ['shareStreak', 'share_streak'],
        ['shareWeakChapters', 'share_weak_chapters'],
        ['updatedAt', 'updated_at'],
      ],
    },
  },
  {
    key: 'friendRequests',
    pk: ['id'],
    raw: {
      table: 'friend_requests',
      columns: [
        ['id', 'id'],
        ['fromId', 'from_id'],
        ['toId', 'to_id'],
        ['status', 'status'],
        ['createdAt', 'created_at'],
        ['updatedAt', 'updated_at'],
        ['respondedAt', 'responded_at'],
      ],
    },
  },
  {
    key: 'friendships',
    pk: ['id'],
    raw: {
      table: 'friendships',
      columns: [
        ['id', 'id'],
        ['userAId', 'user_a_id'],
        ['userBId', 'user_b_id'],
        ['createdAt', 'created_at'],
      ],
    },
  },
  {
    key: 'peerNotifications',
    pk: ['id'],
    raw: {
      table: 'peer_notifications',
      columns: [
        ['id', 'id'],
        ['userId', 'user_id'],
        ['actorId', 'actor_id'],
        ['type', 'type'],
        ['title', 'title'],
        ['body', 'body'],
        ['entityId', 'entity_id'],
        ['readAt', 'read_at'],
        ['createdAt', 'created_at'],
      ],
    },
  },
  {
    key: 'peerChallenges',
    pk: ['id'],
    raw: {
      table: 'peer_challenges',
      columns: [
        ['id', 'id'],
        ['creatorId', 'creator_id'],
        ['kind', 'kind'],
        ['title', 'title'],
        ['metric', 'metric'],
        ['target', 'target'],
        ['startsAt', 'starts_at'],
        ['endsAt', 'ends_at'],
        ['createdAt', 'created_at'],
        ['updatedAt', 'updated_at'],
      ],
    },
  },
  {
    key: 'peerChallengeParticipants',
    pk: ['id'],
    raw: {
      table: 'peer_challenge_participants',
      columns: [
        ['id', 'id'],
        ['challengeId', 'challenge_id'],
        ['userId', 'user_id'],
        ['joinedAt', 'joined_at'],
      ],
    },
  },
  // Rich profiles + activity social (0022, raw SQL)
  {
    key: 'userProfiles',
    pk: ['userId'],
    raw: {
      table: 'user_profiles',
      columns: [
        ['userId', 'user_id'],
        ['bio', 'bio'],
        ['avatarEmoji', 'avatar_emoji'],
        ['avatarColor', 'avatar_color'],
        ['banner', 'banner'],
        ['targetCollege', 'target_college'],
        ['examDate', 'exam_date'],
        ['city', 'city'],
        ['classYear', 'class_year'],
        ['updatedAt', 'updated_at'],
      ],
    },
  },
  {
    key: 'activityReactions',
    pk: ['id'],
    raw: {
      table: 'activity_reactions',
      columns: [
        ['id', 'id'],
        ['actorId', 'actor_id'],
        ['targetUserId', 'target_user_id'],
        ['activityKey', 'activity_key'],
        ['kind', 'kind'],
        ['createdAt', 'created_at'],
      ],
    },
  },
  {
    key: 'activityComments',
    pk: ['id'],
    raw: {
      table: 'activity_comments',
      columns: [
        ['id', 'id'],
        ['actorId', 'actor_id'],
        ['targetUserId', 'target_user_id'],
        ['activityKey', 'activity_key'],
        ['body', 'body'],
        ['createdAt', 'created_at'],
      ],
    },
  },
]

export interface BackupManifest {
  version: 1
  key: string // e.g. jee-backup:v1:2026-12-25T01-00-00Z
  createdAt: string
  trigger: string
  tables: Record<string, number>
  totalRows: number
  plaintextBytes: number
  plaintextSha256: string
  storedBytes: number // base64 ciphertext chars across parts
  parts: number
  gzip: boolean
  encryption: 'AES-256-GCM'
  iv: string // base64
  storage: string // binding name used
}

interface BackupPayload {
  version: 1
  createdAt: string
  tables: Record<string, Row[]>
}

// ---------------------------------------------------------------- env / KV
export function cfEnv(): Record<string, unknown> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { getCloudflareContext } = require('@opennextjs/cloudflare') as {
      getCloudflareContext(opts: { async: false }): { env: Record<string, unknown> }
    }
    return getCloudflareContext({ async: false }).env
  } catch {
    return {}
  }
}

export function envSecret(name: string): string | undefined {
  const v = cfEnv()[name]
  if (typeof v === 'string' && v.length > 0) return v
  const p = process.env[name]
  return p && p.length > 0 ? p : undefined
}

interface KvLike {
  get(key: string): Promise<string | null>
  put(key: string, value: string): Promise<void>
  delete(key: string): Promise<void>
  list(opts: { prefix: string; cursor?: string }): Promise<{
    keys: { name: string }[]
    list_complete: boolean
    cursor?: string
  }>
}

export function backupKv(): { kv: KvLike; binding: string } {
  const env = cfEnv()
  for (const binding of ['BACKUP_KV', 'NEXT_INC_CACHE_KV']) {
    const kv = env[binding] as KvLike | undefined
    if (kv && typeof kv.get === 'function' && typeof kv.put === 'function') {
      return { kv, binding }
    }
  }
  throw new HttpError(
    503,
    'No KV binding available for backups (bind BACKUP_KV, or NEXT_INC_CACHE_KV fallback). See docs/BACKUP.md'
  )
}

// ---------------------------------------------------------------- crypto
function b64encode(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(s)
}
function b64decode(s: string): Uint8Array {
  const bin = atob(s)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export function parseBackupKey(raw: string | undefined): Uint8Array {
  if (!raw) {
    throw new HttpError(
      503,
      'BACKUP_ENCRYPTION_KEY secret is not set — refusing to write/read an unencrypted backup. See docs/BACKUP.md'
    )
  }
  const trimmed = raw.trim()
  let bytes: Uint8Array
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    bytes = new Uint8Array(trimmed.match(/.{2}/g)!.map((h) => parseInt(h, 16)))
  } else {
    try {
      bytes = b64decode(trimmed)
    } catch {
      throw new HttpError(503, 'BACKUP_ENCRYPTION_KEY is not valid base64/hex')
    }
  }
  if (bytes.length !== 32) {
    throw new HttpError(503, `BACKUP_ENCRYPTION_KEY must decode to 32 bytes (got ${bytes.length})`)
  }
  return bytes
}

async function aesKey(raw: string | undefined): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', parseBackupKey(raw) as BufferSource, 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ])
}

async function gzip(data: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}
async function gunzip(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

export async function encryptPayload(
  plaintext: Uint8Array,
  secret: string | undefined,
  aad: string
): Promise<{ ciphertextB64: string; ivB64: string; gzipped: boolean }> {
  const key = await aesKey(secret)
  const gz = await gzip(plaintext)
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource, additionalData: new TextEncoder().encode(aad) as BufferSource },
    key,
    (gz ?? plaintext) as BufferSource
  )
  return { ciphertextB64: b64encode(new Uint8Array(ct)), ivB64: b64encode(iv), gzipped: gz !== null }
}

export async function decryptPayload(
  ciphertextB64: string,
  ivB64: string,
  gzipped: boolean,
  secret: string | undefined,
  aad: string
): Promise<Uint8Array> {
  const key = await aesKey(secret)
  let pt: ArrayBuffer
  try {
    pt = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: b64decode(ivB64) as BufferSource,
        additionalData: new TextEncoder().encode(aad) as BufferSource,
      },
      key,
      b64decode(ciphertextB64) as BufferSource
    )
  } catch {
    throw new HttpError(422, 'Backup decryption failed (wrong BACKUP_ENCRYPTION_KEY or corrupted ciphertext)')
  }
  const bytes = new Uint8Array(pt)
  return gzipped ? gunzip(bytes) : bytes
}

async function sha256Hex(data: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data as BufferSource)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Constant-time bearer check (hash both sides so length leaks nothing). */
export async function bearerMatches(header: string | null, expected: string | undefined): Promise<boolean> {
  if (!expected || !header?.startsWith('Bearer ')) return false
  const enc = new TextEncoder()
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(header.slice(7)) as BufferSource),
    crypto.subtle.digest('SHA-256', enc.encode(expected) as BufferSource),
  ])
  const av = new Uint8Array(a)
  const bv = new Uint8Array(b)
  let diff = 0
  for (let i = 0; i < av.length; i++) diff |= av[i] ^ bv[i]
  return diff === 0
}

// ---------------------------------------------------------------- export
type Delegate = {
  findMany(args: Record<string, unknown>): Promise<Row[]>
  count(args?: Record<string, unknown>): Promise<number>
  createMany(args: Record<string, unknown>): Promise<{ count: number }>
  upsert(args: Record<string, unknown>): Promise<unknown>
}
function delegate(client: unknown, name: string): Delegate {
  return (client as Record<string, Delegate>)[name]
}

type RawClient = {
  $queryRawUnsafe(sql: string, ...params: unknown[]): Promise<unknown>
  $executeRawUnsafe(sql: string, ...params: unknown[]): Promise<number>
}
function rawClient(client: unknown): RawClient {
  return client as RawClient
}

/** DB column for a payload field in a raw spec. */
function rawColumn(spec: TableSpec, field: string): string {
  const col = spec.raw!.columns.find(([f]) => f === field)?.[1]
  if (!col) throw new Error(`backup: no column mapping for ${spec.key}.${field}`)
  return col
}

async function rawExportTable(client: unknown, spec: TableSpec): Promise<Row[]> {
  const raw = spec.raw!
  const cols = raw.columns.map(([field, column]) => `${column} as "${field}"`).join(', ')
  const orderBy = spec.pk.map((f) => `${rawColumn(spec, f)} asc`).join(', ')
  const rows: Row[] = []
  for (let skip = 0; ; skip += PAGE) {
    const page = (await rawClient(client).$queryRawUnsafe(
      `select ${cols} from ${raw.table} order by ${orderBy} limit $1 offset $2`,
      PAGE,
      skip
    )) as Row[]
    rows.push(...page)
    if (page.length < PAGE) break
  }
  return rows
}

/**
 * Placeholder for one restore value. Dates (revived by reviveRow) go as ISO
 * strings with an explicit cast, matching lib/peerGroup.ts raw writes;
 * undefined becomes DEFAULT so DB defaults apply, as a delegate
 * createMany would do for an omitted field.
 */
function rawValueExpr(value: unknown, params: unknown[]): string {
  if (value === undefined) return 'default'
  if (value instanceof Date) {
    params.push(value.toISOString())
    return `$${params.length}::timestamptz`
  }
  params.push(value)
  return `$${params.length}`
}

/** Merge restore for a raw table: insert missing, skip any conflict. */
async function rawMergeInsert(client: unknown, spec: TableSpec, rows: Row[]): Promise<number> {
  const raw = spec.raw!
  const cols = raw.columns.map(([, column]) => column).join(', ')
  let inserted = 0
  for (let i = 0; i < rows.length; i += 100) {
    const params: unknown[] = []
    const tuples = rows
      .slice(i, i + 100)
      .map(
        (row) =>
          `(${raw.columns.map(([field]) => rawValueExpr(row[field], params)).join(', ')})`
      )
      .join(', ')
    // ON CONFLICT DO NOTHING == createMany skipDuplicates: covers the PK
    // and the secondary uniques (friend-request pair, friendship pair,
    // challenge participant pair).
    inserted += await rawClient(client).$executeRawUnsafe(
      `insert into ${raw.table} (${cols}) values ${tuples} on conflict do nothing`,
      ...params
    )
  }
  return inserted
}

/** Overwrite restore for one raw-table row: upsert by PK. */
async function rawUpsertRow(client: unknown, spec: TableSpec, row: Row): Promise<void> {
  const raw = spec.raw!
  // Only fields present in the backup row are written; updatedAt is dropped
  // from the update set, matching the delegate overwrite path.
  const present = raw.columns.filter(([field]) => row[field] !== undefined)
  const params: unknown[] = []
  const values = present.map(([field]) => rawValueExpr(row[field], params)).join(', ')
  const cols = present.map(([, column]) => column).join(', ')
  const pkCols = spec.pk.map((f) => rawColumn(spec, f)).join(', ')
  const updateCols = present
    .filter(([field]) => !spec.pk.includes(field) && field !== 'updatedAt')
    .map(([, column]) => `${column} = excluded.${column}`)
  const conflict =
    updateCols.length > 0
      ? `on conflict (${pkCols}) do update set ${updateCols.join(', ')}`
      : `on conflict (${pkCols}) do nothing`
  await rawClient(client).$executeRawUnsafe(
    `insert into ${raw.table} (${cols}) values (${values}) ${conflict}`,
    ...params
  )
}

async function exportTable(client: unknown, spec: TableSpec): Promise<Row[]> {
  if (spec.raw) return rawExportTable(client, spec)
  const d = delegate(client, spec.delegate!)
  const rows: Row[] = []
  for (let skip = 0; ; skip += PAGE) {
    const page = await d.findMany({
      orderBy: spec.pk.map((f) => ({ [f]: 'asc' })),
      skip,
      take: PAGE,
    })
    rows.push(...page)
    if (page.length < PAGE) break
  }
  return rows
}

export async function createBackup(trigger: string): Promise<BackupManifest> {
  const secret = envSecret('BACKUP_ENCRYPTION_KEY')
  parseBackupKey(secret) // fail closed before touching the DB
  const { kv, binding } = backupKv()
  const client = dbClient()

  const tables: Record<string, Row[]> = {}
  const counts: Record<string, number> = {}
  for (const spec of BACKUP_TABLES) {
    tables[spec.key] = await exportTable(client, spec)
    counts[spec.key] = tables[spec.key].length
  }
  const createdAt = new Date().toISOString()
  const payload: BackupPayload = { version: 1, createdAt, tables }
  const plaintext = new TextEncoder().encode(JSON.stringify(payload))
  const stamp = createdAt.replace(/[:.]/g, '-').replace(/-\d{3}Z$/, 'Z')
  const key = `${BACKUP_PREFIX}${stamp}`
  const { ciphertextB64, ivB64, gzipped } = await encryptPayload(plaintext, secret, key)

  const parts = Math.ceil(ciphertextB64.length / PART_CHARS) || 1
  for (let i = 0; i < parts; i++) {
    await kv.put(
      `${key}:part:${String(i).padStart(4, '0')}`,
      ciphertextB64.slice(i * PART_CHARS, (i + 1) * PART_CHARS)
    )
  }
  const manifest: BackupManifest = {
    version: 1,
    key,
    createdAt,
    trigger,
    tables: counts,
    totalRows: Object.values(counts).reduce((a, b) => a + b, 0),
    plaintextBytes: plaintext.length,
    plaintextSha256: await sha256Hex(plaintext),
    storedBytes: ciphertextB64.length,
    parts,
    gzip: gzipped,
    encryption: 'AES-256-GCM',
    iv: ivB64,
    storage: binding,
  }
  // Manifest last: its presence marks a complete backup.
  await kv.put(`${key}:manifest`, JSON.stringify(manifest))
  await kv.put(`${BACKUP_PREFIX}latest`, key)
  await pruneBackups(kv).catch((e) => console.error('[backup] retention prune failed', e))
  return manifest
}

export async function listBackups(): Promise<BackupManifest[]> {
  const { kv } = backupKv()
  const manifests: BackupManifest[] = []
  let cursor: string | undefined
  do {
    const page = await kv.list({ prefix: BACKUP_PREFIX, cursor })
    cursor = page.list_complete ? undefined : page.cursor
    for (const { name } of page.keys) {
      if (!name.endsWith(':manifest')) continue
      const raw = await kv.get(name)
      if (!raw) continue
      try {
        manifests.push(JSON.parse(raw) as BackupManifest)
      } catch {
        /* skip corrupt manifest */
      }
    }
  } while (cursor)
  return manifests.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

async function deleteBackup(kv: KvLike, manifest: BackupManifest): Promise<void> {
  for (let i = 0; i < manifest.parts; i++) {
    await kv.delete(`${manifest.key}:part:${String(i).padStart(4, '0')}`)
  }
  await kv.delete(`${manifest.key}:manifest`)
}

export async function pruneBackups(kv?: KvLike): Promise<{ deleted: string[]; kept: number }> {
  const store = kv ?? backupKv().kv
  const all = await listBackups() // newest first
  const now = Date.now()
  const keep = new Set<string>()
  all.slice(0, RETENTION_KEEP_NEWEST).forEach((m) => keep.add(m.key))
  // First backup of each month, up to RETENTION_MONTHLY_DAYS old.
  const monthsSeen = new Set<string>()
  for (const m of [...all].reverse()) {
    const month = m.createdAt.slice(0, 7)
    if (monthsSeen.has(month)) continue
    monthsSeen.add(month)
    if (now - Date.parse(m.createdAt) <= RETENTION_MONTHLY_DAYS * 86_400_000) keep.add(m.key)
  }
  const deleted: string[] = []
  for (const m of all) {
    if (!keep.has(m.key)) {
      await deleteBackup(store, m)
      deleted.push(m.key)
    }
  }
  return { deleted, kept: keep.size }
}

export async function deleteBackupByKey(key: string): Promise<void> {
  assertBackupKey(key)
  const { kv } = backupKv()
  const raw = await kv.get(`${key}:manifest`)
  if (!raw) throw new HttpError(404, 'Backup not found')
  await deleteBackup(kv, JSON.parse(raw) as BackupManifest)
}

export function assertBackupKey(key: unknown): asserts key is string {
  if (
    typeof key !== 'string' ||
    !key.startsWith(BACKUP_PREFIX) ||
    key.includes(':manifest') ||
    key.includes(':part:') ||
    key === `${BACKUP_PREFIX}latest`
  ) {
    throw new HttpError(400, 'Invalid backup key')
  }
}

async function loadPayload(key: string): Promise<{ manifest: BackupManifest; payload: BackupPayload }> {
  assertBackupKey(key)
  const { kv } = backupKv()
  const raw = await kv.get(`${key}:manifest`)
  if (!raw) throw new HttpError(404, 'Backup not found')
  const manifest = JSON.parse(raw) as BackupManifest
  let ciphertextB64 = ''
  for (let i = 0; i < manifest.parts; i++) {
    const part = await kv.get(`${key}:part:${String(i).padStart(4, '0')}`)
    if (part === null) throw new HttpError(422, `Backup is incomplete: missing part ${i}`)
    ciphertextB64 += part
  }
  const plaintext = await decryptPayload(
    ciphertextB64,
    manifest.iv,
    manifest.gzip,
    envSecret('BACKUP_ENCRYPTION_KEY'),
    key
  )
  if ((await sha256Hex(plaintext)) !== manifest.plaintextSha256) {
    throw new HttpError(422, 'Backup checksum mismatch — refusing to restore')
  }
  const payload = JSON.parse(new TextDecoder().decode(plaintext)) as BackupPayload
  if (payload.version !== 1 || typeof payload.tables !== 'object') {
    throw new HttpError(422, 'Unsupported backup payload version')
  }
  return { manifest, payload }
}

// ---------------------------------------------------------------- restore
const DATE_FIELDS = new Set([
  'createdAt', 'updatedAt', 'lastSeenAt', 'startedAt', 'endsAt', 'submittedAt',
  'lastMistakeAt', 'correctedAt', 'dueAt', 'lastReviewedAt', 'reviewedAt',
  'lastUsedAt', 'resolvedAt', 'joinedAt', 'lastReadAt', 'readAt', 'deletedAt',
  'windowStart', 'windowEnd', 'startsAt', 'respondedAt',
  // chat plus (0024) columns, for when the delegate exports include them
  'editedAt', 'pinnedAt', 'mutedUntil', 'archivedAt',
])
function reviveRow(row: Row): Row {
  const out: Row = {}
  for (const [k, v] of Object.entries(row)) {
    out[k] =
      DATE_FIELDS.has(k) && typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v) : v
  }
  return out
}

async function existingPkCount(client: unknown, spec: TableSpec, rows: Row[]): Promise<number> {
  if (spec.raw) {
    if (spec.pk.length === 1) {
      const field = spec.pk[0]
      const column = rawColumn(spec, field)
      let found = 0
      for (let i = 0; i < rows.length; i += PAGE) {
        const ids = rows.slice(i, i + PAGE).map((r) => r[field])
        const placeholders = ids.map((_, j) => `$${j + 1}`).join(',')
        const res = (await rawClient(client).$queryRawUnsafe(
          `select count(*)::int as n from ${spec.raw.table} where ${column} in (${placeholders})`,
          ...ids
        )) as { n: number }[]
        found += res[0]?.n ?? 0
      }
      return found
    }
    const cols = spec.pk.map((f) => `${rawColumn(spec, f)} as "${f}"`).join(', ')
    const existing = (await rawClient(client).$queryRawUnsafe(
      `select ${cols} from ${spec.raw.table}`
    )) as Row[]
    const set = new Set(existing.map((r) => spec.pk.map((f) => String(r[f])).join('\u0000')))
    return rows.filter((r) => set.has(spec.pk.map((f) => String(r[f])).join('\u0000'))).length
  }
  const d = delegate(client, spec.delegate!)
  if (spec.pk.length === 1) {
    const field = spec.pk[0]
    let found = 0
    for (let i = 0; i < rows.length; i += PAGE) {
      const ids = rows.slice(i, i + PAGE).map((r) => r[field])
      found += await d.count({ where: { [field]: { in: ids } } })
    }
    return found
  }
  const existing = await d.findMany({
    select: Object.fromEntries(spec.pk.map((f) => [f, true])),
  })
  const set = new Set(existing.map((r) => spec.pk.map((f) => String(r[f])).join('\u0000')))
  return rows.filter((r) => set.has(spec.pk.map((f) => String(r[f])).join('\u0000'))).length
}

/** Referenced question ids must exist in the (repo-seeded) bank to restore. */
async function missingQuestionRefs(client: unknown, payload: BackupPayload): Promise<number> {
  const ids = new Set<string>()
  for (const key of ['attempts', 'bookmarks', 'mistakeEntries', 'revisionSchedules', 'revisionAttempts', 'reports', 'examQuestions']) {
    for (const r of payload.tables[key] ?? []) {
      if (typeof r.questionId === 'string') ids.add(r.questionId)
    }
  }
  const list = [...ids]
  let found = 0
  const q = delegate(client, 'question')
  for (let i = 0; i < list.length; i += PAGE) {
    found += await q.count({ where: { id: { in: list.slice(i, i + PAGE) } } })
  }
  return list.length - found
}

export interface RestoreReport {
  key: string
  createdAt: string
  dryRun: boolean
  mode: 'merge' | 'overwrite'
  tables: Record<string, { rows: number; existing: number; wouldInsert: number; inserted?: number; upserted?: number }>
  missingQuestionRefs: number
  note: string
}

export async function restoreBackup(
  key: string,
  opts: { dryRun: boolean; mode: 'merge' | 'overwrite' }
): Promise<RestoreReport> {
  const { manifest, payload } = await loadPayload(key)
  const client = dbClient()
  const report: RestoreReport = {
    key,
    createdAt: manifest.createdAt,
    dryRun: opts.dryRun,
    mode: opts.mode,
    tables: {},
    missingQuestionRefs: await missingQuestionRefs(client, payload),
    note: opts.dryRun
      ? 'Dry run only — nothing was written. Re-run with dryRun:false and confirm:"RESTORE" to apply.'
      : 'Merge restore applied (no rows deleted). Sessions are not restored; users must log in again.',
  }

  for (const spec of BACKUP_TABLES) {
    const rows = (payload.tables[spec.key] ?? []).map(reviveRow)
    const existing = await existingPkCount(client, spec, rows)
    const entry: RestoreReport['tables'][string] = {
      rows: rows.length,
      existing,
      wouldInsert: rows.length - existing,
    }
    report.tables[spec.key] = entry
    if (opts.dryRun || rows.length === 0) continue

    if (opts.mode === 'merge') {
      if (spec.raw) {
        entry.inserted = await rawMergeInsert(client, spec, rows)
        continue
      }
      const d = delegate(client, spec.delegate!)
      let inserted = 0
      for (let i = 0; i < rows.length; i += 500) {
        const res = await d.createMany({ data: rows.slice(i, i + 500), skipDuplicates: true })
        inserted += res.count
      }
      entry.inserted = inserted
    } else if (spec.raw) {
      let upserted = 0
      for (const row of rows) {
        await rawUpsertRow(client, spec, row)
        upserted++
      }
      entry.upserted = upserted
    } else {
      const d = delegate(client, spec.delegate!)
      let upserted = 0
      for (const row of rows) {
        const where = spec.compound
          ? { [spec.compound]: Object.fromEntries(spec.pk.map((f) => [f, row[f]])) }
          : { [spec.pk[0]]: row[spec.pk[0]] }
        // updatedAt is @updatedAt-managed; Prisma rejects it in update data
        // on some versions, and the value is cosmetic — drop it on update.
        const { updatedAt: _drop, ...update } = row
        await d.upsert({ where, create: row, update })
        upserted++
      }
      entry.upserted = upserted
    }
  }
  return report
}
