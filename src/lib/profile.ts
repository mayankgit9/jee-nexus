// JEE NEXUS — rich profile + levels/leagues backend (migration 0022).
//
// Storage access for the 0022 tables (user_profiles, activity_reactions,
// activity_comments) — and the 0021 peer tables read here (friendships,
// peer_privacy) — is typed raw SQL, NOT Prisma delegates (the
// lib/peerGroup.ts precedent): the generated worker client is committed to
// the repo and cannot be regenerated offline, so it has no delegates for
// these tables. Row ids are generated here (peerRooms/peerGroup newId
// pattern) because the DDL has no id default, and updated_at is bumped
// explicitly where Prisma @updatedAt would have.
//
// Definitions (so UI copy can match):
// - Level XP is EXACTLY the client formula in
//   src/components/nexus/level.ts computeLevel, replicated server-side
//   below (that module is presentation-layer; importing it server-side
//   would couple the API to a components/ path). XP = correct*12 +
//   (attempts-correct)*3 over the merged practice + graded mock-answer
//   totals (the same merge /api/stats and the home level use), level from
//   xp >= 45*(level-1)^2, same rank titles. Keep the two in sync.
// - Weekly (league) XP uses the same per-answer XP inside the current
//   ISO week (Mon 00:00 IST → next Mon): practice attempts by created_at,
//   plus answered questions of finished mocks (submitted/expired) by
//   coalesce(submitted_at, started_at). Rank is among ALL registered
//   users (zero-XP users included in totalPlayers).
// - "today" / streak / graph days are Asia/Kolkata calendar days.
// - Percentiles on recentMocks are ESTIMATES via lib/percentile's neutral
//   custom-test model (same as lib/peerGroup).
// - A friend's profile respects their peer_privacy toggles: hidden
//   practice/mock/streak components are nulled (level/graph are computed
//   from the visible components only; league needs both practice+mocks
//   shared, else null). Non-friends get 403 — profiles are not public.
import { randomBytes } from 'crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { HttpError, rateLimit } from '@/lib/auth'
import { estimateForCustom } from '@/lib/percentile'

type Tx = Prisma.TransactionClient
type Client = PrismaClient | Tx

const round1 = (n: number) => Math.round(n * 10) / 10
const iso = (v: Date | string | null | undefined): string | null =>
  v == null ? null : v instanceof Date ? v.toISOString() : new Date(v).toISOString()

async function query<T>(client: Client, sql: string, ...params: unknown[]): Promise<T[]> {
  return client.$queryRawUnsafe(sql, ...params) as Promise<T[]>
}

/** Ids for 0022 rows (no DB default; Prisma cuid() is unavailable raw). */
function newId(prefix: string): string {
  return `${prefix}_${randomBytes(12).toString('hex')}`
}

// ------------------------------------------------------------- allowlists

export const PROFILE_COLORS = [
  'violet',
  'mint',
  'gold',
  'rose',
  'sky',
  'emerald',
  'amber',
  'slate',
] as const
export type ProfileColor = (typeof PROFILE_COLORS)[number]

export const PROFILE_BANNERS = [
  'midnight',
  'aurora',
  'sunset',
  'ocean',
  'forest',
  'nebula',
  'dawn',
  'mono',
] as const
export type ProfileBanner = (typeof PROFILE_BANNERS)[number]

export const DEFAULT_AVATAR_EMOJI = '🎯'
export const DEFAULT_AVATAR_COLOR: ProfileColor = 'violet'
export const DEFAULT_BANNER: ProfileBanner = 'midnight'

export const REACTION_KINDS = ['kudos', 'fire', 'clap', 'strong'] as const
export type ReactionKind = (typeof REACTION_KINDS)[number]

// ------------------------------------------------------------------ level
// Mirror of src/components/nexus/level.ts — XP formula MUST match.

const XP_PER_CORRECT = 12
const XP_PER_WRONG = 3
const LEVEL_BASE = 45
const RANK_TITLES: { min: number; title: string }[] = [
  { min: 12, title: 'JEE Titan' },
  { min: 9, title: 'Mastermind' },
  { min: 7, title: 'Strategist' },
  { min: 5, title: 'Solver' },
  { min: 3, title: 'Apprentice' },
  { min: 1, title: 'Novice' },
]

export interface ProfileLevel {
  level: number
  xp: number
  /** XP earned inside the current level (xp - levelXp). */
  xpIntoLevel: number
  /** XP span of the current level (nextXp - levelXp); progress bar max. */
  xpForNext: number
  /** XP still needed to reach the next level (nextXp - xp). */
  xpRemaining: number
  /** Total XP at which the current level started. */
  levelXp: number
  /** Total XP at which the next level starts. */
  nextXp: number
  /** 0..100, one decimal. */
  progressPct: number
  /** 0..1 alias of progressPct/100 (client LevelInfo.progress shape). */
  progress: number
  rankTitle: string
  /** Alias of rankTitle (client LevelInfo.title shape). */
  title: string
}

export function computeProfileLevel(totalAttempts: number, correct: number): ProfileLevel {
  const attempts = Math.max(0, Math.round(totalAttempts))
  const right = Math.max(0, Math.min(attempts, Math.round(correct)))
  const xp = right * XP_PER_CORRECT + (attempts - right) * XP_PER_WRONG
  const level = Math.max(1, Math.floor(Math.sqrt(xp / LEVEL_BASE)) + 1)
  const levelXp = LEVEL_BASE * (level - 1) * (level - 1)
  const nextXp = LEVEL_BASE * level * level
  const span = Math.max(1, nextXp - levelXp)
  const progress = Math.max(0, Math.min(1, (xp - levelXp) / span))
  const rankTitle = RANK_TITLES.find((t) => level >= t.min)?.title ?? 'Novice'
  return {
    level,
    xp,
    xpIntoLevel: xp - levelXp,
    xpForNext: span,
    xpRemaining: nextXp - xp,
    levelXp,
    nextXp,
    progressPct: round1(progress * 100),
    progress,
    rankTitle,
    title: rankTitle,
  }
}

// ----------------------------------------------------------------- league

export const LEAGUE_TIERS = [
  { tier: 'Bronze', minXp: 0 },
  { tier: 'Silver', minXp: 150 },
  { tier: 'Gold', minXp: 400 },
  { tier: 'Platinum', minXp: 800 },
  { tier: 'Diamond', minXp: 1500 },
  { tier: 'Legend', minXp: 2500 },
] as const
export type LeagueTier = (typeof LEAGUE_TIERS)[number]['tier']

export function leagueTierForXp(weeklyXp: number): {
  tier: LeagueTier
  nextTier: LeagueTier | null
  nextTierXp: number | null
  xpToNextTier: number | null
} {
  let idx = 0
  for (let i = 0; i < LEAGUE_TIERS.length; i++) {
    if (weeklyXp >= LEAGUE_TIERS[i].minXp) idx = i
  }
  const next = LEAGUE_TIERS[idx + 1] ?? null
  return {
    tier: LEAGUE_TIERS[idx].tier,
    nextTier: next?.tier ?? null,
    nextTierXp: next?.minXp ?? null,
    xpToNextTier: next ? Math.max(0, next.minXp - weeklyXp) : null,
  }
}

export interface LeagueInfo {
  /** ISO week label, e.g. "2026-W52" (IST calendar). */
  season: string
  tier: LeagueTier
  weeklyXp: number
  /** 1-based rank among all registered users by weekly XP (ties share). */
  rank: number
  totalPlayers: number
  /** Weekly-XP threshold of the next tier, null at Legend. */
  nextTierXp: number | null
  nextTier: LeagueTier | null
  xpToNextTier: number | null
  weekStartsAt: string
  weekEndsAt: string
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000

/** IST calendar date (YYYY-MM-DD) for a timestamp; IST is fixed UTC+5:30. */
function istDate(d: Date): string {
  return new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10)
}
function shiftDate(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** Current ISO week (IST): label + [start, end) instants (Mon 00:00 IST). */
export function currentLeagueWeek(now = new Date()): {
  season: string
  startsAt: Date
  endsAt: Date
} {
  const today = istDate(now)
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay() // 0=Sun
  const monday = shiftDate(today, -((dow + 6) % 7))
  // ISO year/week: the Thursday of this week decides the ISO year.
  const thursday = shiftDate(monday, 3)
  const isoYear = Number(thursday.slice(0, 4))
  const jan1 = `${isoYear}-01-01`
  const jan1Dow = new Date(`${jan1}T00:00:00Z`).getUTCDay()
  const firstMonday = shiftDate(jan1, -((jan1Dow + 6) % 7))
  const week =
    Math.round(
      (Date.parse(`${monday}T00:00:00Z`) - Date.parse(`${firstMonday}T00:00:00Z`)) /
        (7 * 86_400_000)
    ) + 1
  const startsAt = new Date(Date.parse(`${monday}T00:00:00Z`) - IST_OFFSET_MS)
  return {
    season: `${isoYear}-W${String(week).padStart(2, '0')}`,
    startsAt,
    endsAt: new Date(startsAt.getTime() + 7 * 86_400_000),
  }
}

// ------------------------------------------------------------ profile row

export interface UserProfile {
  bio: string | null
  avatarEmoji: string
  avatarColor: string
  banner: string
  targetCollege: string | null
  /** YYYY-MM-DD or null. */
  examDate: string | null
  city: string | null
  classYear: number | null
  updatedAt: string | null
}

const defaultProfile = (): UserProfile => ({
  bio: null,
  avatarEmoji: DEFAULT_AVATAR_EMOJI,
  avatarColor: DEFAULT_AVATAR_COLOR,
  banner: DEFAULT_BANNER,
  targetCollege: null,
  examDate: null,
  city: null,
  classYear: null,
  updatedAt: null,
})

interface ProfileRow {
  bio: string | null
  avatarEmoji: string
  avatarColor: string
  banner: string
  targetCollege: string | null
  examDate: Date | string | null
  city: string | null
  classYear: number | null
  updatedAt: Date | string
}

const PROFILE_COLS = `bio, avatar_emoji as "avatarEmoji", avatar_color as "avatarColor",
  banner, target_college as "targetCollege", exam_date as "examDate", city,
  class_year as "classYear", updated_at as "updatedAt"`

function mapProfile(r: ProfileRow | undefined): UserProfile {
  if (!r) return defaultProfile()
  return {
    bio: r.bio,
    avatarEmoji: r.avatarEmoji || DEFAULT_AVATAR_EMOJI,
    avatarColor: r.avatarColor || DEFAULT_AVATAR_COLOR,
    banner: r.banner || DEFAULT_BANNER,
    targetCollege: r.targetCollege,
    examDate:
      r.examDate == null
        ? null
        : r.examDate instanceof Date
          ? r.examDate.toISOString().slice(0, 10)
          : String(r.examDate).slice(0, 10),
    city: r.city,
    classYear: r.classYear,
    updatedAt: iso(r.updatedAt),
  }
}

export async function getUserProfile(client: Client, userId: string): Promise<UserProfile> {
  const rows = await query<ProfileRow>(
    client,
    `select ${PROFILE_COLS} from user_profiles where user_id = $1`,
    userId
  )
  return mapProfile(rows[0])
}

// --------------------------------------------------------- PATCH validate

const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/

function cleanText(
  value: unknown,
  field: string,
  max: number,
  opts: { allowNewlines?: boolean } = {}
): string | null {
  if (value === null) return null
  if (typeof value !== 'string') throw new HttpError(400, `${field} must be a string or null`)
  const v = value.trim()
  if (v === '') return null
  if ([...v].length > max) throw new HttpError(400, `${field} must be at most ${max} characters`)
  if (CONTROL_RE.test(v) || (!opts.allowNewlines && /[\r\n]/.test(v))) {
    throw new HttpError(400, `${field} contains invalid characters`)
  }
  return v
}

export interface ProfilePatch {
  bio?: string | null
  avatarEmoji?: string
  avatarColor?: ProfileColor
  banner?: ProfileBanner
  targetCollege?: string | null
  examDate?: string | null
  city?: string | null
  classYear?: number | null
}

/** Validate a PATCH body (camelCase or snake_case keys). Throws HttpError. */
export function validateProfilePatch(body: unknown): ProfilePatch {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'JSON object body is required')
  }
  const b = body as Record<string, unknown>
  const pick = (camel: string, snake: string): { present: boolean; value: unknown } =>
    camel in b
      ? { present: true, value: b[camel] }
      : snake in b
        ? { present: true, value: b[snake] }
        : { present: false, value: undefined }
  const known = new Set([
    'bio', 'avatarEmoji', 'avatar_emoji', 'avatarColor', 'avatar_color', 'banner',
    'targetCollege', 'target_college', 'examDate', 'exam_date', 'city',
    'classYear', 'class_year',
  ])
  for (const k of Object.keys(b)) {
    if (!known.has(k)) throw new HttpError(400, `Unknown profile field: ${k.slice(0, 40)}`)
  }

  const patch: ProfilePatch = {}

  const bio = pick('bio', 'bio')
  if (bio.present) patch.bio = cleanText(bio.value, 'bio', 160, { allowNewlines: true })

  const emoji = pick('avatarEmoji', 'avatar_emoji')
  if (emoji.present) {
    if (emoji.value === null || emoji.value === '') {
      patch.avatarEmoji = DEFAULT_AVATAR_EMOJI
    } else {
      if (typeof emoji.value !== 'string') {
        throw new HttpError(400, 'avatarEmoji must be a string')
      }
      const v = emoji.value.trim()
      if ([...v].length < 1 || [...v].length > 8) {
        throw new HttpError(400, 'avatarEmoji must be 1-8 characters')
      }
      if (CONTROL_RE.test(v) || /[\s<>&"']/.test(v)) {
        throw new HttpError(400, 'avatarEmoji contains invalid characters')
      }
      patch.avatarEmoji = v
    }
  }

  const color = pick('avatarColor', 'avatar_color')
  if (color.present) {
    const v = typeof color.value === 'string' ? color.value.trim().toLowerCase() : ''
    if (!(PROFILE_COLORS as readonly string[]).includes(v)) {
      throw new HttpError(400, `avatarColor must be one of: ${PROFILE_COLORS.join(', ')}`)
    }
    patch.avatarColor = v as ProfileColor
  }

  const banner = pick('banner', 'banner')
  if (banner.present) {
    const v = typeof banner.value === 'string' ? banner.value.trim().toLowerCase() : ''
    if (!(PROFILE_BANNERS as readonly string[]).includes(v)) {
      throw new HttpError(400, `banner must be one of: ${PROFILE_BANNERS.join(', ')}`)
    }
    patch.banner = v as ProfileBanner
  }

  const target = pick('targetCollege', 'target_college')
  if (target.present) patch.targetCollege = cleanText(target.value, 'targetCollege', 80)

  const examDate = pick('examDate', 'exam_date')
  if (examDate.present) {
    if (examDate.value === null || examDate.value === '') {
      patch.examDate = null
    } else {
      const v = typeof examDate.value === 'string' ? examDate.value.trim() : ''
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v)
      const real =
        m != null &&
        new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
          .toISOString()
          .slice(0, 10) === v
      if (!real || Number(m![1]) < 2025 || Number(m![1]) > 2035) {
        throw new HttpError(400, 'examDate must be a real YYYY-MM-DD date (2025-2035) or null')
      }
      patch.examDate = v
    }
  }

  const city = pick('city', 'city')
  if (city.present) patch.city = cleanText(city.value, 'city', 40)

  const classYear = pick('classYear', 'class_year')
  if (classYear.present) {
    if (classYear.value === null || classYear.value === '') {
      patch.classYear = null
    } else if (
      typeof classYear.value !== 'number' ||
      !Number.isInteger(classYear.value) ||
      classYear.value < 2026 ||
      classYear.value > 2030
    ) {
      throw new HttpError(400, 'classYear must be an integer 2026-2030 or null')
    } else {
      patch.classYear = classYear.value
    }
  }

  if (Object.keys(patch).length === 0) {
    throw new HttpError(400, 'No profile fields to update')
  }
  return patch
}

const PATCH_COLUMNS: Record<keyof ProfilePatch, string> = {
  bio: 'bio',
  avatarEmoji: 'avatar_emoji',
  avatarColor: 'avatar_color',
  banner: 'banner',
  targetCollege: 'target_college',
  examDate: 'exam_date',
  city: 'city',
  classYear: 'class_year',
}

/** Upsert the caller's own profile row; returns the full profile. */
export async function updateOwnProfile(
  client: Client,
  userId: string,
  body: unknown
): Promise<UserProfile> {
  const patch = validateProfilePatch(body)
  const entries = Object.entries(patch) as [keyof ProfilePatch, unknown][]
  const cols = entries.map(([k]) => PATCH_COLUMNS[k])
  const params: unknown[] = [userId, ...entries.map(([, v]) => v)]
  const insertCols = ['user_id', ...cols].join(', ')
  const insertVals = params.map((_, i) => `$${i + 1}`).join(', ')
  const updates = cols.map((c, i) => `${c} = $${i + 2}`).join(', ')
  const rows = await query<ProfileRow>(
    client,
    `insert into user_profiles (${insertCols}) values (${insertVals})
     on conflict (user_id) do update set ${updates}, updated_at = now()
     returning ${PROFILE_COLS}`,
    ...params
  )
  return mapProfile(rows[0])
}

// ------------------------------------------------------------ rich profile

export interface ProfileStats {
  practiceTotal: number | null
  practiceCorrect: number | null
  practiceAccuracy: number | null // 0-100, one decimal
  practiceToday: number | null
  practiceWeek: number | null
  /** Answered questions inside finished mocks. */
  examAnswered: number | null
  examCorrect: number | null
  /** practiceTotal + examAnswered (visible components only for friends). */
  totalAttempts: number | null
  correct: number | null
  accuracy: number | null // 0-100, one decimal, over totalAttempts
  timeMinutes: number | null
  mocks: number | null
  bestMarks: number | null
  latestMarks: number | null
  averageMarks: number | null
  bestPercentile: number | null // estimate
  latestPercentile: number | null // estimate
  streak: number | null
  bestStreak: number | null
  activeDays: number | null
  lastActiveAt: string | null
  subjectAccuracy: {
    physics: number | null
    chemistry: number | null
    mathematics: number | null
  }
}

export interface Achievement {
  id: string
  label: string
  desc: string
  description: string // alias of desc (peer badge shape)
  icon: string
  category: 'practice' | 'mocks' | 'streak'
  earned: boolean
}

export interface ProfileRecentMock {
  id: string
  title: string
  marks: number | null
  maxMarks: number | null
  percentile: number | null // estimate
  answered: number
  correct: number
  accuracy: number | null // 0-100, one decimal
  submittedAt: string | null
}

export interface RichProfile {
  user: {
    id: string
    username: string
    name: string | null
    createdAt: string
    lastSeenAt: string | null
    isSelf: boolean
    isFriend: boolean
  }
  profile: UserProfile
  level: ProfileLevel | null
  stats: ProfileStats
  graph14: { date: string; count: number; correct: number }[]
  achievements: Achievement[]
  badges: Achievement[] // alias of achievements
  league: LeagueInfo | null
  recentMocks: ProfileRecentMock[]
  /** Own peer_privacy toggles; null when viewing a friend. */
  privacy: {
    discoverable: boolean
    sharePractice: boolean
    shareMocks: boolean
    shareStreak: boolean
    shareWeakChapters: boolean
  } | null
}

interface PrivacyRow {
  discoverable: boolean
  sharePractice: boolean
  shareMocks: boolean
  shareStreak: boolean
  shareWeakChapters: boolean
}
const DEFAULT_PRIVACY: PrivacyRow = {
  discoverable: true,
  sharePractice: true,
  shareMocks: true,
  shareStreak: true,
  shareWeakChapters: false,
}

/** Percentile estimate for a marks/maxMarks pair (neutral custom model). */
function percentileEstimate(marks: number | null, maxMarks: number | null): number | null {
  if (marks == null) return null
  return estimateForCustom({
    marks,
    maxMarks: maxMarks && maxMarks > 0 ? maxMarks : 300,
    mix: { easy: 30, medium: 50, tough: 20, unknown: 0 },
    subjects: 3,
    questions: 75,
    durationMinutes: 180,
    accuracy: 70,
  }).percentile
}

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

// Answered (exam) = selected_options / numerical_value present, JSON null
// excluded (same definition as /api/stats).
const ANSWERED = `not ((a.selected_options is null or a.selected_options = 'null'::jsonb)
                   and a.numerical_value is null)`

/**
 * Rich profile for `targetUsername` (or the viewer when omitted/null).
 * Self always allowed; anyone else must be a friend (friendships table,
 * canonical pair) or this throws 403. Unknown username throws 404.
 * Friend views respect the target's peer_privacy toggles.
 */
export async function getRichProfile(
  client: Client,
  viewer: { id: string; username: string },
  targetUsername?: string | null
): Promise<RichProfile> {
  const wanted = targetUsername?.trim() ? targetUsername.trim() : viewer.username
  const users = await query<{
    id: string
    username: string
    name: string | null
    createdAt: Date | string
    lastSeenAt: Date | string | null
  }>(
    client,
    `select id, username, name, created_at as "createdAt", last_seen_at as "lastSeenAt"
       from app_users where lower(username) = lower($1) limit 1`,
    wanted
  )
  const target = users[0]
  if (!target) throw new HttpError(404, 'User not found')
  const isSelf = target.id === viewer.id

  let isFriend = false
  if (!isSelf) {
    const [a, b] = viewer.id < target.id ? [viewer.id, target.id] : [target.id, viewer.id]
    const rows = await query<{ one: number }>(
      client,
      `select 1 as one from friendships where user_a_id = $1 and user_b_id = $2 limit 1`,
      a,
      b
    )
    isFriend = rows.length > 0
    if (!isFriend) throw new HttpError(403, 'Profiles are only visible to friends')
  }

  const week = currentLeagueWeek()
  const graphStart = shiftDate(istDate(new Date()), -13)
  const graphStartAt = new Date(Date.parse(`${graphStart}T00:00:00Z`) - IST_OFFSET_MS)
  const istToday = `(now() at time zone 'Asia/Kolkata')::date`
  const istDay = (col: string) => `(${col} at time zone 'Asia/Kolkata')::date`
  const id = target.id

  const [
    profile,
    privacyRows,
    practiceAgg,
    subjectAgg,
    examAgg,
    mockAgg,
    latestMock,
    recentMockRows,
    dayRows,
    activityAgg,
    graphRows,
    leagueRows,
  ] = await Promise.all([
    getUserProfile(client, id),
    query<PrivacyRow>(
      client,
      `select discoverable, share_practice as "sharePractice",
              share_mocks as "shareMocks", share_streak as "shareStreak",
              share_weak_chapters as "shareWeakChapters"
         from peer_privacy where user_id = $1`,
      id
    ),
    query<{
      total: number; correct: number; today: number; week: number; timeSeconds: number
    }>(
      client,
      `select count(*)::int as total,
              count(*) filter (where is_correct = true)::int as correct,
              count(*) filter (where ${istDay('created_at')} = ${istToday})::int as today,
              count(*) filter (where ${istDay('created_at')} >= ${istToday} - 6)::int as week,
              coalesce(sum(time_spent_seconds), 0)::int as "timeSeconds"
         from attempts where user_id = $1`,
      id
    ),
    query<{ subjectKey: string; attempted: number; correct: number }>(
      client,
      `select s.key as "subjectKey", count(*)::int as attempted,
              count(*) filter (where a.is_correct = true)::int as correct
         from attempts a
         join questions q on q.id = a.question_id
         join subjects s on s.id = q.subject_id
        where a.user_id = $1 group by s.key`,
      id
    ),
    query<{ answered: number; correct: number; timeSeconds: number }>(
      client,
      `select count(*)::int as answered,
              count(*) filter (where a.is_correct = true)::int as correct,
              coalesce(sum(a.time_spent_seconds), 0)::int as "timeSeconds"
         from exam_attempt_answers a
         join exam_attempts ea on ea.id = a.exam_attempt_id
        where ea.user_id = $1 and ea.status in ('submitted', 'expired')
          -- XP anti-farm: first submitted attempt per user+exam only
          and ea.id = (select ea2.id from exam_attempts ea2
                           where ea2.user_id = ea.user_id and ea2.exam_id = ea.exam_id
                             and ea2.status in ('submitted', 'expired')
                           order by coalesce(ea2.submitted_at, ea2.started_at) asc, ea2.id asc
                           limit 1)
          and ${ANSWERED}`,
      id
    ),
    query<{
      mocks: number; bestMarks: number | null; averageMarks: number | null
      bestRatio: number | null
    }>(
      client,
      `select count(*)::int as mocks, max(total_marks) as "bestMarks",
              avg(total_marks) as "averageMarks",
              max(case when max_marks > 0 then total_marks / max_marks end) as "bestRatio"
         from exam_attempts
        where user_id = $1 and status in ('submitted', 'expired')`,
      id
    ),
    query<{ totalMarks: number | null; maxMarks: number | null }>(
      client,
      `select total_marks as "totalMarks", max_marks as "maxMarks"
         from exam_attempts
        where user_id = $1 and status in ('submitted', 'expired')
        order by coalesce(submitted_at, started_at) desc limit 1`,
      id
    ),
    query<{
      id: string; title: string; totalMarks: number | null; maxMarks: number | null
      submittedAt: Date | string | null; startedAt: Date | string
      answered: number; correct: number
    }>(
      client,
      `select ea.id, e.title, ea.total_marks as "totalMarks",
              ea.max_marks as "maxMarks", ea.submitted_at as "submittedAt",
              ea.started_at as "startedAt",
              count(a.id) filter (where ${ANSWERED})::int as answered,
              count(a.id) filter (where ${ANSWERED} and a.is_correct = true)::int as correct
         from exam_attempts ea
         join exams e on e.id = ea.exam_id
         left join exam_attempt_answers a on a.exam_attempt_id = ea.id
        where ea.user_id = $1 and ea.status in ('submitted', 'expired')
        group by ea.id, e.title
        order by coalesce(ea.submitted_at, ea.started_at) desc limit 5`,
      id
    ),
    // Distinct active IST days, last 400 days (enough for any live streak).
    query<{ day: string }>(
      client,
      `select day::text as day from (
         select ${istDay('created_at')} as day from attempts
          where user_id = $1 and created_at >= now() - interval '400 days'
         union
         select ${istDay('coalesce(submitted_at, started_at)')} as day
           from exam_attempts
          where user_id = $1 and status in ('submitted', 'expired')
            and coalesce(submitted_at, started_at) >= now() - interval '400 days'
       ) d`,
      id
    ),
    query<{ activeDays: number; lastActiveAt: Date | string | null }>(
      client,
      `select count(distinct day)::int as "activeDays", max(at) as "lastActiveAt" from (
         select ${istDay('created_at')} as day, created_at as at
           from attempts where user_id = $1
         union all
         select ${istDay('coalesce(submitted_at, started_at)')},
                coalesce(submitted_at, started_at)
           from exam_attempts
          where user_id = $1 and status in ('submitted', 'expired')
       ) d`,
      id
    ),
    // 14-day activity graph sources, kept separate so privacy can drop one.
    query<{ source: string; day: string; n: number; correct: number }>(
      client,
      `select 'practice' as source, ${istDay('created_at')}::text as day,
              count(*)::int as n,
              count(*) filter (where is_correct = true)::int as correct
         from attempts where user_id = $1 and created_at >= $2
        group by day
       union all
       select 'exam', ${istDay('coalesce(ea.submitted_at, ea.started_at)')}::text,
              count(*)::int,
              count(*) filter (where a.is_correct = true)::int
         from exam_attempt_answers a
         join exam_attempts ea on ea.id = a.exam_attempt_id
        where ea.user_id = $1 and ea.status in ('submitted', 'expired')
          and ${ANSWERED}
          and coalesce(ea.submitted_at, ea.started_at) >= $2
        group by 2`,
      id,
      graphStartAt
    ),
    // League: weekly XP for every user, rank + field size in one query.
    query<{ weeklyXp: number; rank: number; totalPlayers: number }>(
      client,
      `with weekly as (
         select user_id, sum(xp)::int as xp from (
           select user_id,
                  case when is_correct = true then ${XP_PER_CORRECT} else ${XP_PER_WRONG} end as xp
             from attempts where created_at >= $1 and created_at < $2
           union all
           select ea.user_id,
                  case when a.is_correct = true then ${XP_PER_CORRECT} else ${XP_PER_WRONG} end
             from exam_attempt_answers a
             join exam_attempts ea on ea.id = a.exam_attempt_id
            where ea.status in ('submitted', 'expired') and ${ANSWERED}
              -- XP anti-farm: first submitted attempt per user+exam only
              and ea.id = (select ea2.id from exam_attempts ea2
                           where ea2.user_id = ea.user_id and ea2.exam_id = ea.exam_id
                             and ea2.status in ('submitted', 'expired')
                           order by coalesce(ea2.submitted_at, ea2.started_at) asc, ea2.id asc
                           limit 1)
              and coalesce(ea.submitted_at, ea.started_at) >= $1
              and coalesce(ea.submitted_at, ea.started_at) < $2
         ) e group by user_id
       ), mine as (
         select coalesce((select xp from weekly where user_id = $3), 0) as xp
       )
       select (select xp from mine)::int as "weeklyXp",
              (1 + (select count(*) from weekly w, mine m where w.xp > m.xp))::int as rank,
              (select count(*) from app_users)::int as "totalPlayers"`,
      week.startsAt,
      week.endsAt,
      id
    ),
  ])

  const privacy = privacyRows[0] ?? DEFAULT_PRIVACY
  const showPractice = isSelf || privacy.sharePractice
  const showMocks = isSelf || privacy.shareMocks
  const showStreak = isSelf || privacy.shareStreak

  const p = practiceAgg[0] ?? { total: 0, correct: 0, today: 0, week: 0, timeSeconds: 0 }
  const ex = examAgg[0] ?? { answered: 0, correct: 0, timeSeconds: 0 }
  const mk = mockAgg[0] ?? { mocks: 0, bestMarks: null, averageMarks: null, bestRatio: null }
  const latest = latestMock[0] ?? { totalMarks: null, maxMarks: null }
  const daySet = new Set(dayRows.map((r) => r.day))
  const streak = currentStreak(daySet)
  const bestStreak = Math.max(longestRun([...daySet].sort()), streak)
  const subjectAttempted: Record<string, number> = {}
  const subjectAccuracy: ProfileStats['subjectAccuracy'] = {
    physics: null,
    chemistry: null,
    mathematics: null,
  }
  for (const r of subjectAgg) {
    subjectAttempted[r.subjectKey] = r.attempted
    if (r.subjectKey === 'physics' || r.subjectKey === 'chemistry' || r.subjectKey === 'mathematics') {
      subjectAccuracy[r.subjectKey] =
        r.attempted > 0 ? round1((r.correct / r.attempted) * 100) : null
    }
  }

  const visibleAttempts = (showPractice ? p.total : 0) + (showMocks ? ex.answered : 0)
  const visibleCorrect = (showPractice ? p.correct : 0) + (showMocks ? ex.correct : 0)
  const anyActivityVisible = showPractice || showMocks

  const stats: ProfileStats = {
    practiceTotal: showPractice ? p.total : null,
    practiceCorrect: showPractice ? p.correct : null,
    practiceAccuracy: showPractice && p.total > 0 ? round1((p.correct / p.total) * 100) : null,
    practiceToday: showPractice ? p.today : null,
    practiceWeek: showPractice ? p.week : null,
    examAnswered: showMocks ? ex.answered : null,
    examCorrect: showMocks ? ex.correct : null,
    totalAttempts: anyActivityVisible ? visibleAttempts : null,
    correct: anyActivityVisible ? visibleCorrect : null,
    accuracy:
      anyActivityVisible && visibleAttempts > 0
        ? round1((visibleCorrect / visibleAttempts) * 100)
        : null,
    timeMinutes: anyActivityVisible
      ? Math.round(((showPractice ? p.timeSeconds : 0) + (showMocks ? ex.timeSeconds : 0)) / 60)
      : null,
    mocks: showMocks ? mk.mocks : null,
    bestMarks: showMocks && mk.bestMarks != null ? round1(mk.bestMarks) : null,
    latestMarks: showMocks && latest.totalMarks != null ? round1(latest.totalMarks) : null,
    averageMarks: showMocks && mk.averageMarks != null ? round1(mk.averageMarks) : null,
    bestPercentile:
      showMocks && mk.bestRatio != null ? percentileEstimate(mk.bestRatio * 300, 300) : null,
    latestPercentile: showMocks ? percentileEstimate(latest.totalMarks, latest.maxMarks) : null,
    streak: showStreak ? streak : null,
    bestStreak: showStreak ? bestStreak : null,
    activeDays: showStreak ? (activityAgg[0]?.activeDays ?? 0) : null,
    lastActiveAt: showStreak ? iso(activityAgg[0]?.lastActiveAt ?? null) : null,
    subjectAccuracy: showPractice
      ? subjectAccuracy
      : { physics: null, chemistry: null, mathematics: null },
  }

  // graph14: zero-filled IST days, visible sources only.
  const graphMap = new Map<string, { count: number; correct: number }>()
  for (const r of graphRows) {
    if (r.source === 'practice' && !showPractice) continue
    if (r.source === 'exam' && !showMocks) continue
    const cur = graphMap.get(r.day) ?? { count: 0, correct: 0 }
    cur.count += r.n
    cur.correct += r.correct
    graphMap.set(r.day, cur)
  }
  const graph14 = anyActivityVisible
    ? Array.from({ length: 14 }, (_, i) => {
        const date = shiftDate(graphStart, i)
        const v = graphMap.get(date) ?? { count: 0, correct: 0 }
        return { date, count: v.count, correct: v.correct }
      })
    : []

  // Achievements: same milestones as peer badges, category-filtered.
  const allSubjects =
    (subjectAttempted.physics ?? 0) >= 20 &&
    (subjectAttempted.chemistry ?? 0) >= 20 &&
    (subjectAttempted.mathematics ?? 0) >= 20
  const practiceAccuracy = p.total > 0 ? (p.correct / p.total) * 100 : 0
  const defs: [string, string, string, string, Achievement['category'], boolean][] = [
    ['first-steps', 'First Steps', 'Practise your first question', '🌱', 'practice', p.total >= 1],
    ['practice-100', 'Century', 'Practise 100 questions', '💯', 'practice', p.total >= 100],
    ['practice-500', 'Grinder', 'Practise 500 questions', '⚙️', 'practice', p.total >= 500],
    ['practice-1000', 'Thousand Club', 'Practise 1,000 questions', '🏆', 'practice', p.total >= 1000],
    ['correct-500', 'Sharpshooter', 'Get 500 practice answers correct', '🎯', 'practice', p.correct >= 500],
    ['accuracy-90', 'Precision', '90% practice accuracy over 50+ questions', '🔬', 'practice', p.total >= 50 && practiceAccuracy >= 90],
    ['all-rounder', 'All-Rounder', 'Practise 20+ questions in each subject', '🧭', 'practice', allSubjects],
    ['week-warrior', 'Week Warrior', 'Practise 100 questions in 7 days', '⚔️', 'practice', p.week >= 100],
    ['streak-7', 'On Fire', '7-day study streak', '🔥', 'streak', streak >= 7],
    ['streak-30', 'Unstoppable', '30-day study streak', '🚀', 'streak', streak >= 30],
    ['mock-debut', 'Mock Debut', 'Finish your first mock test', '📝', 'mocks', mk.mocks >= 1],
    ['mock-10', 'Mock Veteran', 'Finish 10 mock tests', '🎖️', 'mocks', mk.mocks >= 10],
    ['marks-150', '150 Club', 'Score 150+ in a mock', '🥉', 'mocks', (mk.bestMarks ?? 0) >= 150],
    ['marks-200', '200 Club', 'Score 200+ in a mock', '🥈', 'mocks', (mk.bestMarks ?? 0) >= 200],
    ['marks-250', '250 Club', 'Score 250+ in a mock', '🥇', 'mocks', (mk.bestMarks ?? 0) >= 250],
  ]
  const achievements: Achievement[] = defs
    .filter(
      ([, , , , category]) =>
        isSelf ||
        (category === 'practice' && privacy.sharePractice) ||
        (category === 'mocks' && privacy.shareMocks) ||
        (category === 'streak' && privacy.shareStreak)
    )
    .map(([id2, label, desc, icon, category, earned]) => ({
      id: id2,
      label,
      desc,
      description: desc,
      icon,
      category,
      earned,
    }))

  const leagueRow = leagueRows[0] ?? { weeklyXp: 0, rank: 1, totalPlayers: 1 }
  const league: LeagueInfo | null =
    isSelf || (privacy.sharePractice && privacy.shareMocks)
      ? {
          season: week.season,
          weeklyXp: leagueRow.weeklyXp,
          rank: leagueRow.rank,
          totalPlayers: leagueRow.totalPlayers,
          weekStartsAt: week.startsAt.toISOString(),
          weekEndsAt: week.endsAt.toISOString(),
          ...leagueTierForXp(leagueRow.weeklyXp),
        }
      : null

  return {
    user: {
      id: target.id,
      username: target.username,
      name: target.name,
      createdAt: iso(target.createdAt)!,
      lastSeenAt: showStreak ? iso(target.lastSeenAt) : null,
      isSelf,
      isFriend,
    },
    profile,
    level: anyActivityVisible ? computeProfileLevel(visibleAttempts, visibleCorrect) : null,
    stats,
    graph14,
    achievements,
    badges: achievements,
    league,
    recentMocks: showMocks
      ? recentMockRows.map((r) => ({
          id: r.id,
          title: r.title,
          marks: r.totalMarks == null ? null : round1(r.totalMarks),
          maxMarks: r.maxMarks == null ? null : round1(r.maxMarks),
          percentile: percentileEstimate(r.totalMarks, r.maxMarks),
          answered: r.answered,
          correct: r.correct,
          accuracy: r.answered > 0 ? round1((r.correct / r.answered) * 100) : null,
          submittedAt: iso(r.submittedAt ?? r.startedAt),
        }))
      : [],
    privacy: isSelf ? { ...privacy } : null,
  }
}

// ------------------------------------------- reactions & comments (feed)
// Helpers for the peer-group feed wiring. activityKey is opaque to this
// module: recommended '<targetUserId>:<kind>:<YYYY-MM-DD>' (practice day)
// or '<targetUserId>:mock:<examAttemptId>'. Allowed charset
// [A-Za-z0-9:_.-], 1-200 chars. Friendship/visibility enforcement is the
// caller's job (these helpers only validate shape + target existence);
// no peer_notifications rows are created here.

const ACTIVITY_KEY_RE = /^[A-Za-z0-9:_.-]{1,200}$/

export function validateActivityKey(activityKey: unknown): string {
  if (typeof activityKey !== 'string' || !ACTIVITY_KEY_RE.test(activityKey)) {
    throw new HttpError(400, 'activityKey must be 1-200 chars of [A-Za-z0-9:_.-]')
  }
  return activityKey
}

export interface ActivityReactionSummary {
  activityKey: string
  total: number
  counts: Record<ReactionKind, number>
  /** Kinds the viewer has given this activity. */
  mine: ReactionKind[]
  reactors: {
    userId: string
    username: string
    name: string | null
    kind: ReactionKind
    createdAt: string
  }[]
  commentCount: number
}

const emptySummary = (activityKey: string): ActivityReactionSummary => ({
  activityKey,
  total: 0,
  counts: { kudos: 0, fire: 0, clap: 0, strong: 0 },
  mine: [],
  reactors: [],
  commentCount: 0,
})

/**
 * Reaction summaries for a page of feed activities, keyed by activityKey.
 * Every requested key is present in the result (zero-filled when empty).
 */
export async function getReactionsFor(
  client: Client,
  activityKeys: string[],
  viewerId: string
): Promise<Record<string, ActivityReactionSummary>> {
  const keys = [...new Set(activityKeys.map((k) => validateActivityKey(k)))]
  if (keys.length > 100) throw new HttpError(400, 'At most 100 activityKeys per call')
  const out: Record<string, ActivityReactionSummary> = {}
  for (const k of keys) out[k] = emptySummary(k)
  if (keys.length === 0) return out
  const ph = keys.map((_, i) => `$${i + 1}`).join(',')

  const [reactionRows, commentRows] = await Promise.all([
    query<{
      activityKey: string; actorId: string; username: string
      name: string | null; kind: ReactionKind; createdAt: Date | string
    }>(
      client,
      `select r.activity_key as "activityKey", r.actor_id as "actorId",
              u.username, u.name, r.kind, r.created_at as "createdAt"
         from activity_reactions r
         join app_users u on u.id = r.actor_id
        where r.activity_key in (${ph})
        order by r.created_at asc`,
      ...keys
    ),
    query<{ activityKey: string; n: number }>(
      client,
      `select activity_key as "activityKey", count(*)::int as n
         from activity_comments where activity_key in (${ph})
        group by activity_key`,
      ...keys
    ),
  ])

  for (const r of reactionRows) {
    const s = out[r.activityKey]
    if (!s || !(REACTION_KINDS as readonly string[]).includes(r.kind)) continue
    s.total++
    s.counts[r.kind]++
    if (r.actorId === viewerId && !s.mine.includes(r.kind)) s.mine.push(r.kind)
    s.reactors.push({
      userId: r.actorId,
      username: r.username,
      name: r.name,
      kind: r.kind,
      createdAt: iso(r.createdAt)!,
    })
  }
  for (const r of commentRows) {
    if (out[r.activityKey]) out[r.activityKey].commentCount = r.n
  }
  return out
}

export interface ReactionInput {
  actorId: string
  targetUserId: string
  activityKey: string
  kind: ReactionKind
}

function validateReactionInput(input: ReactionInput): ReactionInput {
  if (!input || typeof input.actorId !== 'string' || !input.actorId) {
    throw new HttpError(400, 'actorId is required')
  }
  if (typeof input.targetUserId !== 'string' || !input.targetUserId) {
    throw new HttpError(400, 'targetUserId is required')
  }
  if (!(REACTION_KINDS as readonly string[]).includes(input.kind)) {
    throw new HttpError(400, `kind must be one of: ${REACTION_KINDS.join(', ')}`)
  }
  return { ...input, activityKey: validateActivityKey(input.activityKey) }
}

async function assertTargetExists(client: Client, targetUserId: string): Promise<void> {
  const rows = await query<{ one: number }>(
    client,
    `select 1 as one from app_users where id = $1 limit 1`,
    targetUserId
  )
  if (rows.length === 0) throw new HttpError(404, 'Target user not found')
}

/**
 * Add a reaction (idempotent: re-adding the same kind is a no-op).
 * Returns the fresh summary for the activity. Rate-limited 60/min/actor.
 */
export async function addReaction(
  client: Client,
  input: ReactionInput
): Promise<{ added: boolean; summary: ActivityReactionSummary }> {
  return addReactionInternal(client, input, true)
}

async function addReactionInternal(
  client: Client,
  input: ReactionInput,
  limit: boolean
): Promise<{ added: boolean; summary: ActivityReactionSummary }> {
  const v = validateReactionInput(input)
  if (limit) await rateLimit(`profile-reaction:${v.actorId}`, 60, 60_000, client as PrismaClient)
  await assertTargetExists(client, v.targetUserId)
  const rows = await query<{ id: string }>(
    client,
    `insert into activity_reactions (id, actor_id, target_user_id, activity_key, kind)
     values ($1, $2, $3, $4, $5)
     on conflict (actor_id, activity_key, kind) do nothing
     returning id`,
    newId('rxn'),
    v.actorId,
    v.targetUserId,
    v.activityKey,
    v.kind
  )
  const summaries = await getReactionsFor(client, [v.activityKey], v.actorId)
  return { added: rows.length > 0, summary: summaries[v.activityKey] }
}

/** Remove the actor's reaction of this kind. Returns the fresh summary. */
export async function removeReaction(
  client: Client,
  input: ReactionInput
): Promise<{ removed: boolean; summary: ActivityReactionSummary }> {
  return removeReactionInternal(client, input, true)
}

async function removeReactionInternal(
  client: Client,
  input: ReactionInput,
  limit: boolean
): Promise<{ removed: boolean; summary: ActivityReactionSummary }> {
  const v = validateReactionInput(input)
  if (limit) await rateLimit(`profile-reaction:${v.actorId}`, 60, 60_000, client as PrismaClient)
  const rows = await query<{ id: string }>(
    client,
    `delete from activity_reactions
      where actor_id = $1 and activity_key = $2 and kind = $3
      returning id`,
    v.actorId,
    v.activityKey,
    v.kind
  )
  const summaries = await getReactionsFor(client, [v.activityKey], v.actorId)
  return { removed: rows.length > 0, summary: summaries[v.activityKey] }
}

/** Toggle: add when absent, remove when present. */
export async function toggleReaction(
  client: Client,
  input: ReactionInput
): Promise<{ active: boolean; summary: ActivityReactionSummary }> {
  const { added, summary } = await addReactionInternal(client, input, true)
  if (added) return { active: true, summary }
  const { summary: after } = await removeReactionInternal(client, input, false)
  return { active: false, summary: after }
}

export interface ActivityComment {
  id: string
  actorId: string
  targetUserId: string
  activityKey: string
  body: string
  createdAt: string
  actor: { id: string; username: string; name: string | null }
}

interface CommentRow {
  id: string
  actorId: string
  targetUserId: string
  activityKey: string
  body: string
  createdAt: Date | string
  actorUsername: string
  actorName: string | null
}

const COMMENT_COLS = `c.id, c.actor_id as "actorId", c.target_user_id as "targetUserId",
  c.activity_key as "activityKey", c.body, c.created_at as "createdAt",
  u.username as "actorUsername", u.name as "actorName"`

const mapComment = (r: CommentRow): ActivityComment => ({
  id: r.id,
  actorId: r.actorId,
  targetUserId: r.targetUserId,
  activityKey: r.activityKey,
  body: r.body,
  createdAt: iso(r.createdAt)!,
  actor: { id: r.actorId, username: r.actorUsername, name: r.actorName },
})

export interface CommentInput {
  actorId: string
  targetUserId: string
  activityKey: string
  body: string
}

/** Add a comment (1-280 chars after trim). Rate-limited 20/min/actor. */
export async function addComment(
  client: Client,
  input: CommentInput
): Promise<ActivityComment> {
  if (!input || typeof input.actorId !== 'string' || !input.actorId) {
    throw new HttpError(400, 'actorId is required')
  }
  if (typeof input.targetUserId !== 'string' || !input.targetUserId) {
    throw new HttpError(400, 'targetUserId is required')
  }
  const activityKey = validateActivityKey(input.activityKey)
  const body = cleanText(input.body, 'body', 280, { allowNewlines: true })
  if (!body) throw new HttpError(400, 'body is required (1-280 characters)')
  await rateLimit(`profile-comment:${input.actorId}`, 20, 60_000, client as PrismaClient)
  await assertTargetExists(client, input.targetUserId)
  const rows = await query<CommentRow>(
    client,
    `with inserted as (
       insert into activity_comments (id, actor_id, target_user_id, activity_key, body)
       values ($1, $2, $3, $4, $5)
       returning *
     )
     select ${COMMENT_COLS} from inserted c
     join app_users u on u.id = c.actor_id`,
    newId('cmt'),
    input.actorId,
    input.targetUserId,
    activityKey,
    body
  )
  return mapComment(rows[0])
}

/**
 * Latest comments for one activity, oldest→newest (chat order).
 * limit defaults to 50, clamped 1-100.
 */
export async function listComments(
  client: Client,
  activityKey: string,
  opts: { limit?: number } = {}
): Promise<ActivityComment[]> {
  const key = validateActivityKey(activityKey)
  const limit = Math.min(100, Math.max(1, Math.round(opts.limit ?? 50)))
  const rows = await query<CommentRow>(
    client,
    `select ${COMMENT_COLS} from activity_comments c
     join app_users u on u.id = c.actor_id
     where c.activity_key = $1
     order by c.created_at desc, c.id desc limit $2`,
    key,
    limit
  )
  return rows.map(mapComment).reverse()
}

/**
 * Bulk comments for a feed page: latest `perKey` (default 20, max 50)
 * per activityKey, each oldest→newest. Every key present in the result.
 */
export async function listCommentsForKeys(
  client: Client,
  activityKeys: string[],
  perKey = 20
): Promise<Record<string, ActivityComment[]>> {
  const keys = [...new Set(activityKeys.map((k) => validateActivityKey(k)))]
  if (keys.length > 100) throw new HttpError(400, 'At most 100 activityKeys per call')
  const out: Record<string, ActivityComment[]> = {}
  for (const k of keys) out[k] = []
  if (keys.length === 0) return out
  const limit = Math.min(50, Math.max(1, Math.round(perKey)))
  const ph = keys.map((_, i) => `$${i + 1}`).join(',')
  const rows = await query<CommentRow>(
    client,
    `select ${COMMENT_COLS} from (
       select *, row_number() over (
         partition by activity_key order by created_at desc, id desc
       ) as rn
       from activity_comments where activity_key in (${ph})
     ) c
     join app_users u on u.id = c.actor_id
     where c.rn <= $${keys.length + 1}
     order by c.activity_key, c.created_at asc, c.id asc`,
    ...keys,
    limit
  )
  for (const r of rows) out[r.activityKey]?.push(mapComment(r))
  return out
}
