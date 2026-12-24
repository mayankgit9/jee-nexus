'use client'

// JEE NEXUS — Peer Group (#/peer-group)
// A private circle of up to 5 friends: profiles (stats / mocks / streak /
// weak chapters / badges, privacy permitting), group leaderboard + compare
// table, streak board, activity feed, 1v1 duels + group goals, notifications
// and per-field privacy toggles. All data comes from /api/peer-group; stat
// fields arrive as null when the owner hid them and render as "Hidden".
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity, Award, Bell, Check, ChevronDown, Crown, Eye, EyeOff, Flame,
  Loader2, Lock, MessageCircle, RefreshCw, Search, Send, Sparkles, Swords, Target, Trash2,
  Trophy, UserPlus, Users, X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { PageHeader } from '@/components/nexus/PageHeader'
import { api } from '@/lib/client'
import { useLanguage, type I18nKey } from '@/lib/i18n'
import type { SessionUser } from '@/lib/types'
import { cn } from '@/lib/utils'
import { toast } from '@/hooks/use-toast'

// ------------------------------------------------------------------ types
type Num = number | null | undefined

interface PeerStats {
  practiceTotal?: Num
  practiceCorrect?: Num
  accuracy?: Num
  practiceToday?: Num
  practiceWeek?: Num
  timeMinutes?: Num
  mocks?: Num
  bestMarks?: Num
  latestMarks?: Num
  averageMarks?: Num
  bestPercentile?: Num
  latestPercentile?: Num
  streak?: Num
  activeDays?: Num
  lastActiveAt?: string | null
  subjectAccuracy?: unknown
}

type Privacy = Record<string, boolean> | string | null | undefined
type BadgeLike = string | { id?: string; label?: string; name?: string; title?: string; icon?: string; description?: string }
type WeakLike = string | { name?: string; chapterName?: string; chapter?: string; subject?: string; accuracy?: Num; attempted?: Num }
type MockLike = {
  id?: string; title?: string; name?: string; paperTitle?: string
  marks?: Num; totalMarks?: Num; score?: Num; maxMarks?: Num; percentile?: Num
  createdAt?: string; completedAt?: string; submittedAt?: string; date?: string
}
type ActivityLike = string | {
  id?: string; type?: string; title?: string; body?: string; text?: string; message?: string
  createdAt?: string; actor?: PersonLike; user?: PersonLike; from?: PersonLike
}
interface PersonLike { id?: string; username?: string; name?: string | null }

interface Me extends PersonLike { privacy?: Privacy; stats?: PeerStats | null; badges?: BadgeLike[] | null }
interface Friend extends PersonLike {
  since?: string; privacy?: Privacy; stats?: PeerStats | null; badges?: BadgeLike[] | null
  recentMocks?: MockLike[] | null; weakChapters?: WeakLike[] | null; activity?: ActivityLike[] | null
}
interface Challenge {
  id: string; kind?: string; title?: string; metric?: string; target?: Num
  startsAt?: string; endsAt?: string; creatorId?: string
  participants?: { id?: string; userId?: string; username?: string; name?: string | null; progress?: Num }[] | null
  myProgress?: Num; groupProgress?: Num
}
type ReactionKind = 'kudos' | 'fire' | 'clap' | 'strong'
interface ReactionSummary {
  total?: number
  counts?: Partial<Record<ReactionKind, number>>
  mine?: ReactionKind[]
}
interface FeedItem {
  id?: string; activityKey?: string; userId?: string; targetUserId?: string
  username?: string; name?: string | null; kind?: string; text?: string
  at?: string; createdAt?: string
  reactions?: ReactionSummary | null; commentCount?: number
}
interface FeedComment {
  id: string; body: string; createdAt?: string
  actor?: PersonLike; actorId?: string
}
const REACTIONS: { kind: ReactionKind; emoji: string; labelKey: I18nKey }[] = [
  { kind: 'kudos', emoji: '🌟', labelKey: 'peer.reactKudos' },
  { kind: 'fire', emoji: '🔥', labelKey: 'peer.reactFire' },
  { kind: 'clap', emoji: '👏', labelKey: 'peer.reactClap' },
  { kind: 'strong', emoji: '💪', labelKey: 'peer.reactStrong' },
]
interface PeerData {
  me?: Me | null
  friends?: Friend[] | null
  incoming?: { id: string; from?: PersonLike; createdAt?: string }[] | null
  outgoing?: { id: string; to?: PersonLike; createdAt?: string }[] | null
  search?: { id: string; username?: string; name?: string | null; relation?: string }[] | null
  notifications?: {
    id: string; type?: string; title?: string; body?: string
    readAt?: string | null; createdAt?: string; actor?: PersonLike | null
  }[] | null
  unread?: number
  leaderboard?: unknown
  streakBoard?: unknown
  feed?: FeedItem[] | null
  challenges?: Challenge[] | null
}

type Tab = 'friends' | 'compare' | 'challenges' | 'feed' | 'alerts' | 'privacy'
const TABS: { key: Tab; labelKey: I18nKey; icon: typeof Users }[] = [
  { key: 'friends', labelKey: 'peer.tabFriends', icon: Users },
  { key: 'compare', labelKey: 'peer.tabCompare', icon: Trophy },
  { key: 'challenges', labelKey: 'peer.tabChallenges', icon: Swords },
  { key: 'feed', labelKey: 'peer.tabFeed', icon: Activity },
  { key: 'alerts', labelKey: 'peer.tabAlerts', icon: Bell },
  { key: 'privacy', labelKey: 'peer.tabPrivacy', icon: Lock },
]
const MAX_FRIENDS = 5
const METRICS: { value: string; labelKey: I18nKey }[] = [
  { value: 'practiceQuestions', labelKey: 'peer.metricQuestions' },
  { value: 'mocks', labelKey: 'peer.metricMocks' },
  { value: 'studyMinutes', labelKey: 'peer.metricMinutes' },
  { value: 'streakDays', labelKey: 'peer.metricStreak' },
]
const PRIVACY_DEFS: { canonical: string; aliases: string[]; labelKey: I18nKey; descKey: I18nKey }[] = [
  { canonical: 'showStats', aliases: ['showStats', 'stats', 'practiceStats', 'showPractice'], labelKey: 'peer.privacyStats', descKey: 'peer.privacyStatsDesc' },
  { canonical: 'showMocks', aliases: ['showMocks', 'mocks', 'mockScores', 'showMockScores'], labelKey: 'peer.privacyMocks', descKey: 'peer.privacyMocksDesc' },
  { canonical: 'showStreak', aliases: ['showStreak', 'streak'], labelKey: 'peer.privacyStreak', descKey: 'peer.privacyStreakDesc' },
  { canonical: 'showWeakChapters', aliases: ['showWeakChapters', 'weakChapters', 'showWeak', 'weak'], labelKey: 'peer.privacyWeak', descKey: 'peer.privacyWeakDesc' },
  { canonical: 'discoverable', aliases: ['discoverable'], labelKey: 'peer.privacyDiscoverable', descKey: 'peer.privacyDiscoverableDesc' },
]

// ---------------------------------------------------------------- helpers
function displayName(p?: PersonLike | null): string {
  return (p?.name && p.name.trim()) || p?.username || '—'
}
function initials(p?: PersonLike | null): string {
  const s = displayName(p).replace(/^@/, '')
  return s.slice(0, 2).toUpperCase() || '?'
}
function fmtDate(iso?: string | null): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (isNaN(d.getTime())) return null
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
}
function fmtNum(v: Num): string | null {
  if (v === null || v === undefined || !isFinite(v)) return null
  return (Math.round(v * 10) / 10).toLocaleString('en-IN')
}
function fmtPct(v: Num): string | null {
  if (v === null || v === undefined || !isFinite(v)) return null
  const pct = Math.abs(v) <= 1 ? v * 100 : v
  return `${Math.round(pct * 10) / 10}%`
}
function badgeLabel(b: BadgeLike): string {
  if (typeof b === 'string') return b
  return b.label || b.name || b.title || b.id || ''
}
function weakLabel(w: WeakLike): { name: string; detail: string | null } {
  if (typeof w === 'string') return { name: w, detail: null }
  const parts = [w.subject, fmtPct(w.accuracy)].filter(Boolean) as string[]
  return { name: w.name || w.chapterName || w.chapter || '—', detail: parts.join(' · ') || null }
}
function activityText(a: ActivityLike): { title: string; body: string | null; at: string | null; actor: PersonLike | null } {
  if (typeof a === 'string') return { title: a, body: null, at: null, actor: null }
  return {
    title: a.title || a.text || a.message || a.body || a.type || '—',
    body: a.title ? a.body || a.text || a.message || null : null,
    at: fmtDate(a.createdAt),
    actor: a.actor || a.user || a.from || null,
  }
}
interface SubjectRow { subject: string; accuracy: Num; attempted: Num }
function subjectRows(raw: unknown): SubjectRow[] {
  if (!raw) return []
  if (Array.isArray(raw)) {
    return raw.map((r) => {
      const o = (r ?? {}) as Record<string, unknown>
      return {
        subject: String(o.subject ?? o.name ?? o.key ?? '—'),
        accuracy: typeof o.accuracy === 'number' ? o.accuracy : null,
        attempted: typeof o.attempted === 'number' ? o.attempted : typeof o.total === 'number' ? o.total : null,
      }
    })
  }
  if (typeof raw === 'object') {
    return Object.entries(raw as Record<string, unknown>).map(([subject, v]) => {
      if (typeof v === 'number') return { subject, accuracy: v, attempted: null }
      const o = (v ?? {}) as Record<string, unknown>
      return {
        subject,
        accuracy: typeof o.accuracy === 'number' ? o.accuracy : null,
        attempted: typeof o.attempted === 'number' ? o.attempted : typeof o.total === 'number' ? o.total : null,
      }
    })
  }
  return []
}
interface BoardRow { id: string; person: PersonLike; isMe: boolean; value: Num; stats: PeerStats | null }
function boardRows(raw: unknown, people: { person: PersonLike; isMe: boolean; stats: PeerStats | null }[], pick: (s: PeerStats | null) => Num): BoardRow[] {
  if (Array.isArray(raw) && raw.length > 0) {
    const rows = raw.map((r, i) => {
      const o = (r ?? {}) as Record<string, unknown>
      const nested = (o.user ?? o.person ?? o.actor ?? null) as PersonLike | null
      const person: PersonLike = nested ?? { id: o.id as string, username: o.username as string, name: o.name as string }
      const stats = (o.stats ?? null) as PeerStats | null
      const value = typeof o.value === 'number' ? o.value
        : typeof o.score === 'number' ? o.score
        : typeof o.streak === 'number' ? o.streak
        : pick(stats)
      return { id: String(person.id ?? o.id ?? i), person, isMe: Boolean(o.isMe), value, stats }
    })
    if (rows.some((r) => r.person.username || r.person.name)) return rows
  }
  return [...people]
    .map((p) => ({ id: String(p.person.id ?? p.person.username ?? ''), person: p.person, isMe: p.isMe, value: pick(p.stats), stats: p.stats }))
    .sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity))
}
function metricLabelKey(metric?: string): I18nKey {
  const m = (metric ?? '').toLowerCase()
  if (m.includes('mock')) return 'peer.metricMocks'
  if (m.includes('minute') || m.includes('time')) return 'peer.metricMinutes'
  if (m.includes('streak')) return 'peer.metricStreak'
  return 'peer.metricQuestions'
}

const cardCls = 'rounded-[1.5rem] border border-border/70 bg-card p-5 text-card-foreground shadow-[var(--shadow-card)] sm:p-6'
const inputCls = 'w-full min-w-0 rounded-xl border border-border bg-background px-3.5 py-2.5 text-base outline-none sm:text-sm focus-visible:ring-2 focus-visible:ring-ring'
const labelCls = 'block text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground'

function Avatar({ person, size = 'md' }: { person?: PersonLike | null; size?: 'md' | 'sm' }) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-indigo-700 to-cyan-700 font-display font-bold text-white',
        size === 'md' ? 'h-11 w-11 text-sm' : 'h-8 w-8 text-[11px]',
      )}
    >
      {initials(person)}
    </span>
  )
}
function EmptyNote({ children }: { children: React.ReactNode }) {
  return <p className="rounded-2xl border border-dashed border-border bg-background px-4 py-5 text-center text-sm text-muted-foreground">{children}</p>
}
function ProgressBar({ value, target }: { value: Num; target: Num }) {
  const pct = target && target > 0 && value != null ? Math.min(100, Math.max(0, (value / target) * 100)) : 0
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-foreground/10" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full rounded-full bg-gradient-to-r from-indigo-600 to-cyan-600 transition-all duration-500" style={{ width: `${pct}%` }} />
    </div>
  )
}

// ------------------------------------------------------------------- view
export function PeerGroupView({ user, onRequireAuth }: { user: SessionUser | null; onRequireAuth: () => void }) {
  const { t, subjectName } = useLanguage()
  const [tab, setTab] = useState<Tab>('friends')
  const [data, setData] = useState<PeerData | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null)
  // challenge form
  const [cKind, setCKind] = useState<'duel' | 'group'>('duel')
  const [cTitle, setCTitle] = useState('')
  const [cMetric, setCMetric] = useState(METRICS[0].value)
  const [cTarget, setCTarget] = useState('200')
  const [cDays, setCDays] = useState('7')
  const [cOpponent, setCOpponent] = useState('')
  const searchSeq = useRef(0)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const d = await api<PeerData>('/api/peer-group')
      setData(d)
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : t('peer.loadError'))
    } finally {
      setLoading(false)
    }
  }, [t])

  useEffect(() => {
    if (user) void load()
  }, [user, load])

  // username search (debounced) — same endpoint, ?q= narrows `search`
  useEffect(() => {
    const q = query.trim()
    if (!user || q.length < 2) { setSearching(false); return }
    const seq = ++searchSeq.current
    setSearching(true)
    const timer = setTimeout(() => {
      api<PeerData>(`/api/peer-group?q=${encodeURIComponent(q)}`)
        .then((d) => { if (searchSeq.current === seq) setData(d) })
        .catch(() => { /* keep previous results; main load surfaces errors */ })
        .finally(() => { if (searchSeq.current === seq) setSearching(false) })
    }, 350)
    return () => clearTimeout(timer)
  }, [query, user])

  const act = useCallback(async (busyKey: string, payload: Record<string, unknown>, successKey?: I18nKey) => {
    setBusy(busyKey)
    try {
      await api('/api/peer-group', payload)
      if (successKey) toast({ title: t(successKey) })
      setQuery('')
      await load()
      return true
    } catch (e) {
      toast({ title: e instanceof Error ? e.message : t('peer.genericError'), variant: 'destructive' })
      return false
    } finally {
      setBusy(null)
    }
  }, [load, t])

  const friends = useMemo(() => data?.friends ?? [], [data])
  const incoming = data?.incoming ?? []
  const outgoing = data?.outgoing ?? []
  const notifications = data?.notifications ?? []
  const unread = data?.unread ?? notifications.filter((n) => !n.readAt).length
  const challenges = data?.challenges ?? []
  const feed = data?.feed ?? []
  const me = data?.me ?? null
  const groupFull = friends.length >= MAX_FRIENDS

  // ------------------------------------------------ feed social layer
  const [reactBusy, setReactBusy] = useState<string | null>(null)
  const [openComments, setOpenComments] = useState<Record<string, boolean>>({})
  const [commentsByKey, setCommentsByKey] = useState<Record<string, FeedComment[]>>({})
  const [commentsLoading, setCommentsLoading] = useState<string | null>(null)
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({})
  const [commentPosting, setCommentPosting] = useState<string | null>(null)

  const patchFeedItem = useCallback((activityKey: string, patch: Partial<FeedItem>) => {
    setData((prev) =>
      prev
        ? {
            ...prev,
            feed: (prev.feed ?? []).map((f) =>
              f.activityKey === activityKey ? { ...f, ...patch } : f
            ),
          }
        : prev
    )
  }, [])

  const toggleReaction = useCallback(async (item: FeedItem, kind: ReactionKind) => {
    const activityKey = item.activityKey
    const targetUserId = item.targetUserId ?? item.userId
    if (!activityKey || !targetUserId || reactBusy) return
    const before: ReactionSummary = item.reactions ?? { total: 0, counts: {}, mine: [] }
    const mine = before.mine ?? []
    const wasMine = mine.includes(kind)
    const optimistic: ReactionSummary = {
      total: Math.max(0, (before.total ?? 0) + (wasMine ? -1 : 1)),
      counts: {
        ...before.counts,
        [kind]: Math.max(0, (before.counts?.[kind] ?? 0) + (wasMine ? -1 : 1)),
      },
      mine: wasMine ? mine.filter((k) => k !== kind) : [...mine, kind],
    }
    patchFeedItem(activityKey, { reactions: optimistic })
    setReactBusy(`${activityKey}:${kind}`)
    try {
      const r = await api<{ reactions: ReactionSummary; commentCount: number }>('/api/peer-group', {
        action: 'react', activityKey, targetUserId, kind,
      })
      patchFeedItem(activityKey, { reactions: r.reactions, commentCount: r.commentCount })
    } catch (e) {
      patchFeedItem(activityKey, { reactions: before })
      toast({ title: e instanceof Error ? e.message : t('peer.genericError'), variant: 'destructive' })
    } finally {
      setReactBusy(null)
    }
  }, [patchFeedItem, reactBusy, t])

  const loadComments = useCallback(async (item: FeedItem) => {
    const activityKey = item.activityKey
    if (!activityKey) return
    setCommentsLoading(activityKey)
    try {
      const r = await api<{ comments: FeedComment[]; commentCount: number }>('/api/peer-group', {
        action: 'comments', activityKey, targetUserId: item.targetUserId ?? item.userId,
      })
      setCommentsByKey((prev) => ({ ...prev, [activityKey]: r.comments ?? [] }))
      patchFeedItem(activityKey, { commentCount: r.commentCount })
    } catch (e) {
      toast({ title: e instanceof Error ? e.message : t('peer.genericError'), variant: 'destructive' })
    } finally {
      setCommentsLoading(null)
    }
  }, [patchFeedItem, t])

  const toggleComments = useCallback((item: FeedItem) => {
    const activityKey = item.activityKey
    if (!activityKey) return
    const opening = !openComments[activityKey]
    setOpenComments((prev) => ({ ...prev, [activityKey]: opening }))
    if (opening) void loadComments(item)
  }, [loadComments, openComments])

  const postComment = useCallback(async (item: FeedItem) => {
    const activityKey = item.activityKey
    const targetUserId = item.targetUserId ?? item.userId
    const body = (commentDrafts[activityKey ?? ''] ?? '').trim()
    if (!activityKey || !targetUserId || !body || commentPosting) return
    setCommentPosting(activityKey)
    try {
      const r = await api<{ comment: FeedComment }>('/api/peer-group', {
        action: 'comment', activityKey, targetUserId, body,
      })
      setCommentsByKey((prev) => ({
        ...prev,
        [activityKey]: [...(prev[activityKey] ?? []), r.comment],
      }))
      patchFeedItem(activityKey, { commentCount: (item.commentCount ?? 0) + 1 })
      setCommentDrafts((prev) => ({ ...prev, [activityKey]: '' }))
      toast({ title: t('peer.commentPosted') })
    } catch (e) {
      toast({ title: e instanceof Error ? e.message : t('peer.genericError'), variant: 'destructive' })
    } finally {
      setCommentPosting(null)
    }
  }, [commentDrafts, commentPosting, patchFeedItem, t])

  const people = useMemo(() => [
    ...(me ? [{ person: me as PersonLike, isMe: true, stats: me.stats ?? null }] : []),
    ...friends.map((f) => ({ person: f as PersonLike, isMe: false, stats: f.stats ?? null })),
  ], [me, friends])
  const leaderboard = useMemo(
    () => boardRows(data?.leaderboard, people, (s) => s?.practiceWeek),
    [data?.leaderboard, people],
  )
  const streakBoard = useMemo(
    () => boardRows(data?.streakBoard, people, (s) => s?.streak),
    [data?.streakBoard, people],
  )

  const header = (
    <PageHeader
      hud={t('peer.hud')}
      title={t('peer.title')}
      sub={t('peer.sub')}
      actions={user ? (
        <Button
          variant="outline"
          size="sm"
          className="rounded-full border-white/25 bg-white/10 text-white hover:bg-white/20 hover:text-white"
          disabled={loading}
          onClick={() => void load()}
        >
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          {t('peer.refresh')}
        </Button>
      ) : undefined}
    />
  )

  // ------------------------------------------------------------ guest gate
  if (!user) {
    return (
      <div className="mx-auto w-full min-w-0 max-w-5xl overflow-x-clip pb-24 md:pb-10">
        {header}
        <section className="nx-hero-panel overflow-hidden rounded-[1.75rem] border border-white/10 p-6 text-center shadow-[0_24px_60px_-28px_rgb(0_0_0/0.65)] sm:p-10">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-white/10 text-indigo-200">
            <Users className="h-7 w-7" />
          </span>
          <h2 className="mt-4 font-display text-2xl font-bold tracking-tight text-white">{t('peer.guestTitle')}</h2>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-white/80">{t('peer.guestSub')}</p>
          <ul className="mx-auto mt-6 grid max-w-lg gap-2 text-left text-sm text-white/85 sm:grid-cols-3 sm:text-center">
            {[t('peer.guestPoint1'), t('peer.guestPoint2'), t('peer.guestPoint3')].map((point) => (
              <li key={point} className="flex items-start gap-2 rounded-2xl bg-white/[0.07] px-3.5 py-3 sm:flex-col sm:items-center">
                <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-cyan-300 sm:mt-0" />
                <span className="min-w-0">{point}</span>
              </li>
            ))}
          </ul>
          <Button
            onClick={onRequireAuth}
            className="mt-7 h-11 rounded-full bg-gradient-to-r from-indigo-700 to-cyan-700 px-7 font-semibold text-white shadow-lg shadow-indigo-500/25"
          >
            {t('peer.signIn')}
          </Button>
        </section>
      </div>
    )
  }

  const statValue = (v: string | null, isMe = false) =>
    v ?? <span className="italic text-muted-foreground">{isMe ? '—' : t('peer.hidden')}</span>

  const renderStats = (stats: PeerStats | null | undefined, isMe = false) => {
    const s = stats ?? {}
    const time = s.timeMinutes == null ? null
      : s.timeMinutes >= 60
        ? t('peer.hoursMinutes', { h: Math.floor(s.timeMinutes / 60), m: Math.round(s.timeMinutes % 60) })
        : t('peer.minutes', { n: Math.round(s.timeMinutes) })
    const cells: { labelKey: I18nKey; value: string | null }[] = [
      { labelKey: 'peer.statPractice', value: fmtNum(s.practiceTotal) },
      { labelKey: 'peer.statCorrect', value: fmtNum(s.practiceCorrect) },
      { labelKey: 'peer.statAccuracy', value: fmtPct(s.accuracy) },
      { labelKey: 'peer.statToday', value: fmtNum(s.practiceToday) },
      { labelKey: 'peer.statWeek', value: fmtNum(s.practiceWeek) },
      { labelKey: 'peer.statTime', value: time },
      { labelKey: 'peer.statMocks', value: fmtNum(s.mocks) },
      { labelKey: 'peer.statBestMarks', value: fmtNum(s.bestMarks) },
      { labelKey: 'peer.statLatestMarks', value: fmtNum(s.latestMarks) },
      { labelKey: 'peer.statAverageMarks', value: fmtNum(s.averageMarks) },
      { labelKey: 'peer.statBestPercentile', value: fmtPct(s.bestPercentile) },
      { labelKey: 'peer.statLatestPercentile', value: fmtPct(s.latestPercentile) },
      { labelKey: 'peer.statStreak', value: s.streak == null ? null : t('peer.daysCount', { n: s.streak }) },
      { labelKey: 'peer.statActiveDays', value: fmtNum(s.activeDays) },
      { labelKey: 'peer.statLastActive', value: s.lastActiveAt === undefined ? null : fmtDate(s.lastActiveAt) ?? t('peer.never') },
    ]
    return (
      <dl className="grid grid-cols-2 gap-2.5 min-[420px]:grid-cols-3 lg:grid-cols-5">
        {cells.map((c) => (
          <div key={c.labelKey} className="min-w-0 rounded-2xl border border-border/70 bg-background px-3 py-2.5">
            <dt className="truncate text-[11px] font-medium text-muted-foreground">{t(c.labelKey)}</dt>
            <dd className="mt-0.5 truncate font-display text-base font-bold tabular-nums">{statValue(c.value, isMe)}</dd>
          </div>
        ))}
      </dl>
    )
  }

  const renderProfileExtras = (f: Friend) => {
    const subjects = subjectRows(f.stats?.subjectAccuracy)
    const weak = (f.weakChapters ?? []).map(weakLabel).filter((w) => w.name !== '—')
    const badges = (f.badges ?? []).map(badgeLabel).filter(Boolean)
    const mocks = f.recentMocks ?? []
    const activity = f.activity ?? []
    return (
      <div className="mt-4 space-y-5">
        {renderStats(f.stats)}
        <div className="grid gap-5 md:grid-cols-2">
          <div className="min-w-0">
            <h4 className="text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">{t('peer.subjectAccuracy')}</h4>
            {subjects.length === 0 ? (
              <p className="mt-2 text-sm italic text-muted-foreground">{f.stats?.subjectAccuracy == null ? t('peer.hidden') : t('peer.noSubjectData')}</p>
            ) : (
              <ul className="mt-2 space-y-2.5">
                {subjects.map((row) => (
                  <li key={row.subject} className="min-w-0">
                    <div className="flex items-baseline justify-between gap-2 text-sm">
                      <span className="min-w-0 truncate font-medium">{subjectName(row.subject)}</span>
                      <span className="shrink-0 tabular-nums text-muted-foreground">{statValue(fmtPct(row.accuracy))}</span>
                    </div>
                    <div className="mt-1"><ProgressBar value={row.accuracy == null ? null : Math.abs(row.accuracy) <= 1 ? row.accuracy * 100 : row.accuracy} target={100} /></div>
                  </li>
                ))}
              </ul>
            )}
            <h4 className="mt-5 text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">{t('peer.weakChapters')}</h4>
            {weak.length === 0 ? (
              <p className="mt-2 text-sm text-muted-foreground">{t('peer.noWeak')}</p>
            ) : (
              <ul className="mt-2 flex flex-wrap gap-1.5">
                {weak.map((w, i) => (
                  <li key={`${w.name}-${i}`}>
                    <Badge variant="outline" className="max-w-full border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300">
                      <span className="truncate">{w.name}{w.detail ? ` · ${w.detail}` : ''}</span>
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
            <h4 className="mt-5 text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">{t('peer.badges')}</h4>
            {badges.length === 0 ? (
              <p className="mt-2 text-sm text-muted-foreground">{t('peer.noBadges')}</p>
            ) : (
              <ul className="mt-2 flex flex-wrap gap-1.5">
                {badges.map((b, i) => (
                  <li key={`${b}-${i}`}>
                    <Badge variant="outline" className="max-w-full gap-1 border-violet-500/40 bg-violet-500/10 text-violet-700 dark:text-violet-300">
                      <Award className="h-3 w-3 shrink-0" /><span className="truncate">{b}</span>
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="min-w-0">
            <h4 className="text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">{t('peer.recentMocks')}</h4>
            {mocks.length === 0 ? (
              <p className="mt-2 text-sm text-muted-foreground">{t('peer.noMocks')}</p>
            ) : (
              <ul className="mt-2 space-y-2">
                {mocks.map((m, i) => {
                  const marks = fmtNum(m.marks ?? m.totalMarks ?? m.score)
                  const max = fmtNum(m.maxMarks)
                  const date = fmtDate(m.completedAt ?? m.submittedAt ?? m.createdAt ?? m.date)
                  return (
                    <li key={m.id ?? i} className="flex min-w-0 items-center justify-between gap-3 rounded-2xl border border-border/70 bg-background px-3.5 py-2.5">
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium">{m.title || m.name || m.paperTitle || t('peer.mockFallback')}</span>
                        {date && <span className="block text-xs text-muted-foreground">{date}</span>}
                      </span>
                      <span className="shrink-0 text-right text-sm tabular-nums">
                        <span className="block font-display font-bold"><span className="mr-1 text-xs font-normal text-muted-foreground">{t('peer.marks')}</span>{statValue(marks)}{max ? <span className="font-normal text-muted-foreground">/{max}</span> : null}</span>
                        <span className="block text-xs text-muted-foreground">{t('peer.percentile')} {statValue(fmtPct(m.percentile))}</span>
                      </span>
                    </li>
                  )
                })}
              </ul>
            )}
            <h4 className="mt-5 text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">{t('peer.activity')}</h4>
            {activity.length === 0 ? (
              <p className="mt-2 text-sm text-muted-foreground">{t('peer.noActivity')}</p>
            ) : (
              <ul className="mt-2 space-y-2">
                {activity.map((a, i) => {
                  const item = activityText(a)
                  return (
                    <li key={i} className="min-w-0 rounded-2xl border border-border/70 bg-background px-3.5 py-2.5 text-sm">
                      <span className="block break-words font-medium">{item.title}</span>
                      {item.body && <span className="block break-words text-muted-foreground">{item.body}</span>}
                      {item.at && <span className="block text-xs text-muted-foreground">{item.at}</span>}
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </div>
      </div>
    )
  }

  const summary: { label: string; value: string; icon: typeof Users; tab: Tab }[] = [
    { label: t('peer.tabFriends'), value: `${friends.length}/${MAX_FRIENDS}`, icon: Users, tab: 'friends' },
    { label: t('peer.myStreak'), value: me?.stats?.streak == null ? '—' : t('peer.daysCount', { n: me.stats.streak }), icon: Flame, tab: 'compare' },
    { label: t('peer.myWeek'), value: fmtNum(me?.stats?.practiceWeek) ?? '—', icon: Target, tab: 'compare' },
    { label: t('peer.tabAlerts'), value: String(unread), icon: Bell, tab: 'alerts' },
  ]

  return (
    <div className="mx-auto w-full min-w-0 max-w-5xl overflow-x-clip pb-24 md:pb-10">
      {header}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {summary.map((s) => (
          <button
            key={s.label}
            type="button"
            onClick={() => setTab(s.tab)}
            className="min-w-0 rounded-[1.3rem] border border-border/70 bg-card p-4 text-left shadow-[var(--shadow-card)] transition-all duration-200 hover:-translate-y-px hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
          >
            <s.icon className="h-4 w-4 text-primary" />
            <div className="mt-2 truncate font-display text-xl font-bold tabular-nums">{loading && !data ? '—' : s.value}</div>
            <div className="truncate text-xs font-medium text-muted-foreground">{s.label}</div>
          </button>
        ))}
      </div>

      {/* tab bar */}
      <div className="mt-6 flex gap-1.5 overflow-x-auto rounded-full border border-border/70 bg-card p-1.5 shadow-[var(--shadow-card)] [scrollbar-width:none]" role="tablist" aria-label={t('peer.hud')}>
        {TABS.map((item) => {
          const badge = item.key === 'alerts' ? unread : item.key === 'friends' ? incoming.length : 0
          return (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={tab === item.key}
              onClick={() => setTab(item.key)}
              className={cn(
                'flex min-h-11 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[13px] font-semibold transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                tab === item.key
                  ? 'bg-gradient-to-r from-indigo-700 to-cyan-700 text-white shadow-[0_10px_28px_-12px_var(--primary)]'
                  : 'text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground',
              )}
            >
              <item.icon className="h-4 w-4 shrink-0" />
              <span>{t(item.labelKey)}</span>
              {badge > 0 && (
                <span className={cn('rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums', tab === item.key ? 'bg-white/25 text-white' : 'bg-primary text-primary-foreground')}>
                  {badge}
                </span>
              )}
            </button>
          )
        })}
      </div>

      {error && !data && (
        <div className="mt-5 rounded-[1.25rem] border border-destructive/30 bg-card px-5 py-4 text-sm text-destructive">
          <p className="break-words">{error}</p>
          <Button variant="outline" size="sm" className="mt-3 rounded-full" onClick={() => void load()}>{t('common.retry')}</Button>
        </div>
      )}

      {loading && !data ? (
        <div className="mt-5 space-y-3" aria-label={t('peer.loading')}>
          <Skeleton className="h-28 rounded-[1.5rem]" />
          <Skeleton className="h-28 rounded-[1.5rem]" />
          <Skeleton className="h-28 rounded-[1.5rem]" />
        </div>
      ) : data && (
        <div className="mt-5 min-w-0">
          {tab === 'friends' && (
            <div className="space-y-5">
              {/* add friend */}
              <section className={cardCls}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="flex items-center gap-2 font-display text-lg font-bold">
                    <UserPlus className="h-5 w-5 text-primary" /> {t('peer.addFriend')}
                  </h2>
                  <span className="text-sm font-semibold tabular-nums text-muted-foreground">{t('peer.friendsCount', { n: friends.length })}</span>
                </div>
                <p className="mt-1 text-sm text-muted-foreground">{groupFull ? t('peer.groupFull') : t('peer.friendsLimitNote')}</p>
                <div className="relative mt-4">
                  <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={query}
                    onChange={(e) => setQuery(e.target.value.slice(0, 40))}
                    placeholder={t('peer.searchPlaceholder')}
                    aria-label={t('peer.searchPlaceholder')}
                    className="h-11 rounded-full bg-background pl-10 pr-10"
                  />
                  {searching && <span className="absolute right-3.5 top-1/2 flex -translate-y-1/2 items-center gap-1.5 text-xs text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /><span className="hidden min-[420px]:inline">{t('peer.searching')}</span></span>}
                </div>
                <p className="mt-2 text-xs text-muted-foreground">{t('peer.searchHint')}</p>
                {query.trim().length >= 2 && !searching && (
                  (data.search ?? []).length === 0 ? (
                    <div className="mt-4"><EmptyNote>{t('peer.searchEmpty')}</EmptyNote></div>
                  ) : (
                    <ul className="mt-4 space-y-2">
                      {(data.search ?? []).map((r) => {
                        const relation = (r.relation ?? 'none').toLowerCase()
                        const isFriend = relation.includes('friend') && !relation.includes('request')
                        const isOutgoing = relation.includes('outgoing') || relation.includes('sent') || relation.includes('pending')
                        const isIncoming = relation.includes('incoming') || relation.includes('received')
                        const isSelf = relation.includes('self') || relation.includes('me') || r.id === me?.id
                        return (
                          <li key={r.id} className="flex min-w-0 items-center gap-3 rounded-2xl border border-border/70 bg-background px-3.5 py-3">
                            <Avatar person={r} />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-semibold">{displayName(r)}</span>
                              {r.username && <span className="block truncate text-xs text-muted-foreground">@{r.username}</span>}
                            </span>
                            {isSelf ? <Badge variant="secondary">{t('peer.relationSelf')}</Badge>
                              : isFriend ? <Badge variant="secondary">{t('peer.relationFriend')}</Badge>
                              : isOutgoing ? <Badge variant="outline">{t('peer.relationOutgoing')}</Badge>
                              : isIncoming ? <Badge variant="outline">{t('peer.relationIncoming')}</Badge>
                              : (
                                <Button
                                  size="sm"
                                  className="shrink-0 rounded-full"
                                  disabled={busy !== null || groupFull}
                                  onClick={() => void act(`request-${r.id}`, { action: 'request', userId: r.id }, 'peer.requestSent')}
                                >
                                  {busy === `request-${r.id}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
                                  <span className="hidden min-[420px]:inline">{t('peer.sendRequest')}</span>
                                </Button>
                              )}
                          </li>
                        )
                      })}
                    </ul>
                  )
                )}
              </section>

              {/* requests */}
              {(incoming.length > 0 || outgoing.length > 0) && (
                <div className="grid gap-5 lg:grid-cols-2">
                  <section className={cardCls}>
                    <h2 className="font-display text-lg font-bold">{t('peer.incomingTitle')}</h2>
                    {incoming.length === 0 ? <div className="mt-3"><EmptyNote>{t('peer.noIncoming')}</EmptyNote></div> : (
                      <ul className="mt-3 space-y-2">
                        {incoming.map((r) => (
                          <li key={r.id} className="flex min-w-0 flex-wrap items-center gap-3 rounded-2xl border border-border/70 bg-background px-3.5 py-3">
                            <Avatar person={r.from} />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-semibold">{displayName(r.from)}</span>
                              {r.from?.username && <span className="block truncate text-xs text-muted-foreground">@{r.from.username}</span>}
                            </span>
                            <span className="flex shrink-0 gap-1.5">
                              <Button size="sm" className="rounded-full" disabled={busy !== null || groupFull}
                                onClick={() => void act(`accept-${r.id}`, { action: 'respond', requestId: r.id, accept: true }, 'peer.requestAccepted')}>
                                {busy === `accept-${r.id}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                                {t('peer.accept')}
                              </Button>
                              <Button size="sm" variant="outline" className="rounded-full" disabled={busy !== null}
                                onClick={() => void act(`decline-${r.id}`, { action: 'respond', requestId: r.id, accept: false }, 'peer.requestDeclined')}>
                                {busy === `decline-${r.id}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />}
                                <span className="hidden min-[420px]:inline">{t('peer.decline')}</span>
                              </Button>
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                  <section className={cardCls}>
                    <h2 className="font-display text-lg font-bold">{t('peer.outgoingTitle')}</h2>
                    {outgoing.length === 0 ? <div className="mt-3"><EmptyNote>{t('peer.noOutgoing')}</EmptyNote></div> : (
                      <ul className="mt-3 space-y-2">
                        {outgoing.map((r) => (
                          <li key={r.id} className="flex min-w-0 items-center gap-3 rounded-2xl border border-border/70 bg-background px-3.5 py-3">
                            <Avatar person={r.to} />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-semibold">{displayName(r.to)}</span>
                              {r.to?.username && <span className="block truncate text-xs text-muted-foreground">@{r.to.username}</span>}
                            </span>
                            <Button size="sm" variant="outline" className="shrink-0 rounded-full" disabled={busy !== null}
                              onClick={() => void act(`cancel-${r.id}`, { action: 'cancel', requestId: r.id }, 'peer.requestCancelled')}>
                              {busy === `cancel-${r.id}` ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                              {t('peer.cancelRequest')}
                            </Button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                </div>
              )}

              {/* friend cards */}
              <section className={cardCls}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="flex items-center gap-2 font-display text-lg font-bold">
                    <Users className="h-5 w-5 text-primary" /> {t('peer.friendsTitle')}
                  </h2>
                  <span className="text-sm font-semibold tabular-nums text-muted-foreground">{friends.length}/{MAX_FRIENDS}</span>
                </div>
                {friends.length === 0 ? (
                  <div className="mt-4">
                    <EmptyNote>
                      <span className="block font-semibold text-foreground">{t('peer.noFriends')}</span>
                      <span className="mt-1 block">{t('peer.noFriendsSub')}</span>
                    </EmptyNote>
                  </div>
                ) : (
                  <ul className="mt-4 space-y-3">
                    {friends.map((f) => {
                      const fid = String(f.id ?? f.username ?? '')
                      const expanded = expandedId === fid
                      const since = fmtDate(f.since)
                      return (
                        <li key={fid} className="min-w-0 rounded-[1.25rem] border border-border/70 bg-background p-4">
                          <div className="flex min-w-0 flex-wrap items-center gap-3">
                            <Avatar person={f} />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate font-display text-base font-bold">{displayName(f)}</span>
                              <span className="block truncate text-xs text-muted-foreground">
                                {f.username ? `@${f.username}` : ''}{since ? ` · ${t('peer.since', { date: since })}` : ''}
                              </span>
                              <span className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs tabular-nums text-muted-foreground">
                                <span className="inline-flex items-center gap-1"><Flame className="h-3.5 w-3.5 text-amber-500" />{statValue(f.stats?.streak == null ? null : t('peer.daysCount', { n: f.stats.streak }))}</span>
                                <span>{t('peer.statWeek')}: {statValue(fmtNum(f.stats?.practiceWeek))}</span>
                                <span>{t('peer.statBestMarks')}: {statValue(fmtNum(f.stats?.bestMarks))}</span>
                              </span>
                            </span>
                            <Button
                              size="sm" variant="outline" className="shrink-0 rounded-full"
                              aria-expanded={expanded}
                              onClick={() => setExpandedId(expanded ? null : fid)}
                            >
                              {expanded ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                              <span className="hidden min-[420px]:inline">{expanded ? t('peer.hideProfile') : t('peer.viewProfile')}</span>
                              <ChevronDown className={cn('h-4 w-4 transition-transform', expanded && 'rotate-180')} />
                            </Button>
                          </div>
                          {expanded && (
                            <>
                              {renderProfileExtras(f)}
                              <div className="mt-5 border-t border-border/70 pt-4">
                                {confirmRemoveId === fid ? (
                                  <div className="flex flex-wrap items-center gap-2">
                                    <p className="min-w-0 flex-1 text-sm font-medium">{t('peer.removeSure', { name: displayName(f) })}</p>
                                    <Button size="sm" variant="outline" className="rounded-full" disabled={busy !== null} onClick={() => setConfirmRemoveId(null)}>
                                      {t('peer.keepFriend')}
                                    </Button>
                                    <Button size="sm" variant="destructive" className="rounded-full" disabled={busy !== null}
                                      onClick={() => void act(`remove-${fid}`, { action: 'remove', userId: f.id }, 'peer.friendRemoved').then((ok) => { if (ok) { setConfirmRemoveId(null); setExpandedId(null) } })}>
                                      {busy === `remove-${fid}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                                      {t('peer.removeFriend')}
                                    </Button>
                                  </div>
                                ) : (
                                  <Button size="sm" variant="outline" className="rounded-full text-destructive hover:text-destructive" onClick={() => setConfirmRemoveId(fid)}>
                                    <Trash2 className="h-4 w-4" /> {t('peer.removeFriend')}
                                  </Button>
                                )}
                              </div>
                            </>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                )}
              </section>
            </div>
          )}

          {tab === 'compare' && (
            <div className="space-y-5">
              <section className={cardCls}>
                <h2 className="flex items-center gap-2 font-display text-lg font-bold">
                  <Trophy className="h-5 w-5 text-amber-500" /> {t('peer.compareTitle')}
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">{t('peer.compareSub')}</p>
                {friends.length === 0 ? (
                  <div className="mt-4"><EmptyNote>{t('peer.emptyCompare')}</EmptyNote></div>
                ) : (
                  <>
                    <div className="mt-5 grid gap-5 lg:grid-cols-2">
                      {[
                        { title: t('peer.leaderboardTitle'), rows: leaderboard, icon: Trophy },
                        { title: t('peer.streakBoardTitle'), rows: streakBoard, icon: Flame },
                      ].map((board) => (
                        <div key={board.title} className="min-w-0">
                          <h3 className="flex items-center gap-2 text-sm font-bold">
                            <board.icon className="h-4 w-4 text-primary" /> {board.title}
                          </h3>
                          <ol className="mt-2.5 space-y-2">
                            {board.rows.map((row, i) => (
                              <li key={row.id || i} className={cn(
                                'flex min-w-0 items-center gap-3 rounded-2xl border px-3.5 py-2.5',
                                row.isMe || row.id === me?.id ? 'border-primary/40 bg-primary/[0.07]' : 'border-border/70 bg-background',
                              )}>
                                <span className="flex w-6 shrink-0 items-center justify-center font-display text-sm font-bold tabular-nums text-muted-foreground">
                                  {i === 0 ? <Crown className="h-4 w-4 text-amber-500" /> : i + 1}
                                </span>
                                <Avatar person={row.person} size="sm" />
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate text-sm font-semibold">
                                    {displayName(row.person)}
                                    {(row.isMe || row.id === me?.id) && <Badge variant="secondary" className="ml-2">{t('peer.you')}</Badge>}
                                  </span>
                                  {row.person.username && <span className="block truncate text-xs text-muted-foreground">@{row.person.username}</span>}
                                </span>
                                <span className="shrink-0 font-display text-base font-bold tabular-nums">
                                  {statValue(fmtNum(row.value), row.isMe || row.id === me?.id)}
                                </span>
                              </li>
                            ))}
                          </ol>
                        </div>
                      ))}
                    </div>

                    {/* compare table — scrolls inside its own box on mobile */}
                    <div className="mt-6 overflow-x-auto rounded-2xl border border-border/70">
                      <table className="w-full min-w-[600px] border-collapse bg-background text-sm">
                        <thead>
                          <tr className="border-b border-border/70 text-left text-xs uppercase tracking-wide text-muted-foreground">
                            <th className="px-3.5 py-3 font-bold">{t('peer.colFriend')}</th>
                            <th className="px-3 py-3 text-right font-bold">{t('peer.colWeek')}</th>
                            <th className="px-3 py-3 text-right font-bold">{t('peer.colAccuracy')}</th>
                            <th className="px-3 py-3 text-right font-bold">{t('peer.colBestMarks')}</th>
                            <th className="px-3 py-3 text-right font-bold">{t('peer.colPercentile')}</th>
                            <th className="px-3 py-3 text-right font-bold">{t('peer.colMocks')}</th>
                            <th className="px-3.5 py-3 text-right font-bold">{t('peer.colStreak')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {people.map(({ person, isMe, stats }) => (
                            <tr key={String(person.id ?? person.username)} className={cn('border-b border-border/50 last:border-0', isMe && 'bg-primary/[0.06] font-medium')}>
                              <td className="max-w-[180px] px-3.5 py-3">
                                <span className="flex min-w-0 items-center gap-2">
                                  <Avatar person={person} size="sm" />
                                  <span className="min-w-0">
                                    <span className="block truncate font-semibold">{displayName(person)}{isMe ? ` (${t('peer.you')})` : ''}</span>
                                    {person.username && <span className="block truncate text-xs text-muted-foreground">@{person.username}</span>}
                                  </span>
                                </span>
                              </td>
                              <td className="px-3 py-3 text-right tabular-nums">{statValue(fmtNum(stats?.practiceWeek), isMe)}</td>
                              <td className="px-3 py-3 text-right tabular-nums">{statValue(fmtPct(stats?.accuracy), isMe)}</td>
                              <td className="px-3 py-3 text-right tabular-nums">{statValue(fmtNum(stats?.bestMarks), isMe)}</td>
                              <td className="px-3 py-3 text-right tabular-nums">{statValue(fmtPct(stats?.bestPercentile), isMe)}</td>
                              <td className="px-3 py-3 text-right tabular-nums">{statValue(fmtNum(stats?.mocks), isMe)}</td>
                              <td className="px-3.5 py-3 text-right tabular-nums">{statValue(stats?.streak == null ? null : t('peer.daysCount', { n: stats.streak }), isMe)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </section>
            </div>
          )}

          {tab === 'challenges' && (
            <div className="space-y-5">
              <section className={cardCls}>
                <h2 className="flex items-center gap-2 font-display text-lg font-bold">
                  <Swords className="h-5 w-5 text-primary" /> {t('peer.createChallenge')}
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">{t('peer.challengesSub')}</p>
                <div className="mt-4 grid grid-cols-2 gap-2" role="group" aria-label={t('peer.createChallenge')}>
                  {([
                    { value: 'duel' as const, labelKey: 'peer.kindDuel' as I18nKey },
                    { value: 'group' as const, labelKey: 'peer.kindGroup' as I18nKey },
                  ]).map((k) => (
                    <button
                      key={k.value}
                      type="button"
                      aria-pressed={cKind === k.value}
                      onClick={() => setCKind(k.value)}
                      className={cn(
                        'min-h-11 rounded-xl border px-3 text-sm font-semibold outline-none transition-all duration-200 focus-visible:ring-2 focus-visible:ring-ring',
                        cKind === k.value ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:border-primary/40',
                      )}
                    >
                      {t(k.labelKey)}
                    </button>
                  ))}
                </div>
                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                  <div className="min-w-0 sm:col-span-2">
                    <label className={labelCls} htmlFor="peer-challenge-title">{t('peer.challengeTitleLabel')}</label>
                    <input id="peer-challenge-title" value={cTitle} maxLength={80}
                      onChange={(e) => setCTitle(e.target.value)}
                      placeholder={t('peer.challengeTitlePlaceholder')} className={cn(inputCls, 'mt-1.5')} />
                  </div>
                  <div className="min-w-0">
                    <label className={labelCls} htmlFor="peer-challenge-metric">{t('peer.metricLabel')}</label>
                    <select id="peer-challenge-metric" value={cMetric} onChange={(e) => setCMetric(e.target.value)} className={cn(inputCls, 'mt-1.5')}>
                      {METRICS.map((m) => <option key={m.value} value={m.value}>{t(m.labelKey)}</option>)}
                    </select>
                  </div>
                  {cKind === 'duel' && (
                    <div className="min-w-0">
                      <label className={labelCls} htmlFor="peer-challenge-opponent">{t('peer.opponentLabel')}</label>
                      <select id="peer-challenge-opponent" value={cOpponent} onChange={(e) => setCOpponent(e.target.value)} className={cn(inputCls, 'mt-1.5')}>
                        <option value="">{t('peer.opponentPlaceholder')}</option>
                        {friends.map((f) => (
                          <option key={String(f.id)} value={String(f.id ?? '')}>
                            {displayName(f)}{f.username ? ` (@${f.username})` : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <div className="min-w-0">
                    <label className={labelCls} htmlFor="peer-challenge-target">{t('peer.targetLabel')}</label>
                    <input id="peer-challenge-target" type="number" inputMode="numeric" min={1} value={cTarget}
                      onChange={(e) => setCTarget(e.target.value)} className={cn(inputCls, 'mt-1.5')} />
                  </div>
                  <div className="min-w-0">
                    <label className={labelCls} htmlFor="peer-challenge-days">{t('peer.daysLabel')}</label>
                    <input id="peer-challenge-days" type="number" inputMode="numeric" min={1} max={90} value={cDays}
                      onChange={(e) => setCDays(e.target.value)} className={cn(inputCls, 'mt-1.5')} />
                  </div>
                </div>
                <Button
                  className="mt-5 h-11 w-full rounded-full bg-gradient-to-r from-indigo-700 to-cyan-700 font-semibold text-white shadow-lg shadow-indigo-500/25 sm:w-auto sm:px-7"
                  disabled={busy !== null}
                  onClick={() => {
                    const target = Math.floor(Number(cTarget))
                    const days = Math.floor(Number(cDays))
                    if (!cTitle.trim()) { toast({ title: t('peer.needTitle'), variant: 'destructive' }); return }
                    if (cKind === 'duel' && !cOpponent) { toast({ title: t('peer.needOpponent'), variant: 'destructive' }); return }
                    if (!isFinite(target) || target < 1 || !isFinite(days) || days < 1) { toast({ title: t('peer.invalidTarget'), variant: 'destructive' }); return }
                    void act('challenge-create', {
                      action: 'challengeCreate', kind: cKind, title: cTitle.trim(), metric: cMetric,
                      target, days, opponentId: cKind === 'duel' ? cOpponent : null,
                    }, 'peer.challengeCreated').then((ok) => { if (ok) setCTitle('') })
                  }}
                >
                  {busy === 'challenge-create' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Swords className="h-4 w-4" />}
                  {t('peer.create')}
                </Button>
              </section>

              <section className={cardCls}>
                <h2 className="font-display text-lg font-bold">{t('peer.challengesTitle')}</h2>
                {challenges.length === 0 ? (
                  <div className="mt-4"><EmptyNote>{t('peer.noChallenges')}</EmptyNote></div>
                ) : (
                  <ul className="mt-4 space-y-3">
                    {challenges.map((c) => {
                      const participants = c.participants ?? []
                      const joined = participants.some((p) => (p.id ?? p.userId) === me?.id) || c.myProgress != null
                      const isCreator = c.creatorId != null && c.creatorId === me?.id
                      const ended = c.endsAt ? new Date(c.endsAt).getTime() < Date.now() : false
                      const ends = fmtDate(c.endsAt)
                      const isGroup = (c.kind ?? '').toLowerCase().includes('group')
                      return (
                        <li key={c.id} className="min-w-0 rounded-[1.25rem] border border-border/70 bg-background p-4">
                          <div className="flex min-w-0 flex-wrap items-start gap-2">
                            <span className="min-w-0 flex-1">
                              <span className="block break-words font-display text-base font-bold">{c.title || t(isGroup ? 'peer.kindGroup' : 'peer.kindDuel')}</span>
                              <span className="mt-0.5 block text-xs text-muted-foreground">
                                {t(isGroup ? 'peer.kindGroup' : 'peer.kindDuel')} · {t(metricLabelKey(c.metric))}
                                {c.target != null ? ` · ${t('peer.targetLabel')} ${fmtNum(c.target)}` : ''}
                                {ends ? ` · ${ended ? t('peer.ended') : t('peer.endsOn', { date: ends })}` : ''}
                              </span>
                            </span>
                            <Badge variant="secondary" className="shrink-0">{t('peer.participants', { n: participants.length })}</Badge>
                          </div>

                          {isGroup && c.groupProgress != null && (
                            <div className="mt-3">
                              <div className="flex items-baseline justify-between gap-2 text-sm">
                                <span className="font-medium">{t('peer.groupProgress')}</span>
                                <span className="tabular-nums text-muted-foreground">{t('peer.progressOf', { n: fmtNum(c.groupProgress) ?? 0, target: fmtNum(c.target) ?? '—' })}</span>
                              </div>
                              <div className="mt-1.5"><ProgressBar value={c.groupProgress} target={c.target} /></div>
                            </div>
                          )}
                          {joined && c.myProgress != null && (
                            <div className="mt-3">
                              <div className="flex items-baseline justify-between gap-2 text-sm">
                                <span className="font-medium">{t('peer.myProgress')}</span>
                                <span className="tabular-nums text-muted-foreground">{t('peer.progressOf', { n: fmtNum(c.myProgress) ?? 0, target: fmtNum(c.target) ?? '—' })}</span>
                              </div>
                              <div className="mt-1.5"><ProgressBar value={c.myProgress} target={c.target} /></div>
                            </div>
                          )}
                          {participants.length > 0 && (
                            <ul className="mt-3 space-y-2.5">
                              {[...participants]
                                .sort((a, b) => (b.progress ?? -Infinity) - (a.progress ?? -Infinity))
                                .map((p, i) => (
                                  <li key={String(p.id ?? p.userId ?? i)} className="min-w-0">
                                    <div className="flex min-w-0 items-center gap-2 text-sm">
                                      <Avatar person={p} size="sm" />
                                      <span className="min-w-0 flex-1 truncate font-medium">
                                        {displayName(p)}{(p.id ?? p.userId) === me?.id ? ` (${t('peer.you')})` : ''}
                                      </span>
                                      <span className="shrink-0 tabular-nums text-muted-foreground">
                                        {t('peer.progressOf', { n: fmtNum(p.progress) ?? 0, target: fmtNum(c.target) ?? '—' })}
                                      </span>
                                    </div>
                                    <div className="mt-1"><ProgressBar value={p.progress} target={c.target} /></div>
                                  </li>
                                ))}
                            </ul>
                          )}

                          <div className="mt-4 flex flex-wrap gap-2">
                            {!joined && !ended && (
                              <Button size="sm" className="rounded-full" disabled={busy !== null}
                                onClick={() => void act(`join-${c.id}`, { action: 'challengeJoin', challengeId: c.id }, 'peer.challengeJoined')}>
                                {busy === `join-${c.id}` ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                                {t('peer.join')}
                              </Button>
                            )}
                            {joined && !isCreator && (
                              <Button size="sm" variant="outline" className="rounded-full" disabled={busy !== null}
                                onClick={() => void act(`leave-${c.id}`, { action: 'challengeLeave', challengeId: c.id }, 'peer.challengeLeft')}>
                                {busy === `leave-${c.id}` ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                                {t('peer.leave')}
                              </Button>
                            )}
                            {isCreator && (
                              <Button size="sm" variant="outline" className="rounded-full text-destructive hover:text-destructive" disabled={busy !== null}
                                onClick={() => void act(`delete-${c.id}`, { action: 'challengeDelete', challengeId: c.id }, 'peer.challengeDeleted')}>
                                {busy === `delete-${c.id}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                                {t('peer.deleteChallenge')}
                              </Button>
                            )}
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </section>
            </div>
          )}

          {tab === 'feed' && (
            <section className={cardCls}>
              <h2 className="flex items-center gap-2 font-display text-lg font-bold">
                <Activity className="h-5 w-5 text-primary" /> {t('peer.feedTitle')}
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">{t('peer.feedSub')}</p>
              {feed.length === 0 ? (
                <div className="mt-4"><EmptyNote>{t('peer.feedEmpty')}</EmptyNote></div>
              ) : (
                <ul className="mt-4 space-y-2">
                  {feed.map((item, i) => {
                    const activityKey = item.activityKey ?? item.id ?? String(i)
                    const person: PersonLike = { id: item.userId, username: item.username, name: item.name }
                    const reactions = item.reactions ?? { total: 0, counts: {}, mine: [] }
                    const commentsOpen = Boolean(openComments[activityKey])
                    const comments = commentsByKey[activityKey]
                    const draft = commentDrafts[activityKey] ?? ''
                    return (
                      <li key={activityKey} className="min-w-0 rounded-2xl border border-border/70 bg-background px-3.5 py-3">
                        <div className="flex min-w-0 items-start gap-3">
                          <Avatar person={person} size="sm" />
                          <span className="min-w-0 flex-1 text-sm">
                            <span className="block truncate font-semibold">
                              {displayName(person)}
                              {item.userId === me?.id && <Badge variant="secondary" className="ml-2">{t('peer.you')}</Badge>}
                            </span>
                            <span className="block break-words">{item.text ?? '—'}</span>
                            {fmtDate(item.at ?? item.createdAt) && (
                              <span className="block text-xs text-muted-foreground">{fmtDate(item.at ?? item.createdAt)}</span>
                            )}
                          </span>
                        </div>

                        {/* reactions + comments toggle */}
                        <div className="mt-3 flex flex-wrap items-center gap-1.5 pl-11">
                          {REACTIONS.map(({ kind, emoji, labelKey }) => {
                            const count = reactions.counts?.[kind] ?? 0
                            const mine = (reactions.mine ?? []).includes(kind)
                            return (
                              <button
                                key={kind}
                                type="button"
                                aria-pressed={mine}
                                aria-label={t(labelKey)}
                                title={t(labelKey)}
                                disabled={!item.activityKey || reactBusy !== null}
                                onClick={() => void toggleReaction(item, kind)}
                                className={cn(
                                  'inline-flex min-h-9 items-center gap-1 rounded-full border px-2.5 text-sm transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60',
                                  mine
                                    ? 'border-primary/60 bg-primary/15 font-bold text-primary'
                                    : 'border-border bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground',
                                )}
                              >
                                <span aria-hidden>{emoji}</span>
                                <span className="hidden min-[420px]:inline text-xs font-semibold">{t(labelKey)}</span>
                                {count > 0 && <span className="text-xs font-bold tabular-nums">{count}</span>}
                              </button>
                            )
                          })}
                          <button
                            type="button"
                            aria-expanded={commentsOpen}
                            aria-label={t('peer.commentCount', { n: item.commentCount ?? 0 })}
                            disabled={!item.activityKey}
                            onClick={() => toggleComments(item)}
                            className={cn(
                              'inline-flex min-h-9 items-center gap-1.5 rounded-full border px-2.5 text-sm transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60',
                              commentsOpen
                                ? 'border-primary/60 bg-primary/15 font-bold text-primary'
                                : 'border-border bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground',
                            )}
                          >
                            <MessageCircle className="h-4 w-4" />
                            <span className="hidden min-[420px]:inline text-xs font-semibold">{t('peer.comments')}</span>
                            {(item.commentCount ?? 0) > 0 && (
                              <span className="text-xs font-bold tabular-nums">{item.commentCount}</span>
                            )}
                            <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', commentsOpen && 'rotate-180')} />
                          </button>
                        </div>

                        {commentsOpen && (
                          <div className="mt-3 space-y-2.5 border-t border-border/60 pt-3 sm:pl-11">
                            {commentsLoading === activityKey && !comments ? (
                              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                                <Loader2 className="h-4 w-4 animate-spin" /> {t('peer.loadingComments')}
                              </p>
                            ) : !comments || comments.length === 0 ? (
                              <p className="text-sm text-muted-foreground">{t('peer.noComments')}</p>
                            ) : (
                              <ul className="space-y-2">
                                {comments.map((c) => (
                                  <li key={c.id} className="flex min-w-0 items-start gap-2.5">
                                    <Avatar person={c.actor ?? { id: c.actorId }} size="sm" />
                                    <span className="min-w-0 flex-1 rounded-2xl border border-border/60 bg-card px-3 py-2 text-sm">
                                      <span className="block truncate text-xs font-bold">
                                        {displayName(c.actor)}
                                        {c.actor?.username ? <span className="ml-1 font-normal text-muted-foreground">@{c.actor.username}</span> : null}
                                        {fmtDate(c.createdAt) && (
                                          <span className="ml-1 font-normal text-muted-foreground">· {fmtDate(c.createdAt)}</span>
                                        )}
                                      </span>
                                      <span className="block break-words">{c.body}</span>
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            )}
                            <form
                              className="flex min-w-0 items-center gap-2"
                              onSubmit={(e) => {
                                e.preventDefault()
                                void postComment(item)
                              }}
                            >
                              <Input
                                value={draft}
                                maxLength={280}
                                onChange={(e) =>
                                  setCommentDrafts((prev) => ({ ...prev, [activityKey]: e.target.value }))
                                }
                                placeholder={t('peer.commentPlaceholder')}
                                aria-label={t('peer.addComment')}
                                className="h-10 min-w-0 flex-1 rounded-full bg-card px-4"
                              />
                              <span className="hidden shrink-0 text-[11px] tabular-nums text-muted-foreground min-[420px]:inline">
                                {draft.length}/280
                              </span>
                              <Button
                                type="submit"
                                size="sm"
                                className="h-10 shrink-0 rounded-full px-4"
                                disabled={!draft.trim() || commentPosting !== null}
                              >
                                {commentPosting === activityKey
                                  ? <Loader2 className="h-4 w-4 animate-spin" />
                                  : <Send className="h-4 w-4" />}
                                <span className="hidden min-[420px]:inline">{t('peer.postComment')}</span>
                              </Button>
                            </form>
                          </div>
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>
          )}

          {tab === 'alerts' && (
            <section className={cardCls}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 font-display text-lg font-bold">
                  <Bell className="h-5 w-5 text-primary" /> {t('peer.notificationsTitle')}
                  {unread > 0 && <Badge>{t('peer.unreadCount', { n: unread })}</Badge>}
                </h2>
                <Button size="sm" variant="outline" className="rounded-full" disabled={busy !== null || unread === 0}
                  onClick={() => void act('notifications-read', { action: 'notificationsRead' }, 'peer.notificationsRead')}>
                  {busy === 'notifications-read' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                  {t('peer.markAllRead')}
                </Button>
              </div>
              {notifications.length === 0 ? (
                <div className="mt-4"><EmptyNote>{t('peer.noNotifications')}</EmptyNote></div>
              ) : (
                <ul className="mt-4 space-y-2">
                  {notifications.map((n) => (
                    <li key={n.id} className={cn(
                      'flex min-w-0 items-start gap-3 rounded-2xl border px-3.5 py-3',
                      n.readAt ? 'border-border/70 bg-background' : 'border-primary/40 bg-primary/[0.06]',
                    )}>
                      {n.actor ? <Avatar person={n.actor} size="sm" /> : (
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"><Bell className="h-4 w-4" /></span>
                      )}
                      <span className="min-w-0 flex-1 text-sm">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="min-w-0 break-words font-semibold">{n.title || displayName(n.actor)}</span>
                          {!n.readAt && <Badge className="shrink-0">{t('peer.newBadge')}</Badge>}
                        </span>
                        {n.body && <span className="block break-words text-muted-foreground">{n.body}</span>}
                        {fmtDate(n.createdAt) && <span className="block text-xs text-muted-foreground">{fmtDate(n.createdAt)}</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {tab === 'privacy' && (
            <section className={cardCls}>
              <h2 className="flex items-center gap-2 font-display text-lg font-bold">
                <Lock className="h-5 w-5 text-primary" /> {t('peer.privacyTitle')}
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">{t('peer.privacySub')}</p>
              {typeof me?.privacy === 'string' ? (
                <div className="mt-4 grid grid-cols-3 gap-2" role="group" aria-label={t('peer.privacyTitle')}>
                  {([
                    { value: 'public', labelKey: 'peer.privacyPublic' as I18nKey },
                    { value: 'friends', labelKey: 'peer.privacyFriendsOnly' as I18nKey },
                    { value: 'private', labelKey: 'peer.privacyPrivate' as I18nKey },
                  ]).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      aria-pressed={me.privacy === opt.value}
                      disabled={busy !== null}
                      onClick={() => void act('privacy', { action: 'privacy', privacy: opt.value }, 'peer.privacySaved')}
                      className={cn(
                        'min-h-11 rounded-xl border px-2 text-sm font-semibold outline-none transition-all duration-200 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50',
                        me.privacy === opt.value ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:border-primary/40',
                      )}
                    >
                      {t(opt.labelKey)}
                    </button>
                  ))}
                </div>
              ) : (
                <ul className="mt-4 divide-y divide-border/70">
                  {PRIVACY_DEFS.map((def) => {
                    const obj = (me?.privacy && typeof me.privacy === 'object' ? me.privacy : {}) as Record<string, boolean>
                    const existingKey = def.aliases.find((k) => typeof obj[k] === 'boolean')
                    const value = existingKey ? obj[existingKey] : true
                    return (
                      <li key={def.canonical} className="flex min-w-0 items-center gap-3 py-3.5">
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-semibold">{t(def.labelKey)}</span>
                          <span className="block text-xs leading-relaxed text-muted-foreground">{t(def.descKey)}</span>
                          <span className="mt-0.5 block text-xs font-medium text-muted-foreground">
                            {value ? t('peer.privacyOn') : t('peer.privacyOff')}
                          </span>
                        </span>
                        <Switch
                          checked={value}
                          disabled={busy !== null}
                          aria-label={t(def.labelKey)}
                          onCheckedChange={(next) => void act('privacy', {
                            action: 'privacy',
                            privacy: { ...obj, [existingKey ?? def.canonical]: next },
                          }, 'peer.privacySaved')}
                        />
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  )
}
