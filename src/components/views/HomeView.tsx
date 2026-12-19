'use client'

// JEE NEXUS — home view (dashboard: hero, stats, daily challenge, subjects,
// continue-practicing launcher, PYQ spotlight)
import { useEffect, useState, useSyncExternalStore } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import type { Variants } from 'framer-motion'
import {
  Atom, ArrowRight, BarChart3, BookOpen, CheckCircle2, ChevronRight, ClipboardList,
  Dice5, FlaskConical, Flame, Library, LogIn, MessageSquare, Sigma, Sparkles, Target,
  Trophy, XCircle, Activity, CalendarRange, CalendarCheck, NotebookPen,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import type { SessionUser, SubjectKey, PublicQuestion, QuestionSolution } from '@/lib/types'
import { useApi, navigate, SUBJECT_COLORS } from '@/lib/client'
import { computeLevel } from '@/components/nexus/level'
import { HyperGeometry } from '@/components/nexus/HyperGeometry'
import { cn } from '@/lib/utils'

interface TaxonomySubject { key: SubjectKey; name: string; icon: string; questionCount: number; chapters: { questionCount: number }[] }

interface PyqOverview {
  years: { year: number; total: number; subjects?: Record<string, number> }[]
}

interface DailyOverview {
  date: string
  question: PublicQuestion | null
  attemptedCount: number
  answered: { isCorrect: boolean | null } | null
  solution?: QuestionSolution | null
  points?: { correct: number; incorrect: number; earned: number | null }
}

interface QotdArchiveDay {
  date: string
  isToday: boolean
  question: PublicQuestion | null
  attemptedCount: number
  answered: { isCorrect: boolean | null; pointsEarned: number } | null
}

// Local (this-device) progress keys — PracticeView writes activity/QOTD,
// this view owns the goal. Keep key names in sync across both files.
const DAILY_GOAL_KEY = 'jee-nexus:daily-goal:v1' // { goal: number }
const LOCAL_ACTIVITY_KEY = 'jee-nexus:local-activity:v1' // { 'YYYY-MM-DD': count }
const QOTD_LOCAL_KEY = 'jee-nexus:qotd-local:v1' // { 'YYYY-MM-DD': boolean | null }
const GOAL_PRESETS = [5, 10, 20, 30, 50]
const istTodayKey = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10)

function loadLocal<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

/** Consecutive active IST days ending today/yesterday, from local activity. */
function localStreak(activity: Record<string, number>): number {
  const dayMs = 86400 * 1000
  let cursor = Date.parse(`${istTodayKey()}T00:00:00Z`)
  const key = (t: number) => new Date(t).toISOString().slice(0, 10)
  if (!activity[key(cursor)]) cursor -= dayMs
  let streak = 0
  while (activity[key(cursor)] > 0) {
    streak++
    cursor -= dayMs
  }
  return streak
}

/** "26 Nov 2026" — pinned to IST noon so the label matches the challenge day */
const formatDailyDate = (iso: string) =>
  new Date(`${iso}T12:00:00+05:30`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })

interface StatsData {
  stats: {
    totalAttempts: number; correct: number; accuracy: number; totalTimeSeconds: number
    distinctQuestions: number; bookmarkCount: number
    streak?: { current: number; best: number; activeToday: boolean }
    subjects: { key: string; name: string; attempted: number; correct: number; accuracy: number }[]
    // chapters arrive weakest-first from /api/stats; mocks are finished CBTs
    chapters?: { key: string; name: string; subject: string; attempted: number; correct: number; accuracy: number }[]
    mocks?: { id: string; score: number; maxMarks: number; accuracy: number }[]
    recent: { id: string; isCorrect: boolean | null; subject: string; chapter: string; publicId: string; createdAt: string }[]
    daily: { date: string; count: number }[]
  } | null
}

const SUBJECT_ICONS: Record<string, LucideIcon> = { Atom, FlaskConical, Sigma }

// ---------- motion vocabulary ----------
const EASE: [number, number, number, number] = [0.2, 0.8, 0.2, 1]
const stack: Variants = { hidden: {}, show: { transition: { staggerChildren: 0.05 } } }
// a section that animates itself AND staggers its card children
const groupItem: Variants = {
  hidden: { opacity: 0, y: 14 },
  show: { opacity: 1, y: 0, transition: { duration: 0.4, ease: EASE, staggerChildren: 0.05 } },
}
const item: Variants = {
  hidden: { opacity: 0, y: 14 },
  show: { opacity: 1, y: 0, transition: { duration: 0.4, ease: EASE } },
}

/**
 * Stat number (font-mono usage handled by the parent). Renders the real
 * value immediately — the old count-up from 0 made first paint read as
 * "0 questions / 0 years" and re-ran from zero when async data landed.
 * Callers show skeletons while their data is still loading instead.
 */
function CountUp({ value, suffix = '' }: { value: number; suffix?: string }) {
  return (
    <>
      {Math.round(value).toLocaleString('en-IN')}
      {suffix}
    </>
  )
}

/** brief accuracy ring thresholds, as chip tones */
const accuracyTone = (acc: number) =>
  acc >= 70
    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
    : acc >= 50
      ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
      : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'

// greeting by IST time of day — via useSyncExternalStore so the server
// snapshot ('Welcome') hydrates cleanly and the client picks the real one
const NOOP_SUBSCRIBE = () => () => {}
const SERVER_GREETING = () => 'Welcome'
function istGreeting(): string {
  try {
    const h = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: false, timeZone: 'Asia/Kolkata' }).format(new Date())) % 24
    return h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
  } catch {
    // Intl timezone data unavailable — neutral greeting
    return 'Welcome'
  }
}

export function HomeView({ user, taxonomy }: { user: SessionUser | null; taxonomy: TaxonomySubject[] | null }) {
  const stats = useApi<StatsData>(user ? '/api/stats' : null)
  const pyq = useApi<PyqOverview>('/api/pyq')
  const daily = useApi<DailyOverview>('/api/daily')
  // Part N focus areas: today's revision + mistake notebook summaries (signed-in only)
  const revisionDash = useApi<{ dueToday: number; overdue: number }>(user ? '/api/revision' : null)
  const notebook = useApi<{ total: number }>(user ? '/api/mistakes' : null)
  // QOTD archive (last 7 IST days, community picks) — guests included
  const archive = useApi<{ archive: QotdArchiveDay[] }>('/api/daily?archive=7')

  // daily goal + local progress (guest-friendly: everything below works
  // signed-out; signed-in counts merge server stats with this device)
  const [goal, setGoal] = useState(20)
  const [customGoal, setCustomGoal] = useState('')
  const [localActivity, setLocalActivity] = useState<Record<string, number>>({})
  const [qotdLocal, setQotdLocal] = useState<Record<string, boolean | null>>({})
  useEffect(() => {
    const t = setTimeout(() => {
      const saved = loadLocal<{ goal?: number }>(DAILY_GOAL_KEY, {})
      if (saved.goal && saved.goal >= 1 && saved.goal <= 500) setGoal(Math.round(saved.goal))
      setLocalActivity(loadLocal(LOCAL_ACTIVITY_KEY, {}))
      setQotdLocal(loadLocal(QOTD_LOCAL_KEY, {}))
    }, 0)
    return () => clearTimeout(t)
  }, [])
  const saveGoal = (g: number) => {
    const next = Math.min(500, Math.max(1, Math.round(g)))
    setGoal(next)
    try {
      window.localStorage.setItem(DAILY_GOAL_KEY, JSON.stringify({ goal: next }))
    } catch { /* goal applies for this session only */ }
  }
  const reduceMotion = useReducedMotion()
  const st = stats.data?.stats ?? null
  const dq = daily.data?.question ?? null
  const dailyDone = daily.data?.answered ?? null

  const totalQuestions = taxonomy?.reduce((a, s) => a + s.questionCount, 0) ?? 0
  const yearsCount = pyq.data?.years.length ?? 0
  const chapterCount = taxonomy?.reduce((a, s) => a + s.chapters.length, 0) ?? 0
  // question-bank numbers are async — until they land show skeletons /
  // number-free copy instead of first-paint zeroes
  const bankLoading = !taxonomy || (pyq.loading && !pyq.data)
  const latestYear = pyq.data?.years[0] ?? null

  // best mock score (%), derived from /api/stats mocks payload — no new API
  const mockBest = (() => {
    let best: number | null = null
    for (const m of st?.mocks ?? []) {
      const pct = m.maxMarks > 0 ? Math.round((m.score / m.maxMarks) * 100) : m.accuracy
      if (best === null || pct > best) best = pct
    }
    return best
  })()
  const mockCount = st?.mocks?.length ?? 0

  // today's progress toward the daily goal: server count (signed-in) merged
  // with this device's local count, whichever is higher — local covers
  // guests and just-finished sessions before stats refresh
  const todayKey = istTodayKey()
  const serverToday = st?.daily.find((d) => d.date === todayKey)?.count ?? 0
  const todayCount = Math.max(serverToday, localActivity[todayKey] ?? 0)
  const goalPct = Math.min(100, Math.round((todayCount / goal) * 100))
  const streakNow = st?.streak?.current ?? localStreak(localActivity)
  // points: signed-in = XP from real stats; guest = QOTD points on this device
  const level = st ? computeLevel({ totalAttempts: st.totalAttempts, correct: st.correct }) : null
  const guestPoints = Object.values(qotdLocal).reduce(
    (a, v) => a + (v === true ? 12 : v === false ? 3 : 0), 0
  )

  // weak-chapter launcher — /api/stats returns chapters weakest-first
  const focusChapters = (st?.chapters ?? []).filter((c) => c.attempted > 0).slice(0, 3)
  const hasWeak = focusChapters.some((c) => c.accuracy < 70)

  // greeting by IST time of day (hydration-safe: server snapshot is neutral)
  const greeting = useSyncExternalStore(NOOP_SUBSCRIBE, istGreeting, SERVER_GREETING)
  const firstName = user ? (user.name ?? user.username).split(' ')[0] : null

  const heroSub = bankLoading
    ? 'Previous-year questions with deeply detailed solutions, a true NTA-style CBT experience and a community of aspirants. No signup needed to practice.'
    : user
      ? `${totalQuestions.toLocaleString('en-IN')} previous-year questions · ${chapterCount} chapters · ${yearsCount} years of JEE Main. Pick up exactly where you left off.`
      : `${totalQuestions.toLocaleString('en-IN')} previous-year questions with deeply detailed solutions, a true NTA-style CBT experience and a community of aspirants. No signup needed to practice.`

  return (
    <motion.div variants={stack} initial={false} animate="show" className="mx-auto w-full max-w-6xl">
      {/* ---------- hero band ---------- */}
      <motion.section variants={item} className="nexus-grid-bg surface relative overflow-hidden rounded-[2rem] px-5 py-10 shadow-[0_32px_90px_-40px_var(--primary)] ring-1 ring-inset ring-foreground/[0.05] sm:px-10 sm:py-14 lg:px-12 lg:py-16">
        <div className="nexus-orb nexus-orb-1" aria-hidden="true" />
        <div className="nexus-orb nexus-orb-2" aria-hidden="true" />
        <div className="nexus-orb nexus-orb-3" aria-hidden="true" />
        {/* gradient mesh + top hairline (decorative) */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[radial-gradient(38rem_22rem_at_12%_-10%,color-mix(in_oklab,var(--primary)_22%,transparent),transparent_64%),radial-gradient(34rem_20rem_at_92%_0%,color-mix(in_oklab,var(--chart-2)_16%,transparent),transparent_64%),radial-gradient(26rem_16rem_at_70%_115%,color-mix(in_oklab,var(--subj-mathematics)_12%,transparent),transparent_66%)]" />
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-10 top-0 h-px bg-gradient-to-r from-transparent via-primary/60 to-transparent" />
        {/* 4D tesseract — decorative, right side, fades behind text on mobile */}
        <HyperGeometry className="absolute -right-24 -top-16 h-[26rem] w-[26rem] opacity-45 [mask-image:radial-gradient(closest-side,black_55%,transparent_98%)] sm:-right-10 sm:top-1/2 sm:h-[34rem] sm:w-[34rem] sm:-translate-y-1/2 sm:opacity-90 lg:right-2" />
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-gradient-to-r from-white/40 via-transparent to-transparent dark:from-black/25" />
        <div className="relative">
          <p className="inline-flex max-w-full items-center gap-2 rounded-full border border-primary/25 bg-primary/[0.08] px-3.5 py-1.5 text-[11px] font-semibold uppercase tracking-[0.2em] text-primary shadow-[inset_0_1px_0_rgb(255_255_255/0.08)] backdrop-blur">
            <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-gradient-to-br from-primary to-chart-2 shadow-[0_0_10px_1px_var(--primary)]" />
            <span className="truncate">{greeting}{firstName ? `, ${firstName}` : ', aspirant'}</span>
          </p>
          <h1 className="mt-6 max-w-3xl font-display text-slate-950 dark:text-white text-[2.55rem] font-bold leading-[1.02] tracking-[-0.035em] text-balance sm:text-6xl lg:text-[4.35rem]">
            Practice like it&apos;s <span className="bg-gradient-to-r from-indigo-700 via-violet-700 to-cyan-700 bg-clip-text text-transparent dark:from-indigo-300 dark:via-violet-300 dark:to-cyan-300">the real exam</span>
          </h1>
          <p className="mt-5 max-w-xl break-words text-[15px] font-medium leading-7 text-slate-700 dark:text-slate-200 sm:text-[17px] sm:leading-8">{heroSub}</p>
          <div className="mt-9 flex flex-wrap items-center gap-3">
            <Button
              size="lg"
              onClick={() => navigate('/practice')}
              className="group glow-primary h-12 min-w-[190px] gap-2 rounded-full bg-gradient-to-r from-indigo-700 via-indigo-600 to-cyan-700 px-6 text-[15px] font-bold text-white ring-1 ring-white/25 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_20px_44px_-14px_var(--primary)] active:translate-y-0 active:scale-[0.98] motion-reduce:transition-none motion-reduce:hover:translate-y-0"
            >
              <Dice5 className="h-4 w-4 transition-transform duration-300 motion-safe:group-hover:rotate-[20deg]" /> Start Practice
              <ArrowRight className="h-4 w-4 transition-transform duration-200 motion-safe:group-hover:translate-x-1" aria-hidden="true" />
            </Button>
            <Button
              size="lg"
              variant="outline"
              onClick={() => navigate('/practice?daily=1')}
              className="group h-12 gap-2 rounded-full border-amber-500/60 bg-amber-500/[0.16] px-6 text-[15px] font-bold text-amber-800 backdrop-blur transition-all duration-200 hover:-translate-y-0.5 hover:border-amber-500/55 hover:bg-amber-500/[0.13] hover:text-amber-700 hover:shadow-[0_18px_40px_-18px_rgb(245_158_11/0.65)] active:translate-y-0 active:scale-[0.98] dark:text-amber-200 dark:hover:text-amber-100 motion-reduce:transition-none motion-reduce:hover:translate-y-0"
            >
              <Flame className="h-4 w-4 transition-transform duration-300 motion-safe:group-hover:scale-125" /> Daily Challenge
            </Button>
          </div>
          <div className="mt-10 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border/50 pt-6 text-xs font-medium text-muted-foreground">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card/80 px-3 py-1.5 font-semibold text-slate-800 shadow-sm backdrop-blur dark:text-slate-100 transition-colors duration-200 hover:border-primary/50 hover:text-foreground"><Library className="h-3.5 w-3.5 text-primary" /> {bankLoading ? 'Loading question bank…' : `${yearsCount} years · ${chapterCount} chapters`}</span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card/80 px-3 py-1.5 font-semibold text-slate-800 shadow-sm backdrop-blur dark:text-slate-100 transition-colors duration-200 hover:border-primary/50 hover:text-foreground"><MessageSquare className="h-3.5 w-3.5 text-primary" /> Community &amp; study groups</span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card/80 px-3 py-1.5 font-semibold text-slate-800 shadow-sm backdrop-blur dark:text-slate-100 transition-colors duration-200 hover:border-primary/50 hover:text-foreground"><ClipboardList className="h-3.5 w-3.5 text-primary" /> True NTA-style CBT</span>
          </div>
        </div>
      </motion.section>

      {/* ---------- today's focus (Part N: the five most important actions) ---------- */}
      <motion.section variants={item} aria-label="Today's focus" className="mt-5 sm:mt-6">
        <div className="grid grid-cols-2 gap-3 sm:gap-3.5 md:grid-cols-3 xl:grid-cols-5">
          <button
            type="button"
            onClick={() => navigate('/practice')}
            className="surface surface-hover group relative flex min-h-[7.5rem] flex-col items-start gap-2 overflow-hidden rounded-[1.25rem] p-4 text-left ring-1 ring-inset ring-foreground/[0.03] transition-all duration-300 before:pointer-events-none before:absolute before:inset-x-5 before:top-0 before:h-px before:bg-gradient-to-r before:from-transparent before:via-primary/45 before:to-transparent before:opacity-0 before:transition-opacity before:duration-300 hover:before:opacity-100 active:scale-[0.98] outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none"
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-[0.85rem] bg-gradient-to-br from-primary/[0.18] to-chart-2/[0.1] shadow-[inset_0_1px_0_rgb(255_255_255/0.1)] ring-1 ring-inset ring-primary/20 transition-all duration-300 group-hover:from-primary group-hover:via-primary group-hover:to-chart-2 group-hover:shadow-[0_10px_24px_-10px_var(--primary)] group-hover:ring-white/25 motion-reduce:transition-none">
              <Dice5 className="h-[18px] w-[18px] text-primary transition-all duration-300 group-hover:scale-110 group-hover:text-white motion-reduce:transition-none" />
            </span>
            <span className="mt-1 font-display text-[15px] font-semibold leading-snug tracking-tight">Continue practicing</span>
            <span className="text-xs leading-relaxed text-muted-foreground">Pick up your session</span>
          </button>
          <button
            type="button"
            onClick={() => navigate('/mock')}
            className="surface surface-hover group relative flex min-h-[7.5rem] flex-col items-start gap-2 overflow-hidden rounded-[1.25rem] p-4 text-left ring-1 ring-inset ring-foreground/[0.03] transition-all duration-300 before:pointer-events-none before:absolute before:inset-x-5 before:top-0 before:h-px before:bg-gradient-to-r before:from-transparent before:via-primary/45 before:to-transparent before:opacity-0 before:transition-opacity before:duration-300 hover:before:opacity-100 active:scale-[0.98] outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none"
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-[0.85rem] bg-gradient-to-br from-primary/[0.18] to-chart-2/[0.1] shadow-[inset_0_1px_0_rgb(255_255_255/0.1)] ring-1 ring-inset ring-primary/20 transition-all duration-300 group-hover:from-primary group-hover:via-primary group-hover:to-chart-2 group-hover:shadow-[0_10px_24px_-10px_var(--primary)] group-hover:ring-white/25 motion-reduce:transition-none">
              <ClipboardList className="h-[18px] w-[18px] text-primary transition-all duration-300 group-hover:scale-110 group-hover:text-white motion-reduce:transition-none" />
            </span>
            <span className="mt-1 font-display text-[15px] font-semibold leading-snug tracking-tight">Start a test</span>
            <span className="text-xs leading-relaxed text-muted-foreground">NTA-style CBT mock</span>
          </button>
          <button
            type="button"
            onClick={() => navigate('/revision')}
            className="surface surface-hover group relative flex min-h-[7.5rem] flex-col items-start gap-2 overflow-hidden rounded-[1.25rem] p-4 text-left ring-1 ring-inset ring-foreground/[0.03] transition-all duration-300 before:pointer-events-none before:absolute before:inset-x-5 before:top-0 before:h-px before:bg-gradient-to-r before:from-transparent before:via-primary/45 before:to-transparent before:opacity-0 before:transition-opacity before:duration-300 hover:before:opacity-100 active:scale-[0.98] outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none"
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-[0.85rem] bg-gradient-to-br from-primary/[0.18] to-chart-2/[0.1] shadow-[inset_0_1px_0_rgb(255_255_255/0.1)] ring-1 ring-inset ring-primary/20 transition-all duration-300 group-hover:from-primary group-hover:via-primary group-hover:to-chart-2 group-hover:shadow-[0_10px_24px_-10px_var(--primary)] group-hover:ring-white/25 motion-reduce:transition-none">
              <CalendarCheck className="h-[18px] w-[18px] text-primary transition-all duration-300 group-hover:scale-110 group-hover:text-white motion-reduce:transition-none" />
            </span>
            <span className="mt-1 font-display text-[15px] font-semibold leading-snug tracking-tight">Today&apos;s Revision</span>
            <span className="text-xs leading-relaxed text-muted-foreground">
              {user
                ? revisionDash.data
                  ? `${revisionDash.data.dueToday + revisionDash.data.overdue} due now`
                  : 'Loading…'
                : 'Spaced repetition'
              }
            </span>
          </button>
          <button
            type="button"
            onClick={() => navigate('/notebook')}
            className="surface surface-hover group relative flex min-h-[7.5rem] flex-col items-start gap-2 overflow-hidden rounded-[1.25rem] p-4 text-left ring-1 ring-inset ring-foreground/[0.03] transition-all duration-300 before:pointer-events-none before:absolute before:inset-x-5 before:top-0 before:h-px before:bg-gradient-to-r before:from-transparent before:via-primary/45 before:to-transparent before:opacity-0 before:transition-opacity before:duration-300 hover:before:opacity-100 active:scale-[0.98] outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none"
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-[0.85rem] bg-gradient-to-br from-primary/[0.18] to-chart-2/[0.1] shadow-[inset_0_1px_0_rgb(255_255_255/0.1)] ring-1 ring-inset ring-primary/20 transition-all duration-300 group-hover:from-primary group-hover:via-primary group-hover:to-chart-2 group-hover:shadow-[0_10px_24px_-10px_var(--primary)] group-hover:ring-white/25 motion-reduce:transition-none">
              <NotebookPen className="h-[18px] w-[18px] text-primary transition-all duration-300 group-hover:scale-110 group-hover:text-white motion-reduce:transition-none" />
            </span>
            <span className="mt-1 font-display text-[15px] font-semibold leading-snug tracking-tight">Mistake Notebook</span>
            <span className="text-xs leading-relaxed text-muted-foreground">
              {user ? (notebook.data ? `${notebook.data.total} saved mistake${notebook.data.total === 1 ? '' : 's'}` : 'Loading…') : 'Your error log'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => navigate(user ? '/performance' : '/profile')}
            className="surface surface-hover group relative col-span-2 flex min-h-[7.5rem] flex-col items-start gap-2 overflow-hidden rounded-[1.25rem] p-4 text-left ring-1 ring-inset ring-foreground/[0.03] transition-all duration-300 before:pointer-events-none before:absolute before:inset-x-5 before:top-0 before:h-px before:bg-gradient-to-r before:from-transparent before:via-primary/45 before:to-transparent before:opacity-0 before:transition-opacity before:duration-300 hover:before:opacity-100 active:scale-[0.98] outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none md:col-span-1"
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-[0.85rem] bg-gradient-to-br from-primary/[0.18] to-chart-2/[0.1] shadow-[inset_0_1px_0_rgb(255_255_255/0.1)] ring-1 ring-inset ring-primary/20 transition-all duration-300 group-hover:from-primary group-hover:via-primary group-hover:to-chart-2 group-hover:shadow-[0_10px_24px_-10px_var(--primary)] group-hover:ring-white/25 motion-reduce:transition-none">
              <BarChart3 className="h-[18px] w-[18px] text-primary transition-all duration-300 group-hover:scale-110 group-hover:text-white motion-reduce:transition-none" />
            </span>
            <span className="mt-1 font-display text-[15px] font-semibold leading-snug tracking-tight">Recent performance</span>
            <span className="text-xs leading-relaxed text-muted-foreground">
              {user ? (st ? `${st.accuracy}% accuracy · ${st.totalAttempts} attempts` : 'Loading…') : 'Sign in to see trends'}
            </span>
          </button>
        </div>
      </motion.section>

      {/* ---------- stat strip ---------- */}
      <motion.section variants={item} aria-label="Stat strip" className="mt-5 sm:mt-6">
        <div className="grid grid-cols-2 gap-3 sm:gap-3.5 lg:grid-cols-4">
          {user && stats.loading && !st ? (
            [0, 1, 2, 3].map((i) => <Skeleton key={i} className="nexus-shimmer h-[7.25rem] rounded-[1.25rem]" />)
          ) : user ? (
            <>
              {[
                {
                  icon: Target,
                  label: 'Questions practiced',
                  value: st ? <CountUp value={st.totalAttempts} /> : '—',
                  sub: st ? `${st.distinctQuestions.toLocaleString('en-IN')} unique questions` : 'Sign in to track',
                },
                {
                  icon: Activity,
                  label: 'Accuracy',
                  value: st ? <CountUp value={st.accuracy} suffix="%" /> : '—',
                  sub: st ? `${st.correct.toLocaleString('en-IN')} correct answers` : 'Sign in to track',
                },
                {
                  icon: Flame,
                  label: 'Day streak',
                  value: st ? <CountUp value={st.streak?.current ?? 0} /> : '—',
                  sub: st?.streak?.activeToday ? 'Active today — keep it burning' : st?.streak ? 'Play today to extend it' : 'Sign in to track',
                  hot: st?.streak?.activeToday ?? false,
                },
                {
                  icon: ClipboardList,
                  label: 'Mock score best',
                  value: mockBest !== null ? <CountUp value={mockBest} suffix="%" /> : '—',
                  sub: mockCount > 0 ? `${mockCount} mock${mockCount === 1 ? '' : 's'} attempted` : 'No mock attempts yet',
                },
              ].map((tile) => (
                <div key={tile.label} className="surface surface-hover group relative overflow-hidden rounded-[1.25rem] p-4 ring-1 ring-inset ring-foreground/[0.03] transition-all duration-300 before:pointer-events-none before:absolute before:inset-x-5 before:top-0 before:h-px before:bg-gradient-to-r before:from-transparent before:via-chart-2/50 before:to-transparent before:opacity-0 before:transition-opacity hover:before:opacity-100 motion-reduce:transition-none sm:p-5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground">{tile.label}</span>
                    <tile.icon className={cn('h-4 w-4 shrink-0', tile.hot ? 'text-amber-600 dark:text-amber-400' : 'text-primary/70')} aria-hidden="true" />
                  </div>
                  <div className="mt-3 truncate bg-gradient-to-r from-primary to-chart-2 bg-clip-text font-display text-[2rem] font-bold leading-none tracking-tight tabular-nums text-transparent">
                    {tile.value}
                  </div>
                  <div className="mt-2 truncate text-[11px] leading-relaxed text-muted-foreground" title={tile.sub}>{tile.sub}</div>
                </div>
              ))}
            </>
          ) : (
            <>
              {bankLoading && [0, 1, 2].map((i) => (
                <div key={i} className="surface rounded-[1.25rem] p-5" aria-hidden="true">
                  <Skeleton className="h-3 w-20" />
                  <Skeleton className="mt-3 h-6 w-24" />
                  <Skeleton className="mt-2 h-3 w-28" />
                </div>
              ))}
              {!bankLoading && [
                { icon: Library, label: 'PYQ bank', value: <CountUp value={totalQuestions} />, sub: 'previous-year questions' },
                { icon: CalendarRange, label: 'Years covered', value: <CountUp value={yearsCount} />, sub: 'JEE Main sessions' },
                { icon: BookOpen, label: 'Chapters', value: <CountUp value={chapterCount} />, sub: 'full syllabus mapped' },
              ].map((tile) => (
                <div key={tile.label} className="surface surface-hover group relative overflow-hidden rounded-[1.25rem] p-4 ring-1 ring-inset ring-foreground/[0.03] transition-all duration-300 before:pointer-events-none before:absolute before:inset-x-5 before:top-0 before:h-px before:bg-gradient-to-r before:from-transparent before:via-chart-2/50 before:to-transparent before:opacity-0 before:transition-opacity hover:before:opacity-100 motion-reduce:transition-none sm:p-5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground">{tile.label}</span>
                    <tile.icon className="h-4 w-4 shrink-0 text-primary/70" aria-hidden="true" />
                  </div>
                  <div className="mt-3 truncate bg-gradient-to-r from-primary to-chart-2 bg-clip-text font-display text-[2rem] font-bold leading-none tracking-tight tabular-nums text-transparent">
                    {tile.value}
                  </div>
                  <div className="mt-2 truncate text-[11px] leading-relaxed text-muted-foreground">{tile.sub}</div>
                </div>
              ))}
              <motion.button
                type="button"
                onClick={() => navigate('/login')}
                whileTap={{ scale: 0.97 }}
                className="surface surface-hover group relative overflow-hidden rounded-[1.25rem] p-4 text-left ring-1 ring-inset ring-primary/15 transition-all duration-300 before:pointer-events-none before:absolute before:inset-x-5 before:top-0 before:h-px before:bg-gradient-to-r before:from-transparent before:via-primary/60 before:to-transparent active:scale-[0.98] outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none sm:p-5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground">Your stats</span>
                  <LogIn className="h-4 w-4 shrink-0 text-primary/70" aria-hidden="true" />
                </div>
                <div className="mt-3 flex items-center gap-1.5 font-display text-xl font-bold leading-tight tracking-tight text-primary">Sign in free <ArrowRight className="h-4 w-4 transition-transform duration-200 motion-safe:group-hover:translate-x-1" aria-hidden="true" /></div>
                <div className="mt-2 truncate text-[11px] leading-relaxed text-muted-foreground">Track accuracy, streaks &amp; mock scores</div>
              </motion.button>
            </>
          )}
        </div>
      </motion.section>

      {/* ---------- daily challenge ---------- */}
      <div className="mt-5 sm:mt-6">
        {daily.loading && !dq && (
          <div
            className="surface flex w-full flex-col gap-4 rounded-[1.5rem] p-5 ring-1 ring-inset ring-foreground/[0.03] sm:flex-row sm:items-center sm:gap-5 sm:p-6"
            role="status"
            aria-busy="true"
            aria-label="Loading today's daily challenge"
          >
            <Skeleton className="nexus-shimmer h-14 w-14 shrink-0 rounded-2xl" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <Skeleton className="h-4 w-36" />
                <Skeleton className="h-4 w-12 rounded-full" />
                <Skeleton className="hidden h-3 w-44 sm:block" />
              </div>
              <Skeleton className="mt-2.5 h-3 w-3/4 max-w-md" />
            </div>
            <Skeleton className="h-9 w-44 shrink-0 rounded-lg" />
            <span className="sr-only">Loading today&apos;s question of the day…</span>
          </div>
        )}
        {dq && (
          <motion.div variants={item}>
            <button
              type="button"
              onClick={() => navigate('/practice?daily=1')}
              aria-label="Open today's daily challenge"
              className="surface surface-hover group relative flex w-full flex-col gap-4 overflow-hidden rounded-[1.5rem] p-5 text-left ring-1 ring-inset ring-amber-500/15 transition-all duration-300 active:scale-[0.99] outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none sm:flex-row sm:items-center sm:gap-5 sm:p-6"
            >
              <div
                className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full opacity-60 blur-3xl transition-opacity duration-300 group-hover:opacity-100"
                style={{ background: 'radial-gradient(circle, oklch(0.8 0.15 85 / 14%), transparent 70%)' }}
                aria-hidden="true"
              />
              <div className="relative shrink-0">
                <div
                  className={cn(
                    'flex h-14 w-14 items-center justify-center rounded-2xl shadow-[inset_0_1px_0_rgb(255_255_255/0.1)] ring-1 transition-transform duration-300 motion-safe:group-hover:scale-105 motion-safe:group-hover:-rotate-3 motion-reduce:transition-none',
                    dailyDone?.isCorrect === true && 'bg-emerald-400/10 ring-emerald-400/30',
                    dailyDone?.isCorrect === false && 'bg-rose-400/10 ring-rose-400/30',
                    !dailyDone && 'bg-gradient-to-br from-amber-400/25 to-amber-400/5 ring-amber-400/40'
                  )}
                >
                  {dailyDone?.isCorrect === true ? (
                    <CheckCircle2 className="h-6 w-6 text-emerald-600 dark:text-emerald-400" />
                  ) : dailyDone?.isCorrect === false ? (
                    <XCircle className="h-6 w-6 text-rose-600 dark:text-rose-400" />
                  ) : (
                    <Flame className="h-6 w-6 text-amber-600 dark:text-amber-400" />
                  )}
                </div>
                {!dailyDone && (
                  <span className="absolute -right-1 -top-1 flex h-3 w-3">
                    <span className="nexus-pulse absolute inline-flex h-full w-full rounded-full bg-amber-400" />
                    <span className="relative inline-flex h-3 w-3 rounded-full bg-amber-400" />
                  </span>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="flex items-center gap-2 font-display text-base font-semibold tracking-tight">
                    {dailyDone
                      ? dailyDone.isCorrect === true
                        ? 'Daily challenge conquered'
                        : dailyDone.isCorrect === false
                          ? 'Daily challenge — reviewed'
                          : 'Daily challenge — revealed'
                      : 'Daily Challenge'}
                    <Badge variant="outline" className="rounded-full border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold tracking-wider text-amber-700 dark:text-amber-300">QOTD</Badge>
                  </span>
                  <span className="truncate text-xs text-muted-foreground">
                    {formatDailyDate(daily.data!.date)} · {dq.subject.name} · {dq.chapter.name}
                  </span>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {daily.data!.attemptedCount > 0
                    ? `${daily.data!.attemptedCount.toLocaleString('en-IN')} ${daily.data!.attemptedCount === 1 ? 'aspirant has' : 'aspirants have'} played today — one question, same for everyone`
                    : 'One question a day, same for every aspirant — keep the streak alive'}
                </p>
              </div>
              <span
                className={cn(
                  'relative inline-flex h-11 shrink-0 items-center gap-1.5 self-start rounded-full px-5 text-sm font-semibold transition-all duration-200 sm:self-auto',
                  dailyDone
                    ? 'border border-border bg-background/40 text-muted-foreground group-hover:border-primary/40 group-hover:text-foreground'
                    : 'bg-gradient-to-r from-primary via-primary to-chart-2 text-white shadow-[0_14px_34px_-14px_var(--primary)] group-hover:-translate-y-px group-hover:shadow-[0_18px_40px_-14px_var(--primary)] motion-reduce:group-hover:translate-y-0'
                )}
              >
                {dailyDone ? 'Review attempt' : "Attempt today's QOTD"}
                <ChevronRight className="h-4 w-4 transition-transform duration-200 motion-safe:group-hover:translate-x-1" />
              </span>
            </button>
          </motion.div>
        )}
      </div>

      {/* ---------- daily goal, streak & points + QOTD archive ---------- */}
      <motion.section variants={item} aria-label="Daily goal and question of the day archive" className="mt-5 grid gap-3.5 sm:mt-6 sm:gap-4 lg:grid-cols-5">
        <div className="surface relative overflow-hidden rounded-[1.5rem] p-5 ring-1 ring-inset ring-foreground/[0.03] sm:p-6 lg:col-span-2">
          <div className="flex items-center gap-4">
            {/* progress ring */}
            <div className="relative h-24 w-24 shrink-0 drop-shadow-[0_10px_24px_color-mix(in_oklab,var(--primary)_35%,transparent)]" role="img" aria-label={`Daily goal: ${todayCount} of ${goal} questions done`}>
              <svg viewBox="0 0 80 80" className="h-24 w-24 -rotate-90">
                <circle cx="40" cy="40" r="34" fill="none" strokeWidth="8" className="stroke-muted" />
                <circle
                  cx="40" cy="40" r="34" fill="none" strokeWidth="8" strokeLinecap="round"
                  className="stroke-primary transition-all duration-700 ease-[cubic-bezier(0.2,0.8,0.2,1)] motion-reduce:transition-none"
                  strokeDasharray={2 * Math.PI * 34}
                  strokeDashoffset={2 * Math.PI * 34 * (1 - goalPct / 100)}
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="font-display text-2xl font-bold leading-none tabular-nums">{todayCount}</span>
                <span className="text-[10px] text-muted-foreground">/ {goal} today</span>
              </div>
            </div>
            <div className="min-w-0">
              <h2 className="flex items-center gap-2 font-display text-[15px] font-semibold tracking-tight">
                <Target className="h-4 w-4 text-primary" /> Daily goal
              </h2>
              <p className="mt-1 text-xs text-muted-foreground">
                {todayCount >= goal
                  ? 'Goal smashed — anything more is bonus.'
                  : `${goal - todayCount} more question${goal - todayCount === 1 ? '' : 's'} to hit today's goal.`}
              </p>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                <span className="flex items-center gap-1">
                  <Flame className={cn('h-3.5 w-3.5', streakNow > 0 ? 'text-amber-500' : 'text-muted-foreground')} />
                  <strong>{streakNow}</strong>&nbsp;day streak
                </span>
                <span className="flex items-center gap-1">
                  <Sparkles className="h-3.5 w-3.5 text-primary" />
                  <strong>{(level ? level.xp : guestPoints).toLocaleString('en-IN')}</strong>&nbsp;points
                  {level && <span className="text-muted-foreground">· Lv {level.level} {level.title}</span>}
                </span>
              </div>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-1.5">
            <span className="text-xs leading-relaxed text-muted-foreground">Goal:</span>
            {GOAL_PRESETS.map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => saveGoal(g)}
                aria-pressed={goal === g}
                className={cn(
                  'min-h-8 rounded-full border px-3 py-1 text-xs font-medium tabular-nums outline-none transition-all duration-200 focus-visible:ring-2 focus-visible:ring-ring active:scale-95 motion-reduce:transition-none',
                  goal === g
                    ? 'border-primary/50 bg-gradient-to-r from-primary/[0.18] to-chart-2/[0.1] font-semibold text-primary shadow-[0_8px_22px_-12px_var(--primary)]'
                    : 'border-border bg-background/40 text-muted-foreground hover:-translate-y-px hover:border-primary/40 hover:text-foreground motion-reduce:hover:translate-y-0'
                )}
              >
                {g}/day
              </button>
            ))}
            <span className="inline-flex items-center gap-1">
              <input
                type="number"
                min={1}
                max={500}
                value={customGoal}
                onChange={(e) => setCustomGoal(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && customGoal) { saveGoal(Number(customGoal)); setCustomGoal('') }
                }}
                placeholder="Custom"
                aria-label="Custom daily goal"
                className="h-8 w-20 rounded-full border border-border bg-background/60 px-3 text-xs tabular-nums outline-none transition-all duration-200 placeholder:text-muted-foreground/70 focus:border-primary/60 focus:ring-2 focus:ring-ring/40"
              />
              <Button
                variant="ghost" size="sm" className="h-8 rounded-full px-3 text-xs font-semibold text-primary hover:bg-primary/10 hover:text-primary"
                disabled={!customGoal || Number(customGoal) < 1}
                onClick={() => { saveGoal(Number(customGoal)); setCustomGoal('') }}
              >
                Set
              </Button>
            </span>
          </div>
          {!user && (
            <p className="mt-3 text-[11px] text-muted-foreground">
              Tracked on this device as a guest — sign in to sync streaks and points everywhere.
            </p>
          )}
        </div>

        <div className="surface relative overflow-hidden rounded-[1.5rem] p-5 ring-1 ring-inset ring-foreground/[0.03] sm:p-6 lg:col-span-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 font-display text-[15px] font-semibold tracking-tight">
              <CalendarRange className="h-4 w-4 text-primary" /> Question of the day — last 7 days
            </h2>
            <span className="text-[11px] text-muted-foreground">+12 pts correct · +3 attempt</span>
          </div>
          {archive.loading && !archive.data && (
            <div className="mt-4 grid grid-cols-7 gap-2">{[0, 1, 2, 3, 4, 5, 6].map((i) => <Skeleton key={i} className="nexus-shimmer h-[5.5rem] rounded-[1rem]" />)}</div>
          )}
          {archive.error && !archive.data && (
            <p className="mt-3 text-xs text-muted-foreground">
              Could not load the archive.{' '}
              <button type="button" className="font-semibold text-primary underline underline-offset-4 outline-none transition-colors hover:text-chart-2 focus-visible:ring-2 focus-visible:ring-ring" onClick={() => archive.reload()}>Retry</button>
            </p>
          )}
          {archive.data && (
            <div className="mt-4 grid grid-cols-4 gap-2 sm:grid-cols-7">
              {archive.data.archive.map((d) => {
                // server record wins; local record covers guests / other days
                const local = d.date in qotdLocal ? qotdLocal[d.date] : undefined
                const status = d.answered ? d.answered.isCorrect : local
                const done = status !== undefined
                return (
                  <button
                    key={d.date}
                    type="button"
                    disabled={!d.question}
                    onClick={() => navigate(d.isToday ? '/practice?daily=1' : `/practice?daily=${d.date}`)}
                    aria-label={`${d.isToday ? "Today's" : formatDailyDate(d.date)} question of the day${done ? (status === true ? ', answered correctly' : status === false ? ', answered incorrectly' : ', revealed') : ', not attempted'}`}
                    className={cn(
                      'group/day flex min-h-[5.5rem] flex-col items-start gap-1 rounded-[1rem] border p-2.5 text-left outline-none transition-all duration-200 focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97] motion-reduce:transition-none',
                      d.isToday ? 'border-amber-500/50 bg-gradient-to-b from-amber-500/[0.12] to-amber-500/[0.04] shadow-[0_12px_30px_-18px_rgb(245_158_11/0.7)]' : 'border-border/60 bg-background/40',
                      d.question ? 'hover:-translate-y-0.5 hover:border-primary/50 hover:bg-primary/[0.05] hover:shadow-[0_14px_32px_-20px_var(--primary)] motion-reduce:hover:translate-y-0' : 'cursor-not-allowed opacity-50'
                    )}
                  >
                    <span className="flex w-full items-center justify-between">
                      <span className="text-[11px] font-semibold">
                        {d.isToday ? 'Today' : new Date(`${d.date}T12:00:00+05:30`).toLocaleDateString('en-IN', { weekday: 'short' })}
                      </span>
                      {status === true ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      ) : status === false ? (
                        <XCircle className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400" />
                      ) : done ? (
                        <BookOpen className="h-3.5 w-3.5 text-muted-foreground" />
                      ) : (
                        <span className="h-3.5 w-3.5 rounded-full border border-dashed border-muted-foreground/50" aria-hidden="true" />
                      )}
                    </span>
                    <span className="text-[10px] text-muted-foreground">
                      {new Date(`${d.date}T12:00:00+05:30`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
                    </span>
                    <span className="line-clamp-2 text-[10px] leading-tight text-muted-foreground">
                      {d.question ? `${d.question.subject.name} · ${d.question.chapter.name}` : 'No question'}
                    </span>
                    {done && status !== null && (
                      <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                        +{status === true ? 12 : 3} pts
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          )}
          <p className="mt-3 text-[11px] text-muted-foreground">
            Missed a day? Tap any past question to attempt it now — it still counts toward today&apos;s goal.
          </p>
        </div>
      </motion.section>

      {/* ---------- subject cards ---------- */}
      <motion.section variants={groupItem} aria-labelledby="choose-subject" className="mt-10 sm:mt-12">
        <motion.div variants={item} className="flex items-end justify-between gap-3">
          <h2 id="choose-subject" className="flex items-center gap-3 font-display text-xl font-bold tracking-tight sm:text-2xl"><span aria-hidden="true" className="h-6 w-1 rounded-full bg-gradient-to-b from-primary to-chart-2" />Choose your subject</h2>
          <button
            type="button"
            onClick={() => navigate('/practice')}
            className="group flex shrink-0 items-center gap-1 rounded-full border border-primary/25 bg-primary/[0.07] px-3.5 py-2 text-xs font-semibold text-primary outline-none transition-all duration-200 hover:-translate-y-px hover:border-primary/45 hover:bg-primary/[0.13] focus-visible:ring-2 focus-visible:ring-ring active:translate-y-0 motion-reduce:transition-none motion-reduce:hover:translate-y-0"
          >
            Mixed practice <ArrowRight className="h-3.5 w-3.5 transition-transform duration-200 motion-safe:group-hover:translate-x-0.5" />
          </button>
        </motion.div>
        <div className="mt-5 grid gap-3.5 sm:gap-4 md:grid-cols-3">
          {(taxonomy ?? []).map((s) => {
            const Icon = SUBJECT_ICONS[s.icon] ?? Atom
            const share = totalQuestions > 0 ? Math.round((s.questionCount / totalQuestions) * 100) : 0
            return (
              <motion.div key={s.key} variants={item}>
                <button
                  type="button"
                  onClick={() => navigate(`/practice?subject=${s.key}`)}
                  className="group surface surface-hover relative h-full w-full overflow-hidden rounded-[1.5rem] p-5 text-left ring-1 ring-inset ring-foreground/[0.03] transition-all duration-300 before:pointer-events-none before:absolute before:inset-x-6 before:top-0 before:h-px before:bg-gradient-to-r before:from-transparent before:via-primary/50 before:to-transparent before:opacity-0 before:transition-opacity before:duration-300 hover:before:opacity-100 active:scale-[0.98] outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none sm:p-6"
                >
                  <div
                    className="pointer-events-none absolute -right-12 -top-12 h-36 w-36 rounded-full opacity-40 blur-3xl transition-opacity duration-500 group-hover:opacity-100 motion-reduce:transition-none"
                    style={{ background: `color-mix(in oklab, ${SUBJECT_COLORS[s.key]} 22%, transparent)` }}
                    aria-hidden="true"
                  />
                  <div className="flex items-start justify-between gap-2">
                    <span
                      className="inline-flex rounded-2xl p-3 shadow-[inset_0_1px_0_rgb(255_255_255/0.1)] ring-1 ring-inset ring-foreground/[0.06] transition-transform duration-300 motion-safe:group-hover:scale-110 motion-safe:group-hover:-rotate-3 motion-reduce:transition-none"
                      style={{ background: `color-mix(in oklab, ${SUBJECT_COLORS[s.key]} 14%, transparent)` }}
                    >
                      <Icon className="h-6 w-6" style={{ color: SUBJECT_COLORS[s.key] }} />
                    </span>
                    <span className="rounded-full border border-border/60 bg-background/40 px-2.5 py-1 font-mono text-[11px] font-medium tabular-nums text-muted-foreground">{s.questionCount.toLocaleString('en-IN')} Qs</span>
                  </div>
                  <div className="mt-4 font-display text-xl font-bold tracking-tight" style={{ color: SUBJECT_COLORS[s.key] }}>{s.name}</div>
                  <div className="mt-1 text-[13px] text-muted-foreground">
                    {s.chapters.length} chapters · {share}% of bank
                  </div>
                  <div className="mt-4 h-2 overflow-hidden rounded-full bg-muted/80 shadow-[inset_0_1px_2px_rgb(0_0_0/0.18)]" role="presentation">
                    <motion.div
                      initial={reduceMotion ? false : { width: 0 }}
                      animate={{ width: `${share}%` }}
                      transition={{ duration: 0.8, delay: 0.3, ease: EASE }}
                      className="h-full rounded-full"
                      style={{ background: `linear-gradient(90deg, color-mix(in oklab, ${SUBJECT_COLORS[s.key]} 55%, transparent), ${SUBJECT_COLORS[s.key]})` }}
                    />
                  </div>
                  <div className="mt-4 flex items-center gap-1 text-[13px] font-semibold" style={{ color: SUBJECT_COLORS[s.key] }}>
                    Practice now <ChevronRight className="h-4 w-4 transition-transform duration-200 motion-safe:group-hover:translate-x-1" />
                  </div>
                </button>
              </motion.div>
            )
          })}
          {!taxonomy && [0, 1, 2].map((i) => <Skeleton key={i} className="nexus-shimmer h-52 rounded-[1.5rem]" />)}
        </div>
      </motion.section>

      {/* ---------- continue practicing + recent activity ---------- */}
      <motion.section variants={item} aria-label="Continue practicing" className="mt-5 grid gap-3.5 sm:mt-6 sm:gap-4 lg:grid-cols-2">
        {/* weak-chapter launcher */}
        <div className="surface relative overflow-hidden rounded-[1.5rem] p-5 ring-1 ring-inset ring-foreground/[0.03] sm:p-6">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 font-display text-[15px] font-semibold tracking-tight">
              <Target className="h-4 w-4 text-primary" /> Continue practicing
            </h3>
            {user && <Button variant="ghost" size="sm" className="h-8 shrink-0 rounded-full px-3 text-xs font-semibold text-primary transition-colors hover:bg-primary/10 hover:text-primary" onClick={() => navigate('/performance')}>All analytics</Button>}
          </div>
          {!user && (
            <div className="mt-4">
              <p className="text-sm text-muted-foreground">
                <button className="rounded font-semibold text-primary underline-offset-4 outline-none transition-colors hover:text-chart-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring" onClick={() => navigate('/login')}>Sign in</button>{' '}
                to unlock weak-chapter drills, accuracy trends and your personal practice map.
              </p>
              <Button className="group mt-5 h-11 w-full gap-2 rounded-full bg-gradient-to-r from-primary to-chart-2 font-semibold text-white shadow-[0_14px_34px_-14px_var(--primary)] transition-all duration-200 hover:-translate-y-px hover:shadow-[0_18px_40px_-14px_var(--primary)] active:translate-y-0 active:scale-[0.98] motion-reduce:transition-none motion-reduce:hover:translate-y-0" onClick={() => navigate('/practice')}>
                <Dice5 className="h-4 w-4" /> Start mixed practice
              </Button>
            </div>
          )}
          {user && stats.loading && !st && (
            <div className="mt-4 space-y-2" role="status" aria-busy="true" aria-label="Loading"><Skeleton className="nexus-shimmer h-14 rounded-[1rem]" /><Skeleton className="nexus-shimmer h-14 rounded-[1rem]" /><Skeleton className="nexus-shimmer h-14 rounded-[1rem]" /></div>
          )}
          {user && st && focusChapters.length > 0 && (
            <div className="mt-4 space-y-2">
              <p className="text-xs text-muted-foreground">
                {hasWeak ? 'Your weakest chapters right now — drill them to move the needle.' : 'Your most-practiced chapters — keep the momentum going.'}
              </p>
              {focusChapters.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  onClick={() => navigate(`/practice?chapters=${encodeURIComponent(c.key)}`)}
                  className="group flex min-h-12 w-full items-center justify-between gap-2.5 rounded-[1rem] border border-border/60 bg-background/40 px-3.5 py-2.5 text-left transition-all duration-200 hover:-translate-y-px hover:border-primary/40 hover:bg-primary/[0.06] hover:shadow-[0_14px_32px_-20px_var(--primary)] active:scale-[0.99] outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none motion-reduce:hover:translate-y-0"
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold" title={c.name}>{c.name}</div>
                    <div className="truncate text-[11px] text-muted-foreground">{c.subject} · {c.attempted} attempted</div>
                  </div>
                  <Badge variant="outline" className={cn('shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold tabular-nums', accuracyTone(c.accuracy))}>{c.accuracy}%</Badge>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 group-hover:translate-x-0.5" />
                </button>
              ))}
              <Button className="group mt-2 h-11 w-full gap-2 rounded-full bg-gradient-to-r from-primary to-chart-2 font-semibold text-white shadow-[0_14px_34px_-14px_var(--primary)] transition-all duration-200 hover:-translate-y-px hover:shadow-[0_18px_40px_-14px_var(--primary)] active:translate-y-0 active:scale-[0.98] motion-reduce:transition-none motion-reduce:hover:translate-y-0" onClick={() => navigate(`/practice?chapters=${encodeURIComponent(focusChapters.map((c) => c.key).join(','))}`)}>
                <Dice5 className="h-4 w-4" /> Drill these {focusChapters.length} chapters
              </Button>
            </div>
          )}
          {user && st && focusChapters.length === 0 && (
            <div className="relative mt-4 overflow-hidden rounded-[1.25rem] border border-dashed border-border bg-background/30 p-5 text-center">
              <div aria-hidden="true" className="pointer-events-none absolute -top-14 left-1/2 h-28 w-56 -translate-x-1/2 rounded-full bg-primary/10 blur-3xl" />
              <p className="relative text-sm leading-relaxed text-muted-foreground">
                {st.totalAttempts > 0
                  ? 'No weak chapters detected — solid coverage. Keep the streak alive.'
                  : 'No attempts yet — your first session builds your weak-spot map.'}
              </p>
              <Button className="group mt-4 h-11 w-full gap-2 rounded-full bg-gradient-to-r from-primary to-chart-2 font-semibold text-white shadow-[0_14px_34px_-14px_var(--primary)] transition-all duration-200 hover:-translate-y-px hover:shadow-[0_18px_40px_-14px_var(--primary)] active:translate-y-0 active:scale-[0.98] motion-reduce:transition-none motion-reduce:hover:translate-y-0" onClick={() => navigate('/practice')}>
                <Dice5 className="h-4 w-4" /> Start mixed practice
              </Button>
            </div>
          )}
        </div>

        {/* recent activity */}
        <div className="surface relative overflow-hidden rounded-[1.5rem] p-5 ring-1 ring-inset ring-foreground/[0.03] sm:p-6">
          <div className="flex items-center justify-between">
            <h3 className="flex items-center gap-2 font-display text-[15px] font-semibold tracking-tight"><Activity className="h-4 w-4 text-primary" /> Recent activity</h3>
            {user && <Button variant="ghost" size="sm" className="h-8 shrink-0 rounded-full px-3 text-xs font-semibold text-primary transition-colors hover:bg-primary/10 hover:text-primary" onClick={() => navigate('/performance')}>View all</Button>}
          </div>
          {!user && (
            <p className="mt-4 text-sm text-muted-foreground">
              <button className="rounded font-semibold text-primary underline-offset-4 outline-none transition-colors hover:text-chart-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring" onClick={() => navigate('/login')}>Sign in</button>{' '}
              to track your attempts, accuracy and progress over time.
            </p>
          )}
          {user && stats.loading && !st && <div className="mt-4 space-y-2" role="status" aria-busy="true" aria-label="Loading"><Skeleton className="nexus-shimmer h-12 rounded-[1rem]" /><Skeleton className="nexus-shimmer h-12 rounded-[1rem]" /><Skeleton className="nexus-shimmer h-12 rounded-[1rem]" /></div>}
          {user && st && st.recent.length === 0 && (
            <p className="mt-4 rounded-[1.25rem] border border-dashed border-border bg-background/30 p-5 text-center text-sm leading-relaxed text-muted-foreground">No attempts yet — your history will appear here after your first question.</p>
          )}
          {user && st && st.recent.slice(0, 6).map((a) => (
            <div key={a.id} className="mt-2 flex min-h-12 items-center justify-between gap-2.5 rounded-[1rem] border border-border/50 bg-background/40 px-3.5 py-2.5 text-sm transition-all duration-200 hover:border-primary/30 hover:bg-primary/[0.04] motion-reduce:transition-none">
              <div className="min-w-0">
                <div className="truncate font-medium" title={a.chapter}>{a.chapter}</div>
                <div className="text-[11px] text-muted-foreground">{a.subject} · {new Date(a.createdAt).toLocaleDateString()}</div>
              </div>
              <Badge variant="outline" className={cn(
                'shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold',
                a.isCorrect === true && 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
                a.isCorrect === false && 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300',
                a.isCorrect === null && 'text-muted-foreground'
              )}>
                {a.isCorrect === true ? 'correct' : a.isCorrect === false ? 'wrong' : 'skipped'}
              </Badge>
            </div>
          ))}
        </div>
      </motion.section>

      {/* ---------- PYQ spotlight ---------- */}
      <motion.section variants={item} aria-labelledby="pyq-spotlight" className="surface relative mt-10 overflow-hidden rounded-[1.75rem] p-5 ring-1 ring-inset ring-foreground/[0.04] sm:mt-12 sm:p-7 lg:p-8">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[radial-gradient(34rem_20rem_at_88%_-10%,color-mix(in_oklab,var(--primary)_16%,transparent),transparent_64%),radial-gradient(28rem_18rem_at_8%_112%,color-mix(in_oklab,var(--chart-2)_12%,transparent),transparent_66%)]" />
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-10 top-0 h-px bg-gradient-to-r from-transparent via-primary/55 to-transparent" />
        <div
          className="pointer-events-none absolute -left-20 -top-24 h-56 w-56 rounded-full opacity-50 blur-3xl"
          style={{ background: 'radial-gradient(circle, oklch(0.82 0.16 166 / 16%), transparent 70%)' }}
          aria-hidden="true"
        />
        <div className="relative flex flex-col gap-5 lg:flex-row lg:items-center">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold uppercase tracking-[0.22em] text-muted-foreground">
              <Library className="h-3.5 w-3.5 text-primary" /> PYQ Spotlight
              {latestYear && (
                <Badge variant="outline" className="rounded-full border-primary/40 bg-primary/10 px-2.5 py-0.5 text-[10px] font-bold normal-case tracking-normal text-primary">Latest</Badge>
              )}
            </div>
            {latestYear ? (
              <>
                <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="bg-gradient-to-r from-primary to-chart-2 bg-clip-text font-display text-6xl font-bold leading-none tracking-tight tabular-nums text-transparent sm:text-7xl">
                    {latestYear.year}
                  </span>
                  <span className="pb-1.5 text-sm font-medium text-muted-foreground">
                    {latestYear.total.toLocaleString('en-IN')} questions · {latestYear.year} session
                  </span>
                </div>
                {latestYear.subjects && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {(['physics', 'chemistry', 'mathematics'] as SubjectKey[]).map((sk) => {
                      const n = latestYear.subjects?.[sk]
                      if (!n) return null
                      return (
                        <span key={sk} className="flex items-center gap-1.5 rounded-full border border-border/60 bg-background/45 px-3 py-1.5 text-[11px] font-medium tabular-nums text-muted-foreground backdrop-blur transition-colors duration-200 hover:border-primary/35 hover:text-foreground">
                          <span className="h-2 w-2 rounded-full shadow-[0_0_8px_0_currentColor]" style={{ background: SUBJECT_COLORS[sk], color: SUBJECT_COLORS[sk] }} aria-hidden="true" />
                          {n.toLocaleString('en-IN')} {sk === 'mathematics' ? 'maths' : sk}
                        </span>
                      )
                    })}
                  </div>
                )}
              </>
            ) : (
              pyq.loading && <Skeleton className="nexus-shimmer mt-3 h-16 w-64 rounded-2xl" />
            )}
          </div>
          <div className="flex shrink-0 flex-col gap-2 sm:flex-row lg:flex-col">
            <Button onClick={() => navigate('/pyq')} className="group h-11 gap-2 rounded-full bg-gradient-to-r from-primary to-chart-2 px-5 font-semibold text-white shadow-[0_14px_34px_-14px_var(--primary)] transition-all duration-200 hover:-translate-y-px hover:shadow-[0_18px_40px_-14px_var(--primary)] active:translate-y-0 active:scale-[0.98] motion-reduce:transition-none motion-reduce:hover:translate-y-0">
              <Library className="h-4 w-4" /> Browse PYQ Library
            </Button>
            {latestYear && (
              <Button variant="outline" onClick={() => navigate(`/pyq/${latestYear.year}`)} className="h-11 rounded-full border-border/80 bg-background/40 px-5 font-semibold backdrop-blur transition-all duration-200 hover:-translate-y-px hover:border-primary/45 hover:bg-primary/[0.07] hover:text-primary active:translate-y-0 active:scale-[0.98] motion-reduce:transition-none motion-reduce:hover:translate-y-0">
                Practice {latestYear.year} paper
              </Button>
            )}
          </div>
        </div>
        <div className="relative mt-6 flex flex-wrap gap-2 border-t border-border/50 pt-5">
          {(pyq.data?.years ?? []).slice(0, 8).map((y) => (
            <button
              key={y.year}
              type="button"
              onClick={() => navigate(`/pyq/${y.year}`)}
              className={cn(
                'min-h-9 rounded-full border px-3.5 py-1.5 font-mono text-xs font-medium tabular-nums outline-none transition-all duration-200 hover:-translate-y-px hover:border-primary/50 hover:bg-primary/[0.08] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring active:translate-y-0 active:scale-95 motion-reduce:transition-none motion-reduce:hover:translate-y-0',
                y.year === latestYear?.year ? 'border-primary/45 bg-gradient-to-r from-primary/[0.16] to-chart-2/[0.08] font-bold text-primary shadow-[0_10px_26px_-14px_var(--primary)]' : 'border-border/70 bg-background/35 text-muted-foreground'
              )}
            >
              {y.year}
            </button>
          ))}
          {pyq.loading && [0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="nexus-shimmer h-9 w-[4.5rem] rounded-full" />)}
        </div>
        <p className="relative mt-5 flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
          <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
          Every year listed has real imported questions — no fabricated counts, no placeholder years.
        </p>
      </motion.section>

      {/* ---------- feature strip ---------- */}
      <motion.section variants={groupItem} aria-label="Explore the arena" className="mb-2 mt-5 grid gap-3.5 sm:mt-6 sm:gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          {
            icon: MessageSquare,
            title: 'Community chat',
            body: 'DM batchmates and build study groups — doubt solving is faster together.',
            cta: 'Open Community',
            onClick: () => navigate('/community'),
          },
          {
            icon: Trophy,
            title: 'Leaderboard',
            body: 'Weekly and all-time rankings — see where you stand among serious aspirants.',
            cta: 'See rankings',
            onClick: () => navigate('/leaderboard'),
          },
          {
            icon: ClipboardList,
            title: 'Mock tests (CBT)',
            body: 'Full-length NTA-style papers with server-authoritative timers and review filters.',
            cta: 'Take a mock',
            onClick: () => navigate('/mock'),
          },
          {
            icon: BarChart3,
            title: 'Deep analytics',
            body: 'Accuracy by subject and chapter, weak-spot detection, 14-day activity trends.',
            cta: 'See performance',
            onClick: () => navigate('/performance'),
          },
        ].map((f) => (
          <motion.div key={f.title} variants={item}>
            <button
              type="button"
              onClick={f.onClick}
              className="group surface surface-hover relative flex h-full w-full flex-col overflow-hidden rounded-[1.5rem] p-5 text-left ring-1 ring-inset ring-foreground/[0.03] transition-all duration-300 before:pointer-events-none before:absolute before:inset-x-6 before:top-0 before:h-px before:bg-gradient-to-r before:from-transparent before:via-chart-2/55 before:to-transparent before:opacity-0 before:transition-opacity before:duration-300 hover:before:opacity-100 active:scale-[0.98] outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none sm:p-6"
            >
              <div className="mb-4 inline-flex w-fit rounded-2xl bg-gradient-to-br from-primary/[0.18] to-chart-2/[0.1] p-3 shadow-[inset_0_1px_0_rgb(255_255_255/0.1)] ring-1 ring-inset ring-primary/20 transition-all duration-300 group-hover:from-primary group-hover:via-primary group-hover:to-chart-2 group-hover:shadow-[0_12px_28px_-12px_var(--primary)] group-hover:ring-white/25 motion-reduce:transition-none">
                <f.icon className="h-5 w-5 text-primary transition-all duration-300 group-hover:scale-110 group-hover:text-white motion-reduce:transition-none" />
              </div>
              <div className="font-display text-base font-semibold tracking-tight">{f.title}</div>
              <p className="mt-1.5 flex-1 text-[13px] leading-relaxed text-muted-foreground">{f.body}</p>
              <span className="mt-4 flex items-center gap-1 text-[13px] font-semibold text-primary">
                {f.cta} <ArrowRight className="h-4 w-4 transition-transform duration-200 motion-safe:group-hover:translate-x-1" />
              </span>
            </button>
          </motion.div>
        ))}
      </motion.section>
    </motion.div>
  )
}
