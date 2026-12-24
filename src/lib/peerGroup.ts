// JEE NEXUS — peer group backend (migration 0021).
//
// A small trusted circle: max 5 friends, enforced on request SEND and on
// ACCEPT for BOTH sides (advisory-locked recount inside a transaction, so
// concurrent accepts cannot race past the cap). Friends share practice /
// mock / streak stats under per-user privacy toggles, enforced here on the
// server: hidden stat fields are nulled, weak chapters are opt-in, and
// search only ever returns discoverable users. Emails are never selected.
//
// Storage access for the 0021 tables is typed raw SQL, NOT Prisma
// delegates (the lib/peerRooms.ts precedent): the generated worker client
// is committed to the repo and cannot be regenerated offline, so it has no
// friendRequest/friendship/peerPrivacy/peerNotification/peerChallenge
// delegates. Existing tables (app_users, attempts, ...) still use
// delegates / the grouped raw stats queries below. Row ids are generated
// here (peerRooms newId pattern) because the DDL has no id default, and
// updated_at is bumped explicitly where Prisma @updatedAt would have.
//
// Definitions (so the UI copy can match):
// - practice* counts practice attempts only (attempts table); mocks are
//   finished CBT attempts (submitted/expired) and counted separately.
// - "today" / "week" / streak days are Asia/Kolkata calendar days.
// - Percentiles are ESTIMATES: the mock's marks/maxMarks is mapped through
//   the custom-test model in lib/percentile with a neutral difficulty mix
//   (no per-paper identity is available at this aggregation level).
// - Leaderboard score = practiceCorrect + mocks*25 + streak*5, with each
//   component dropped when the owner does not share it; score is null when
//   practice is not shared.
// - Challenge progress is measured inside the challenge window; joining a
//   challenge implies sharing that one metric with its participants.
//   metric 'marks' = best single mock total in the window; 'streak' =
//   longest run of consecutive active IST days inside the window.
import { randomBytes } from 'crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { HttpError } from '@/lib/auth'
import { estimateForCustom } from '@/lib/percentile'
import {
  REACTION_KINDS,
  addComment,
  getReactionsFor,
  listComments,
  toggleReaction,
  validateActivityKey,
  type ActivityReactionSummary,
  type ReactionKind,
} from '@/lib/profile'

export const MAX_FRIENDS = 5

export interface PeerPrivacyShape {
  discoverable: boolean
  sharePractice: boolean
  shareMocks: boolean
  shareStreak: boolean
  shareWeakChapters: boolean
}

/**
 * Privacy as sent to clients: canonical keys plus read-only mirrors under
 * the aliases the current PeerGroupView toggles use (showPractice etc.).
 * Writes accept both spellings; see updatePrivacy.
 */
export function privacyPayload(p: PeerPrivacyShape) {
  return {
    ...p,
    showPractice: p.sharePractice,
    showMocks: p.shareMocks,
    showStreak: p.shareStreak,
    showWeakChapters: p.shareWeakChapters,
  }
}

export const DEFAULT_PRIVACY: PeerPrivacyShape = {
  discoverable: true,
  sharePractice: true,
  shareMocks: true,
  shareStreak: true,
  shareWeakChapters: false,
}

export interface PeerStats {
  practiceTotal: number | null
  practiceCorrect: number | null
  accuracy: number | null // 0-100, one decimal
  practiceToday: number | null
  practiceWeek: number | null
  timeMinutes: number | null
  mocks: number | null
  bestMarks: number | null
  latestMarks: number | null
  averageMarks: number | null
  bestPercentile: number | null // estimate, see header
  latestPercentile: number | null // estimate, see header
  streak: number | null
  activeDays: number | null
  lastActiveAt: string | null
  subjectAccuracy: {
    physics: number | null
    chemistry: number | null
    mathematics: number | null
  }
}

export interface PeerBadge {
  id: string
  label: string
  desc: string
  description: string // alias of desc for the current view
  earned: boolean
}

export interface WeakChapter {
  id: string
  name: string
  subject: string
  attempted: number
  correct: number
  accuracy: number // 0-100
}

export interface RecentMock {
  id: string
  title: string
  marks: number | null
  maxMarks: number | null
  percentile: number | null // estimate
  submittedAt: string | null
}

export interface ActivityEvent {
  kind: 'practice' | 'mock'
  text: string
  at: string
  createdAt: string // alias of at for the current view
  /**
   * Stable id for reactions/comments (migration 0022):
   * '<userId>:practice:<YYYY-MM-DD>' or '<userId>:mock:<examAttemptId>'.
   */
  activityKey: string
}

interface BasicUser {
  id: string
  username: string
  name: string | null
}

type Tx = Prisma.TransactionClient
type Client = PrismaClient | Tx

const round1 = (n: number) => Math.round(n * 10) / 10
const round2 = (n: number) => Math.round(n * 100) / 100
const iso = (v: Date | string | null | undefined): string | null =>
  v == null ? null : v instanceof Date ? v.toISOString() : new Date(v).toISOString()
const displayName = (u: BasicUser) => u.name?.trim() || u.username
const canonicalPair = (a: string, b: string): [string, string] => (a < b ? [a, b] : [b, a])
const placeholders = (ids: string[], start = 1) => ids.map((_, i) => `$${start + i}`).join(',')

/** Raw-row date columns may arrive as Date or string depending on adapter. */
const toDate = (v: Date | string): Date => (v instanceof Date ? v : new Date(v))
const toDateOrNull = (v: Date | string | null): Date | null => (v == null ? null : toDate(v))

/** Ids for 0021 rows (no DB default; Prisma cuid() is unavailable raw). */
function newId(prefix: string): string {
  return `${prefix}_${randomBytes(12).toString('hex')}`
}

async function rawQuery<T>(client: Client, sql: string, ...params: unknown[]): Promise<T[]> {
  return client.$queryRawUnsafe(sql, ...params) as Promise<T[]>
}
async function rawExec(client: Client, sql: string, ...params: unknown[]): Promise<number> {
  return client.$executeRawUnsafe(sql, ...params)
}

interface FriendshipRow {
  id: string
  userAId: string
  userBId: string
  createdAt: Date
}
interface FriendRequestRow {
  id: string
  fromId: string
  toId: string
  status: string
  createdAt: Date
  updatedAt: Date
  respondedAt: Date | null
}
type RawFriendRequestRow = Omit<FriendRequestRow, 'createdAt' | 'updatedAt' | 'respondedAt'> & {
  createdAt: Date | string
  updatedAt: Date | string
  respondedAt: Date | string | null
}
const FRIEND_REQUEST_COLS = `id, from_id as "fromId", to_id as "toId", status,
  created_at as "createdAt", updated_at as "updatedAt", responded_at as "respondedAt"`
const mapFriendRequest = (r: RawFriendRequestRow): FriendRequestRow => ({
  ...r,
  createdAt: toDate(r.createdAt),
  updatedAt: toDate(r.updatedAt),
  respondedAt: toDateOrNull(r.respondedAt),
})
interface PeerNotificationRow {
  id: string
  userId: string
  actorId: string | null
  type: string
  title: string
  body: string
  entityId: string | null
  readAt: Date | null
  createdAt: Date
}

/** IST calendar date (YYYY-MM-DD) for a timestamp; IST is fixed UTC+5:30. */
function istDate(d: Date): string {
  return new Date(d.getTime() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10)
}
function shiftDate(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}
/** Current streak: consecutive active days ending today (or yesterday). */
function currentStreak(activeDaySet: Set<string>): number {
  const today = istDate(new Date())
  let cursor = activeDaySet.has(today) ? today : shiftDate(today, -1)
  if (!activeDaySet.has(cursor)) return 0
  let streak = 0
  while (activeDaySet.has(cursor)) {
    streak++
    cursor = shiftDate(cursor, -1)
  }
  return streak
}
/** Longest run of consecutive dates in a sorted YYYY-MM-DD list. */
function longestRun(sortedDays: string[]): number {
  let best = 0
  let run = 0
  let prev: string | null = null
  for (const day of sortedDays) {
    run = prev !== null && shiftDate(prev, 1) === day ? run + 1 : 1
    if (run > best) best = run
    prev = day
  }
  return best
}

/** Percentile estimate for a marks/maxMarks pair (neutral custom model). */
function percentileEstimate(marks: number | null, maxMarks: number | null): number | null {
  if (marks == null) return null
  return estimateForCustom({
    marks,
    maxMarks: maxMarks && maxMarks > 0 ? maxMarks : 300,
    // difficultyIndex 0.44 ≈ the model's neutral 0.45, so the estimate is
    // essentially the recent-session curve on the scaled score.
    mix: { easy: 30, medium: 50, tough: 20, unknown: 0 },
    subjects: 3,
    questions: 75,
    durationMinutes: 180, // 2.4 min/question = JEE Main pace, no adjustment
    accuracy: 70, // neutral, no adjustment
  }).percentile
}

// ------------------------------------------------------------------ basics

async function basicUsers(client: Client, ids: string[]): Promise<Map<string, BasicUser>> {
  const unique = [...new Set(ids)]
  if (unique.length === 0) return new Map()
  const rows = await client.user.findMany({
    where: { id: { in: unique } },
    select: { id: true, username: true, name: true },
  })
  return new Map(rows.map((u) => [u.id, u]))
}

async function privacyMap(client: Client, ids: string[]): Promise<Map<string, PeerPrivacyShape>> {
  const unique = [...new Set(ids)]
  const out = new Map<string, PeerPrivacyShape>()
  for (const id of unique) out.set(id, { ...DEFAULT_PRIVACY })
  if (unique.length === 0) return out
  const rows = await rawQuery<{ userId: string } & PeerPrivacyShape>(
    client,
    `select user_id as "userId", discoverable,
            share_practice as "sharePractice", share_mocks as "shareMocks",
            share_streak as "shareStreak", share_weak_chapters as "shareWeakChapters"
       from peer_privacy where user_id in (${placeholders(unique)})`,
    ...unique
  )
  for (const r of rows) {
    out.set(r.userId, {
      discoverable: r.discoverable,
      sharePractice: r.sharePractice,
      shareMocks: r.shareMocks,
      shareStreak: r.shareStreak,
      shareWeakChapters: r.shareWeakChapters,
    })
  }
  return out
}

async function friendRows(client: Client, userId: string): Promise<FriendshipRow[]> {
  const rows = await rawQuery<Omit<FriendshipRow, 'createdAt'> & { createdAt: Date | string }>(
    client,
    `select id, user_a_id as "userAId", user_b_id as "userBId", created_at as "createdAt"
       from friendships where user_a_id = $1 or user_b_id = $1
      order by created_at asc`,
    userId
  )
  return rows.map((r) => ({ ...r, createdAt: toDate(r.createdAt) }))
}
const otherOf = (row: { userAId: string; userBId: string }, userId: string) =>
  row.userAId === userId ? row.userBId : row.userAId

async function friendCount(client: Client, userId: string): Promise<number> {
  const rows = await rawQuery<{ n: number }>(
    client,
    `select count(*)::int as n from friendships where user_a_id = $1 or user_b_id = $1`,
    userId
  )
  return rows[0]?.n ?? 0
}

async function areFriends(client: Client, a: string, b: string): Promise<boolean> {
  const [userAId, userBId] = canonicalPair(a, b)
  const rows = await rawQuery<{ id: string }>(
    client,
    `select id from friendships where user_a_id = $1 and user_b_id = $2 limit 1`,
    userAId,
    userBId
  )
  return rows.length > 0
}

/**
 * Serialize cap-sensitive writes per user pair. Locks are taken in sorted
 * order inside the transaction, so two concurrent accepts involving the
 * same user cannot both observe "4 friends" and both insert a 5th/6th.
 */
async function lockUsers(tx: Tx, a: string, b: string): Promise<void> {
  const [first, second] = canonicalPair(a, b)
  // Sequential $executeRaw (not one $queryRaw): lock order is guaranteed,
  // and the void result never has to be deserialized by Prisma.
  await tx.$executeRaw`select pg_advisory_xact_lock(hashtextextended(${first}, 0))`
  await tx.$executeRaw`select pg_advisory_xact_lock(hashtextextended(${second}, 0))`
}

interface NotifyInput {
  userId: string
  actorId: string | null
  type: string
  title: string
  body: string
  entityId?: string | null
}
async function notify(client: Client, rows: NotifyInput[]): Promise<void> {
  // One insert per recipient (<=5 friends); every caller runs inside a
  // transaction, so this stays atomic with the action that caused it.
  for (const r of rows) {
    await rawExec(
      client,
      `insert into peer_notifications (id, user_id, actor_id, type, title, body, entity_id)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      newId('notification'),
      r.userId,
      r.actorId,
      r.type,
      r.title,
      r.body,
      r.entityId ?? null
    )
  }
}

async function friendRequestById(
  client: Client,
  id: string
): Promise<FriendRequestRow | null> {
  const rows = await rawQuery<RawFriendRequestRow>(
    client,
    `select ${FRIEND_REQUEST_COLS} from friend_requests where id = $1 limit 1`,
    id
  )
  return rows[0] ? mapFriendRequest(rows[0]) : null
}

async function friendRequestBetween(
  client: Client,
  fromId: string,
  toId: string
): Promise<FriendRequestRow | null> {
  const rows = await rawQuery<RawFriendRequestRow>(
    client,
    `select ${FRIEND_REQUEST_COLS} from friend_requests
      where from_id = $1 and to_id = $2 limit 1`,
    fromId,
    toId
  )
  return rows[0] ? mapFriendRequest(rows[0]) : null
}

/** Pending requests in one direction, newest first (GET payload lists). */
async function pendingRequests(
  client: Client,
  direction: 'incoming' | 'outgoing',
  meId: string
): Promise<FriendRequestRow[]> {
  const col = direction === 'incoming' ? 'to_id' : 'from_id'
  const rows = await rawQuery<RawFriendRequestRow>(
    client,
    `select ${FRIEND_REQUEST_COLS} from friend_requests
      where ${col} = $1 and status = 'pending'
      order by created_at desc limit 20`,
    meId
  )
  return rows.map(mapFriendRequest)
}

async function recentNotifications(
  client: Client,
  userId: string
): Promise<PeerNotificationRow[]> {
  const rows = await rawQuery<
    Omit<PeerNotificationRow, 'readAt' | 'createdAt'> & {
      readAt: Date | string | null
      createdAt: Date | string
    }
  >(
    client,
    `select id, user_id as "userId", actor_id as "actorId", type, title, body,
            entity_id as "entityId", read_at as "readAt", created_at as "createdAt"
       from peer_notifications where user_id = $1
      order by created_at desc limit 30`,
    userId
  )
  return rows.map((r) => ({
    ...r,
    readAt: toDateOrNull(r.readAt),
    createdAt: toDate(r.createdAt),
  }))
}

async function unreadNotificationCount(client: Client, userId: string): Promise<number> {
  const rows = await rawQuery<{ n: number }>(
    client,
    `select count(*)::int as n from peer_notifications
      where user_id = $1 and read_at is null`,
    userId
  )
  return rows[0]?.n ?? 0
}

// ------------------------------------------------------------------- stats

interface InternalStats {
  practiceTotal: number
  practiceCorrect: number
  accuracy: number | null
  practiceToday: number
  practiceWeek: number
  timeMinutes: number
  mocks: number
  bestMarks: number | null
  latestMarks: number | null
  averageMarks: number | null
  bestPercentile: number | null
  latestPercentile: number | null
  streak: number
  activeDays: number
  lastActiveAt: string | null
  subjectAccuracy: PeerStats['subjectAccuracy']
  subjectAttempted: Record<string, number>
  weakChapters: WeakChapter[]
  recentMocks: RecentMock[]
  /** unfiltered recent events; privacy filtering happens at assembly */
  practiceEvents: ActivityEvent[]
  mockEvents: ActivityEvent[]
}

const emptyInternal = (): InternalStats => ({
  practiceTotal: 0,
  practiceCorrect: 0,
  accuracy: null,
  practiceToday: 0,
  practiceWeek: 0,
  timeMinutes: 0,
  mocks: 0,
  bestMarks: null,
  latestMarks: null,
  averageMarks: null,
  bestPercentile: null,
  latestPercentile: null,
  streak: 0,
  activeDays: 0,
  lastActiveAt: null,
  subjectAccuracy: { physics: null, chemistry: null, mathematics: null },
  subjectAttempted: {},
  weakChapters: [],
  recentMocks: [],
  practiceEvents: [],
  mockEvents: [],
})

interface PracticeAggRow {
  userId: string
  total: number
  correct: number
  today: number
  week: number
  timeSeconds: number
}
interface SubjectAggRow {
  userId: string
  subjectKey: string
  attempted: number
  correct: number
}
interface WeakRow {
  userId: string
  chapterId: string
  chapterName: string
  subjectName: string
  attempted: number
  correct: number
}
interface MockAggRow {
  userId: string
  mocks: number
  bestMarks: number | null
  averageMarks: number | null
  bestRatio: number | null
}
interface MockRow {
  userId: string
  id: string
  title: string
  totalMarks: number | null
  maxMarks: number | null
  submittedAt: Date | string | null
  startedAt: Date | string
}
interface DayRow {
  userId: string
  day: string
}
interface ActivityAggRow {
  userId: string
  activeDays: number
  lastActiveAt: Date | string | null
}
interface PracticeDayRow {
  userId: string
  day: string
  n: number
  correct: number
  at: Date | string
}

/**
 * Full (unfiltered) stats for a handful of users (me + ≤5 friends) in a
 * fixed set of grouped SQL queries — no per-user loops, no raw row pulls.
 */
async function computeStats(
  client: Client,
  ids: string[],
  names: Map<string, BasicUser>
): Promise<Map<string, InternalStats>> {
  const out = new Map<string, InternalStats>(ids.map((id) => [id, emptyInternal()]))
  if (ids.length === 0) return out
  const ph = placeholders(ids)
  const istToday = `(now() at time zone 'Asia/Kolkata')::date`
  const istDay = (col: string) => `(${col} at time zone 'Asia/Kolkata')::date`

  const [
    practiceAgg,
    subjectAgg,
    weakRows,
    mockAgg,
    latestMocks,
    recentMocks,
    mockTime,
    recentDays,
    activityAgg,
    practiceDays,
  ] = await Promise.all([
    client.$queryRawUnsafe(
      `select user_id as "userId",
              count(*)::int as total,
              count(*) filter (where is_correct = true)::int as correct,
              count(*) filter (where ${istDay('created_at')} = ${istToday})::int as today,
              count(*) filter (where ${istDay('created_at')} >= ${istToday} - 6)::int as week,
              coalesce(sum(time_spent_seconds), 0)::int as "timeSeconds"
         from attempts where user_id in (${ph}) group by user_id`,
      ...ids
    ) as Promise<PracticeAggRow[]>,
    client.$queryRawUnsafe(
      `select a.user_id as "userId", s.key as "subjectKey",
              count(*)::int as attempted,
              count(*) filter (where a.is_correct = true)::int as correct
         from attempts a
         join questions q on q.id = a.question_id
         join subjects s on s.id = q.subject_id
        where a.user_id in (${ph})
        group by a.user_id, s.key`,
      ...ids
    ) as Promise<SubjectAggRow[]>,
    // Weak chapters: lowest accuracy first, min 4 attempts so one unlucky
    // question cannot brand a chapter "weak"; top 5 per user.
    client.$queryRawUnsafe(
      `select * from (
         select a.user_id as "userId", c.id as "chapterId", c.name as "chapterName",
                s.name as "subjectName",
                count(*)::int as attempted,
                count(*) filter (where a.is_correct = true)::int as correct,
                row_number() over (
                  partition by a.user_id
                  order by (count(*) filter (where a.is_correct = true))::float / count(*) asc,
                           count(*) desc
                ) as rn
           from attempts a
           join questions q on q.id = a.question_id
           join chapters c on c.id = q.chapter_id
           join subjects s on s.id = q.subject_id
          where a.user_id in (${ph})
          group by a.user_id, c.id, c.name, s.name
         having count(*) >= 4
       ) w where rn <= 5 order by "userId", rn`,
      ...ids
    ) as Promise<WeakRow[]>,
    client.$queryRawUnsafe(
      `select user_id as "userId",
              count(*)::int as mocks,
              max(total_marks) as "bestMarks",
              avg(total_marks) as "averageMarks",
              max(case when max_marks > 0 then total_marks / max_marks end) as "bestRatio"
         from exam_attempts
        where user_id in (${ph}) and status in ('submitted', 'expired')
        group by user_id`,
      ...ids
    ) as Promise<MockAggRow[]>,
    client.$queryRawUnsafe(
      `select distinct on (ea.user_id)
              ea.user_id as "userId", ea.id, e.title,
              ea.total_marks as "totalMarks", ea.max_marks as "maxMarks",
              ea.submitted_at as "submittedAt", ea.started_at as "startedAt"
         from exam_attempts ea join exams e on e.id = ea.exam_id
        where ea.user_id in (${ph}) and ea.status in ('submitted', 'expired')
        order by ea.user_id, coalesce(ea.submitted_at, ea.started_at) desc`,
      ...ids
    ) as Promise<MockRow[]>,
    client.$queryRawUnsafe(
      `select * from (
         select ea.user_id as "userId", ea.id, e.title,
                ea.total_marks as "totalMarks", ea.max_marks as "maxMarks",
                ea.submitted_at as "submittedAt", ea.started_at as "startedAt",
                row_number() over (
                  partition by ea.user_id
                  order by coalesce(ea.submitted_at, ea.started_at) desc
                ) as rn
           from exam_attempts ea join exams e on e.id = ea.exam_id
          where ea.user_id in (${ph}) and ea.status in ('submitted', 'expired')
       ) m where rn <= 3 order by "userId", rn`,
      ...ids
    ) as Promise<MockRow[]>,
    client.$queryRawUnsafe(
      `select ea.user_id as "userId",
              coalesce(sum(a.time_spent_seconds), 0)::int as "timeSeconds"
         from exam_attempt_answers a
         join exam_attempts ea on ea.id = a.exam_attempt_id
        where ea.user_id in (${ph}) and ea.status in ('submitted', 'expired')
        group by ea.user_id`,
      ...ids
    ) as Promise<{ userId: string; timeSeconds: number }[]>,
    // Distinct active IST days, last 400 days (enough for any live streak).
    client.$queryRawUnsafe(
      `select user_id as "userId", day::text as day from (
         select user_id, ${istDay('created_at')} as day from attempts
          where user_id in (${ph}) and created_at >= now() - interval '400 days'
         union
         select user_id, ${istDay('coalesce(submitted_at, started_at)')} as day
           from exam_attempts
          where user_id in (${ph}) and status in ('submitted', 'expired')
            and coalesce(submitted_at, started_at) >= now() - interval '400 days'
       ) d`,
      ...ids
    ) as Promise<DayRow[]>,
    client.$queryRawUnsafe(
      `select user_id as "userId",
              count(distinct day)::int as "activeDays",
              max(at) as "lastActiveAt"
         from (
           select user_id, ${istDay('created_at')} as day, created_at as at
             from attempts where user_id in (${ph})
           union all
           select user_id, ${istDay('coalesce(submitted_at, started_at)')} as day,
                  coalesce(submitted_at, started_at) as at
             from exam_attempts
            where user_id in (${ph}) and status in ('submitted', 'expired')
         ) d group by user_id`,
      ...ids
    ) as Promise<ActivityAggRow[]>,
    // Practice-day events for the feed / per-friend activity (last 14 days).
    client.$queryRawUnsafe(
      `select user_id as "userId", ${istDay('created_at')}::text as day,
              count(*)::int as n,
              count(*) filter (where is_correct = true)::int as correct,
              max(created_at) as at
         from attempts
        where user_id in (${ph}) and created_at >= now() - interval '14 days'
        group by user_id, ${istDay('created_at')}
        order by at desc`,
      ...ids
    ) as Promise<PracticeDayRow[]>,
  ])

  for (const r of practiceAgg) {
    const s = out.get(r.userId)!
    s.practiceTotal = r.total
    s.practiceCorrect = r.correct
    s.accuracy = r.total > 0 ? round1((r.correct / r.total) * 100) : null
    s.practiceToday = r.today
    s.practiceWeek = r.week
    s.timeMinutes = Math.round(r.timeSeconds / 60)
  }
  for (const r of subjectAgg) {
    const s = out.get(r.userId)!
    s.subjectAttempted[r.subjectKey] = r.attempted
    if (r.subjectKey === 'physics' || r.subjectKey === 'chemistry' || r.subjectKey === 'mathematics') {
      s.subjectAccuracy[r.subjectKey] =
        r.attempted > 0 ? round1((r.correct / r.attempted) * 100) : null
    }
  }
  for (const r of weakRows) {
    out.get(r.userId)!.weakChapters.push({
      id: r.chapterId,
      name: r.chapterName,
      subject: r.subjectName,
      attempted: r.attempted,
      correct: r.correct,
      accuracy: round1((r.correct / r.attempted) * 100),
    })
  }
  for (const r of mockAgg) {
    const s = out.get(r.userId)!
    s.mocks = r.mocks
    s.bestMarks = r.bestMarks == null ? null : round1(r.bestMarks)
    s.averageMarks = r.averageMarks == null ? null : round1(r.averageMarks)
    // Percentile is monotonic in marks/maxMarks, so the best ratio gives
    // the best percentile even when papers have different max marks.
    s.bestPercentile =
      r.bestRatio == null ? null : percentileEstimate(r.bestRatio * 300, 300)
  }
  for (const r of latestMocks) {
    const s = out.get(r.userId)!
    s.latestMarks = r.totalMarks == null ? null : round1(r.totalMarks)
    s.latestPercentile = percentileEstimate(r.totalMarks, r.maxMarks)
  }
  for (const r of recentMocks) {
    const s = out.get(r.userId)!
    const submittedAt = iso(r.submittedAt ?? r.startedAt)
    s.recentMocks.push({
      id: r.id,
      title: r.title,
      marks: r.totalMarks == null ? null : round1(r.totalMarks),
      maxMarks: r.maxMarks == null ? null : round1(r.maxMarks),
      percentile: percentileEstimate(r.totalMarks, r.maxMarks),
      submittedAt,
    })
    if (submittedAt && Date.now() - Date.parse(submittedAt) <= 14 * 86_400_000) {
      const who = names.get(r.userId)
      const label = who ? displayName(who) : 'A friend'
      const score =
        r.totalMarks == null
          ? ''
          : ` scored ${round1(r.totalMarks)}${r.maxMarks ? `/${round1(r.maxMarks)}` : ''} in`
      s.mockEvents.push({
        kind: 'mock',
        text: `${label}${score} ${r.title}`,
        at: submittedAt,
        createdAt: submittedAt,
        activityKey: `${r.userId}:mock:${r.id}`,
      })
    }
  }
  for (const r of mockTime) {
    out.get(r.userId)!.timeMinutes += Math.round(r.timeSeconds / 60)
  }
  const daysByUser = new Map<string, Set<string>>()
  for (const r of recentDays) {
    const set = daysByUser.get(r.userId) ?? new Set<string>()
    set.add(r.day)
    daysByUser.set(r.userId, set)
  }
  for (const [userId, set] of daysByUser) {
    out.get(userId)!.streak = currentStreak(set)
  }
  for (const r of activityAgg) {
    const s = out.get(r.userId)!
    s.activeDays = r.activeDays
    s.lastActiveAt = iso(r.lastActiveAt)
  }
  for (const r of practiceDays) {
    const who = names.get(r.userId)
    const label = who ? displayName(who) : 'A friend'
    const at = iso(r.at)!
    out.get(r.userId)!.practiceEvents.push({
      kind: 'practice',
      text: `${label} practised ${r.n} question${r.n === 1 ? '' : 's'} (${r.correct} correct)`,
      at,
      createdAt: at,
      activityKey: `${r.userId}:practice:${r.day}`,
    })
  }
  return out
}

/** Apply a friend's privacy toggles: hidden fields become null / empty. */
function filterStats(s: InternalStats, p: PeerPrivacyShape, isMe: boolean): PeerStats {
  const practice = isMe || p.sharePractice
  const mocks = isMe || p.shareMocks
  const streak = isMe || p.shareStreak
  return {
    practiceTotal: practice ? s.practiceTotal : null,
    practiceCorrect: practice ? s.practiceCorrect : null,
    accuracy: practice ? s.accuracy : null,
    practiceToday: practice ? s.practiceToday : null,
    practiceWeek: practice ? s.practiceWeek : null,
    timeMinutes: practice ? s.timeMinutes : null,
    mocks: mocks ? s.mocks : null,
    bestMarks: mocks ? s.bestMarks : null,
    latestMarks: mocks ? s.latestMarks : null,
    averageMarks: mocks ? s.averageMarks : null,
    bestPercentile: mocks ? s.bestPercentile : null,
    latestPercentile: mocks ? s.latestPercentile : null,
    streak: streak ? s.streak : null,
    activeDays: streak ? s.activeDays : null,
    // Presence is part of the streak/activity share.
    lastActiveAt: streak ? s.lastActiveAt : null,
    subjectAccuracy: practice
      ? { ...s.subjectAccuracy }
      : { physics: null, chemistry: null, mathematics: null },
  }
}

type BadgeCategory = 'practice' | 'mocks' | 'streak'
interface InternalBadge extends Omit<PeerBadge, 'description'> {
  category: BadgeCategory
}

function computeBadges(s: InternalStats): InternalBadge[] {
  const allSubjects =
    (s.subjectAttempted.physics ?? 0) >= 20 &&
    (s.subjectAttempted.chemistry ?? 0) >= 20 &&
    (s.subjectAttempted.mathematics ?? 0) >= 20
  const defs: [string, string, string, BadgeCategory, boolean][] = [
    ['first-steps', 'First Steps', 'Practise your first question', 'practice', s.practiceTotal >= 1],
    ['practice-100', 'Century', 'Practise 100 questions', 'practice', s.practiceTotal >= 100],
    ['practice-500', 'Grinder', 'Practise 500 questions', 'practice', s.practiceTotal >= 500],
    ['practice-1000', 'Thousand Club', 'Practise 1,000 questions', 'practice', s.practiceTotal >= 1000],
    ['correct-500', 'Sharpshooter', 'Get 500 practice answers correct', 'practice', s.practiceCorrect >= 500],
    [
      'accuracy-90',
      'Precision',
      '90% practice accuracy over 50+ questions',
      'practice',
      s.practiceTotal >= 50 && (s.accuracy ?? 0) >= 90,
    ],
    ['all-rounder', 'All-Rounder', 'Practise 20+ questions in each subject', 'practice', allSubjects],
    ['week-warrior', 'Week Warrior', 'Practise 100 questions in 7 days', 'practice', s.practiceWeek >= 100],
    ['streak-7', 'On Fire', '7-day study streak', 'streak', s.streak >= 7],
    ['streak-30', 'Unstoppable', '30-day study streak', 'streak', s.streak >= 30],
    ['mock-debut', 'Mock Debut', 'Finish your first mock test', 'mocks', s.mocks >= 1],
    ['mock-10', 'Mock Veteran', 'Finish 10 mock tests', 'mocks', s.mocks >= 10],
    ['marks-150', '150 Club', 'Score 150+ in a mock', 'mocks', (s.bestMarks ?? 0) >= 150],
    ['marks-200', '200 Club', 'Score 200+ in a mock', 'mocks', (s.bestMarks ?? 0) >= 200],
    ['marks-250', '250 Club', 'Score 250+ in a mock', 'mocks', (s.bestMarks ?? 0) >= 250],
  ]
  return defs.map(([id, label, desc, category, earned]) => ({ id, label, desc, category, earned }))
}

/** Badges leak milestones, so they follow the same toggles as the stats. */
function filterBadges(s: InternalStats, p: PeerPrivacyShape, isMe: boolean): PeerBadge[] {
  return computeBadges(s)
    .filter(
      (b) =>
        isMe ||
        (b.category === 'practice' && p.sharePractice) ||
        (b.category === 'mocks' && p.shareMocks) ||
        (b.category === 'streak' && p.shareStreak)
    )
    .map(({ id, label, desc, earned }) => ({ id, label, desc, description: desc, earned }))
}

function filterActivity(s: InternalStats, p: PeerPrivacyShape, isMe: boolean): ActivityEvent[] {
  const events = [
    ...(isMe || p.sharePractice ? s.practiceEvents : []),
    ...(isMe || p.shareMocks ? s.mockEvents : []),
  ]
  return events.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 10)
}

// -------------------------------------------------------------- challenges

export type ChallengeKind = 'duel' | 'group'
export type ChallengeMetric = 'practice' | 'correct' | 'mocks' | 'marks' | 'streak' | 'minutes'
export const CHALLENGE_METRICS: ChallengeMetric[] = ['practice', 'correct', 'mocks', 'marks', 'streak', 'minutes']
const METRIC_TARGET_MAX: Record<ChallengeMetric, number> = {
  practice: 10_000,
  correct: 10_000,
  mocks: 100,
  marks: 300,
  streak: 365,
  minutes: 50_000,
}

interface ChallengeRow {
  id: string
  creatorId: string
  kind: string
  title: string
  metric: string
  target: number
  startsAt: Date
  endsAt: Date
  participants: { userId: string; joinedAt: Date }[]
}

/** Progress per participant for one challenge, inside its window. */
async function challengeProgress(
  client: Client,
  challenge: ChallengeRow
): Promise<Map<string, number>> {
  const ids = challenge.participants.map((p) => p.userId)
  const out = new Map<string, number>(ids.map((id) => [id, 0]))
  if (ids.length === 0) return out
  const ph = placeholders(ids)
  const startIso = challenge.startsAt.toISOString()
  const endIso = new Date(Math.min(challenge.endsAt.getTime(), Date.now())).toISOString()
  const metric = challenge.metric as ChallengeMetric

  if (metric === 'streak') {
    const rows = (await client.$queryRawUnsafe(
      `select user_id as "userId", day::text as day from (
         select user_id, (created_at at time zone 'Asia/Kolkata')::date as day
           from attempts
          where user_id in (${ph}) and created_at >= $${ids.length + 1}::timestamptz
            and created_at <= $${ids.length + 2}::timestamptz
         union
         select user_id, (coalesce(submitted_at, started_at) at time zone 'Asia/Kolkata')::date as day
           from exam_attempts
          where user_id in (${ph}) and status in ('submitted', 'expired')
            and coalesce(submitted_at, started_at) >= $${ids.length + 1}::timestamptz
            and coalesce(submitted_at, started_at) <= $${ids.length + 2}::timestamptz
       ) d order by "userId", day`,
      ...ids,
      startIso,
      endIso
    )) as DayRow[]
    const byUser = new Map<string, string[]>()
    for (const r of rows) {
      const list = byUser.get(r.userId) ?? []
      list.push(r.day)
      byUser.set(r.userId, list)
    }
    for (const [userId, days] of byUser) out.set(userId, longestRun(days))
    return out
  }

  if (metric === 'minutes') {
    // Study minutes in the window: practice time + graded mock-answer time.
    const rows = (await client.$queryRawUnsafe(
      `select user_id as "userId", round(sum(seconds) / 60.0, 1)::float as value from (
         select user_id, time_spent_seconds as seconds from attempts
          where user_id in (${ph})
            and created_at >= $${ids.length + 1}::timestamptz
            and created_at <= $${ids.length + 2}::timestamptz
         union all
         select ea.user_id, a.time_spent_seconds
           from exam_attempt_answers a
           join exam_attempts ea on ea.id = a.exam_attempt_id
          where ea.user_id in (${ph}) and ea.status in ('submitted', 'expired')
            and coalesce(ea.submitted_at, ea.started_at) >= $${ids.length + 1}::timestamptz
            and coalesce(ea.submitted_at, ea.started_at) <= $${ids.length + 2}::timestamptz
       ) t group by user_id`,
      ...ids,
      startIso,
      endIso
    )) as { userId: string; value: number }[]
    for (const r of rows) out.set(r.userId, round2(r.value))
    return out
  }

  const sql =
    metric === 'practice' || metric === 'correct'
      ? `select user_id as "userId",
                count(*)${metric === 'correct' ? ' filter (where is_correct = true)' : ''}::float as value
           from attempts
          where user_id in (${ph})
            and created_at >= $${ids.length + 1}::timestamptz
            and created_at <= $${ids.length + 2}::timestamptz
          group by user_id`
      : metric === 'mocks'
        ? `select user_id as "userId", count(*)::float as value
             from exam_attempts
            where user_id in (${ph}) and status in ('submitted', 'expired')
              and coalesce(submitted_at, started_at) >= $${ids.length + 1}::timestamptz
              and coalesce(submitted_at, started_at) <= $${ids.length + 2}::timestamptz
            group by user_id`
        : // marks: best single mock total in the window
          `select user_id as "userId", coalesce(max(total_marks), 0)::float as value
             from exam_attempts
            where user_id in (${ph}) and status in ('submitted', 'expired')
              and coalesce(submitted_at, started_at) >= $${ids.length + 1}::timestamptz
              and coalesce(submitted_at, started_at) <= $${ids.length + 2}::timestamptz
            group by user_id`
  const rows = (await client.$queryRawUnsafe(sql, ...ids, startIso, endIso)) as {
    userId: string
    value: number
  }[]
  for (const r of rows) out.set(r.userId, round2(r.value))
  return out
}

async function visibleChallenges(
  client: Client,
  meId: string,
  friendIds: string[]
): Promise<ChallengeRow[]> {
  const circle = [meId, ...friendIds]
  const since = new Date(Date.now() - 7 * 86_400_000) // keep a week of finished ones
  const ph = placeholders(circle)
  const rows = await rawQuery<
    Omit<ChallengeRow, 'startsAt' | 'endsAt' | 'participants'> & {
      startsAt: Date | string
      endsAt: Date | string
    }
  >(
    client,
    `select c.id, c.creator_id as "creatorId", c.kind, c.title, c.metric, c.target,
            c.starts_at as "startsAt", c.ends_at as "endsAt"
       from peer_challenges c
      where c.ends_at >= $${circle.length + 1}::timestamptz
        and (c.creator_id in (${ph})
             or exists (select 1 from peer_challenge_participants p
                         where p.challenge_id = c.id and p.user_id in (${ph})))
      order by c.starts_at desc limit 15`,
    ...circle,
    since.toISOString()
  )
  if (rows.length === 0) return []
  const challengeIds = rows.map((r) => r.id)
  const seats = await rawQuery<{
    challengeId: string
    userId: string
    joinedAt: Date | string
  }>(
    client,
    `select challenge_id as "challengeId", user_id as "userId", joined_at as "joinedAt"
       from peer_challenge_participants
      where challenge_id in (${placeholders(challengeIds)})
      order by joined_at asc`,
    ...challengeIds
  )
  const seatsByChallenge = new Map<string, { userId: string; joinedAt: Date }[]>()
  for (const seat of seats) {
    const list = seatsByChallenge.get(seat.challengeId) ?? []
    list.push({ userId: seat.userId, joinedAt: toDate(seat.joinedAt) })
    seatsByChallenge.set(seat.challengeId, list)
  }
  return rows.map((r) => ({
    ...r,
    startsAt: toDate(r.startsAt),
    endsAt: toDate(r.endsAt),
    participants: seatsByChallenge.get(r.id) ?? [],
  }))
}

// --------------------------------------------------------------------- GET

export async function getPeerGroup(client: PrismaClient, me: BasicUser, query: string | null) {
  const friendships = await friendRows(client, me.id)
  const friendIds = friendships.map((f) => otherOf(f, me.id))
  const sinceByFriend = new Map(friendships.map((f) => [otherOf(f, me.id), f.createdAt]))
  const circleIds = [me.id, ...friendIds]

  // Names first: feed/activity text embeds them.
  const users = await basicUsers(client, circleIds)
  users.set(me.id, { id: me.id, username: me.username, name: me.name })
  const [privacy, circleStats, incomingRows, outgoingRows, notificationRows, unread, challenges] =
    await Promise.all([
      privacyMap(client, circleIds),
      computeStats(client, circleIds, users),
      pendingRequests(client, 'incoming', me.id),
      pendingRequests(client, 'outgoing', me.id),
      recentNotifications(client, me.id),
      unreadNotificationCount(client, me.id),
      visibleChallenges(client, me.id, friendIds),
    ])

  const personPayload = (id: string, isMe: boolean) => {
    const u = users.get(id) ?? { id, username: 'unknown', name: null }
    const p = privacy.get(id) ?? { ...DEFAULT_PRIVACY }
    const s = circleStats.get(id) ?? emptyInternal()
    return {
      id: u.id,
      username: u.username,
      name: u.name,
      privacy: privacyPayload(p),
      stats: filterStats(s, p, isMe),
      badges: filterBadges(s, p, isMe),
      recentMocks: isMe || p.shareMocks ? s.recentMocks : [],
      weakChapters: isMe || p.shareWeakChapters ? s.weakChapters : [],
      activity: filterActivity(s, p, isMe),
    }
  }

  const mePayload = personPayload(me.id, true)
  const friends = friendIds.map((id) => ({
    ...personPayload(id, false),
    since: iso((sinceByFriend.get(id) as Date | undefined) ?? null),
  }))

  // Leaderboard + streak board over me + friends, privacy-filtered.
  const boardRows = circleIds.map((id) => {
    const isMe = id === me.id
    const u = users.get(id) ?? { id, username: 'unknown', name: null }
    const p = privacy.get(id) ?? { ...DEFAULT_PRIVACY }
    const s = circleStats.get(id) ?? emptyInternal()
    const filtered = filterStats(s, p, isMe)
    const score =
      isMe || p.sharePractice
        ? s.practiceCorrect +
          (isMe || p.shareMocks ? s.mocks * 25 : 0) +
          (isMe || p.shareStreak ? s.streak * 5 : 0)
        : null
    return { id, username: u.username, name: u.name, isMe, score, ...filtered, stats: filtered }
  })
  const leaderboard = [...boardRows]
    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || (b.accuracy ?? -1) - (a.accuracy ?? -1))
    .map((row, i) => ({ ...row, rank: i + 1 }))
  const streakBoard = [...boardRows]
    .sort((a, b) => (b.streak ?? -1) - (a.streak ?? -1) || (b.activeDays ?? -1) - (a.activeDays ?? -1))
    .map((row, i) => ({
      id: row.id,
      username: row.username,
      name: row.name,
      isMe: row.isMe,
      rank: i + 1,
      streak: row.streak,
      activeDays: row.activeDays,
      practiceToday: row.practiceToday,
      lastActiveAt: row.lastActiveAt,
      stats: row.stats,
    }))

  // Feed: recent practice days + mocks across the circle, privacy-filtered,
  // each item carrying its reaction summary + comment count (0022). The
  // social layer is additive: if those tables are ever unavailable the feed
  // still renders with zeroed counts instead of failing the whole payload.
  const baseFeed = circleIds
    .flatMap((id) => {
      const isMe = id === me.id
      const u = users.get(id) ?? { id, username: 'unknown', name: null }
      const p = privacy.get(id) ?? { ...DEFAULT_PRIVACY }
      return filterActivity(circleStats.get(id) ?? emptyInternal(), p, isMe).map((e) => ({
        id: e.activityKey,
        activityKey: e.activityKey,
        userId: id,
        targetUserId: id,
        username: u.username,
        name: u.name,
        kind: e.kind,
        text: e.text,
        at: e.at,
        createdAt: e.at,
      }))
    })
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 30)
  const reactionSummaries: Record<string, ActivityReactionSummary> =
    baseFeed.length === 0
      ? {}
      : await getReactionsFor(
          client,
          baseFeed.map((f) => f.activityKey),
          me.id
        ).catch(() => ({}))
  const feed = baseFeed.map((f) => {
    const s = reactionSummaries[f.activityKey]
    return {
      ...f,
      reactions: {
        total: s?.total ?? 0,
        counts: s?.counts ?? { kudos: 0, fire: 0, clap: 0, strong: 0 },
        mine: s?.mine ?? [],
        reactors: s?.reactors ?? [],
      },
      commentCount: s?.commentCount ?? 0,
    }
  })

  // Requests + notifications need the other party's basic identity.
  const otherIds = [
    ...incomingRows.map((r) => r.fromId),
    ...outgoingRows.map((r) => r.toId),
    ...notificationRows.map((n) => n.actorId).filter((x): x is string => x !== null),
    ...challenges.map((c) => c.creatorId),
    ...challenges.flatMap((c) => c.participants.map((p) => p.userId)),
  ]
  const others = await basicUsers(client, otherIds.filter((id) => !users.has(id)))
  const basicOf = (id: string): BasicUser =>
    users.get(id) ?? others.get(id) ?? { id, username: 'unknown', name: null }

  const progressByChallenge = await Promise.all(
    challenges.map((c) => challengeProgress(client, c))
  )
  const now = Date.now()
  const challengePayloads = challenges.map((c, i) => {
    const progress = progressByChallenge[i]
    const participants = c.participants
      .map((p) => {
        const u = basicOf(p.userId)
        return {
          id: u.id,
          username: u.username,
          name: u.name,
          progress: progress.get(p.userId) ?? 0,
          joinedAt: iso(p.joinedAt),
        }
      })
      .sort((a, b) => b.progress - a.progress)
    const creator = basicOf(c.creatorId)
    return {
      id: c.id,
      kind: c.kind,
      title: c.title,
      metric: c.metric,
      target: c.target,
      startsAt: iso(c.startsAt),
      endsAt: iso(c.endsAt),
      status: c.endsAt.getTime() > now ? 'active' : 'ended',
      creatorId: c.creatorId,
      creator: { id: creator.id, username: creator.username, name: creator.name },
      participants,
      myProgress: progress.has(me.id) ? (progress.get(me.id) ?? 0) : null,
      joined: c.participants.some((p) => p.userId === me.id),
      groupProgress: round2(participants.reduce((sum, p) => sum + p.progress, 0)),
    }
  })

  const search = query ? await searchUsers(client, me.id, friendIds, query) : []

  return {
    me: mePayload,
    friends,
    friendCount: friendIds.length,
    maxFriends: MAX_FRIENDS,
    incoming: incomingRows.map((r) => {
      const u = basicOf(r.fromId)
      return {
        id: r.id,
        from: { id: u.id, username: u.username, name: u.name },
        createdAt: iso(r.createdAt),
      }
    }),
    outgoing: outgoingRows.map((r) => {
      const u = basicOf(r.toId)
      return {
        id: r.id,
        to: { id: u.id, username: u.username, name: u.name },
        createdAt: iso(r.createdAt),
      }
    }),
    search,
    notifications: notificationRows.map((n) => {
      const actor = n.actorId ? basicOf(n.actorId) : null
      return {
        id: n.id,
        type: n.type,
        title: n.title,
        body: n.body,
        entityId: n.entityId,
        readAt: iso(n.readAt),
        createdAt: iso(n.createdAt),
        actor: actor ? { id: actor.id, username: actor.username, name: actor.name } : null,
      }
    }),
    unread,
    leaderboard,
    streakBoard,
    feed,
    challenges: challengePayloads,
  }
}

/**
 * Discoverable users matching a username/name fragment. A missing privacy
 * row means discoverable (the default), hence the NOT EXISTS shape.
 */
async function searchUsers(
  client: Client,
  meId: string,
  friendIds: string[],
  query: string
): Promise<{ id: string; username: string; name: string | null; relation: string }[]> {
  const q = query.trim()
  if (q.length < 2 || q.length > 64) return []
  const rows = (await client.$queryRawUnsafe(
    `select u.id, u.username, u.name
       from app_users u
      where u.id <> $1
        and (u.username ilike $2 or coalesce(u.name, '') ilike $2)
        and not exists (
          select 1 from peer_privacy p where p.user_id = u.id and p.discoverable = false
        )
      order by (lower(u.username) = lower($3)) desc, u.username asc
      limit 10`,
    meId,
    `%${q.replace(/[%_\\]/g, '\\$&')}%`,
    q
  )) as BasicUser[]
  if (rows.length === 0) return []
  const candidateIds = rows.map((r) => r.id)
  const pending = await rawQuery<{ fromId: string; toId: string }>(
    client,
    `select from_id as "fromId", to_id as "toId" from friend_requests
      where status = 'pending'
        and ((from_id = $1 and to_id in (${placeholders(candidateIds, 2)}))
             or (to_id = $1 and from_id in (${placeholders(candidateIds, 2)})))`,
    meId,
    ...candidateIds
  )
  const friendSet = new Set(friendIds)
  return rows.map((r) => {
    let relation = 'none'
    if (friendSet.has(r.id)) relation = 'friend'
    else if (pending.some((p) => p.fromId === meId && p.toId === r.id)) relation = 'outgoing'
    else if (pending.some((p) => p.toId === meId && p.fromId === r.id)) relation = 'incoming'
    return { id: r.id, username: r.username, name: r.name, relation }
  })
}

// ------------------------------------------------------------------ writes

const DECLINE_COOLDOWN_MS = 24 * 60 * 60 * 1000

function requireId(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > 64) {
    throw new HttpError(400, `${field} is required`)
  }
  return value.trim()
}

/**
 * Send a friend request by userId (from search — target must be
 * discoverable) or by exact username (knowing the exact username is the
 * consent to be found, so discoverable=false does not block it; search
 * still never lists them). Max-5 is checked for both sides.
 */
export async function sendFriendRequest(
  client: PrismaClient,
  me: BasicUser,
  input: { userId?: unknown; username?: unknown }
) {
  let target: BasicUser | null = null
  let viaUsername = false
  if (typeof input.username === 'string' && input.username.trim().length > 0) {
    const username = input.username.trim()
    if (username.length > 64) throw new HttpError(400, 'Invalid username')
    viaUsername = true
    target = await client.user.findFirst({
      where: { username: { equals: username, mode: 'insensitive' } },
      select: { id: true, username: true, name: true },
    })
  } else {
    const userId = requireId(input.userId, 'userId or username')
    target = await client.user.findUnique({
      where: { id: userId },
      select: { id: true, username: true, name: true },
    })
  }
  if (!target) throw new HttpError(404, 'User not found')
  if (target.id === me.id) throw new HttpError(400, 'You cannot add yourself')
  const targetUser = target

  return client.$transaction(async (tx) => {
    await lockUsers(tx, me.id, targetUser.id)
    if (!viaUsername) {
      const rows = await rawQuery<{ discoverable: boolean }>(
        tx,
        `select discoverable from peer_privacy where user_id = $1 limit 1`,
        targetUser.id
      )
      if (rows[0] && !rows[0].discoverable) throw new HttpError(404, 'User not found')
    }
    if (await areFriends(tx, me.id, targetUser.id)) {
      throw new HttpError(409, 'You are already friends')
    }
    // Sequential inside the advisory-locked transaction (single connection):
    // the max-5 recount must observe a stable, serialized state.
    const mine = await friendRequestBetween(tx, me.id, targetUser.id)
    const theirs = await friendRequestBetween(tx, targetUser.id, me.id)
    const myCount = await friendCount(tx, me.id)
    const theirCount = await friendCount(tx, targetUser.id)
    if (mine?.status === 'pending') throw new HttpError(409, 'Request already sent')
    if (theirs?.status === 'pending') {
      throw new HttpError(409, 'They already sent you a request — accept it instead')
    }
    if (
      mine?.status === 'declined' &&
      mine.respondedAt &&
      Date.now() - mine.respondedAt.getTime() < DECLINE_COOLDOWN_MS
    ) {
      throw new HttpError(429, 'They declined recently — wait a day before asking again')
    }
    if (myCount >= MAX_FRIENDS) {
      throw new HttpError(409, `Your circle is full (${MAX_FRIENDS} friends max)`)
    }
    if (theirCount >= MAX_FRIENDS) {
      throw new HttpError(409, `Their circle is full (${MAX_FRIENDS} friends max)`)
    }
    const nowIso = new Date().toISOString()
    let requestId: string
    if (mine) {
      // Re-request after decline/cancel resets the one row for this pair.
      requestId = mine.id
      await rawExec(
        tx,
        `update friend_requests
            set status = 'pending', created_at = $2::timestamptz,
                updated_at = $2::timestamptz, responded_at = null
          where id = $1`,
        mine.id,
        nowIso
      )
    } else {
      requestId = newId('freq')
      await rawExec(
        tx,
        `insert into friend_requests (id, from_id, to_id, status, created_at, updated_at)
         values ($1, $2, $3, 'pending', $4::timestamptz, $4::timestamptz)`,
        requestId,
        me.id,
        targetUser.id,
        nowIso
      )
    }
    await notify(tx, [
      {
        userId: targetUser.id,
        actorId: me.id,
        type: 'friend_request',
        title: 'New friend request',
        body: `${displayName(me)} (@${me.username}) wants to join your peer group`,
        entityId: requestId,
      },
    ])
    return {
      requestId,
      status: 'pending' as const,
      to: { id: targetUser.id, username: targetUser.username, name: targetUser.name },
    }
  })
}

export async function respondFriendRequest(
  client: PrismaClient,
  me: BasicUser,
  input: { requestId?: unknown; accept?: unknown }
) {
  const requestId = requireId(input.requestId, 'requestId')
  if (typeof input.accept !== 'boolean') throw new HttpError(400, 'accept must be true or false')
  const accept = input.accept
  const existing = await friendRequestById(client, requestId)
  if (!existing || existing.toId !== me.id) throw new HttpError(404, 'Request not found')

  return client.$transaction(async (tx) => {
    await lockUsers(tx, me.id, existing.fromId)
    const request = await friendRequestById(tx, requestId)
    if (!request || request.toId !== me.id) throw new HttpError(404, 'Request not found')
    if (request.status !== 'pending') throw new HttpError(409, 'Request already handled')
    const nowIso = new Date().toISOString()

    if (!accept) {
      await rawExec(
        tx,
        `update friend_requests
            set status = 'declined', responded_at = $2::timestamptz,
                updated_at = $2::timestamptz
          where id = $1`,
        requestId,
        nowIso
      )
      await notify(tx, [
        {
          userId: request.fromId,
          actorId: me.id,
          type: 'friend_declined',
          title: 'Friend request declined',
          body: `${displayName(me)} (@${me.username}) declined your friend request`,
          entityId: requestId,
        },
      ])
      return { requestId, status: 'declined' as const }
    }

    const myCount = await friendCount(tx, me.id)
    const theirCount = await friendCount(tx, request.fromId)
    if (myCount >= MAX_FRIENDS) {
      throw new HttpError(409, `Your circle is full (${MAX_FRIENDS} friends max)`)
    }
    if (theirCount >= MAX_FRIENDS) {
      throw new HttpError(409, `Their circle is full (${MAX_FRIENDS} friends max)`)
    }
    const [userAId, userBId] = canonicalPair(me.id, request.fromId)
    await rawExec(
      tx,
      `insert into friendships (id, user_a_id, user_b_id) values ($1, $2, $3)
       on conflict (user_a_id, user_b_id) do nothing`,
      newId('friendship'),
      userAId,
      userBId
    )
    await rawExec(
      tx,
      `update friend_requests
          set status = 'accepted', responded_at = $2::timestamptz,
              updated_at = $2::timestamptz
        where id = $1`,
      requestId,
      nowIso
    )
    // A reverse pending request (both sides asked) is moot now.
    await rawExec(
      tx,
      `update friend_requests
          set status = 'cancelled', responded_at = $3::timestamptz,
              updated_at = $3::timestamptz
        where from_id = $1 and to_id = $2 and status = 'pending'`,
      me.id,
      request.fromId,
      nowIso
    )
    await notify(tx, [
      {
        userId: request.fromId,
        actorId: me.id,
        type: 'friend_accepted',
        title: 'Friend request accepted',
        body: `${displayName(me)} (@${me.username}) accepted — you are now in each other's peer group`,
        entityId: requestId,
      },
    ])
    return { requestId, status: 'accepted' as const }
  })
}

export async function cancelFriendRequest(
  client: PrismaClient,
  me: BasicUser,
  input: { requestId?: unknown }
) {
  const requestId = requireId(input.requestId, 'requestId')
  const nowIso = new Date().toISOString()
  const count = await rawExec(
    client,
    `update friend_requests
        set status = 'cancelled', responded_at = $3::timestamptz,
            updated_at = $3::timestamptz
      where id = $1 and from_id = $2 and status = 'pending'`,
    requestId,
    me.id,
    nowIso
  )
  if (count === 0) throw new HttpError(404, 'Pending request not found')
  return { requestId, status: 'cancelled' as const }
}

export async function removeFriend(
  client: PrismaClient,
  me: BasicUser,
  input: { userId?: unknown }
) {
  const userId = requireId(input.userId, 'userId')
  const [userAId, userBId] = canonicalPair(me.id, userId)
  return client.$transaction(async (tx) => {
    const count = await rawExec(
      tx,
      `delete from friendships where user_a_id = $1 and user_b_id = $2`,
      userAId,
      userBId
    )
    if (count === 0) throw new HttpError(404, 'Not in your peer group')
    // Reset the accepted request rows so either side can re-request cleanly.
    const nowIso = new Date().toISOString()
    await rawExec(
      tx,
      `update friend_requests
          set status = 'cancelled', responded_at = $3::timestamptz,
              updated_at = $3::timestamptz
        where status = 'accepted'
          and ((from_id = $1 and to_id = $2) or (from_id = $2 and to_id = $1))`,
      me.id,
      userId,
      nowIso
    )
    return { userId, removed: true as const }
  })
}

export async function updatePrivacy(
  client: PrismaClient,
  me: BasicUser,
  input: { privacy?: unknown }
): Promise<{ privacy: ReturnType<typeof privacyPayload> }> {
  const raw = input.privacy
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new HttpError(400, 'privacy object is required')
  }
  const keys = Object.keys(DEFAULT_PRIVACY) as (keyof PeerPrivacyShape)[]
  const patch: Partial<PeerPrivacyShape> = {}
  for (const key of keys) {
    const value = (raw as Record<string, unknown>)[key]
    if (value === undefined) continue
    if (typeof value !== 'boolean') throw new HttpError(400, `privacy.${key} must be a boolean`)
    patch[key] = value
  }
  // Aliases used by the current PeerGroupView; applied after canonical keys
  // because the view posts the whole object with only the alias toggled.
  // showActivity/showBadges have no backend field (activity and badges
  // follow the practice/mock/streak toggles) and are ignored.
  const aliases: Record<string, keyof PeerPrivacyShape> = {
    showPractice: 'sharePractice',
    showStats: 'sharePractice',
    practiceStats: 'sharePractice',
    showMocks: 'shareMocks',
    showStreak: 'shareStreak',
    showWeakChapters: 'shareWeakChapters',
  }
  for (const [alias, key] of Object.entries(aliases)) {
    const value = (raw as Record<string, unknown>)[alias]
    if (value === undefined) continue
    if (typeof value !== 'boolean') throw new HttpError(400, `privacy.${alias} must be a boolean`)
    patch[key] = value
  }
  if (Object.keys(patch).length === 0) throw new HttpError(400, 'No privacy settings provided')
  // Insert uses defaults+patch; on conflict only the patched columns are
  // overwritten (excluded.* for a patched column equals the patch value),
  // so unpatched toggles keep their stored values.
  const merged = { ...DEFAULT_PRIVACY, ...patch }
  const columns: Record<keyof PeerPrivacyShape, string> = {
    discoverable: 'discoverable',
    sharePractice: 'share_practice',
    shareMocks: 'share_mocks',
    shareStreak: 'share_streak',
    shareWeakChapters: 'share_weak_chapters',
  }
  const patchedCols = (Object.keys(patch) as (keyof PeerPrivacyShape)[]).map(
    (k) => columns[k]
  )
  const rows = await rawQuery<PeerPrivacyShape>(
    client,
    `insert into peer_privacy
       (user_id, discoverable, share_practice, share_mocks, share_streak,
        share_weak_chapters, updated_at)
     values ($1, $2, $3, $4, $5, $6, now())
     on conflict (user_id) do update set
       ${patchedCols.map((c) => `${c} = excluded.${c}`).join(', ')},
       updated_at = now()
     returning discoverable, share_practice as "sharePractice",
               share_mocks as "shareMocks", share_streak as "shareStreak",
               share_weak_chapters as "shareWeakChapters"`,
    me.id,
    merged.discoverable,
    merged.sharePractice,
    merged.shareMocks,
    merged.shareStreak,
    merged.shareWeakChapters
  )
  const row = rows[0]
  return {
    privacy: privacyPayload({
      discoverable: row.discoverable,
      sharePractice: row.sharePractice,
      shareMocks: row.shareMocks,
      shareStreak: row.shareStreak,
      shareWeakChapters: row.shareWeakChapters,
    }),
  }
}

export async function markNotificationsRead(
  client: PrismaClient,
  me: BasicUser,
  input: { ids?: unknown }
) {
  let ids: string[] | undefined
  if (input.ids !== undefined) {
    if (
      !Array.isArray(input.ids) ||
      input.ids.length > 100 ||
      input.ids.some((x) => typeof x !== 'string' || x.length > 64)
    ) {
      throw new HttpError(400, 'ids must be an array of notification ids')
    }
    ids = input.ids as string[]
  }
  const nowIso = new Date().toISOString()
  const count =
    ids && ids.length > 0
      ? await rawExec(
          client,
          `update peer_notifications set read_at = $2::timestamptz
            where user_id = $1 and read_at is null
              and id in (${placeholders(ids, 3)})`,
          me.id,
          nowIso,
          ...ids
        )
      : ids
        ? 0 // explicit empty id list marks nothing (delegate in: [] parity)
        : await rawExec(
            client,
            `update peer_notifications set read_at = $2::timestamptz
              where user_id = $1 and read_at is null`,
            me.id,
            nowIso
          )
  const unread = await unreadNotificationCount(client, me.id)
  return { markedRead: count, unread }
}

export async function createChallenge(
  client: PrismaClient,
  me: BasicUser,
  input: {
    kind?: unknown
    title?: unknown
    metric?: unknown
    target?: unknown
    days?: unknown
    opponentId?: unknown
  }
) {
  if (input.kind !== 'duel' && input.kind !== 'group') {
    throw new HttpError(400, "kind must be 'duel' or 'group'")
  }
  const kind = input.kind as ChallengeKind
  // Aliases the current PeerGroupView sends; stored canonically.
  const metricAliases: Record<string, ChallengeMetric> = {
    practiceQuestions: 'practice',
    questions: 'practice',
    studyMinutes: 'minutes',
    streakDays: 'streak',
  }
  const metricInput =
    typeof input.metric === 'string' ? (metricAliases[input.metric] ?? input.metric) : input.metric
  if (!CHALLENGE_METRICS.includes(metricInput as ChallengeMetric)) {
    throw new HttpError(400, `metric must be one of ${CHALLENGE_METRICS.join(', ')}`)
  }
  const metric = metricInput as ChallengeMetric
  const title = typeof input.title === 'string' ? input.title.trim() : ''
  if (title.length < 3 || title.length > 80) {
    throw new HttpError(400, 'title must be 3-80 characters')
  }
  const target = Number(input.target)
  if (!Number.isFinite(target) || target <= 0 || target > METRIC_TARGET_MAX[metric]) {
    throw new HttpError(400, `target must be between 1 and ${METRIC_TARGET_MAX[metric]} for ${metric}`)
  }
  if (metric !== 'marks' && !Number.isInteger(target)) {
    throw new HttpError(400, 'target must be a whole number')
  }
  const days = Number(input.days)
  if (!Number.isInteger(days) || days < 1 || days > 90) {
    throw new HttpError(400, 'days must be a whole number between 1 and 90')
  }

  const myFriends = (await friendRows(client, me.id)).map((f) => otherOf(f, me.id))
  let opponent: BasicUser | null = null
  if (kind === 'duel') {
    const opponentId = requireId(input.opponentId, 'opponentId')
    if (opponentId === me.id) throw new HttpError(400, 'You cannot duel yourself')
    if (!myFriends.includes(opponentId)) {
      throw new HttpError(403, 'A duel opponent must be in your peer group')
    }
    opponent =
      (await basicUsers(client, [opponentId])).get(opponentId) ?? null
    if (!opponent) throw new HttpError(404, 'Opponent not found')
  }

  const startsAt = new Date()
  const endsAt = new Date(startsAt.getTime() + days * 86_400_000)
  const challengeId = newId('challenge')
  return client.$transaction(async (tx) => {
    await rawExec(
      tx,
      `insert into peer_challenges
         (id, creator_id, kind, title, metric, target, starts_at, ends_at,
          created_at, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7::timestamptz, $8::timestamptz,
               $7::timestamptz, $7::timestamptz)`,
      challengeId,
      me.id,
      kind,
      title,
      metric,
      target,
      startsAt.toISOString(),
      endsAt.toISOString()
    )
    // Duel: both sides are in. Group: creator only — friends join themselves.
    const participantIds = opponent ? [me.id, opponent.id] : [me.id]
    for (const userId of participantIds) {
      await rawExec(
        tx,
        `insert into peer_challenge_participants (id, challenge_id, user_id)
         values ($1, $2, $3)`,
        newId('participant'),
        challengeId,
        userId
      )
    }
    const invitees = opponent ? [opponent.id] : myFriends
    await notify(
      tx,
      invitees.map((userId) => ({
        userId,
        actorId: me.id,
        type: 'challenge_invite',
        title: kind === 'duel' ? 'You have been challenged' : 'New group challenge',
        body:
          kind === 'duel'
            ? `${displayName(me)} challenged you: "${title}" — first to ${target} (${metric}) in ${days} day${days === 1 ? '' : 's'}`
            : `${displayName(me)} started "${title}" — reach ${target} (${metric}) together in ${days} day${days === 1 ? '' : 's'}`,
        entityId: challengeId,
      }))
    )
    return {
      challengeId,
      kind,
      title,
      metric,
      target,
      startsAt: iso(startsAt),
      endsAt: iso(endsAt),
    }
  })
}

export async function joinChallenge(
  client: PrismaClient,
  me: BasicUser,
  input: { challengeId?: unknown }
) {
  const challengeId = requireId(input.challengeId, 'challengeId')
  const challengeRows = await rawQuery<{
    creatorId: string
    kind: string
    title: string
    endsAt: Date | string
  }>(
    client,
    `select creator_id as "creatorId", kind, title, ends_at as "endsAt"
       from peer_challenges where id = $1 limit 1`,
    challengeId
  )
  const challenge = challengeRows[0]
    ? {
        ...challengeRows[0],
        endsAt: toDate(challengeRows[0].endsAt),
        participants: await rawQuery<{ userId: string }>(
          client,
          `select user_id as "userId" from peer_challenge_participants
            where challenge_id = $1`,
          challengeId
        ),
      }
    : null
  if (!challenge) throw new HttpError(404, 'Challenge not found')
  if (challenge.kind !== 'group') throw new HttpError(403, 'Duels are one-on-one')
  if (challenge.endsAt.getTime() <= Date.now()) throw new HttpError(409, 'Challenge has ended')
  if (challenge.participants.some((p) => p.userId === me.id)) {
    throw new HttpError(409, 'You already joined this challenge')
  }
  const myFriends = new Set((await friendRows(client, me.id)).map((f) => otherOf(f, me.id)))
  const eligible =
    myFriends.has(challenge.creatorId) ||
    challenge.participants.some((p) => myFriends.has(p.userId))
  if (!eligible) {
    throw new HttpError(403, 'Only friends of the creator or a participant can join')
  }
  await client.$transaction(async (tx) => {
    try {
      await rawExec(
        tx,
        `insert into peer_challenge_participants (id, challenge_id, user_id)
         values ($1, $2, $3)`,
        newId('participant'),
        challengeId,
        me.id
      )
    } catch (err) {
      // Lost a race with a concurrent join of the same user. Raw SQL
      // surfaces the unique violation as P2010/23505, not delegate P2002.
      const e = err as { code?: string; message?: string; meta?: { code?: string } }
      if (
        e?.code === 'P2002' ||
        e?.meta?.code === '23505' ||
        /23505|unique|duplicate/i.test(e?.message ?? '')
      ) {
        throw new HttpError(409, 'You already joined this challenge')
      }
      throw err
    }
    if (challenge.creatorId !== me.id) {
      await notify(tx, [
        {
          userId: challenge.creatorId,
          actorId: me.id,
          type: 'challenge_joined',
          title: 'Someone joined your challenge',
          body: `${displayName(me)} (@${me.username}) joined "${challenge.title}"`,
          entityId: challengeId,
        },
      ])
    }
  })
  return { challengeId, joined: true as const }
}

export async function leaveChallenge(
  client: PrismaClient,
  me: BasicUser,
  input: { challengeId?: unknown }
) {
  const challengeId = requireId(input.challengeId, 'challengeId')
  const challengeRows = await rawQuery<{ creatorId: string }>(
    client,
    `select creator_id as "creatorId" from peer_challenges where id = $1 limit 1`,
    challengeId
  )
  const challenge = challengeRows[0]
  if (!challenge) throw new HttpError(404, 'Challenge not found')
  if (challenge.creatorId === me.id) {
    throw new HttpError(400, 'The creator cannot leave — delete the challenge instead')
  }
  const count = await rawExec(
    client,
    `delete from peer_challenge_participants where challenge_id = $1 and user_id = $2`,
    challengeId,
    me.id
  )
  if (count === 0) throw new HttpError(404, 'You are not in this challenge')
  return { challengeId, joined: false as const }
}

export async function deleteChallenge(
  client: PrismaClient,
  me: BasicUser,
  input: { challengeId?: unknown }
) {
  const challengeId = requireId(input.challengeId, 'challengeId')
  // Participants cascade via the peer_challenge_participants FK.
  const count = await rawExec(
    client,
    `delete from peer_challenges where id = $1 and creator_id = $2`,
    challengeId,
    me.id
  )
  if (count === 0) throw new HttpError(404, 'Challenge not found or not yours')
  return { challengeId, deleted: true as const }
}

// ------------------------------------------------- reactions & comments
// Feed social layer (migration 0022, helpers in lib/profile). The
// activityKey encodes its owner ('<targetUserId>:practice:<date>' |
// '<targetUserId>:mock:<examAttemptId>'), so the target is derived from
// the key itself and a caller-supplied targetUserId must match it — you
// cannot react to a stranger's activity while claiming a friend as the
// target (or vice versa). Friends-only, and the owner's sharePractice /
// shareMocks toggle gates the matching activity kind, exactly like the
// feed that surfaced it. Own activities are always allowed.

const REACTION_LABEL: Record<ReactionKind, string> = {
  kudos: 'kudos 🌟',
  fire: 'fire 🔥',
  clap: 'a clap 👏',
  strong: 'strong 💪',
}

async function resolveActivityTarget(
  client: Client,
  me: BasicUser,
  input: { activityKey?: unknown; targetUserId?: unknown }
): Promise<{ activityKey: string; targetUserId: string; kind: 'practice' | 'mock' }> {
  const activityKey = validateActivityKey(input.activityKey)
  const [targetUserId, segment, ...rest] = activityKey.split(':')
  const tail = rest.join(':')
  if (
    !targetUserId ||
    (segment !== 'practice' && segment !== 'mock') ||
    !tail ||
    (segment === 'practice' && !/^\d{4}-\d{2}-\d{2}$/.test(tail))
  ) {
    throw new HttpError(400, 'activityKey must be <userId>:practice:<YYYY-MM-DD> or <userId>:mock:<id>')
  }
  if (input.targetUserId !== undefined) {
    const claimed = requireId(input.targetUserId, 'targetUserId')
    if (claimed !== targetUserId) {
      throw new HttpError(400, 'targetUserId does not match activityKey')
    }
  }
  if (targetUserId !== me.id) {
    if (!(await areFriends(client, me.id, targetUserId))) {
      throw new HttpError(403, 'Only friends can react or comment on this activity')
    }
    const p = (await privacyMap(client, [targetUserId])).get(targetUserId) ?? DEFAULT_PRIVACY
    if ((segment === 'practice' && !p.sharePractice) || (segment === 'mock' && !p.shareMocks)) {
      throw new HttpError(403, 'This activity is not shared with friends')
    }
  }
  return { activityKey, targetUserId, kind: segment }
}

/** Toggle a reaction on a feed activity; notifies the owner when added. */
export async function reactToActivity(
  client: PrismaClient,
  me: BasicUser,
  input: { activityKey?: unknown; targetUserId?: unknown; kind?: unknown }
) {
  if (!(REACTION_KINDS as readonly string[]).includes(input.kind as string)) {
    throw new HttpError(400, `kind must be one of: ${REACTION_KINDS.join(', ')}`)
  }
  const kind = input.kind as ReactionKind
  const { activityKey, targetUserId, kind: activityKind } = await resolveActivityTarget(
    client,
    me,
    input
  )
  const { active, summary } = await toggleReaction(client, {
    actorId: me.id,
    targetUserId,
    activityKey,
    kind,
  })
  if (active && targetUserId !== me.id) {
    // Anti-spam: toggling off/on (or stacking kinds) re-notifies at most
    // once a day per actor+activity.
    const recent = await rawQuery<{ one: number }>(
      client,
      `select 1 as one from peer_notifications
        where user_id = $1 and actor_id = $2 and type = 'reaction'
          and entity_id = $3 and created_at >= now() - interval '1 day'
        limit 1`,
      targetUserId,
      me.id,
      activityKey
    )
    if (recent.length === 0) {
      await notify(client, [
        {
          userId: targetUserId,
          actorId: me.id,
          type: 'reaction',
          title: 'New kudos on your activity',
          body: `${displayName(me)} (@${me.username}) gave ${REACTION_LABEL[kind]} to your ${
            activityKind === 'mock' ? 'mock' : 'practice'
          } activity`,
          entityId: activityKey,
        },
      ])
    }
  }
  return {
    activityKey,
    targetUserId,
    kind,
    active,
    reactions: {
      total: summary.total,
      counts: summary.counts,
      mine: summary.mine,
      reactors: summary.reactors,
    },
    commentCount: summary.commentCount,
  }
}

/** Comment on a feed activity; notifies the owner. */
export async function commentOnActivity(
  client: PrismaClient,
  me: BasicUser,
  input: { activityKey?: unknown; targetUserId?: unknown; body?: unknown }
) {
  const { activityKey, targetUserId, kind: activityKind } = await resolveActivityTarget(
    client,
    me,
    input
  )
  const comment = await addComment(client, {
    actorId: me.id,
    targetUserId,
    activityKey,
    body: input.body as string,
  })
  if (targetUserId !== me.id) {
    const snippet = comment.body.length > 120 ? `${comment.body.slice(0, 117)}…` : comment.body
    await notify(client, [
      {
        userId: targetUserId,
        actorId: me.id,
        type: 'comment',
        title: 'New comment on your activity',
        body: `${displayName(me)} (@${me.username}) commented on your ${
          activityKind === 'mock' ? 'mock' : 'practice'
        } activity: "${snippet}"`,
        entityId: activityKey,
      },
    ])
  }
  return { activityKey, targetUserId, comment }
}

/** Comments for one feed activity (friends-only, same gate as reacting). */
export async function listActivityComments(
  client: PrismaClient,
  me: BasicUser,
  input: { activityKey?: unknown; targetUserId?: unknown; limit?: unknown }
) {
  const { activityKey, targetUserId } = await resolveActivityTarget(client, me, input)
  const limit =
    typeof input.limit === 'number' && Number.isFinite(input.limit) ? input.limit : undefined
  const [comments, summaries] = await Promise.all([
    listComments(client, activityKey, { limit }),
    getReactionsFor(client, [activityKey], me.id),
  ])
  return {
    activityKey,
    targetUserId,
    comments,
    commentCount: summaries[activityKey]?.commentCount ?? comments.length,
  }
}
