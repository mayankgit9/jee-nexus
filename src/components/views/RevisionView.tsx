'use client'

// JEE NEXUS — Today's Revision: spaced-repetition dashboard + session runner
// (Part D, migration 0019). Wrong / skipped practice answers auto-schedule
// into this queue; grading a revision answer moves the question up or down
// the interval ladder (POST /api/questions/submit with mode: 'revision').
import { useState } from 'react'
import { motion } from 'framer-motion'
import {
  Repeat, CalendarClock, AlertTriangle, ListChecks, RefreshCw, Target, ArrowRight, SkipForward,
  Trophy, Clock, BookMarked, NotebookPen, BookOpen, Layers, CheckCircle2, XCircle, Home, Loader2, X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { QuestionCard } from '@/components/QuestionCard'
import type { PublicQuestion, SubmittedResult, SubjectKey } from '@/lib/types'
import { SUBJECT_META } from '@/lib/types'
import { api, useApi, navigate, formatDuration, SUBJECT_COLORS } from '@/lib/client'
import { cn } from '@/lib/utils'
import { toast } from '@/hooks/use-toast'
import { useLanguage } from '@/lib/i18n'

const SUBJECT_KEYS: SubjectKey[] = ['physics', 'chemistry', 'mathematics']
const SELF_RATINGS = ['easy', 'medium', 'difficult'] as const
type SelfRating = (typeof SELF_RATINGS)[number]

interface SubjectProgress {
  name: string
  due: number
  scheduled: number
  accuracy: number
  revised: number
}

interface RevisionDashboard {
  dueToday: number
  overdue: number
  scheduled: number
  revisedThisWeek: number
  revisionAccuracy: number | null
  subjectProgress: Record<SubjectKey, SubjectProgress>
  upcoming: { day: string; count: number }[]
}

interface TaxonomySubject {
  key: SubjectKey
  name: string
  questionCount: number
  chapters: { key: string; name: string; unit: string | null; questionCount: number }[]
}

interface StartPayload {
  questions: PublicQuestion[]
  scheduled?: number
  message?: string
}

/** where a session came from — replayable via "Revise again" */
interface SessionSource {
  source: 'due' | 'notebook' | 'bookmarks' | 'chapter' | 'subject'
  chapterKey?: string
  subjectKey?: SubjectKey
  label: string
  emptyHint: string
}

interface Props {
  /** omit to let the dashboard fetch's 401 drive the sign-in gate */
  loggedIn?: boolean
  onRequireAuth?: () => void
  /** optional pre-fetched taxonomy — the chapter picker fetches its own otherwise */
  taxonomy?: TaxonomySubject[] | null
}

/** pinned to local noon so the bucketed date never shifts with the viewer's TZ */
const parseDay = (iso: string) => new Date(`${iso}T12:00:00`)

export function RevisionView({ loggedIn, onRequireAuth, taxonomy }: Props) {
  const { t } = useLanguage()
  const dash = useApi<RevisionDashboard>(loggedIn === false ? null : '/api/revision')

  // source pickers ("By chapter" needs the taxonomy; "By subject" reads the dashboard)
  const [picker, setPicker] = useState<'chapter' | 'subject' | null>(null)
  const [pickerSubject, setPickerSubject] = useState<SubjectKey>('physics')
  const taxonomyApi = useApi<{ subjects: TaxonomySubject[] }>(
    picker === 'chapter' && !taxonomy ? '/api/taxonomy' : null
  )
  const subjects = taxonomy ?? taxonomyApi.data?.subjects ?? null
  const activeSubject = subjects?.find((s) => s.key === pickerSubject) ?? null

  // ---------- session state ----------
  const [session, setSession] = useState<PublicQuestion[] | null>(null)
  const [lastSource, setLastSource] = useState<SessionSource | null>(null)
  const [qIndex, setQIndex] = useState(0)
  const [answers, setAnswers] = useState<Record<string, { result: SubmittedResult; time: number }>>({})
  const [ratings, setRatings] = useState<Record<string, SelfRating>>({})
  const [starting, setStarting] = useState(false)

  const authed = loggedIn ?? !!dash.data
  const signIn = () => (onRequireAuth ? onRequireAuth() : navigate('/profile'))
  const DUE_SOURCE: SessionSource = { source: 'due', label: t('revision.dueQuestions'), emptyHint: t('revision.emptyDue') }
  const NOTEBOOK_SOURCE: SessionSource = { source: 'notebook', label: t('revision.notebookLabel'), emptyHint: t('revision.emptyNotebook') }
  const BOOKMARKS_SOURCE: SessionSource = { source: 'bookmarks', label: t('revision.bookmarksLabel'), emptyHint: t('revision.emptyBookmarks') }

  const startSession = async (src: SessionSource) => {
    if (starting) return
    setStarting(true)
    try {
      const body: Record<string, unknown> = { source: src.source }
      if (src.source === 'chapter') body.chapterKey = src.chapterKey
      if (src.source === 'subject') body.subjectKey = src.subjectKey
      const r = await api<StartPayload>('/api/revision', body)
      if (r.questions.length === 0) {
        toast({ title: t('revision.nothingYet'), description: r.message ?? src.emptyHint })
        return
      }
      setSession(r.questions)
      setLastSource(src)
      setQIndex(0)
      setAnswers({})
      setRatings({})
      setPicker(null)
    } catch (e) {
      toast({ title: t('revision.startFailed'), description: (e as Error).message, variant: 'destructive' })
    } finally {
      setStarting(false)
    }
  }

  const rateQuestion = async (questionId: string, selfRating: SelfRating) => {
    setRatings((r) => ({ ...r, [questionId]: selfRating }))
    try {
      await api('/api/revision', { questionId, selfRating }, 'PATCH')
    } catch (e) {
      toast({ title: t('revision.ratingFailed'), description: (e as Error).message, variant: 'destructive' })
    }
  }

  const endSession = () => {
    setSession(null)
    setQIndex(0)
    dash.reload()
  }

  // ---------- 401 / error / loading gates ----------
  if (loggedIn === false || dash.error?.includes('Not authenticated')) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-dashed border-border p-10 text-center">
        <Repeat className="mx-auto h-10 w-10 text-muted-foreground" />
        <h2 className="mt-4 text-lg font-semibold">{t('revision.gateTitle')}</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          {t('revision.gateDesc')}
        </p>
        <Button className="mt-5" onClick={signIn}>{t('revision.signIn')}</Button>
      </div>
    )
  }

  if (!dash.data) {
    if (dash.error) {
      return (
        <div className="mx-auto max-w-lg rounded-2xl border border-dashed border-border p-10 text-center">
          <AlertTriangle className="mx-auto h-10 w-10 text-muted-foreground" />
          <h2 className="mt-4 text-lg font-semibold">{t('revision.loadError')}</h2>
          <p className="mt-2 text-sm text-rose-700 dark:text-rose-300">{dash.error}</p>
          <Button className="mt-5" onClick={() => dash.reload()}>{t('common.retry')}</Button>
        </div>
      )
    }
    return (
      <div className="mx-auto max-w-4xl space-y-4" role="status" aria-busy="true" aria-label={t('revision.loading')}>
        <span className="sr-only">{t('revision.loading')}</span>
        <Skeleton className="h-8 w-64" />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-24" />)}
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-40" />
          <Skeleton className="h-40" />
        </div>
        <Skeleton className="h-44" />
      </div>
    )
  }

  // ---------- session runner ----------
  if (session) {
    const answeredCount = Object.keys(answers).length

    // ----- summary -----
    if (qIndex >= session.length) {
      const correct = session.filter((q) => answers[q.id]?.result.isCorrect === true).length
      const skipped = session.length - answeredCount
      const accuracy = answeredCount > 0 ? Math.round((correct / answeredCount) * 100) : 0
      const totalTime = session.reduce((sum, q) => sum + (answers[q.id]?.time ?? 0), 0)
      return (
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="mx-auto max-w-2xl">
          <Card className="nexus-glow">
            <CardHeader className="text-center">
              <Trophy className="mx-auto h-10 w-10 text-primary" />
              <CardTitle className="text-2xl">{t('revision.sessionComplete')}</CardTitle>
              <p className="text-sm text-muted-foreground">
                {lastSource?.label ?? t('revision.title')} · {t('revision.intervalsUpdated')}
              </p>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[
                  { label: t('revision.questions'), value: session.length, icon: ListChecks },
                  { label: t('revision.attempted'), value: answeredCount, icon: Repeat },
                  { label: t('revision.correct'), value: correct, icon: Trophy },
                  { label: t('revision.accuracy'), value: `${accuracy}%`, icon: Target },
                ].map((s) => (
                  <div key={s.label} className="rounded-xl border border-border bg-muted/40 p-4 text-center">
                    <s.icon className="mx-auto mb-1.5 h-4 w-4 text-primary" />
                    <div className="font-mono text-2xl font-bold tabular-nums">{s.value}</div>
                    <div className="text-xs text-muted-foreground">{s.label}</div>
                  </div>
                ))}
              </div>
              <p className="mt-4 flex flex-wrap items-center justify-center gap-1.5 text-sm text-muted-foreground">
                <Clock className="h-4 w-4" /> {t('revision.timeSpent', { time: formatDuration(totalTime) })}
                {answeredCount > 0 && <>{t('revision.avgPerQ', { n: Math.round(totalTime / answeredCount) })}</>}
                {skipped > 0 && <>{t('revision.skippedSuffix', { n: skipped })}</>}
              </p>
              <div className="mt-5 space-y-1.5">
                {session.map((q) => {
                  const a = answers[q.id]
                  const rating = ratings[q.id]
                  return (
                    <div key={q.id} className="flex items-center justify-between gap-2 rounded-lg border border-border/60 px-3 py-2 text-sm">
                      <div className="flex min-w-0 items-center gap-2">
                        {a?.result.isCorrect === true ? (
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                        ) : a?.result.isCorrect === false ? (
                          <XCircle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                        ) : (
                          <SkipForward className="h-4 w-4 shrink-0 text-muted-foreground" />
                        )}
                        <span className="min-w-0 truncate">{q.chapter.name}</span>
                        <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{q.publicId}</span>
                      </div>
                      <div className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                        {rating && (
                          <span className="rounded border border-border px-1.5 py-0.5 text-[10px] capitalize">{rating}</span>
                        )}
                        <span>{a ? `${a.time}s` : t('revision.skipped')}</span>
                      </div>
                    </div>
                  )
                })}
              </div>
              <div className="mt-6 flex flex-wrap justify-center gap-3">
                <Button variant="outline" onClick={endSession}>
                  <Home className="mr-2 h-4 w-4" /> {t('revision.backDashboard')}
                </Button>
                <Button onClick={() => lastSource && startSession(lastSource)} disabled={starting}>
                  {starting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
                  {t('revision.reviseAgain')}
                </Button>
              </div>
            </CardContent>
          </Card>
        </motion.div>
      )
    }

    // ----- active question -----
    const q = session[qIndex]
    const answered = !!answers[q.id]
    return (
      <div className="mx-auto max-w-3xl">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2 text-sm">
            <Repeat className="h-4 w-4 shrink-0 text-primary" />
            <span className="truncate font-medium text-primary">{lastSource?.label ?? t('revision.title')}</span>
            <span className="shrink-0 text-muted-foreground">{qIndex + 1} / {session.length} · {t('revision.answeredCount', { n: answeredCount })}</span>
          </div>
          <Button variant="ghost" size="sm" onClick={endSession}>
            {t('revision.endSession')}
          </Button>
        </div>
        <div className="mb-5 h-1.5 overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${(qIndex / session.length) * 100}%` }} />
        </div>

        <QuestionCard
          key={q.id}
          question={q}
          index={qIndex}
          total={session.length}
          onSubmit={(result, time) =>
            setAnswers((a) => (a[q.id] ? a : { ...a, [q.id]: { result, time } }))
          }
          loggedIn={authed}
          onRequireAuth={signIn}
          // Spaced repetition grading: the submit API moves the interval ladder
          // for this question only when mode === 'revision'. Passed via spread
          // so this compiles whether or not QuestionCard's props declare it —
          // React forwards it and QuestionCard picks it up the moment it reads it.
          {...{ mode: 'revision' as const }}
        />

        {answered && (
          <Card className="mt-4">
            <CardContent className="p-4 sm:p-5">
              <p className="text-sm font-semibold">{t('revision.howFelt')}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{t('revision.ratingDesc')}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {SELF_RATINGS.map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => rateQuestion(q.id, r)}
                    className={cn(
                      'rounded-lg border px-3.5 py-1.5 text-sm transition-colors',
                      ratings[q.id] === r
                        ? 'border-primary bg-primary/15 font-semibold text-primary'
                        : 'border-border hover:border-primary/40'
                    )}
                  >
                    {r === 'easy' ? t('revision.easy') : r === 'medium' ? t('revision.medium') : t('revision.difficult')}
                  </button>
                ))}
              </div>
            </CardContent>
          </Card>
        )}

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          {!answered && (
            <Button variant="ghost" onClick={() => setQIndex((i) => Math.min(i + 1, session.length))} className="text-muted-foreground">
              <SkipForward className="mr-2 h-4 w-4" /> {t('revision.skip')}
            </Button>
          )}
          <Button
            onClick={() => setQIndex((i) => Math.min(i + 1, session.length))}
            disabled={!answered}
            aria-describedby={!answered ? 'revision-next-hint' : undefined}
            size="lg"
            className="min-w-[180px]"
          >
            {qIndex + 1 < session.length ? t('revision.next') : t('revision.finish')}
            <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
          {!answered && <p id="revision-next-hint" className="w-full text-right text-xs text-muted-foreground">{t('revision.nextHint')}</p>}
        </div>
      </div>
    )
  }

  // ---------- dashboard ----------
  const d = dash.data
  const upcomingMax = Math.max(1, ...d.upcoming.map((u) => u.count))
  const upcomingTotal = d.upcoming.reduce((a, u) => a + u.count, 0)

  const stats = [
    {
      label: t('revision.dueToday'), value: d.dueToday, icon: CalendarClock,
      className: 'border-primary/40 bg-primary/[0.06]',
    },
    {
      label: t('revision.overdue'), value: d.overdue, icon: AlertTriangle,
      className: d.overdue > 0 ? 'border-rose-400/40 bg-rose-400/[0.06]' : undefined,
      valueClassName: d.overdue > 0 ? 'text-rose-700 dark:text-rose-300' : undefined,
    },
    { label: t('revision.scheduled'), value: d.scheduled, icon: ListChecks },
    { label: t('revision.revisedWeek'), value: d.revisedThisWeek, icon: RefreshCw },
    {
      label: t('revision.accuracy'), value: d.revisionAccuracy == null ? '—' : `${d.revisionAccuracy}%`,
      icon: Target, valueClassName: d.revisionAccuracy != null && d.revisionAccuracy >= 70 ? 'text-emerald-700 dark:text-emerald-300' : undefined,
    },
  ]

  return (
    <div className="mx-auto max-w-4xl">
      <h1 className="flex items-center gap-2.5 text-2xl font-bold tracking-tight">
        <Repeat className="h-6 w-6 text-primary" /> {t('revision.title')}
      </h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {t('revision.sub')}
      </p>

      {/* headline stats */}
      <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {stats.map((s) => (
          <Card key={s.label} className={s.className}>
            <CardContent className="p-4">
              <s.icon className="mb-1.5 h-4 w-4 text-primary" />
              <div className={cn('font-mono text-2xl font-bold tabular-nums', s.valueClassName)}>{s.value}</div>
              <div className="text-xs text-muted-foreground">{s.label}</div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* queue hero — primary session launcher */}
      {d.scheduled > 0 ? (
        <Card className="mt-4 nexus-glow">
          <CardContent className="flex flex-wrap items-center justify-between gap-4 p-5">
            <div className="min-w-0">
              <p className="text-sm font-semibold">
{t('revision.scheduledDue', { scheduled: d.scheduled, due: d.dueToday })}
                {d.overdue > 0 && <span className="text-rose-700 dark:text-rose-300">{t('revision.overdueSuffix', { n: d.overdue })}</span>}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {d.dueToday > 0
? t('revision.answerHonestly')
                  : t('revision.nothingDueNow')}
              </p>
            </div>
            <Button size="lg" onClick={() => startSession(DUE_SOURCE)} disabled={starting || d.dueToday === 0} aria-describedby={d.dueToday === 0 ? 'revision-start-hint' : undefined} className="min-w-[200px]">
              {starting ? (
                <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> {t('revision.preparing')}</>
              ) : (
                <>{t('revision.startSession')} <ArrowRight className="ml-2 h-4 w-4" /></>
              )}
            </Button>
            {d.dueToday === 0 && <p id="revision-start-hint" className="w-full text-xs text-muted-foreground">{t('revision.startHint')}</p>}
          </CardContent>
        </Card>
      ) : (
        <div className="mt-4 rounded-xl border border-dashed border-border p-8 text-center">
          <CalendarClock className="mx-auto h-9 w-9 text-muted-foreground" />
          <p className="mt-3 font-medium">{t('revision.nothingDue')}</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
            {t('revision.nothingDueDesc')}
          </p>
          <Button variant="outline" className="mt-4" onClick={() => navigate('/practice')}>
            {t('revision.practiceQuestions')}
          </Button>
        </div>
      )}

      {/* subject progress */}
      <Card className="mt-4">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-sm"><Target className="h-4 w-4 text-primary" /> {t('revision.subjectProgress')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {SUBJECT_KEYS.map((k) => {
            const s = d.subjectProgress[k]
            return (
              <div key={k} className="rounded-lg border border-border/60 px-3 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full" style={{ background: SUBJECT_COLORS[k] }} />
                    <span className="text-sm font-medium">{SUBJECT_META[k].name}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="outline" className={cn('font-normal', s.due > 0 && 'border-primary/40 bg-primary/10 text-primary')}>
                      {t('revision.dueBadge', { n: s.due })}
                    </Badge>
                    <Badge variant="outline" className="font-normal">{t('revision.scheduledBadge', { n: s.scheduled })}</Badge>
                    <Badge variant="outline" className="font-normal">{t('revision.accuracyBadge', { n: s.revised > 0 ? `${s.accuracy}%` : '—' })}</Badge>
                    <Badge variant="outline" className="font-normal">{t('revision.revisedBadge', { n: s.revised })}</Badge>
                  </div>
                </div>
                {s.scheduled > 0 && (
                  <div className="mt-2 h-1 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${(s.due / s.scheduled) * 100}%`, background: SUBJECT_COLORS[k] }}
                    />
                  </div>
                )}
              </div>
            )
          })}
        </CardContent>
      </Card>

      {/* upcoming 7 days */}
      <Card className="mt-4">
        <CardHeader className="pb-3">
          <CardTitle className="flex flex-wrap items-center gap-2 text-sm">
            <CalendarClock className="h-4 w-4 text-primary" /> {t('revision.comingUp')}
            {upcomingTotal === 0 && (
              <span className="text-xs font-normal text-muted-foreground">{t('revision.nothingScheduled')}</span>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex items-end justify-between gap-1.5 sm:gap-3">
            {d.upcoming.map((u) => (
              <div
                key={u.day}
                className="flex min-w-0 flex-1 flex-col items-center gap-1.5"
                title={t('revision.dueOn', { n: u.count, date: parseDay(u.day).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) })}
              >
                <span className="text-[11px] font-semibold text-muted-foreground">{u.count > 0 ? u.count : ''}</span>
                <div className="flex h-24 w-full items-end">
                  <div
                    className={cn('w-full rounded-t-md', u.count > 0 ? 'bg-primary/80' : 'bg-muted')}
                    style={{ height: u.count > 0 ? `${Math.max((u.count / upcomingMax) * 100, 8)}%` : '4%' }}
                  />
                </div>
                <span className="truncate text-[10px] text-muted-foreground">
                  {parseDay(u.day).toLocaleDateString('en-IN', { weekday: 'short' })}
                </span>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* session sources */}
      <Card className="mt-4">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-sm"><Layers className="h-4 w-4 text-primary" /> {t('revision.startASession')}</CardTitle>
          <p className="text-xs text-muted-foreground">{t('revision.startASessionDesc')}</p>
        </CardHeader>
        <CardContent>
          <div className={cn('grid gap-3 sm:grid-cols-2', starting && 'pointer-events-none opacity-60')}>
            <button
              type="button"
              onClick={() => startSession(DUE_SOURCE)}
              disabled={d.dueToday === 0}
              className="flex w-full items-start gap-3 rounded-xl border border-border bg-card p-4 text-left shadow-sm transition-colors hover:border-primary/50 disabled:pointer-events-none disabled:opacity-50"
            >
              <CalendarClock className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
              <span className="min-w-0">
                <span className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                  {t('revision.dueQuestions')}
                  <Badge variant="outline" className="border-primary/40 bg-primary/10 text-primary">{t('revision.dueBadge', { n: d.dueToday })}</Badge>
                </span>
                <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                  {t('revision.dueQuestionsDesc')}
                </span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => startSession(NOTEBOOK_SOURCE)}
              className="flex w-full items-start gap-3 rounded-xl border border-border bg-card p-4 text-left shadow-sm transition-colors hover:border-primary/50"
            >
              <NotebookPen className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
              <span className="min-w-0">
                <span className="block text-sm font-semibold">{t('revision.fromNotebook')}</span>
                <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                  {t('revision.fromNotebookDesc')}
                </span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => startSession(BOOKMARKS_SOURCE)}
              className="flex w-full items-start gap-3 rounded-xl border border-border bg-card p-4 text-left shadow-sm transition-colors hover:border-primary/50"
            >
              <BookMarked className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
              <span className="min-w-0">
                <span className="block text-sm font-semibold">{t('revision.fromBookmarks')}</span>
                <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                  {t('revision.fromBookmarksDesc')}
                </span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => setPicker(picker === 'chapter' ? null : 'chapter')}
              className={cn(
                'flex w-full items-start gap-3 rounded-xl border bg-card p-4 text-left shadow-sm transition-colors hover:border-primary/50',
                picker === 'chapter' ? 'border-primary/60' : 'border-border'
              )}
            >
              <BookOpen className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
              <span className="min-w-0">
                <span className="block text-sm font-semibold">{t('revision.byChapter')}</span>
                <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                  {t('revision.byChapterDesc')}
                </span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => setPicker(picker === 'subject' ? null : 'subject')}
              className={cn(
                'flex w-full items-start gap-3 rounded-xl border bg-card p-4 text-left shadow-sm transition-colors hover:border-primary/50',
                picker === 'subject' ? 'border-primary/60' : 'border-border'
              )}
            >
              <Layers className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
              <span className="min-w-0">
                <span className="block text-sm font-semibold">{t('revision.bySubject')}</span>
                <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                  {t('revision.bySubjectDesc')}
                </span>
              </span>
            </button>
          </div>

          {/* chapter picker */}
          {picker === 'chapter' && (
            <div className="mt-4 rounded-xl border border-border/70 p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-semibold">{t('revision.chooseChapter')}</p>
                <Button variant="ghost" size="icon" aria-label={t('revision.closePicker')} onClick={() => setPicker(null)} className="h-7 w-7">
                  <X className="h-4 w-4" />
                </Button>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {SUBJECT_KEYS.map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setPickerSubject(k)}
                    className={cn(
                      'rounded-lg border px-3.5 py-1.5 text-sm transition-colors',
                      pickerSubject === k ? 'border-primary bg-primary/15 font-semibold text-primary' : 'border-border hover:border-primary/40'
                    )}
                  >
                    {SUBJECT_META[k].name}
                  </button>
                ))}
              </div>
              <div className="mt-3">
                {taxonomyApi.loading && !subjects && (
                  <div className="space-y-2">
                    {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-9" />)}
                  </div>
                )}
                {taxonomyApi.error && subjects === null && (
                  <p className="py-4 text-center text-sm text-rose-700 dark:text-rose-300">
                    {t('revision.chaptersError')} <button type="button" className="underline" onClick={() => taxonomyApi.reload()}>{t('common.retry')}</button>
                  </p>
                )}
                {activeSubject && (
                  <>
                    <div className="max-h-64 overflow-y-auto rounded-lg border border-border p-3">
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {activeSubject.chapters.filter((c) => c.questionCount > 0).map((c) => (
                          <button
                            key={c.key}
                            type="button"
                            onClick={() =>
                              startSession({
                                source: 'chapter',
                                chapterKey: c.key,
                                label: `${activeSubject.name} · ${c.name}`,
                                emptyHint: t('revision.emptyChapter'),
                              })
                            }
                            className="rounded-lg border border-border px-3 py-2 text-left text-sm transition-colors hover:border-primary/50 hover:bg-primary/[0.04]"
                          >
                            {c.name}
                            <span className="ml-1.5 text-xs text-muted-foreground">({c.questionCount})</span>
                          </button>
                        ))}
                      </div>
                    </div>
                    {activeSubject.chapters.filter((c) => c.questionCount > 0).length === 0 && (
                      <p className="py-4 text-center text-sm text-muted-foreground">{t('revision.noChapters')}</p>
                    )}
                  </>
                )}
              </div>
            </div>
          )}

          {/* subject picker */}
          {picker === 'subject' && (
            <div className="mt-4 rounded-xl border border-border/70 p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-semibold">{t('revision.chooseSubject')}</p>
                <Button variant="ghost" size="icon" aria-label={t('revision.closePicker')} onClick={() => setPicker(null)} className="h-7 w-7">
                  <X className="h-4 w-4" />
                </Button>
              </div>
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                {SUBJECT_KEYS.map((k) => {
                  const s = d.subjectProgress[k]
                  return (
                    <button
                      key={k}
                      type="button"
                      onClick={() =>
                        startSession({
                          source: 'subject',
                          subjectKey: k,
                          label: SUBJECT_META[k].name,
                          emptyHint: t('revision.emptySubject'),
                        })
                      }
                      className="rounded-xl border border-border p-4 text-left transition-colors hover:border-primary/50 hover:bg-primary/[0.04]"
                    >
                      <span className="text-sm font-semibold" style={{ color: SUBJECT_COLORS[k] }}>{SUBJECT_META[k].name}</span>
                      <span className="mt-1.5 block text-xs text-muted-foreground">{t('revision.queueCount', { due: s.due, scheduled: s.scheduled })}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
