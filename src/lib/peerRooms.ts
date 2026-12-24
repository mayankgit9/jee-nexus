// JEE NEXUS — live peer mock rooms (server data layer).
//
// A host picks one original PYQ paper (the shared deterministic Exam row
// from lib/pyqPaper), gets a 6-char room code; friends join with the code,
// account optional. Host starts → one server deadline for every seat.
// Clients poll GET /api/peer-rooms/[code] for the live leaderboard:
// progress (answered counts) while the test runs, scores only after a seat
// submits — correctness never leaks mid-test.
//
// Storage: peer_rooms + peer_room_participants (migration 0020, models in
// prisma/schema.prisma). Access is typed raw SQL, NOT the generated Prisma
// client: the generated worker client is committed to the repo and can only
// be regenerated where Prisma engines can download; raw SQL (the
// lib/leaderboard.ts precedent) keeps this feature buildable everywhere and
// independent of client regeneration. Seat identity = random token, only
// its SHA-256 hash stored (examService.newGuestToken pattern).

import { randomBytes } from 'crypto'
import { Prisma } from '@prisma/client'
import { dbClient } from '@/lib/db'
import { HttpError } from '@/lib/auth'
import { newGuestToken, verifyGuestToken } from '@/lib/examService'

export const ROOM_MAX_PARTICIPANTS = 50
export const ROOM_TTL_HOURS = 24
/** Submit grace after the shared deadline (network/autosubmit slack). */
export const ROOM_SUBMIT_GRACE_MS = 5 * 60_000
export const ROOM_DURATIONS = [30, 60, 120, 180] as const

// Unambiguous alphabet: no 0/O, 1/I/L — codes get read aloud / typed.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

export function newRoomCode(): string {
  const bytes = randomBytes(6)
  return [...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('')
}

export function normalizeRoomCode(raw: unknown): string {
  return String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)
}

export function cleanDisplayName(raw: unknown, fallback = 'Student'): string {
  const name = String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 32)
  return name || fallback
}

function newId(prefix: string): string {
  return `${prefix}_${randomBytes(12).toString('hex')}`
}

export interface PeerRoomRow {
  id: string
  code: string
  exam_id: string
  paper_title: string
  status: string
  duration_minutes: number
  starts_at: Date | null
  ends_at: Date | null
  expires_at: Date
  created_at: Date
}

export interface PeerParticipantRow {
  id: string
  room_id: string
  display_name: string
  token_hash: string
  user_id: string | null
  is_host: boolean
  status: string
  answered_count: number
  visited_count: number
  current_order: number | null
  joined_at: Date
  last_seen_at: Date
  submitted_at: Date | null
  total_marks: number | null
  max_marks: number | null
  correct_count: number | null
  attempted_count: number | null
  answers: unknown
}

const ROOM_COLS = Prisma.sql`id, code, exam_id, paper_title, status, duration_minutes, starts_at, ends_at, expires_at, created_at`
const SEAT_COLS = Prisma.sql`id, room_id, display_name, token_hash, user_id, is_host, status, answered_count, visited_count, current_order, joined_at, last_seen_at, submitted_at, total_marks, max_marks, correct_count, attempted_count, answers`

export async function getRoomByCode(code: string): Promise<PeerRoomRow | null> {
  const rows = await dbClient().$queryRaw<PeerRoomRow[]>(
    Prisma.sql`select ${ROOM_COLS} from peer_rooms where code = ${code} limit 1`
  )
  return rows[0] ?? null
}

export async function listParticipants(roomId: string): Promise<PeerParticipantRow[]> {
  return dbClient().$queryRaw<PeerParticipantRow[]>(
    Prisma.sql`select ${SEAT_COLS} from peer_room_participants where room_id = ${roomId} order by joined_at asc limit ${ROOM_MAX_PARTICIPANTS}`
  )
}

/** Derived status: a live room past its deadline reads as finished even if
 *  nobody has written the transition yet (pollers see it immediately). */
export function effectiveRoomStatus(room: PeerRoomRow, now = Date.now()): 'lobby' | 'live' | 'finished' {
  if (room.status === 'live' && room.ends_at && now > new Date(room.ends_at).getTime()) return 'finished'
  if (room.status === 'finished') return 'finished'
  if (room.status === 'live') return 'live'
  return 'lobby'
}

export function assertRoomUsable(room: PeerRoomRow): void {
  if (Date.now() > new Date(room.expires_at).getTime()) {
    throw new HttpError(410, 'This room has expired — create a new one.')
  }
}

/** Resolve the caller's seat from the x-peer-token header. 401 when the
 *  token is missing/unknown for this room (code alone never grants a seat). */
export function seatForToken(
  participants: PeerParticipantRow[],
  token: string | null
): PeerParticipantRow {
  if (!token) throw new HttpError(401, 'Missing room seat token — join the room first.')
  const seat = participants.find((p) => verifyGuestToken(token, p.token_hash))
  if (!seat) throw new HttpError(401, 'That seat token is not valid for this room — join again.')
  return seat
}

export async function createRoom(input: {
  examId: string
  paperTitle: string
  durationMinutes: number
  hostName: string
  hostUserId: string | null
}): Promise<{ room: PeerRoomRow; seat: PeerParticipantRow; token: string }> {
  const prisma = dbClient()
  // Opportunistic prune of long-expired rooms (bounded, best-effort).
  void prisma
    .$executeRaw`delete from peer_rooms where id in (select id from peer_rooms where expires_at < now() - interval '7 days' limit 50)`
    .catch(() => {})

  const { token, tokenHash } = newGuestToken()
  const expiresAt = new Date(Date.now() + ROOM_TTL_HOURS * 3600_000)
  // Code collision is ~1/729M per try at low volume; retry a few times.
  for (let attempt = 0; attempt < 5; attempt++) {
    const roomId = newId('room')
    const seatId = newId('seat')
    const code = newRoomCode()
    try {
      await prisma.$executeRaw`
        insert into peer_rooms (id, code, exam_id, paper_title, status, duration_minutes, expires_at)
        values (${roomId}, ${code}, ${input.examId}, ${input.paperTitle}, 'lobby', ${input.durationMinutes}, ${expiresAt})`
    } catch (err) {
      const msg = String((err as Error)?.message ?? err)
      if (/unique|duplicate/i.test(msg) && attempt < 4) continue
      throw err
    }
    await prisma.$executeRaw`
      insert into peer_room_participants (id, room_id, display_name, token_hash, user_id, is_host)
      values (${seatId}, ${roomId}, ${input.hostName}, ${tokenHash}, ${input.hostUserId}, true)`
    const room = await getRoomByCode(code)
    const participants = await listParticipants(roomId)
    if (!room || participants.length === 0) throw new HttpError(500, 'Room could not be created')
    return { room, seat: participants[0], token }
  }
  throw new HttpError(500, 'Room could not be created — try again')
}

export async function joinRoom(
  room: PeerRoomRow,
  input: { displayName: string; userId: string | null }
): Promise<{ seat: PeerParticipantRow; token: string }> {
  assertRoomUsable(room)
  const status = effectiveRoomStatus(room)
  if (status === 'finished') throw new HttpError(409, 'This room has already finished — ask the host for a new code.')
  const existing = await listParticipants(room.id)
  if (existing.length >= ROOM_MAX_PARTICIPANTS) {
    throw new HttpError(409, `This room is full (${ROOM_MAX_PARTICIPANTS} seats).`)
  }
  // Signed-in rejoin: same account already seated → hand back that seat with
  // a fresh token (old token dies) instead of a duplicate leaderboard row.
  const { token, tokenHash } = newGuestToken()
  const mine = input.userId ? existing.find((p) => p.user_id === input.userId) : undefined
  if (mine) {
    if (mine.status === 'submitted') {
      throw new HttpError(409, 'You already submitted in this room — your score is on the leaderboard.')
    }
    await dbClient().$executeRaw`
      update peer_room_participants
      set token_hash = ${tokenHash}, display_name = ${input.displayName}, last_seen_at = now()
      where id = ${mine.id}`
    const refreshed = (await listParticipants(room.id)).find((p) => p.id === mine.id)
    if (!refreshed) throw new HttpError(500, 'Could not rejoin the room')
    return { seat: refreshed, token }
  }
  const seatId = newId('seat')
  await dbClient().$executeRaw`
    insert into peer_room_participants (id, room_id, display_name, token_hash, user_id, is_host)
    values (${seatId}, ${room.id}, ${input.displayName}, ${tokenHash}, ${input.userId}, false)`
  const seat = (await listParticipants(room.id)).find((p) => p.id === seatId)
  if (!seat) throw new HttpError(500, 'Could not join the room')
  return { seat, token }
}

export async function startRoom(room: PeerRoomRow): Promise<PeerRoomRow> {
  assertRoomUsable(room)
  if (room.status === 'live' && room.ends_at) return room // idempotent double-click
  if (room.status === 'finished') throw new HttpError(409, 'This room has already finished.')
  const startsAt = new Date()
  const endsAt = new Date(startsAt.getTime() + room.duration_minutes * 60_000)
  // Guarded transition: only one concurrent start wins the deadline.
  const updated = await dbClient().$executeRaw`
    update peer_rooms
    set status = 'live', starts_at = ${startsAt}, ends_at = ${endsAt}, updated_at = now()
    where id = ${room.id} and status = 'lobby'`
  const fresh = await getRoomByCode(room.code)
  if (!fresh) throw new HttpError(500, 'Room vanished while starting')
  if (updated === 0 && fresh.status !== 'live') throw new HttpError(409, 'Room could not be started.')
  return fresh
}

export async function touchSeat(seatId: string): Promise<void> {
  await dbClient()
    .$executeRaw`update peer_room_participants set last_seen_at = now() where id = ${seatId}`
    .catch(() => {})
}

export async function updateSeatProgress(
  seatId: string,
  progress: { answeredCount: number; visitedCount: number; currentOrder: number | null }
): Promise<void> {
  await dbClient().$executeRaw`
    update peer_room_participants
    set answered_count = ${progress.answeredCount},
        visited_count = ${progress.visitedCount},
        current_order = ${progress.currentOrder},
        status = case when status = 'submitted' then status else 'in_progress' end,
        last_seen_at = now()
    where id = ${seatId}`
}

export async function submitSeat(
  seatId: string,
  result: {
    totalMarks: number
    maxMarks: number
    correctCount: number
    attemptedCount: number
    answeredCount: number
    answersJson: string
  }
): Promise<boolean> {
  const updated = await dbClient().$executeRaw`
    update peer_room_participants
    set status = 'submitted', submitted_at = now(), last_seen_at = now(),
        total_marks = ${result.totalMarks}, max_marks = ${result.maxMarks},
        correct_count = ${result.correctCount}, attempted_count = ${result.attemptedCount},
        answered_count = ${result.answeredCount},
        answers = ${result.answersJson}::jsonb
    where id = ${seatId} and status <> 'submitted'`
  return updated > 0
}

/** True when a signed-in user holds an unsubmitted seat in a live room —
 *  the AI assistant lockout reads this (guests are covered by the client
 *  in-test flag, same as the guest sample mock). Fails open on DB errors
 *  and on the pre-migration table-missing state. */
export async function userHasLivePeerSeat(userId: string): Promise<boolean> {
  try {
    const rows = await dbClient().$queryRaw<{ n: number }[]>`
      select count(*)::int as n
      from peer_room_participants p
      join peer_rooms r on r.id = p.room_id
      where p.user_id = ${userId} and p.status <> 'submitted'
        and r.status = 'live' and r.ends_at > now()`
    return (rows[0]?.n ?? 0) > 0
  } catch {
    return false
  }
}

// ------------------------------------------------------------ serialization

export interface LeaderboardEntry {
  participantId: string
  displayName: string
  isHost: boolean
  status: string
  answeredCount: number
  visitedCount: number
  /** Present only after that seat submits — never a live score. */
  totalMarks: number | null
  maxMarks: number | null
  correctCount: number | null
  attemptedCount: number | null
  submittedAt: string | null
  lastSeenAt: string
  isMe: boolean
}

export function leaderboardOf(
  participants: PeerParticipantRow[],
  mySeatId: string | null
): LeaderboardEntry[] {
  const entries = participants.map((p) => ({
    participantId: p.id,
    displayName: p.display_name,
    isHost: p.is_host,
    status: p.status,
    answeredCount: p.answered_count,
    visitedCount: p.visited_count,
    totalMarks: p.status === 'submitted' ? p.total_marks : null,
    maxMarks: p.status === 'submitted' ? p.max_marks : null,
    correctCount: p.status === 'submitted' ? p.correct_count : null,
    attemptedCount: p.status === 'submitted' ? p.attempted_count : null,
    submittedAt: p.submitted_at ? new Date(p.submitted_at).toISOString() : null,
    lastSeenAt: new Date(p.last_seen_at).toISOString(),
    isMe: p.id === mySeatId,
    _joinedAt: new Date(p.joined_at).getTime(),
  }))
  entries.sort((a, b) => {
    const aSub = a.status === 'submitted'
    const bSub = b.status === 'submitted'
    if (aSub !== bSub) return aSub ? -1 : 1
    if (aSub && bSub) {
      if ((b.totalMarks ?? -Infinity) !== (a.totalMarks ?? -Infinity)) {
        return (b.totalMarks ?? -Infinity) - (a.totalMarks ?? -Infinity)
      }
      if ((b.correctCount ?? 0) !== (a.correctCount ?? 0)) return (b.correctCount ?? 0) - (a.correctCount ?? 0)
      const at = a.submittedAt ? Date.parse(a.submittedAt) : Infinity
      const bt = b.submittedAt ? Date.parse(b.submittedAt) : Infinity
      if (at !== bt) return at - bt
    } else if (b.answeredCount !== a.answeredCount) {
      return b.answeredCount - a.answeredCount
    }
    return a._joinedAt - b._joinedAt
  })
  return entries.map(({ _joinedAt, ...rest }) => rest)
}

export function roomStatePayload(
  room: PeerRoomRow,
  participants: PeerParticipantRow[],
  mySeat: PeerParticipantRow | null,
  questionCount: number | null
) {
  return {
    code: room.code,
    examId: room.exam_id,
    paperTitle: room.paper_title,
    status: effectiveRoomStatus(room),
    durationMinutes: room.duration_minutes,
    startsAt: room.starts_at ? new Date(room.starts_at).toISOString() : null,
    endsAt: room.ends_at ? new Date(room.ends_at).toISOString() : null,
    expiresAt: new Date(room.expires_at).toISOString(),
    serverNow: new Date().toISOString(),
    questionCount,
    participantCount: participants.length,
    maxParticipants: ROOM_MAX_PARTICIPANTS,
    me: mySeat
      ? {
          participantId: mySeat.id,
          displayName: mySeat.display_name,
          isHost: mySeat.is_host,
          status: mySeat.status,
          totalMarks: mySeat.status === 'submitted' ? mySeat.total_marks : null,
          maxMarks: mySeat.status === 'submitted' ? mySeat.max_marks : null,
        }
      : null,
    leaderboard: leaderboardOf(participants, mySeat?.id ?? null),
  }
}
