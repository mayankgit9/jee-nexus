'use client'

// JEE NEXUS — random practice engine view (+ 10 questions of the day mode)
import { useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { Dice5, Filter, Layers, RefreshCw, ArrowRight, Trophy, Target, Clock, CalendarCheck, CheckCircle2, XCircle, Home, NotebookPen } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Separator } from '@/components/ui/separator'
import { QuestionCard } from '@/components/QuestionCard'
import type { PublicQuestion, QuestionSolution, SubmittedResult, SubjectKey } from '@/lib/types'
import { api, navigate, useApi } from '@/lib/client'
import { cn } from '@/lib/utils'
import { toast } from '@/hooks/use-toast'
import { useLanguage } from '@/lib/i18n'
import { loadDailyLocal, recordDailyLocal } from '@/lib/dailyLocal'

interface TaxonomySubject {
  key: SubjectKey
  name: string
  chapters: { key: string; name: string; unit: string | null; questionCount: number }[]
}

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
}

export function PracticeView({ taxonomy, loggedIn, onRequireAuth, initialSubject, initialChapters, dailyParam, retryParam }: Props) {
  const { t, subjectName } = useLanguage()
  // Only offer years that actually have imported questions (the PYQ overview
  // is the source of truth; hardcoded chips offered empty years like 2026).
  const pyqYears = useApi<{ years: { year: number }[] }>('/api/pyq')
  const YEARS = useMemo(
    () => (pyqYears.data?.years ?? []).map((y) => y.year).sort((a, b) => b - a),
    [pyqYears.data]
  )
  const [subject, setSubject] = useState<string>(() => {
    // validate against the known subject keys, not taxonomy: on a deep link
    // taxonomy is still loading at mount and the prefill was silently lost
    if (initialSubject && ['all', 'physics', 'chemistry', 'mathematics'].includes(initialSubject)) {
      return initialSubject
    }
    // chapter keys carry the subject prefix ("physics:gravitation") — when the
    // prefill chapters all share one subject, select it so the chapter picker
    // (and the pre-checked boxes) are visible immediately
    if (initialChapters?.length) {
      const prefixes = [...new Set(initialChapters.map((k) => k.split(':')[0]))]
      const key = prefixes.length === 1 ? prefixes[0] : undefined
      if (key && ['physics', 'chemistry', 'mathematics'].includes(key)) return key
    }
    return 'all'
  })
  const [chapters, setChapters] = useState<string[]>(initialChapters ?? [])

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
  const [years, setYears] = useState<number[]>([])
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

  const [session, setSession] = useState<PublicQuestion[] | null>(null)
  const [qIndex, setQIndex] = useState(0)
  const [results, setResults] = useState<{ result: SubmittedResult; time: number }[]>([])
  const [loading, setLoading] = useState(false)
  const [showFilters, setShowFilters] = useState(true)
  // true once a batch came back empty — every question under the filters has been served
  const [exhausted, setExhausted] = useState(false)
  const servedIds = useRef<Set<string>>(new Set())

  const activeSubject = taxonomy?.find((s) => s.key === subject)

  const availableChapters = useMemo(
    () => activeSubject?.chapters.filter((c) => c.questionCount > 0) ?? [],
    [activeSubject]
  )

  /** Build the /api/questions/random body from the current filters. */
  const randomBody = (batch: number): Record<string, unknown> => {
    const body: Record<string, unknown> = {
      subject,
      count: batch,
      excludeQuestionIds: [...servedIds.current].slice(-400),
      includeAttempted,
    }
    if (chapters.length) body.chapterKeys = chapters
    if (years.length) body.years = years
    if (difficulties.length) body.difficulties = difficulties
    if (types.length) body.types = types
    return body
  }

  const start = async () => {
    setLoading(true)
    try {
      const r = await api<{ questions: PublicQuestion[]; message?: string }>('/api/questions/random', randomBody(PRACTICE_BATCH))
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
      setExhausted(false)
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
                  <Button onClick={() => { setSession(null); setShowFilters(true) }}>
                    <Dice5 className="mr-2 h-4 w-4" /> Practice more
                  </Button>
                </>
              ) : (
                <Button onClick={() => { setSession(null); setShowFilters(true) }}>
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
              <Button variant="ghost" size="sm" className="rounded-full" onClick={() => setQIndex(session.length)}>
                End session
              </Button>
            </div>
            <p className="mb-5 px-2 text-xs text-muted-foreground">
              {t('practice.unlimitedNote')}
            </p>
          </>
        )}

        <QuestionCard
          key={q.id}
          question={q}
          index={qIndex}
          total={isDaily ? session.length : undefined}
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

  // ---------- filter / setup screen ----------
  return (
    <div className="mx-auto max-w-3xl">
      <div className="relative overflow-hidden rounded-[2rem] border border-border/70 bg-gradient-to-br from-primary/[0.12] via-card to-subj-physics/[0.08] p-6 shadow-[var(--shadow-pop)] backdrop-blur-xl sm:p-8">
        <div aria-hidden className="pointer-events-none absolute -right-16 -top-20 size-56 rounded-full bg-subj-physics/15 blur-3xl" />
        <div aria-hidden className="pointer-events-none absolute -bottom-24 left-1/3 size-48 rounded-full bg-amber-400/10 blur-3xl" />
        <div className="relative">
          <span className="inline-flex items-center gap-2 rounded-full border border-primary/25 bg-background/50 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-primary backdrop-blur">
            <Dice5 className="size-3.5" /> {t('practice.unlimited')}
          </span>
          <h1 className="mt-4 font-display text-4xl font-bold tracking-tight sm:text-5xl">
            {t('practice.random')} <span className="text-gradient-nexus">{t('practice.practiceWord')}</span>
          </h1>
          <p className="mt-3 max-w-xl text-sm leading-relaxed text-muted-foreground sm:text-[15px]">
            {t('practice.configure')}
          </p>
        </div>
      </div>

      <Card className="mt-5 overflow-hidden rounded-[2rem] border-border/70 bg-card text-card-foreground shadow-[var(--shadow-pop)]">
        <CardHeader className="pb-2 pt-6 sm:px-7">
          <CardTitle className="flex items-center gap-2.5 font-display text-lg tracking-tight"><span aria-hidden className="flex size-9 items-center justify-center rounded-2xl bg-[image:var(--nx-grad)] text-white shadow-[0_10px_24px_-10px] shadow-primary/70"><Filter className="size-4" /></span> {t('practice.sessionSetup')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-7 pb-7 sm:px-7">
          <div>
            <Label className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{t('common.subject')}</Label>
            <div className="mt-3 flex flex-wrap gap-2">
              {[{ key: 'all', name: t('common.allSubjects') }, ...(taxonomy ?? [])].map((s) => (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => { setSubject(s.key); setChapters([]) }}
                  className={`min-h-11 rounded-full border px-4 py-2 text-sm backdrop-blur transition-all duration-200 motion-safe:hover:-translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 ${subject === s.key ? 'border-primary/60 bg-gradient-to-r from-primary/20 to-subj-physics/15 font-semibold text-primary shadow-[0_10px_26px_-14px] shadow-primary/70 dark:text-cyan-100' : 'border-border/80 bg-background/50 text-muted-foreground hover:border-primary/45 hover:text-foreground'}`}
                >
                  {subjectName(s.name)}
                </button>
              ))}
            </div>
          </div>

          {subject !== 'all' && availableChapters.length > 0 && (
            <div>
              <div className="flex items-center justify-between">
                <Label className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{t('common.chapters')} <span className="font-normal text-muted-foreground">{t('practice.chaptersOptional')}</span></Label>
                {chapters.length > 0 && (
                  <Button variant="ghost" size="sm" onClick={() => setChapters([])}>{t('common.clear')}</Button>
                )}
              </div>
              <div className="mt-3 max-h-56 overflow-y-auto rounded-[1.5rem] border border-border/70 bg-background/45 p-2.5 backdrop-blur">
                <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                  {availableChapters.map((c) => (
                    <label key={c.key} className={cn('flex min-h-11 cursor-pointer items-start gap-2.5 rounded-2xl px-3 py-2.5 text-sm transition-colors hover:bg-primary/[0.06]', chapters.includes(c.key) && 'bg-gradient-to-r from-primary/[0.13] to-subj-physics/[0.07] ring-1 ring-inset ring-primary/35')}>
                      <Checkbox
                        checked={chapters.includes(c.key)}
                        onCheckedChange={(v) =>
                          setChapters((cs) => (v ? [...cs, c.key] : cs.filter((k) => k !== c.key)))
                        }
                        className="mt-0.5"
                      />
                      <span className="leading-tight">
                        {c.name}
                        <span className="ml-1.5 rounded-full bg-muted px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground">{c.questionCount}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            </div>
          )}

          <Separator className="bg-gradient-to-r from-transparent via-border to-transparent" />

          <div>
            <Label className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{t('common.years')} <span className="font-normal text-muted-foreground">{t('common.optional')}</span></Label>
            <div className="mt-3 flex flex-wrap gap-2">
              {YEARS.length === 0 && <span className="text-sm text-muted-foreground">{t('practice.loadingYears')}</span>}
              {YEARS.map((y) => (
                <button
                  key={y}
                  type="button"
                  onClick={() => setYears((ys) => (ys.includes(y) ? ys.filter((x) => x !== y) : [...ys, y]))}
                  className={`min-h-11 rounded-full border px-4 py-2 text-sm backdrop-blur transition-all duration-200 motion-safe:hover:-translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 tabular-nums ${years.includes(y) ? 'border-primary/60 bg-gradient-to-r from-primary/20 to-subj-physics/15 font-semibold text-primary shadow-[0_10px_26px_-14px] shadow-primary/70 dark:text-cyan-100' : 'border-border/80 bg-background/50 text-muted-foreground hover:border-primary/45 hover:text-foreground'}`}
                >
                  {y}
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <Label className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{t('common.difficulty')}</Label>
              <div className="mt-3 flex flex-wrap gap-2">
                {['easy', 'medium', 'hard'].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDifficulties((ds) => (ds.includes(d) ? ds.filter((x) => x !== d) : [...ds, d]))}
                    className={`min-h-11 rounded-full border px-4 py-2 text-sm backdrop-blur transition-all duration-200 motion-safe:hover:-translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 capitalize ${difficulties.includes(d) ? 'border-primary/60 bg-gradient-to-r from-primary/20 to-subj-physics/15 font-semibold text-primary shadow-[0_10px_26px_-14px] shadow-primary/70 dark:text-cyan-100' : 'border-border/80 bg-background/50 text-muted-foreground hover:border-primary/45 hover:text-foreground'}`}
                  >
                    {t(d === 'easy' ? 'common.easy' : d === 'medium' ? 'common.medium' : 'common.hard')}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <Label className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{t('common.questionType')}</Label>
              <div className="mt-3 flex flex-wrap gap-2">
                {[{ k: 'mcq_single', l: t('common.singleMcq') }, { k: 'mcq_multi', l: t('common.multiMcq') }, { k: 'numerical', l: t('common.numerical') }].map((opt) => (
                  <button
                    key={opt.k}
                    type="button"
                    onClick={() => setTypes((ts) => (ts.includes(opt.k) ? ts.filter((x) => x !== opt.k) : [...ts, opt.k]))}
                    className={`min-h-11 rounded-full border px-4 py-2 text-sm backdrop-blur transition-all duration-200 motion-safe:hover:-translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 ${types.includes(opt.k) ? 'border-primary/60 bg-gradient-to-r from-primary/20 to-subj-physics/15 font-semibold text-primary shadow-[0_10px_26px_-14px] shadow-primary/70 dark:text-cyan-100' : 'border-border/80 bg-background/50 text-muted-foreground hover:border-primary/45 hover:text-foreground'}`}
                  >
                    {opt.l}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <Separator className="bg-gradient-to-r from-transparent via-border to-transparent" />

          <div>
            <Label className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{t('practice.sessionLength')}</Label>
            <p className="mt-3 rounded-2xl border border-primary/20 bg-gradient-to-r from-primary/[0.08] to-subj-physics/[0.05] px-4 py-3 text-sm leading-relaxed text-muted-foreground">
              {t('practice.unlimitedDesc')}
            </p>
          </div>

          <label className={cn('flex min-h-12 cursor-pointer items-center gap-3 rounded-2xl border px-4 py-3 text-sm transition-colors', includeAttempted ? 'border-amber-500/45 bg-amber-500/[0.09]' : 'border-border/70 bg-background/45 hover:border-amber-500/35')}>
            <Checkbox checked={includeAttempted} onCheckedChange={(v) => setIncludeAttempted(!!v)} />
            <span>
              {t('practice.revisionMode')} <span className="text-muted-foreground">{t('practice.revisionModeDesc')}</span>
            </span>
          </label>

          <div className="flex flex-wrap gap-3 pt-1">
            <Button size="lg" onClick={start} disabled={loading} className="h-13 min-w-[220px] flex-1 rounded-full px-8 text-base sm:flex-none bg-[image:var(--nx-grad)] text-white shadow-[0_12px_30px_-12px] shadow-primary/60 hover:brightness-110">
              {loading ? t('practice.preparing') : t('practice.startPracticing')}
              <ArrowRight className="ml-2 h-4 w-4" />
            </Button>
            <Button size="lg" variant="outline" onClick={randomSingle} disabled={loading} className="h-13 flex-1 rounded-full border-amber-500/40 bg-amber-500/[0.07] px-7 text-amber-700 backdrop-blur hover:bg-amber-500/[0.14] hover:text-amber-800 sm:flex-none dark:text-amber-200 dark:hover:text-amber-100">
              <Dice5 className="mr-2 h-4 w-4" /> {t('practice.surpriseMe')}
            </Button>
          </div>
        </CardContent>
      </Card>

      {!taxonomy && (
        <div className="mt-4 space-y-2">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-3/4" />
        </div>
      )}
    </div>
  )
}
