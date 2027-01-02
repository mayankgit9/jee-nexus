'use client'

// JEE NEXUS — random practice engine view (+ 10 questions of the day mode)
import { useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { Dice5, Filter, Layers, RefreshCw, ArrowRight, Trophy, Target, Clock, CalendarCheck, CheckCircle2, XCircle, Home, NotebookPen, Search, ChevronDown, X, Timer, Infinity as InfinityIcon, ListChecks } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Separator } from '@/components/ui/separator'
import { QuestionCard } from '@/components/QuestionCard'
import type { PublicQuestion, QuestionSolution, SubmittedResult, SubjectKey } from '@/lib/types'
import { api, navigate, useApi, SUBJECT_COLORS } from '@/lib/client'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { toast } from '@/hooks/use-toast'
import { useLanguage } from '@/lib/i18n'
import { loadDailyLocal, recordDailyLocal } from '@/lib/dailyLocal'

interface TaxonomySubject {
  key: SubjectKey
  name: string
  questionCount?: number
  chapters: {
    key: string; name: string; unit: string | null; questionCount: number
    subtopics?: { name: string; questionCount: number }[]
  }[]
}

const SUBJECT_KEYS = ['physics', 'chemistry', 'mathematics'] as const
type PracticeMode = 'unlimited' | 'timed'
type StatusFilter = 'all' | 'fresh' | 'correct' | 'incorrect'
const topicId = (chapterKey: string, subtopic: string) => `${chapterKey}::${subtopic}`

interface DailyPayload {
  date: string
  isToday?: boolean
  total: number
  questions: {
    position: number
    question: PublicQuestion
    answered: { isCorrect: boolean | null; selectedOptions?: number[]; numericalValue?: string; submittedAt: string } | null
    solution?: QuestionSolution | null
  }[]
  attemptedCount: number
  progress: { total: number; attempted: number; correct: number; score: number; pointsEarned: number; complete: boolean }
  streak?: { current: number; completedToday: boolean }
}

/** IST date key (YYYY-MM-DD) — matches the server's daily-challenge day. */
const istTodayKey = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10)

// Local (this-device) progress so guests get a daily goal too.
// Daily-10 guest results live in lib/dailyLocal. HomeView reads the same keys.
const LOCAL_ACTIVITY_KEY = 'jee-nexus:local-activity:v1' // { 'YYYY-MM-DD': count }
function bumpLocalActivity() {
  try {
    const raw = window.localStorage.getItem(LOCAL_ACTIVITY_KEY)
    const map = raw ? (JSON.parse(raw) as Record<string, number>) : {}
    const today = istTodayKey()
    map[today] = (map[today] ?? 0) + 1
    for (const k of Object.keys(map)) if (k < new Date(Date.now() - 31 * 86400 * 1000).toISOString().slice(0, 10)) delete map[k]
    window.localStorage.setItem(LOCAL_ACTIVITY_KEY, JSON.stringify(map))
  } catch { /* storage unavailable — goal just won't tick up locally */ }
}

/** Questions fetched per background batch — sessions themselves are unlimited. */
const PRACTICE_BATCH = 10

/** "26 Nov 2026" — pinned to IST noon so the date never shifts with the viewer's TZ */
const formatDailyDate = (iso: string) =>
  new Date(`${iso}T12:00:00+05:30`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })

interface Props {
  taxonomy: TaxonomySubject[] | null
  loggedIn: boolean
  onRequireAuth: () => void
  /** prefill from the URL hash query (subject chips on Home, weak-chapter launcher) */
  initialSubject?: string
  initialChapters?: string[]
  /** '1' → today's shared 10 Questions of the Day */
  dailyParam?: string
  /** <questionId> → Mistake-Notebook retry flow (Part C) */
  retryParam?: string
  /** legacy PYQ-library / PYQ-CBT deep links land here prefilled */
  initialYears?: number[]
  initialSearch?: string
  initialMode?: PracticeMode
  /** legacy ?qid= single-question link */
  qidParam?: string
}

export function PracticeView({ taxonomy, loggedIn, onRequireAuth, initialSubject, initialChapters, dailyParam, retryParam, initialYears, initialSearch, initialMode, qidParam }: Props) {
  const { t, subjectName } = useLanguage()
  // Only offer years that actually have imported questions (the PYQ overview
  // is the source of truth; hardcoded chips offered empty years like 2026).
  const pyqYears = useApi<{ years: { year: number }[] }>('/api/pyq')
  const YEARS = useMemo(
    () => (pyqYears.data?.years ?? []).map((y) => y.year).sort((a, b) => b - a),
    [pyqYears.data]
  )
  // Unified Practice selection: any mix of subjects, whole chapters and
  // exact topics. Nothing ticked in chapters/topics = all of the subjects.
  const [subjects, setSubjects] = useState<string[]>(() => {
    if (initialSubject && (SUBJECT_KEYS as readonly string[]).includes(initialSubject)) return [initialSubject]
    if (initialChapters?.length) {
      const prefixes = [...new Set(initialChapters.map((k) => k.split(':')[0]))]
        .filter((k) => (SUBJECT_KEYS as readonly string[]).includes(k))
      if (prefixes.length) return prefixes
    }
    return [...SUBJECT_KEYS]
  })
  const [chapters, setChapters] = useState<string[]>(initialChapters ?? [])
  const [topics, setTopics] = useState<string[]>([])
  const [expandedSubjects, setExpandedSubjects] = useState<string[]>(() =>
    initialChapters?.length ? [...new Set(initialChapters.map((k) => k.split(':')[0]))] : ['physics']
  )
  const [expandedChapters, setExpandedChapters] = useState<string[]>([])
  const [pickerSearch, setPickerSearch] = useState('')
  const [mode, setMode] = useState<PracticeMode>(initialMode ?? 'unlimited')
  const [timedCount, setTimedCount] = useState(20)
  const [deadline, setDeadline] = useState<number | null>(null)
  const [nowTick, setNowTick] = useState(0)
  const [poolCount, setPoolCount] = useState<number | null>(null)
  const [poolCounting, setPoolCounting] = useState(false)

  // ---------- daily-10 mode ----------
  // daily=1 -> today; daily=YYYY-MM-DD -> that day from the archive.
  // The set is identical for every user that IST day.
  const isDaily = Boolean(dailyParam)
  const dailyDateParam =
    dailyParam && /^\d{4}-\d{2}-\d{2}$/.test(dailyParam) ? dailyParam : null
  const dailyUrl = dailyDateParam ? `/api/daily?date=${dailyDateParam}` : '/api/daily'
  // Past archive day: heading must name that date, not say "today"/"Aaj ke".
  // Known from the URL before the payload lands; payload isToday confirms.
  const dailyIsPast = dailyDateParam !== null && dailyDateParam !== istTodayKey()
  const [daily, setDaily] = useState<DailyPayload | null>(null)
  const [dailyError, setDailyError] = useState(false)
  // per-question results for the daily set (server answers + guest local + this session)
  const [dailyResults, setDailyResults] = useState<Record<string, SubmittedResult>>({})
  const dailyInit = useRef(false)
  const loadDaily = () =>
    api<DailyPayload>(dailyUrl).then((d) => {
      setDaily(d)
      const local = loadDailyLocal()[d.date] ?? {}
      const seeded: Record<string, SubmittedResult> = {}
      for (const it of d.questions) {
        if (it.answered) seeded[it.question.id] = { isCorrect: it.answered.isCorrect, solution: it.solution ?? null } as SubmittedResult
        else if (it.question.id in local) seeded[it.question.id] = { isCorrect: local[it.question.id], solution: null } as SubmittedResult
      }
      setDailyResults(seeded)
      const firstOpen = d.questions.findIndex((it) => !(it.question.id in seeded))
      setSession(d.questions.map((it) => it.question))
      setQIndex(firstOpen === -1 ? d.questions.length : firstOpen)
      setResults([])
      setShowFilters(false)
    })
  useEffect(() => {
    if (!isDaily || dailyInit.current) return
    dailyInit.current = true
    loadDaily().catch(() => setDailyError(true))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDaily, dailyUrl])
  const [years, setYears] = useState<number[]>(initialYears ?? [])
  const [shifts, setShifts] = useState<string[]>([])
  const [keyword, setKeyword] = useState(initialSearch ?? '')
  const [status, setStatus] = useState<StatusFilter>('all')
  const [difficulties, setDifficulties] = useState<string[]>([])
  const [types, setTypes] = useState<string[]>([])
  // Unlimited practice: no question-count selection. Sessions stream
  // questions in background batches and continue until the bank under the
  // chosen filters is exhausted (or the user ends the session).
  const [includeAttempted, setIncludeAttempted] = useState(false)

  // ---------- mistake-notebook retry mode (Part C) ----------
  // The question loads WITHOUT the previous answer or correct answer; after
  // submission the new attempt is shown side-by-side with the previous one.
  const [retry, setRetry] = useState<{ question: PublicQuestion; previous: { selectedOptions?: number[]; numericalValue?: string; at: string; wasCorrect: boolean | null } | null } | null>(null)
  const [retryError, setRetryError] = useState(false)
  const [retryResult, setRetryResult] = useState<SubmittedResult | null>(null)
  const retryInit = useRef(false)
  useEffect(() => {
    if (!retryParam || retryInit.current) return
    retryInit.current = true
    Promise.all([
      api<{ question: PublicQuestion }>(`/api/questions/detail?id=${encodeURIComponent(retryParam)}`),
      api<{ entry: { lastAnswer: { selectedOptions?: number[]; numericalValue?: string; at: string } | null; mistakeCount: number } | null }>(
        `/api/mistakes?questionId=${encodeURIComponent(retryParam)}`
      ).catch(() => ({ entry: null })),
    ])
      .then(([{ question }, { entry }]) => {
        setRetry({
          question,
          previous: entry?.lastAnswer
            ? { ...entry.lastAnswer, wasCorrect: false }
            : null,
        })
        setShowFilters(false)
      })
      .catch(() => setRetryError(true))
  }, [retryParam])

  const [qidQuestion, setQidQuestion] = useState<PublicQuestion | null>(null)
  const [qidError, setQidError] = useState(false)
  useEffect(() => {
    if (!qidParam) return
    let alive = true
    api<{ question: PublicQuestion }>(`/api/questions/detail?publicId=${encodeURIComponent(qidParam)}`)
      .then((d) => { if (alive) setQidQuestion(d.question) })
      .catch(() => { if (alive) setQidError(true) })
    return () => { alive = false }
  }, [qidParam])
  const [session, setSession] = useState<PublicQuestion[] | null>(null)
  const [qIndex, setQIndex] = useState(0)
  const [results, setResults] = useState<{ result: SubmittedResult; time: number }[]>([])
  const [loading, setLoading] = useState(false)
  const [showFilters, setShowFilters] = useState(true)
  // true once a batch came back empty — every question under the filters has been served
  const [exhausted, setExhausted] = useState(false)
  const servedIds = useRef<Set<string>>(new Set())

  /** Build the /api/questions/random body from the current selection. */
  const randomBody = (batch: number): Record<string, unknown> => {
    const body: Record<string, unknown> = {
      subjects,
      count: batch,
      excludeQuestionIds: [...servedIds.current].slice(-400),
      includeAttempted,
    }
    if (chapters.length) body.chapterKeys = chapters
    if (topics.length) {
      body.topics = topics.map((id) => {
        const at = id.indexOf('::')
        return { chapterKey: id.slice(0, at), subtopic: id.slice(at + 2) }
      })
    }
    if (years.length) body.years = years
    if (shifts.length) body.shifts = shifts
    if (difficulties.length) body.difficulties = difficulties
    if (types.length) body.types = types
    if (keyword.trim().length >= 3) body.search = keyword.trim()
    if (status !== 'all') body.status = status
    return body
  }

  // Live pool size for the selection (debounced; same server conditions as
  // the draw itself, so the number can never lie about Start).
  const selectionKey = JSON.stringify([subjects, chapters, topics, years, shifts, difficulties, types, keyword.trim(), status, includeAttempted])
  useEffect(() => {
    if (isDaily || retryParam || qidParam || !showFilters) return
    let alive = true
    setPoolCounting(true)
    const timer = setTimeout(() => {
      api<{ poolCount: number }>('/api/questions/random', { ...randomBody(1), preview: true, excludeQuestionIds: [] })
        .then((r) => { if (alive) setPoolCount(r.poolCount) })
        .catch(() => { if (alive) setPoolCount(null) })
        .finally(() => { if (alive) setPoolCounting(false) })
    }, 650)
    return () => { alive = false; clearTimeout(timer) }
  }, [selectionKey, isDaily, retryParam, qidParam, showFilters])

  // Timed-set countdown; expiry lands on the summary.
  useEffect(() => {
    if (!deadline) return
    const iv = setInterval(() => setNowTick(Date.now()), 1000)
    return () => clearInterval(iv)
  }, [deadline])
  useEffect(() => {
    if (deadline && nowTick >= deadline && session && qIndex < session.length) {
      setDeadline(null)
      setQIndex(session.length)
      toast({ title: 'Time up — set ended' })
    }
  }, [nowTick, deadline])

  const start = async () => {
    setLoading(true)
    try {
      const want = mode === 'timed' ? timedCount : PRACTICE_BATCH
      const r = await api<{ questions: PublicQuestion[]; message?: string }>('/api/questions/random', randomBody(want))
      if (!r.questions.length) {
        toast({
          title: 'No questions found',
          description: r.message ?? 'Try widening your filters — or enable "include recently attempted".',
        })
        return
      }
      r.questions.forEach((q) => servedIds.current.add(q.id))
      setSession(r.questions)
      setQIndex(0)
      setResults([])
      setExhausted(mode === 'timed')
      // 2.4 min/question — the NTA pace (180 min / 75 questions)
      setDeadline(mode === 'timed' ? Date.now() + Math.round(r.questions.length * 2.4 * 60_000) : null)
      setNowTick(Date.now())
      setShowFilters(false)
    } catch (e) {
      toast({ title: 'Failed to load questions', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setLoading(false)
    }
  }

  const randomSingle = async () => {
    setLoading(true)
    try {
      // 2026-12-14 bug hunt: a transient 503 used to abort this silently
      // (no toast, blank panel) because the catch was swallowed. The random
      // draw is idempotent (exclude list prevents duplicates), so retry
      // transient 5xx a couple of times before surfacing the error.
      const draw = async (n: number): Promise<{ questions: PublicQuestion[] }> => {
        try {
          return await api<{ questions: PublicQuestion[] }>('/api/questions/random', {
            subject: 'all', count: 1, excludeQuestionIds: [...servedIds.current].slice(-400), includeAttempted: true,
          })
        } catch (e) {
          if (n < 2) {
            await new Promise((r) => setTimeout(r, 700 * (n + 1)))
            return draw(n + 1)
          }
          throw e
        }
      }
      const r = await draw(0)
      if (r.questions.length) {
        r.questions.forEach((q) => servedIds.current.add(q.id))
        setSession(r.questions)
        setQIndex(0)
        setResults([])
        setShowFilters(false)
      }
    } catch (e) {
      toast({ title: 'Failed to load question', description: 'The server hiccuped. Tap Surprise Me again.', variant: 'destructive' })
    } finally {
      setLoading(false)
    }
  }

  const recordResult = (result: SubmittedResult, time: number) => {
    setResults((r) => [...r, { result, time }])
    if (result.isCorrect !== null) bumpLocalActivity()
    if (isDaily && daily && session?.[qIndex]) {
      const first = result.firstAttemptCorrect ?? result.isCorrect
      recordDailyLocal(daily.date, session[qIndex].id, first)
      setDailyResults((m) => ({ ...m, [session[qIndex].id]: { ...result, isCorrect: first } }))
    }
  }

  // ---------- unlimited session flow ----------
  // "Next" past the last loaded question fetches the next batch in the
  // background and keeps the session running. Summary appears only when the
  // user ends the session or the bank under the filters is exhausted.
  const next = async () => {
    if (!session) return
    if (isDaily) {
      // jump to the next unanswered question, else the summary
      const open = session.findIndex((q, i) => i > qIndex && !(q.id in dailyResults))
      const wrap = session.findIndex((q) => !(q.id in dailyResults))
      setQIndex(open !== -1 ? open : wrap !== -1 && wrap !== qIndex ? wrap : session.length)
      window.scrollTo({ top: 0 })
      return
    }
    if (qIndex + 1 < session.length) {
      setQIndex(qIndex + 1)
      window.scrollTo({ top: 0 })
      return
    }
    if (exhausted) {
      setQIndex(session.length) // summary screen
      return
    }
    setLoading(true)
    try {
      const r = await api<{ questions: PublicQuestion[]; message?: string }>('/api/questions/random', randomBody(PRACTICE_BATCH))
      if (!r.questions.length) {
        setExhausted(true)
        setQIndex(session.length)
        return
      }
      r.questions.forEach((q) => servedIds.current.add(q.id))
      setSession([...session, ...r.questions])
      setQIndex(qIndex + 1)
    } catch (e) {
      toast({ title: 'Could not load more questions', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setLoading(false)
    }
  }

  // ---------- daily: loading / failure states ----------
  if (isDaily && !daily && !dailyError) {
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <Skeleton className="h-8 w-2/3 mx-auto" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-5/6" />
      </div>
    )
  }
  if (isDaily && dailyError) {
    return (
      <div className="mx-auto max-w-lg rounded-[2rem] border border-dashed border-border bg-card text-card-foreground p-10 text-center shadow-[var(--shadow-card)] backdrop-blur-xl">
        <CalendarCheck className="mx-auto size-14 rounded-[1.3rem] bg-primary/10 p-3.5 text-primary ring-1 ring-inset ring-primary/25" />
        <h2 className="mt-5 font-display text-xl font-semibold tracking-tight">{t('practice.couldNotLoadChallenge')}</h2>
        <p className="mt-2 text-sm text-muted-foreground">{t('practice.checkConnection')}</p>
        <Button
          className="mt-5"
          onClick={() => {
            setDailyError(false)
            loadDaily().catch(() => setDailyError(true))
          }}
        >
          Retry
        </Button>
      </div>
    )
  }

  // ---------- retry: failure states ----------
  if (retryParam && retryError) {
    return (
      <div className="mx-auto max-w-lg rounded-[2rem] border border-dashed border-border bg-card text-card-foreground p-10 text-center shadow-[var(--shadow-card)] backdrop-blur-xl">
        <NotebookPen className="mx-auto size-14 rounded-[1.3rem] bg-primary/10 p-3.5 text-primary ring-1 ring-inset ring-primary/25" />
        <h2 className="mt-5 font-display text-xl font-semibold tracking-tight">{t('practice.couldNotLoadQuestion')}</h2>
        <p className="mt-2 text-sm text-muted-foreground">{t('practice.mayBeRemoved')}</p>
        <div className="mt-5 flex justify-center gap-3">
          <Button variant="outline" onClick={() => navigate('/notebook')}>{t('practice.backToNotebook')}</Button>
        </div>
      </div>
    )
  }

  // ---------- retry: loading ----------
  if (retryParam && !retry) {
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <Skeleton className="h-8 w-1/3" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-5/6" />
      </div>
    )
  }

  // ---------- retry: active ----------
  if (retry) {
    const OPTION_LABELS = ['A', 'B', 'C', 'D', 'E', 'F']
    const prevAnswer = retry.previous
      ? retry.previous.selectedOptions?.length
        ? retry.previous.selectedOptions.map((i) => OPTION_LABELS[i]).join(', ')
        : retry.previous.numericalValue ?? '—'
      : null
    return (
      <div className="mx-auto max-w-3xl">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-full border border-border/70 bg-card text-card-foreground py-1.5 pl-4 pr-1.5 shadow-[var(--shadow-card)] backdrop-blur-xl">
          <div className="flex items-center gap-2 text-sm font-medium">
            <NotebookPen className="h-4 w-4 text-amber-500" />
            <span>Mistake retry — attempt it cleanly, no peeking</span>
          </div>
          <Button variant="ghost" size="sm" className="rounded-full" onClick={() => navigate('/notebook')}>
            Back to notebook
          </Button>
        </div>

        <QuestionCard
          key={retry.question.id}
          question={retry.question}
          mode="notebook_retry"
          onSubmit={(r) => setRetryResult(r)}
          loggedIn={loggedIn}
          onRequireAuth={onRequireAuth}
        />

        {/* previous vs new comparison — appears only AFTER the new attempt */}
        {retryResult && retry.previous && (
          <div className="mt-5 rounded-[1.75rem] border border-border/70 bg-card/80 p-5 shadow-[var(--shadow-card)] backdrop-blur-xl sm:p-6">
            <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Your attempts, side by side
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-2xl border border-rose-500/25 bg-rose-500/[0.06] p-4">
                <p className="text-xs text-rose-700 dark:text-rose-300">Previous attempt (incorrect)</p>
                <p className="mt-1 font-mono text-sm">{prevAnswer ?? 'No answer'}</p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {retry.previous.at ? new Date(retry.previous.at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : ''}
                </p>
              </div>
              <div className="rounded-2xl border border-primary/25 bg-gradient-to-br from-primary/[0.1] to-subj-physics/[0.06] p-4">
                <p className="text-xs text-primary">This attempt</p>
                <p className="mt-1 text-sm font-semibold">
                  {retryResult.isCorrect === true ? 'Correct — mistake corrected!' : retryResult.isCorrect === false ? 'Still incorrect — it stays in your notebook.' : 'Recorded'}
                </p>
              </div>
            </div>
          </div>
        )}
      </div>
    )
  }

  // ---------- single question (legacy ?qid= library link) ----------
  if (qidParam) {
    return (
      <div className="mx-auto max-w-3xl">
        <Button variant="ghost" size="sm" onClick={() => navigate('/practice')} className="mb-5 rounded-full border border-border bg-card px-4 text-card-foreground hover:bg-primary/[0.08] hover:text-primary">
          ← Practice
        </Button>
        {qidError && (
          <p className="rounded-[1.5rem] border border-dashed border-border bg-card p-8 text-center text-sm text-muted-foreground">
            {t('practice.couldNotLoadQuestion')} — {t('practice.mayBeRemoved')}
          </p>
        )}
        {!qidQuestion && !qidError && (
          <div className="space-y-3" role="status"><Skeleton className="h-40" /><Skeleton className="h-28" /></div>
        )}
        {qidQuestion && qidQuestion.publicId === qidParam && (
          <QuestionCard key={qidQuestion.id} question={qidQuestion} allowReveal loggedIn={loggedIn} onRequireAuth={onRequireAuth} />
        )}
      </div>
    )
  }

  // ---------- summary ----------
  if (session && qIndex >= session.length) {
    const dailyVals = isDaily ? session.map((q) => dailyResults[q.id]).filter(Boolean) : []
    const correct = isDaily ? dailyVals.filter((r) => r.isCorrect === true).length : results.filter((r) => r.result.isCorrect === true).length
    const wrong = isDaily ? dailyVals.filter((r) => r.isCorrect === false).length : results.filter((r) => r.result.isCorrect === false).length
    const answered = isDaily ? dailyVals.length : results.length
    const accuracy = answered > 0 ? Math.round((correct / answered) * 100) : 0
    const totalTime = results.reduce((a, r) => a + r.time, 0)
    return (
      <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="mx-auto max-w-2xl">
        <Card className="overflow-hidden rounded-[2rem] border-border/70 bg-card text-card-foreground shadow-[var(--shadow-pop)]">
          <CardHeader className="text-center">
            {isDaily ? (
              <>
                <CalendarCheck className="mx-auto size-14 rounded-full bg-gradient-to-br from-primary/25 to-subj-physics/15 p-3 text-primary ring-1 ring-inset ring-primary/35" />
                <CardTitle className="font-display text-3xl tracking-tight">{daily && (daily.isToday === false || dailyIsPast) ? t('practice.dailyCompleteOnDate', { date: formatDailyDate(daily.date) }) : t('practice.dailyComplete')}</CardTitle>
                {daily && (
                  <p className="text-sm text-muted-foreground">
                    {formatDailyDate(daily.date)} · {t('practice.dailyScore', { score: correct, total: session.length })} · {daily.attemptedCount.toLocaleString('en-IN')}{' '}
                    {daily.attemptedCount === 1 ? 'aspirant' : 'aspirants'} played {daily.isToday === false ? 'that day' : 'today'}
                    {daily.streak && daily.streak.current > 0 ? ` · ${t('home.dailyStreak', { n: daily.streak.current })}` : ''}
                  </p>
                )}
              </>
            ) : (
              <>
                <Trophy className="mx-auto size-14 rounded-full bg-gradient-to-br from-amber-400/30 to-amber-500/10 p-3 text-amber-600 ring-1 ring-inset ring-amber-500/40 dark:text-amber-300" />
                <CardTitle className="font-display text-3xl tracking-tight">{t('practice.sessionComplete')}</CardTitle>
              </>
            )}
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                { label: 'Attempted', value: answered, icon: Layers },
                { label: 'Correct', value: correct, icon: Target },
                { label: 'Wrong', value: wrong, icon: XCircle },
                { label: 'Accuracy', value: `${accuracy}%`, icon: Trophy },
              ].map((s) => (
                <div key={s.label} className="relative overflow-hidden rounded-[1.5rem] border border-border/70 bg-gradient-to-b from-background/70 to-primary/[0.05] p-5 text-center backdrop-blur before:absolute before:inset-x-5 before:top-0 before:h-px before:bg-gradient-to-r before:from-transparent before:via-primary/50 before:to-transparent before:content-['']">
                  <s.icon className="mx-auto mb-2.5 size-8 rounded-xl bg-primary/12 p-1.5 text-primary ring-1 ring-inset ring-primary/25" />
                  <div className="font-display text-[1.7rem] font-bold leading-none tabular-nums">{s.value}</div>
                  <div className="mt-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{s.label}</div>
                </div>
              ))}
            </div>
            <p className="mt-4 flex items-center justify-center gap-1.5 text-sm text-muted-foreground">
              <Clock className="h-4 w-4" /> Total time: {Math.floor(totalTime / 60)}m {totalTime % 60}s
              {answered > 0 && <> · avg {Math.round(totalTime / answered)}s per question</>}
            </p>
            <p className="mx-auto mt-4 w-fit rounded-full border border-amber-500/35 bg-amber-500/[0.1] px-4 py-1.5 text-center text-sm font-semibold text-amber-700 dark:text-amber-200">
              +{correct * 12 + wrong * 3} points
              <span className="ml-1.5 text-xs font-normal text-muted-foreground">(12 per correct · 3 per attempt)</span>
            </p>
            <div className="mt-7 flex flex-wrap justify-center gap-3 [&>*]:h-12 [&>*]:rounded-full [&>*]:px-6">
              {isDaily ? (
                <>
                  <Button variant="outline" onClick={() => navigate('/home')}>
                    <Home className="mr-2 h-4 w-4" /> Back to home
                  </Button>
                  <Button onClick={() => { setSession(null); setDeadline(null); setShowFilters(true) }}>
                    <Dice5 className="mr-2 h-4 w-4" /> Practice more
                  </Button>
                </>
              ) : (
                <Button onClick={() => { setSession(null); setDeadline(null); setShowFilters(true) }}>
                  <RefreshCw className="mr-2 h-4 w-4" /> New session
                </Button>
              )}
            </div>
            {!loggedIn && (
              <p className="mt-4 text-center text-xs text-muted-foreground">
                Create a free account to save attempts, track accuracy over time and bookmark questions.
              </p>
            )}
          </CardContent>
        </Card>
      </motion.div>
    )
  }

  // ---------- active question ----------
  if (session && !showFilters) {
    const q = session[qIndex]
    return (
      <div className="mx-auto max-w-3xl">
        {isDaily ? (
          <div className="mb-5 rounded-[1.5rem] border border-border/70 bg-card text-card-foreground p-3 shadow-[var(--shadow-card)] backdrop-blur-xl">
            <div className="flex flex-wrap items-center justify-between gap-3 pl-1">
              <div className="flex items-center gap-2 text-sm font-medium">
                <CalendarCheck className="h-4 w-4 text-amber-500" />
                <span>{dailyIsPast ? t('practice.dailyOnDate', { date: formatDailyDate(daily?.date ?? dailyDateParam!) }) : t('home.dailyChallenge')}{daily && !dailyIsPast ? ` · ${formatDailyDate(daily.date)}` : ''}</span>
                <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-primary">
                  {t('practice.dailyOf', { n: qIndex + 1, total: session.length })} · {t('practice.dailyScore', { score: session.filter((x) => dailyResults[x.id]?.isCorrect === true).length, total: session.length })}
                </span>
              </div>
              <Button variant="ghost" size="sm" className="rounded-full" onClick={() => navigate('/home')}>
                Exit
              </Button>
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5" role="list" aria-label="Daily 10 questions">
              {session.map((x, i) => {
                const r = dailyResults[x.id]
                return (
                  <button key={x.id} type="button" onClick={() => { setQIndex(i); window.scrollTo({top:0}) }} aria-current={i === qIndex ? 'true' : undefined} aria-label={`Question ${i + 1}${r ? (r.isCorrect === true ? ', correct' : r.isCorrect === false ? ', wrong' : ', revealed') : ', not attempted'}`} className={cn('flex h-9 min-w-9 items-center justify-center rounded-full border px-2 text-xs font-bold tabular-nums outline-none transition-all focus-visible:ring-2 focus-visible:ring-ring', i === qIndex && 'ring-2 ring-primary/60', r?.isCorrect === true ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : r?.isCorrect === false ? 'border-rose-500/50 bg-rose-500/15 text-rose-700 dark:text-rose-300' : r ? 'border-border bg-muted text-muted-foreground' : 'border-border/70 bg-background/50 text-muted-foreground hover:border-primary/50')}>
                    {i + 1}
                  </button>
                )
              })}
            </div>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted/80" role="progressbar" aria-valuenow={Object.keys(dailyResults).length} aria-valuemin={0} aria-valuemax={session.length} aria-label="Daily 10 progress">
              <div className="h-full rounded-full bg-gradient-to-r from-amber-500 to-emerald-500 transition-all duration-500" style={{ width: `${(Object.keys(dailyResults).length / session.length) * 100}%` }} />
            </div>
          </div>
        ) : (
          <>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-full border border-border/70 bg-card text-card-foreground py-1.5 pl-4 pr-1.5 shadow-[var(--shadow-card)] backdrop-blur-xl">
              <div className="flex items-center gap-2.5 text-sm">
                <span className="flex size-8 items-center justify-center rounded-full bg-[image:var(--nx-grad)] text-white"><Dice5 className="h-4 w-4" /></span>
                <span className="font-medium">Question {qIndex + 1}</span>
                <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-primary">{results.length} answered</span>
              </div>
              <Button variant="ghost" size="sm" className="rounded-full" onClick={() => { setDeadline(null); setQIndex(session.length) }}>
                {mode === 'timed' ? t('practice.endSet') : 'End session'}
              </Button>
            </div>
            {mode === 'timed' ? (
              <div className="mb-5 rounded-[1.5rem] border border-border/70 bg-card text-card-foreground p-3 shadow-[var(--shadow-card)]">
                <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                  <span className="flex items-center gap-2 text-sm font-medium">
                    <Timer className="h-4 w-4 text-primary" /> {t('practice.modeTimed')} · {qIndex + 1}/{session.length}
                  </span>
                  {deadline && (
                    <span className={cn('rounded-full px-3 py-1 font-mono text-sm font-bold tabular-nums', deadline - nowTick < 60_000 ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300' : 'bg-primary/10 text-primary')} aria-label={t('practice.timeLeft')}>
                      {Math.max(0, Math.floor((deadline - nowTick) / 60000))}:{String(Math.max(0, Math.floor(((deadline - nowTick) % 60000) / 1000))).padStart(2, '0')}
                    </span>
                  )}
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5" role="list" aria-label={t('practice.palette')}>
                  {session.map((x, i) => (
                    <button key={x.id} type="button" onClick={() => { setQIndex(i); window.scrollTo({ top: 0 }) }}
                      aria-current={i === qIndex ? 'true' : undefined} aria-label={`Question ${i + 1}`}
                      className={cn('flex h-9 min-w-9 items-center justify-center rounded-full border px-2 text-xs font-bold tabular-nums outline-none transition-all focus-visible:ring-2 focus-visible:ring-ring',
                        i === qIndex && 'ring-2 ring-primary/60',
                        i < results.length ? 'border-primary/40 bg-primary/10 text-primary' : 'border-border/70 bg-background/50 text-muted-foreground hover:border-primary/50')}>
                      {i + 1}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <p className="mb-5 px-2 text-xs text-muted-foreground">{t('practice.unlimitedNote')}</p>
            )}
          </>
        )}

        <QuestionCard
          key={q.id}
          question={q}
          index={qIndex}
          total={isDaily || mode === 'timed' ? session.length : undefined}
          initialResult={isDaily ? dailyResults[q.id] ?? null : null}
          onSubmit={recordResult}
          loggedIn={loggedIn}
          onRequireAuth={onRequireAuth}
          onPrev={() => { if (qIndex > 0) { setQIndex(qIndex - 1); window.scrollTo({ top: 0 }) } }}
          onNext={next}
          hasPrev={qIndex > 0}
          hasNext
        />

        <div className="mt-5 flex justify-between gap-3">
          <Button variant="outline" size="lg" className="h-12 rounded-full px-6" disabled={qIndex === 0}
            onClick={() => { setQIndex(qIndex - 1); window.scrollTo({ top: 0 }) }}>
            Previous
          </Button>
          <Button onClick={next} size="lg" className="h-12 min-w-[200px] rounded-full px-7 bg-[image:var(--nx-grad)] text-white shadow-[0_12px_30px_-12px] shadow-primary/60 hover:brightness-110" disabled={loading}>
            {loading ? t('practice.loadingMore') : t('practice.nextQuestion')}
            <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        </div>
      </div>
    )
  }

  // ---------- unified builder / setup screen ----------
  const pickerQuery = pickerSearch.trim().toLowerCase()
  const chapterVisible = (c: TaxonomySubject['chapters'][number]) =>
    !pickerQuery ||
    c.name.toLowerCase().includes(pickerQuery) ||
    (c.subtopics ?? []).some((x) => x.name.toLowerCase().includes(pickerQuery))
  const toggleIn = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])
  const toggleSubject = (key: string) => {
    setSubjects((prev) => {
      if (prev.includes(key)) {
        if (prev.length === 1) return prev // keep at least one subject
        setChapters((cs) => cs.filter((c) => !c.startsWith(`${key}:`)))
        setTopics((ts) => ts.filter((x) => !x.startsWith(`${key}:`)))
        return prev.filter((k) => k !== key)
      }
      return [...prev, key]
    })
    setExpandedSubjects((prev) => (prev.includes(key) ? prev : [...prev, key]))
  }
  const toggleChapter = (key: string) => {
    setChapters((prev) => toggleIn(prev, key))
    // whole chapter supersedes its individual topics
    setTopics((prev) => prev.filter((x) => !x.startsWith(`${key}::`)))
  }
  const toggleTopic = (chapterKey: string, subtopic: string) => {
    setTopics((prev) => toggleIn(prev, topicId(chapterKey, subtopic)))
    setChapters((prev) => prev.filter((c) => c !== chapterKey))
  }
  const clearSelection = () => {
    setChapters([]); setTopics([]); setYears([]); setShifts([])
    setDifficulties([]); setTypes([]); setKeyword(''); setStatus('all')
  }
  const chipCls = (active: boolean) =>
    `min-h-11 rounded-full border px-4 py-2 text-sm backdrop-blur transition-all duration-200 motion-safe:hover:-translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 ${active ? 'border-primary/60 bg-gradient-to-r from-primary/20 to-subj-physics/15 font-semibold text-primary shadow-[0_10px_26px_-14px] shadow-primary/70 dark:text-cyan-100' : 'border-border/80 bg-background/50 text-muted-foreground hover:border-primary/45 hover:text-foreground'}`
  const labelCls = 'text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground'

  return (
    <div className="mx-auto max-w-4xl pb-28">
      <div className="relative overflow-hidden rounded-[2rem] border border-border/70 bg-gradient-to-br from-primary/[0.12] via-card to-subj-physics/[0.08] p-6 shadow-[var(--shadow-pop)] backdrop-blur-xl sm:p-8">
        <div aria-hidden className="pointer-events-none absolute -right-16 -top-20 size-56 rounded-full bg-subj-physics/15 blur-3xl" />
        <div aria-hidden className="pointer-events-none absolute -bottom-24 left-1/3 size-48 rounded-full bg-amber-400/10 blur-3xl" />
        <div className="relative">
          <span className="inline-flex items-center gap-2 rounded-full border border-primary/25 bg-background/50 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-primary backdrop-blur">
            <Dice5 className="size-3.5" /> {t('nav.practice')}
          </span>
          <h1 className="mt-4 font-display text-4xl font-bold tracking-tight sm:text-5xl">{t('practice.builderTitle')}</h1>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-[15px]">{t('practice.builderSub')}</p>
          {/* mode switch */}
          <div className="mt-6 grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label={t('practice.sessionLength')}>
            {([
              { key: 'unlimited' as PracticeMode, icon: InfinityIcon, title: t('practice.modeUnlimited'), desc: t('practice.modeUnlimitedDesc') },
              { key: 'timed' as PracticeMode, icon: Timer, title: t('practice.modeTimed'), desc: t('practice.modeTimedDesc') },
            ]).map((m) => (
              <button key={m.key} type="button" role="radio" aria-checked={mode === m.key} onClick={() => setMode(m.key)}
                className={cn('rounded-[1.5rem] border p-4 text-left backdrop-blur transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60',
                  mode === m.key ? 'border-primary/60 bg-gradient-to-r from-primary/[0.16] to-subj-physics/[0.08] shadow-[0_14px_34px_-18px] shadow-primary/70' : 'border-border/80 bg-background/50 hover:border-primary/45')}>
                <span className="flex items-center gap-2 font-display text-base font-semibold"><m.icon className="h-4 w-4 text-primary" />{m.title}</span>
                <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">{m.desc}</span>
              </button>
            ))}
          </div>
          {mode === 'timed' && (
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <span className={labelCls}>{t('practice.timedCount')}</span>
              {[10, 15, 20, 30, 45, 75].map((n) => (
                <button key={n} type="button" aria-pressed={timedCount === n} onClick={() => setTimedCount(n)} className={chipCls(timedCount === n)}>
                  {n} · {t('practice.timedMinutes', { n: Math.round(n * 2.4) })}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <Card className="mt-5 overflow-hidden rounded-[2rem] border-border/70 bg-card text-card-foreground shadow-[var(--shadow-pop)]">
        <CardHeader className="pb-2 pt-6 sm:px-7">
          <CardTitle className="flex items-center gap-2.5 font-display text-lg tracking-tight">
            <span aria-hidden className="flex size-9 items-center justify-center rounded-2xl bg-[image:var(--nx-grad)] text-white shadow-[0_10px_24px_-10px] shadow-primary/70"><Filter className="size-4" /></span>
            {t('practice.sessionSetup')}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-7 pb-7 sm:px-7">
          {/* subjects — multi-select */}
          <div>
            <Label className={labelCls}>{t('practice.pickSubjects')}</Label>
            <div className="mt-3 grid gap-2 sm:grid-cols-3">
              {(taxonomy ?? []).map((s) => {
                const active = subjects.includes(s.key)
                const selCh = chapters.filter((c) => c.startsWith(`${s.key}:`)).length
                const selTop = topics.filter((x) => x.startsWith(`${s.key}:`)).length
                return (
                  <button key={s.key} type="button" aria-pressed={active} onClick={() => toggleSubject(s.key)}
                    className={cn('min-h-14 rounded-[1.25rem] border px-4 py-3 text-left backdrop-blur transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60',
                      active ? 'border-primary/60 bg-gradient-to-r from-primary/[0.14] to-subj-physics/[0.07] shadow-[0_12px_30px_-16px] shadow-primary/70' : 'border-border/80 bg-background/50 opacity-70 hover:opacity-100')}>
                    <span className="flex items-center justify-between gap-2">
                      <span className="font-display text-base font-semibold" style={{ color: SUBJECT_COLORS[s.key] }}>{subjectName(s.name)}</span>
                      <span aria-hidden className={cn('flex size-5 items-center justify-center rounded-md border text-[11px] font-bold', active ? 'border-transparent bg-[image:var(--nx-grad)] text-white' : 'border-border text-transparent')}>✓</span>
                    </span>
                    <span className="mt-0.5 block text-xs tabular-nums text-muted-foreground">
                      {(s.questionCount ?? s.chapters.reduce((a, c) => a + c.questionCount, 0)).toLocaleString('en-IN')} {t('common.questions')}
                      {active && (selCh > 0 || selTop > 0) ? ` · ${selCh} ch · ${selTop} topics` : ''}
                    </span>
                  </button>
                )
              })}
              {!taxonomy && <Skeleton className="h-14 w-full sm:col-span-3" />}
            </div>
          </div>

          {/* chapters & topics — multi-select across subjects */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label className={labelCls}>{t('practice.pickChaptersTopics')}</Label>
              {(chapters.length > 0 || topics.length > 0) && (
                <Button variant="ghost" size="sm" onClick={() => { setChapters([]); setTopics([]) }}>{t('common.clear')}</Button>
              )}
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{t('practice.chaptersTopicsHint')}</p>
            <div className="relative mt-3">
              <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-primary" />
              <Input value={pickerSearch} onChange={(e) => setPickerSearch(e.target.value)}
                placeholder={t('practice.searchChaptersTopics')} aria-label={t('practice.searchChaptersTopics')}
                className="h-11 rounded-full border-border/80 bg-background/60 pl-11" />
            </div>
            <div className="mt-3 space-y-3">
              {(taxonomy ?? []).filter((s) => subjects.includes(s.key)).map((s) => {
                const visible = s.chapters.filter((c) => c.questionCount > 0 && chapterVisible(c))
                const open = expandedSubjects.includes(s.key) || Boolean(pickerQuery)
                const selCh = chapters.filter((c) => c.startsWith(`${s.key}:`)).length
                const selTop = topics.filter((x) => x.startsWith(`${s.key}:`)).length
                return (
                  <div key={s.key} className="overflow-hidden rounded-[1.5rem] border border-border/70 bg-background/40">
                    <div className="flex flex-wrap items-center gap-2 px-4 py-3">
                      <button type="button" aria-expanded={open}
                        onClick={() => setExpandedSubjects((prev) => toggleIn(prev, s.key))}
                        className="flex min-h-11 flex-1 items-center gap-2 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60">
                        <ChevronDown className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} />
                        <span className="font-display text-base font-semibold" style={{ color: SUBJECT_COLORS[s.key] }}>{subjectName(s.name)}</span>
                        <span className="text-xs tabular-nums text-muted-foreground">
                          {s.chapters.length} {t('common.chapters')}{selCh || selTop ? ` · ${selCh} ch · ${selTop} topics ✓` : ''}
                        </span>
                      </button>
                      <Button variant="ghost" size="sm" className="rounded-full text-xs"
                        onClick={() => {
                          const keys = s.chapters.filter((c) => c.questionCount > 0).map((c) => c.key)
                          setChapters((prev) => [...new Set([...prev, ...keys])])
                          setTopics((prev) => prev.filter((x) => !x.startsWith(`${s.key}:`)))
                        }}>
                        {t('practice.selectAllChapters')}
                      </Button>
                    </div>
                    {open && (
                      <div className="max-h-[26rem] space-y-1 overflow-y-auto border-t border-border/60 p-2.5">
                        {visible.length === 0 && <p className="px-2 py-3 text-sm text-muted-foreground">—</p>}
                        {visible.map((c) => {
                          const whole = chapters.includes(c.key)
                          const selTopics = (c.subtopics ?? []).filter((x) => topics.includes(topicId(c.key, x.name)))
                          const cOpen = expandedChapters.includes(c.key) || (Boolean(pickerQuery) && (c.subtopics ?? []).some((x) => x.name.toLowerCase().includes(pickerQuery)))
                          return (
                            <div key={c.key} className={cn('rounded-2xl', (whole || selTopics.length > 0) && 'bg-gradient-to-r from-primary/[0.10] to-subj-physics/[0.05] ring-1 ring-inset ring-primary/30')}>
                              <div className="flex items-center gap-1 px-2 py-1">
                                <label className="flex min-h-11 flex-1 cursor-pointer items-center gap-2.5 rounded-xl px-1.5 py-1.5 text-sm">
                                  <Checkbox checked={whole} onCheckedChange={() => toggleChapter(c.key)} aria-label={`${t('practice.wholeChapter')}: ${c.name}`} />
                                  <span className="leading-tight">
                                    {c.name}
                                    <span className="ml-1.5 rounded-full bg-muted px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground">{c.questionCount}</span>
                                    {selTopics.length > 0 && <span className="ml-1.5 text-[11px] font-semibold text-primary">{selTopics.length} topics ✓</span>}
                                  </span>
                                </label>
                                {(c.subtopics?.length ?? 0) > 0 && (
                                  <button type="button" aria-expanded={cOpen}
                                    onClick={() => setExpandedChapters((prev) => toggleIn(prev, c.key))}
                                    className="flex min-h-11 shrink-0 items-center gap-1 rounded-full px-3 text-xs font-medium text-muted-foreground transition hover:bg-primary/[0.07] hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60">
                                    {t('practice.topicsCount', { n: c.subtopics!.length })}
                                    <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', cOpen && 'rotate-180')} />
                                  </button>
                                )}
                              </div>
                              {cOpen && (c.subtopics?.length ?? 0) > 0 && (
                                <div className="flex flex-wrap gap-1.5 px-3 pb-3 pt-1">
                                  {c.subtopics!.map((x) => {
                                    const active = topics.includes(topicId(c.key, x.name))
                                    return (
                                      <button key={x.name} type="button" aria-pressed={active}
                                        onClick={() => toggleTopic(c.key, x.name)}
                                        className={cn('min-h-10 rounded-full border px-3 py-1.5 text-xs transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60',
                                          active ? 'border-primary/60 bg-primary/[0.16] font-semibold text-primary dark:text-cyan-100' : 'border-border/80 bg-background/60 text-muted-foreground hover:border-primary/45 hover:text-foreground')}>
                                        {active ? '✓ ' : ''}{x.name} <span className="tabular-nums opacity-70">{x.questionCount}</span>
                                      </button>
                                    )
                                  })}
                                </div>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>

          <Separator className="bg-gradient-to-r from-transparent via-border to-transparent" />

          {/* keyword + status */}
          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <Label className={labelCls}>{t('practice.keyword')} <span className="font-normal">{t('common.optional')}</span></Label>
              <Input value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder={t('practice.keywordHint')}
                aria-label={t('practice.keyword')} className="mt-3 h-11 rounded-full border-border/80 bg-background/60 px-4" />
            </div>
            <div>
              <Label className={labelCls}>{t('practice.status')}</Label>
              <div className="mt-3 flex flex-wrap gap-2">
                {([
                  { key: 'all' as StatusFilter, label: t('practice.statusAll') },
                  { key: 'fresh' as StatusFilter, label: t('practice.statusFresh') },
                  { key: 'incorrect' as StatusFilter, label: t('practice.statusIncorrect') },
                  { key: 'correct' as StatusFilter, label: t('practice.statusCorrect') },
                ]).map((o) => (
                  <button key={o.key} type="button" aria-pressed={status === o.key}
                    disabled={!loggedIn && (o.key === 'incorrect' || o.key === 'correct')}
                    title={!loggedIn && (o.key === 'incorrect' || o.key === 'correct') ? t('practice.statusSignIn') : undefined}
                    onClick={() => setStatus(o.key)}
                    className={cn(chipCls(status === o.key), 'disabled:cursor-not-allowed disabled:opacity-45')}>
                    {o.label}
                  </button>
                ))}
              </div>
              {!loggedIn && <p className="mt-2 text-xs text-muted-foreground">{t('practice.statusSignIn')}</p>}
            </div>
          </div>

          {/* years + shift */}
          <div className="grid gap-5 sm:grid-cols-[1fr_auto]">
            <div>
              <Label className={labelCls}>{t('common.years')} <span className="font-normal">{t('common.optional')}</span></Label>
              <div className="mt-3 flex flex-wrap gap-2">
                {YEARS.length === 0 && <span className="text-sm text-muted-foreground">{t('practice.loadingYears')}</span>}
                {YEARS.map((y) => (
                  <button key={y} type="button" aria-pressed={years.includes(y)}
                    onClick={() => setYears((ys) => (ys.includes(y) ? ys.filter((x) => x !== y) : [...ys, y]))}
                    className={cn(chipCls(years.includes(y)), 'tabular-nums')}>
                    {y}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <Label className={labelCls}>{t('practice.shift')}</Label>
              <div className="mt-3 flex flex-wrap gap-2">
                {['Morning', 'Evening'].map((sh) => (
                  <button key={sh} type="button" aria-pressed={shifts.includes(sh)}
                    onClick={() => setShifts((prev) => toggleIn(prev, sh))} className={chipCls(shifts.includes(sh))}>
                    {sh === 'Morning' ? t('practice.morning') : t('practice.evening')}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* difficulty + type */}
          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <Label className={labelCls}>{t('common.difficulty')}</Label>
              <div className="mt-3 flex flex-wrap gap-2">
                {['easy', 'medium', 'hard'].map((d) => (
                  <button key={d} type="button" aria-pressed={difficulties.includes(d)}
                    onClick={() => setDifficulties((ds) => (ds.includes(d) ? ds.filter((x) => x !== d) : [...ds, d]))}
                    className={cn(chipCls(difficulties.includes(d)), 'capitalize')}>
                    {t(d === 'easy' ? 'common.easy' : d === 'medium' ? 'common.medium' : 'common.hard')}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <Label className={labelCls}>{t('common.questionType')}</Label>
              <div className="mt-3 flex flex-wrap gap-2">
                {[{ k: 'mcq_single', l: t('common.singleMcq') }, { k: 'mcq_multi', l: t('common.multiMcq') }, { k: 'numerical', l: t('common.numerical') }].map((opt) => (
                  <button key={opt.k} type="button" aria-pressed={types.includes(opt.k)}
                    onClick={() => setTypes((ts) => (ts.includes(opt.k) ? ts.filter((x) => x !== opt.k) : [...ts, opt.k]))}
                    className={chipCls(types.includes(opt.k))}>
                    {opt.l}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <label className={cn('flex min-h-12 cursor-pointer items-center gap-3 rounded-2xl border px-4 py-3 text-sm transition-colors', includeAttempted ? 'border-amber-500/45 bg-amber-500/[0.09]' : 'border-border/70 bg-background/45 hover:border-amber-500/35')}>
            <Checkbox checked={includeAttempted} onCheckedChange={(v) => setIncludeAttempted(!!v)} />
            <span>{t('practice.revisionMode')} <span className="text-muted-foreground">{t('practice.revisionModeDesc')}</span></span>
          </label>
        </CardContent>
      </Card>

      {/* sticky start bar — selection summary + live pool count */}
      <div className="fixed inset-x-3 bottom-24 z-30 mx-auto max-w-4xl rounded-[1.6rem] border border-border bg-card p-3 shadow-[0_24px_60px_-20px_rgb(0_0_0/0.6)] ring-1 ring-inset ring-foreground/[0.05] sm:inset-x-4 lg:bottom-6">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1 px-1">
            <p className="truncate text-sm font-semibold tabular-nums" aria-live="polite">
              {poolCounting && poolCount === null
                ? t('practice.poolCounting')
                : poolCount === 0
                  ? t('practice.poolNone')
                  : poolCount !== null
                    ? t('practice.poolMatch', { n: poolCount.toLocaleString('en-IN') })
                    : t('practice.selectedSummary', { subjects: subjects.length, chapters: chapters.length, topics: topics.length })}
            </p>
            <p className="truncate text-xs tabular-nums text-muted-foreground">
              {t('practice.selectedSummary', { subjects: subjects.length, chapters: chapters.length, topics: topics.length })}
              {years.length ? ` · ${years.slice().sort().join(', ')}` : ''}
              {mode === 'timed' ? ` · ${timedCount} Q · ${t('practice.timedMinutes', { n: Math.round(timedCount * 2.4) })}` : ''}
            </p>
          </div>
          <Button variant="ghost" size="sm" className="rounded-full" onClick={clearSelection}>
            <X className="mr-1 h-3.5 w-3.5" />{t('practice.clearAll')}
          </Button>
          <Button size="lg" variant="outline" onClick={randomSingle} disabled={loading}
            className="h-12 rounded-full border-amber-500/40 bg-amber-500/[0.07] px-5 text-amber-700 hover:bg-amber-500/[0.14] hover:text-amber-800 dark:text-amber-200 dark:hover:text-amber-100">
            <Dice5 className="mr-2 h-4 w-4" /> {t('practice.surpriseMe')}
          </Button>
          <Button size="lg" onClick={start} disabled={loading || poolCount === 0}
            className="h-12 min-w-[200px] flex-1 rounded-full px-7 text-base sm:flex-none bg-[image:var(--nx-grad)] text-white shadow-[0_12px_30px_-12px] shadow-primary/60 hover:brightness-110">
            {loading ? t('practice.preparing') : mode === 'timed' ? t('practice.startTimed') : t('practice.startPracticing')}
            <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  )
}
