// JEE NEXUS — chat plus helpers (migration 0024): group description/emoji,
// mute/archive, edit/pin, poll/image/mock-invite/challenge attachments,
// blocks, reports.
//
// Raw SQL throughout (0021/0022 precedent): the generated worker Prisma
// client has no delegates/fields for the 0024 schema and cannot be
// regenerated in this environment. prisma/schema.prisma mirrors the DDL
// so a future `prisma generate` picks everything up unchanged.
import type { PrismaClient } from '@prisma/client'
import { HttpError } from '@/lib/auth'

export const CHAT_PLUS_LIMITS = {
  descriptionMax: 280,
  emojiMax: 32,
  pinnedMax: 5,
  editWindowMs: 15 * 60 * 1000,
  pollQuestionMax: 200,
  pollOptionMax: 80,
  pollOptionsMin: 2,
  pollOptionsMax: 6,
  imageMaxBytes: 350 * 1024,
  reportReasonMax: 500,
} as const

/** Attachment types added by 0024 (validated here, hard-400 on bad input —
 *  unlike the legacy share types which silently drop). */
export const CHAT_PLUS_ATTACHMENT_TYPES = ['poll', 'image', 'mock_invite', 'challenge'] as const

type Client = PrismaClient

export async function rawQuery<T>(client: Client, sql: string, ...params: unknown[]): Promise<T[]> {
  return client.$queryRawUnsafe(sql, ...params) as Promise<T[]>
}
export async function rawExec(client: Client, sql: string, ...params: unknown[]): Promise<number> {
  return client.$executeRawUnsafe(sql, ...params)
}

/** Raw-row date columns may arrive as Date or string depending on adapter. */
export const toDateOrNull = (v: Date | string | null | undefined): Date | null =>
  v == null ? null : v instanceof Date ? v : new Date(v)

/** Ids for 0024 rows with no DB default (peerGroup newId pattern). */
export function newChatId(prefix: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12))
  return `${prefix}_${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`
}

// ------------------------------------------------------------------ blocks
export interface BlockSets {
  /** users I blocked — their messages are hidden from me */
  iBlocked: Set<string>
  /** users who blocked me */
  blockedMe: Set<string>
}

export async function getBlockSets(client: Client, userId: string): Promise<BlockSets> {
  const rows = await rawQuery<{ blocker_id: string; blocked_id: string }>(
    client,
    `select blocker_id, blocked_id from chat_blocks where blocker_id = $1 or blocked_id = $1`,
    userId
  )
  const iBlocked = new Set<string>()
  const blockedMe = new Set<string>()
  for (const r of rows) {
    if (r.blocker_id === userId) iBlocked.add(r.blocked_id)
    else blockedMe.add(r.blocker_id)
  }
  return { iBlocked, blockedMe }
}

/** Either-direction block between two users (DM / group-add enforcement). */
export async function isBlockedPair(client: Client, a: string, b: string): Promise<boolean> {
  const rows = await rawQuery<{ one: number }>(
    client,
    `select 1 as one from chat_blocks
      where (blocker_id = $1 and blocked_id = $2) or (blocker_id = $2 and blocked_id = $1)
      limit 1`,
    a,
    b
  )
  return rows.length > 0
}

/** Subset of `ids` in a blocked pair (either direction) with `userId`. */
export async function blockedAmong(
  client: Client,
  userId: string,
  ids: string[]
): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const rows = await rawQuery<{ other_id: string }>(
    client,
    `select case when blocker_id = $1 then blocked_id else blocker_id end as other_id
       from chat_blocks
      where (blocker_id = $1 and blocked_id = any($2::text[]))
         or (blocked_id = $1 and blocker_id = any($2::text[]))`,
    userId,
    ids
  )
  return new Set(rows.map((r) => r.other_id))
}

// ------------------------------------------------------------ notifications
export interface ChatNotifyInput {
  userId: string
  actorId: string | null
  type: 'chat_group_invite' | 'chat_pin'
  title: string
  body: string
  entityId: string // conversationId
}

/**
 * peer_notifications rows (type is free text — no check constraint).
 * Best-effort: a notification failure must never fail the chat action.
 * Muted members are skipped by the caller (see unmutedMemberIds).
 */
export async function notifyChat(client: Client, rows: ChatNotifyInput[]): Promise<void> {
  for (const r of rows) {
    await rawExec(
      client,
      `insert into peer_notifications (id, user_id, actor_id, type, title, body, entity_id)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      newChatId('notification'),
      r.userId,
      r.actorId,
      r.type,
      r.title.slice(0, 120),
      r.body.slice(0, 300),
      r.entityId
    ).catch(() => {})
  }
}

/** Member ids of a conversation who have not muted it (actor excluded). */
export async function unmutedMemberIds(
  client: Client,
  conversationId: string,
  excludeUserId: string
): Promise<string[]> {
  const rows = await rawQuery<{ user_id: string }>(
    client,
    `select user_id from chat_members
      where conversation_id = $1 and user_id <> $2
        and (muted_until is null or muted_until <= now())`,
    conversationId,
    excludeUserId
  )
  return rows.map((r) => r.user_id)
}

// ------------------------------------------------------------- sanitizers
const cleanText = (raw: unknown, max: number): string =>
  String(raw ?? '')
    .replace(/[\x00-\x1F\x7F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)

/** null/undefined/'' → null (clears); otherwise trimmed, <=280. */
export function sanitizeDescription(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null
  const text = String(raw).replace(/[\x00-\x09\x0B-\x1F\x7F]/g, '').trim()
  if (!text) return null
  if (text.length > CHAT_PLUS_LIMITS.descriptionMax) {
    throw new HttpError(400, `Description too long (max ${CHAT_PLUS_LIMITS.descriptionMax} characters)`)
  }
  return text
}

/** Single emoji (ZWJ sequences allowed): no letters/digits/space/markup. */
export function sanitizeEmoji(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null
  const text = String(raw).trim()
  if (!text) return null
  if (text.length > CHAT_PLUS_LIMITS.emojiMax || /[A-Za-z0-9\s<>&"'`\\]/.test(text)) {
    throw new HttpError(400, 'Emoji must be a single emoji character')
  }
  return text
}

// ------------------------------------------------------------- attachments
const CHALLENGE_METRICS = ['practice', 'correct', 'mocks', 'marks', 'streak', 'minutes'] as const

function validatePoll(a: Record<string, unknown>): Record<string, unknown> {
  const question = cleanText(a.question, CHAT_PLUS_LIMITS.pollQuestionMax + 1)
  if (!question || question.length > CHAT_PLUS_LIMITS.pollQuestionMax) {
    throw new HttpError(400, `Poll question must be 1-${CHAT_PLUS_LIMITS.pollQuestionMax} characters`)
  }
  const rawOptions = Array.isArray(a.options) ? a.options : []
  const options = rawOptions.map((o) => cleanText(o, CHAT_PLUS_LIMITS.pollOptionMax + 1))
  if (
    options.length < CHAT_PLUS_LIMITS.pollOptionsMin ||
    options.length > CHAT_PLUS_LIMITS.pollOptionsMax ||
    options.some((o) => !o || o.length > CHAT_PLUS_LIMITS.pollOptionMax)
  ) {
    throw new HttpError(
      400,
      `Poll needs ${CHAT_PLUS_LIMITS.pollOptionsMin}-${CHAT_PLUS_LIMITS.pollOptionsMax} options, each 1-${CHAT_PLUS_LIMITS.pollOptionMax} characters`
    )
  }
  const seen = new Set(options.map((o) => o.toLowerCase()))
  if (seen.size !== options.length) throw new HttpError(400, 'Poll options must be unique')
  return { type: 'poll', question, options }
}

const IMAGE_MIMES = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' } as const

function validateImage(a: Record<string, unknown>): Record<string, unknown> {
  const dataUrl = String(a.dataUrl ?? '')
  const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl)
  if (!m) throw new HttpError(400, 'Image must be a jpeg/png/webp data URL')
  const b64 = m[2]
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0
  const sizeBytes = Math.floor((b64.length * 3) / 4) - padding
  if (sizeBytes <= 0 || sizeBytes > CHAT_PLUS_LIMITS.imageMaxBytes) {
    throw new HttpError(400, `Image too large (max ${CHAT_PLUS_LIMITS.imageMaxBytes / 1024}KB)`)
  }
  // Magic bytes must match the declared type (no relabelled payloads).
  let head: Uint8Array
  try {
    const bin = atob(b64.slice(0, 24))
    head = Uint8Array.from(bin, (c) => c.charCodeAt(0))
  } catch {
    throw new HttpError(400, 'Image data is not valid base64')
  }
  const kind = m[1] as keyof typeof IMAGE_MIMES
  const magicOk =
    kind === 'jpeg'
      ? head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff
      : kind === 'png'
        ? head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47
        : // RIFF....WEBP
          head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x46 &&
          head[8] === 0x57 && head[9] === 0x45 && head[10] === 0x42 && head[11] === 0x50
  if (!magicOk) throw new HttpError(400, 'Image data does not match its declared type')
  return { type: 'image', dataUrl, mimeType: IMAGE_MIMES[kind], sizeBytes }
}

async function validateMockInvite(
  client: Client,
  a: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const roomCode = String(a.roomCode ?? '').trim().toUpperCase()
  if (!/^[A-Z0-9]{4,12}$/.test(roomCode)) throw new HttpError(400, 'Invalid room code')
  const rows = await rawQuery<{ paper_title: string; status: string; expires_at: Date | string }>(
    client,
    `select paper_title, status, expires_at from peer_rooms where code = $1 limit 1`,
    roomCode
  )
  const room = rows[0]
  if (!room) throw new HttpError(400, 'Mock room not found — check the code')
  if (room.status === 'finished' || toDateOrNull(room.expires_at)!.getTime() < Date.now()) {
    throw new HttpError(400, 'That mock room has finished — ask the host for a new code')
  }
  const title = cleanText(a.title, 80) || room.paper_title
  return { type: 'mock_invite', roomCode, title, status: room.status }
}

function validateChallenge(a: Record<string, unknown>): Record<string, unknown> {
  const title = cleanText(a.title, 81)
  if (!title || title.length > 80) throw new HttpError(400, 'Challenge title must be 1-80 characters')
  const metric = String(a.metric ?? '')
  if (!(CHALLENGE_METRICS as readonly string[]).includes(metric)) {
    throw new HttpError(400, `Challenge metric must be one of: ${CHALLENGE_METRICS.join(', ')}`)
  }
  const target = Number(a.target)
  if (!Number.isFinite(target) || target <= 0 || target > 1_000_000) {
    throw new HttpError(400, 'Challenge target must be a number between 0 and 1000000')
  }
  return { type: 'challenge', title, metric, target }
}

/**
 * Validate a 0024 attachment. Throws HttpError(400) on any bad shape —
 * the client asked for this attachment explicitly, so never drop silently.
 * Caller guarantees type ∈ CHAT_PLUS_ATTACHMENT_TYPES and a signed-in user.
 */
export async function validateChatPlusAttachment(
  client: Client,
  raw: Record<string, unknown>
): Promise<Record<string, unknown>> {
  switch (String(raw.type)) {
    case 'poll':
      return validatePoll(raw)
    case 'image':
      return validateImage(raw)
    case 'mock_invite':
      return validateMockInvite(client, raw)
    case 'challenge':
      return validateChallenge(raw)
    default:
      throw new HttpError(400, 'Unsupported attachment type')
  }
}

// -------------------------------------------------------------- poll votes
export interface PollVotes {
  counts: number[] // per option index, length = option count
  total: number
  myVote: number | null
}

/** Aggregate votes for the given poll messages in ONE query. */
export async function pollVotesFor(
  client: Client,
  polls: { id: string; optionCount: number }[],
  meId: string
): Promise<Map<string, PollVotes>> {
  const out = new Map<string, PollVotes>()
  for (const p of polls) {
    out.set(p.id, { counts: Array(p.optionCount).fill(0), total: 0, myVote: null })
  }
  if (polls.length === 0) return out
  const rows = await rawQuery<{ message_id: string; option_index: number; user_id: string }>(
    client,
    `select message_id, option_index, user_id from chat_poll_votes where message_id = any($1::text[])`,
    polls.map((p) => p.id)
  )
  for (const r of rows) {
    const entry = out.get(r.message_id)
    if (!entry || r.option_index < 0 || r.option_index >= entry.counts.length) continue
    entry.counts[r.option_index] += 1
    entry.total += 1
    if (r.user_id === meId) entry.myVote = r.option_index
  }
  return out
}

/** Option count if the attachment is a well-formed poll, else null. */
export function pollOptionCount(attachment: unknown): number | null {
  if (!attachment || typeof attachment !== 'object') return null
  const a = attachment as Record<string, unknown>
  if (a.type !== 'poll' || !Array.isArray(a.options)) return null
  return a.options.length
}
