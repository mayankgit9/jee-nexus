'use client'

// JEE NEXUS — mock test hub: exam list, custom test builder (Part F), attempt history
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { ClipboardList, AlertTriangle, Plus, Minus, History, RotateCcw, Save, Trash2, Upload, Library, Loader2, Target, Pause, Play, Bell, CalendarPlus, Zap, Sparkles, Timer, ArrowLeft, ArrowRight, Check, Clock, Layers, FileText } from 'lucide-react'
import { MathText } from '@/components/MathText'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Checkbox } from '@/components/ui/checkbox'
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ExamRunner, type StartResponse } from '@/components/exam/ExamRunner'
import { ResultScreen, type ResultView } from '@/components/exam/ResultScreen'
import { api, useApi, formatDuration } from '@/lib/client'
import type { SubjectKey } from '@/lib/types'
import { toast } from '@/hooks/use-toast'
import { cn, displayTopicLabel } from '@/lib/utils'
import { isOutOfSyllabusChapter, OUT_OF_SYLLABUS_NOTE } from '@/lib/syllabus'
import { HyperGeometry } from '@/components/nexus/HyperGeometry'
import { useLanguage } from '@/lib/i18n'

interface ExamListItem {
  id: string; title: string; description: string | null; kind: string
  durationMinutes: number; questionCount: number; attemptCount: number
  composition?: string | null
  warnings?: string[]
  createdAt?: string
  createdByMe?: boolean
  myAttemptCount?: number
  myBestMarks?: number | null
  myBestMaxMarks?: number | null
  myLastAttemptAt?: string | null
  myInProgress?: boolean
  summary?: {
    subjectKeys: string[]; chapterCount: number; perSubjectCount: number | null
    years: number[]; yearRanges: { from: number; to: number }[]
    attemptState: string; excludeOutOfSyllabus: boolean
  }
}
/** Caller's live attempt (GET /api/exam/list → myAttempts) for resume/pause UI. */
interface MyAttempt {
  attemptId: string; examId: string; endsAt: string
  pausable: boolean; paused: boolean; pausedAt: string | null
}
interface AttemptListItem {
  id: string; examTitle: string; kind: string; status: string
  totalMarks: number | null; maxMarks: number | null; timeSpentSeconds: number | null
  startedAt: string; submittedAt: string | null
}
interface TaxonomySubject {
  key: SubjectKey
  name: string
  chapters: {
    key: string
    name: string
    unit: string | null
    questionCount: number
    subtopics?: { name: string; questionCount: number }[]
  }[]
}

/** One original paper available as a mock test (GET /api/exam/pyq-papers). */
interface PyqPaper {
  year: number
  date: string
  shift: string
  total: number
  subjects: Record<string, number>
  completeness?: 'complete' | 'incomplete' | 'inflated'
  expectedTotal?: number
  optionalNumerical?: boolean
  maxMarks?: number
  warnings?: string[]
}

/** Human label for a paper: '12 Jan 2026 · Morning'. */
function paperLabel(p: PyqPaper): string {
  const d = p.date && /^\d{4}-\d{2}-\d{2}$/.test(p.date) ? new Date(p.date + 'T00:00:00') : null
  const dateLabel = d && !isNaN(d.getTime())
    ? d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
    : String(p.year)
  return `${dateLabel} · ${p.shift}`
}

// ---------- Custom Test Builder (Part F) ----------
type AttemptStateFilter = 'all' | 'unattempted' | 'incorrect' | 'bookmarked'

/** One exact original paper (date + shift), e.g. 8 Apr 2026 · Evening. */
interface PaperFilter { year: number; date: string; shift: string }
const paperFilterKey = (p: PaperFilter) => `${p.date}::${p.shift}`

/** Per-subject overrides (Physics from one paper, Maths hard only, …). */
interface SubjectBuilderFilters {
  chapterKeys?: string[]
  topics?: string[]
  difficulties?: string[]
  types?: string[]
  years?: number[]
  shift?: string
  papers?: PaperFilter[]
}

/** The `filters` object POSTed to /api/exam/list (and stored in saved configs). */
interface BuilderFilters {
  subjectKeys?: SubjectKey[]
  chapterKeys?: string[]
  topics?: string[]
  difficulties?: string[]
  types?: string[]
  year?: number
  years?: number[]
  yearRanges?: { from: number; to: number }[]
  excludeOutOfSyllabus?: boolean
  shift?: string
  papers?: PaperFilter[]
  subjectFilters?: Partial<Record<SubjectKey, SubjectBuilderFilters>>
  attemptState?: AttemptStateFilter
}

/** A saved builder preset row (GET /api/exam/configs). */
interface SavedConfig {
  id: string
  name: string
  config: BuilderFilters & {
    totalQuestions?: number
    perSubjectCount?: number
    durationMinutes?: number
    subjectCounts?: Partial<Record<SubjectKey, number>>
    pattern?: string
  }
  createdAt: string
  updatedAt: string
  lastUsedAt: string | null
}

const SUBJECT_CHIPS: { key: SubjectKey; label: string }[] = [
  { key: 'physics', label: 'Physics' },
  { key: 'chemistry', label: 'Chemistry' },
  { key: 'mathematics', label: 'Mathematics' },
]
const DIFFICULTY_CHIPS = [
  { key: 'easy', label: 'Easy' },
  { key: 'medium', label: 'Medium' },
  { key: 'hard', label: 'Tough' },
]
const TYPE_CHIPS = [
  { key: 'mcq_single', label: 'Single MCQ' },
  { key: 'mcq_multi', label: 'Multi MCQ' },
  { key: 'numerical', label: 'Numerical' },
]
const ATTEMPT_STATE_CHIPS: { key: AttemptStateFilter; label: string }[] = [
  { key: 'all', label: 'All questions' },
  { key: 'unattempted', label: 'Unattempted only' },
  { key: 'incorrect', label: 'Incorrect only' },
  { key: 'bookmarked', label: 'Bookmarked only' },
]

/** Shift values that actually exist in the bank (exact-match filter). */
const SHIFT_CHIPS: { key: string; label: string }[] = [
  { key: 'Morning', label: 'Morning' },
  { key: 'Evening', label: 'Evening' },
]

/** Multi-select chip in the builder form (same visual language as the practice filters). */
function BuilderChip({ active, muted=false, onClick, children }: { active: boolean; muted?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'min-h-11 max-w-full whitespace-normal break-words rounded-full border px-4 py-2 text-sm font-medium transition-[color,background-color,border-color,box-shadow,transform] duration-200 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2 focus-visible:ring-offset-background dark:focus-visible:ring-cyan-300',
        // Active wins over muted: a guest's selected preset subject must stay
        // unmistakably selected. Inactive/muted chips use opaque surfaces and
        // explicit foregrounds (translucent bg + muted text washed out to
        // near-blank over the glass preset cards, especially for guests).
        active
          ? 'border-transparent bg-gradient-to-r from-indigo-700 to-cyan-700 font-semibold text-white shadow-md shadow-indigo-500/25'
          : muted
            ? 'border-slate-400 bg-slate-100 font-semibold text-slate-800 shadow-none hover:bg-slate-200 dark:border-slate-500 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700'
            : 'border-slate-300 bg-white text-slate-800 hover:-translate-y-px hover:border-indigo-500 hover:text-slate-950 motion-reduce:hover:translate-y-0 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:hover:border-cyan-400 dark:hover:text-white'
      )}
    >
      {children}
    </button>
  )
}

// ---------- Previous Year Papers as mock tests (user request) ----------
const SUBJECT_SPLIT: { key: SubjectKey; label: string }[] = [
  { key: 'physics', label: 'P' },
  { key: 'chemistry', label: 'C' },
  { key: 'mathematics', label: 'M' },
]

/** Card for one original paper: subject split + the two start formats. */
function PaperCard({ paper, busyKey, onTake }: { paper: PyqPaper; busyKey: string | null; onTake: (mode: 'simulated' | 'full', subjectKey?: SubjectKey) => void }) {
  const { t } = useLanguage()
  const busy = `${paper.year}-${paper.date}-${paper.shift}`
  return (
    <Card className="rounded-[1.5rem] border border-border/70 bg-card/60 bg-gradient-to-br from-indigo-500/[0.05] via-transparent to-cyan-500/[0.04] shadow-[0_14px_40px_-24px_rgba(15,23,42,0.5)] backdrop-blur-xl py-0 transition-[color,background-color,border-color,box-shadow,transform] duration-200 motion-reduce:transition-none hover:border-indigo-400/50">
      <CardContent className="flex h-full flex-col gap-3.5 p-5">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h4 className="min-w-0 break-words font-display text-base font-bold leading-tight tracking-tight">{paperLabel(paper)}</h4>
            <p className="mt-0.5 text-xs text-muted-foreground">JEE Main {paper.year} · real paper</p>
          </div>
          <Badge variant="outline" className="shrink-0 rounded-full border-amber-400/50 bg-amber-400/10 px-2.5 font-bold tracking-wide text-amber-700 dark:text-amber-300">PYQ</Badge>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <span className="rounded-full bg-gradient-to-r from-indigo-500/15 to-cyan-500/10 px-2.5 py-1 font-bold text-foreground ring-1 ring-indigo-400/25">{paper.total} questions</span>
          {SUBJECT_SPLIT.map((s) => (
            <span key={s.key} className="rounded-full border border-border/70 bg-background/40 px-2.5 py-1 font-semibold tabular-nums">{s.label} {paper.subjects[s.key] ?? 0}</span>
          ))}
          {paper.maxMarks != null && <span className="rounded-full border border-amber-400/40 bg-amber-400/10 px-2.5 py-1 font-semibold text-amber-700 dark:text-amber-300">max {paper.maxMarks}</span>}
        </div>
        {paper.completeness === 'inflated' && (
          <p className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] leading-snug text-rose-700 dark:text-rose-300">
            <AlertTriangle className="mr-1 inline h-3 w-3" />
            Inflated: {paper.total} questions in the bank vs {paper.expectedTotal ?? 90} in the real paper — duplicates included, score won&apos;t be comparable.
            {paper.total > 90 ? ' You will be asked to confirm before starting.' : ''}
          </p>
        )}
        {paper.completeness === 'incomplete' && (
          <p className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] leading-snug text-amber-700 dark:text-amber-300">
            <AlertTriangle className="mr-1 inline h-3 w-3" />
            Incomplete: {paper.total} of {paper.expectedTotal ?? '—'} questions present for this shift — treat the score as practice, not a full simulation.
          </p>
        )}
        {paper.optionalNumerical && (
          <p className="text-[11px] leading-snug text-muted-foreground">
            Optional numerical rule: attempt any <strong>5 of the 10</strong> numerical questions per subject — only the first 5 attempted per subject count. Maximum 300.
          </p>
        )}
        <div className="mt-auto grid grid-cols-1 gap-2 min-[400px]:grid-cols-2">
          <Button size="sm" className="h-auto min-h-11 min-w-0 whitespace-normal break-words px-3 py-2.5 text-center leading-tight rounded-full border-0 bg-gradient-to-r from-indigo-700 via-indigo-600 to-cyan-700 font-semibold text-white shadow-lg shadow-indigo-500/25 hover:from-indigo-600 hover:to-cyan-700 focus-visible:ring-2 focus-visible:ring-cyan-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-background" onClick={() => onTake('simulated')} disabled={busyKey !== null && busyKey.startsWith(busy)}>
            {busyKey === `${busy}::sim`
              ? <><Loader2 className="mr-1.5 h-3.5 w-3.5 motion-safe:animate-spin" /> Preparing…</>
              : 'Timed Mock · 180 min'}
          </Button>
          <Button size="sm" variant="outline" className="h-auto min-h-11 min-w-0 whitespace-normal break-words px-3 py-2.5 text-center leading-tight rounded-full border-border/80 bg-background/40 backdrop-blur hover:border-indigo-400/50 hover:bg-indigo-500/[0.06] focus-visible:ring-2 focus-visible:ring-cyan-400/70" onClick={() => onTake('full')} disabled={busyKey !== null && busyKey.startsWith(busy)}>
            {busyKey === `${busy}::full`
              ? <><Loader2 className="mr-1.5 h-3.5 w-3.5 motion-safe:animate-spin" /> Preparing…</>
              : 'Self-paced'}
          </Button>
        </div>
        <div className="rounded-2xl border border-cyan-400/30 bg-cyan-400/[0.06] p-3">
          <p className="text-xs font-bold text-foreground">{t('mock.subjectOnlyShift')}</p>
          <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{t('mock.subjectOnlyShiftDesc')}</p>
          <div className="mt-2.5 grid grid-cols-3 gap-2">
            {SUBJECT_CHIPS.map((subject) => (
              <Button
                key={subject.key}
                size="sm"
                variant="outline"
                className="h-auto min-h-11 min-w-0 whitespace-normal break-words rounded-full border-cyan-500/40 bg-background/70 px-2 py-2 text-center text-xs font-bold leading-tight hover:border-cyan-500 hover:bg-cyan-400/10 focus-visible:ring-2 focus-visible:ring-cyan-400/70"
                onClick={() => onTake('simulated', subject.key)}
                disabled={busyKey !== null && busyKey.startsWith(busy)}
                aria-label={`${subject.label} only from ${paperLabel(paper)}`}
              >
                {busyKey === `${busy}::sim-${subject.key}`
                  ? <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" />
                  : subject.key === 'mathematics' ? 'Maths' : subject.label}
              </Button>
            ))}
          </div>
        </div>
        <p className="text-[11px] leading-snug text-muted-foreground">
          The complete original paper — {paper.total} authentic questions in original order. Timed: 180 min · +4/−1.
        </p>
      </CardContent>
    </Card>
  )
}

/** Section listing every original year+session paper as a startable mock test. */
function PyqPapersSection({ loggedIn, onTakePaper, startingKey }: {
  loggedIn: boolean
  onTakePaper: (paper: PyqPaper, mode: 'simulated' | 'full', subjectKey?: SubjectKey) => void
  startingKey: string | null
}) {
  const { t } = useLanguage()
  const papersApi = useApi<{ papers: PyqPaper[] }>('/api/exam/pyq-papers')
  const [year, setYear] = useState<number | null>(null)

  const papers = papersApi.data?.papers ?? []
  const years = useMemo(() => [...new Set(papers.map((p) => p.year))].sort((a, b) => b - a), [papers])
  // derived default: newest year until the user picks one (no effect needed)
  const activeYear = year ?? years[0] ?? null
  const visible = papers.filter((p) => p.year === activeYear)

  return (
    <section aria-labelledby="pyq-papers-title" className="rounded-[1.75rem] border border-border/70 bg-card/70 bg-gradient-to-br from-indigo-500/[0.07] via-transparent to-cyan-500/[0.05] shadow-[0_20px_55px_-28px_rgba(15,23,42,0.55)] backdrop-blur-xl p-5 sm:p-6">
      <div className="mb-1 flex items-center gap-2">
        <Library className="h-9 w-9 shrink-0 rounded-2xl bg-gradient-to-br from-indigo-500/20 to-cyan-500/15 p-2 text-indigo-600 ring-1 ring-indigo-400/25 dark:text-cyan-300" />
        <h2 id="pyq-papers-title" className="font-display text-xl font-bold tracking-tight">{t('mock.previousYearPapers')}</h2>
        <Badge variant="secondary" className="ml-1 rounded-full bg-amber-400/15 font-semibold text-amber-700 ring-1 ring-amber-400/30 dark:text-amber-300">as mock tests</Badge>
      </div>
      <p className="mb-4 text-sm text-muted-foreground">
        Sit the REAL original JEE Main papers — every dated shift from 2019 to 2026, its actual questions in original order, as a timed mock (180 min, +4/−1) or self-paced.
        Papers from 2021–2024 use the optional numerical rule: attempt any 5 of 10 numericals per subject, maximum 300.
        Cards flag incomplete or inflated shifts honestly before you start.
      </p>

      {papersApi.loading && <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"><Skeleton className="rounded-[1.5rem] h-36" /><Skeleton className="rounded-[1.5rem] h-36" /><Skeleton className="rounded-[1.5rem] h-36" /></div>}
      {papersApi.error && <p className="text-sm text-rose-600 dark:text-rose-400">{papersApi.error}</p>}

      {papers.length > 0 && (
        <>
          <div className="mb-5 flex w-fit max-w-full flex-wrap gap-1.5 rounded-[1.5rem] border border-border/60 bg-muted/30 p-1.5 backdrop-blur sm:rounded-full" role="tablist" aria-label="Paper year">
            {years.map((y) => (
              <button
                key={y}
                type="button"
                role="tab"
                aria-selected={y === activeYear}
                onClick={() => setYear(y)}
                className={cn(
                  'min-h-11 rounded-full border px-4 py-2 text-sm font-semibold transition-[color,background-color,border-color,box-shadow,transform] duration-200 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                  y === activeYear
                    ? 'border-transparent bg-gradient-to-r from-indigo-700 to-cyan-700 text-white shadow-md shadow-indigo-500/25'
                    : 'border-border/80 bg-background/40 text-muted-foreground backdrop-blur hover:border-indigo-400/50 hover:text-foreground'
                )}
              >
                {y}
              </button>
            ))}
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {visible.map((p) => (
              <PaperCard
                key={`${p.year}-${p.date}-${p.shift}`}
                paper={p}
                busyKey={startingKey}
                onTake={(mode, subjectKey) => onTakePaper(p, mode, subjectKey)}
              />
            ))}
          </div>
          {!loggedIn && <p className="mt-3 text-xs text-muted-foreground">Sign in to start a paper — attempts are saved to your account.</p>}
        </>
      )}
      {papersApi.data && papers.length === 0 && (
        <p className="text-sm text-muted-foreground">{t('mock.noPapers')}</p>
      )}
    </section>
  )
}

// ---------- Guest sample mock (no account) ----------
interface GuestQuestion {
  examQuestionId: string
  order: number
  section: string
  question: {
    id: string; publicId: string; type: string; text: string
    options: { idx: number; text: string }[]
    images: { url: string; altText: string; caption?: string }[]
    difficulty: string; chapterName: string; sourceYear: number | null
  }
}
interface GuestStart {
  examId: string; guestToken: string; title: string
  durationMinutes: number; endsAt: string; serverNow: string
  warnings: string[]; questions: GuestQuestion[]
}
interface GuestGrade {
  totalMarks: number; maxMarks: number; late: boolean; warnings: string[]
  sections: { key: string; marks: number; max: number; correct: number; wrong: number; unattempted: number }[]
  questions: {
    examQuestionId: string; section: string; type: string; attempted: boolean
    isCorrect: boolean | null; marks: number; maxMarks: number
    selectedOptions: number[] | null; numericalValue: string | null
    correctOptions: number[] | null; numericalAnswer: number | null
  }[]
}

/**
 * Minimal guest runner: answers stay in the browser until submit, grading
 * is one-shot and server-side (keys are never sent before submission).
 * Nothing is saved — sign up to keep history, solutions and analytics.
 */
function GuestRunner({ data, onExit, onRequireAuth }: {
  data: GuestStart
  onExit: () => void
  onRequireAuth: () => void
}) {
  const [selected, setSelected] = useState<Record<string, number[]>>({})
  const [numerical, setNumerical] = useState<Record<string, string>>({})
  const [grade, setGrade] = useState<GuestGrade | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [secondsLeft, setSecondsLeft] = useState(() =>
    Math.max(0, Math.round((new Date(data.endsAt).getTime() - new Date(data.serverNow).getTime()) / 1000))
  )

  useEffect(() => {
    if (grade) return
    const t = setInterval(() => setSecondsLeft((s) => Math.max(0, s - 1)), 1000)
    return () => clearInterval(t)
  }, [grade])

  const submit = async () => {
    setSubmitting(true)
    try {
      const r = await api<GuestGrade>('/api/exam/answer/guest-grade', {
        examId: data.examId,
        guestToken: data.guestToken,
        answers: data.questions.map((q) => ({
          examQuestionId: q.examQuestionId,
          selectedOptions: selected[q.examQuestionId] ?? [],
          numericalValue: numerical[q.examQuestionId] ?? null,
        })),
      })
      setGrade(r)
      window.scrollTo({ top: 0 })
    } catch (e) {
      toast({ title: 'Could not grade guest mock', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setSubmitting(false)
    }
  }

  const gradeById = new Map((grade?.questions ?? []).map((g) => [g.examQuestionId, g]))
  const answered = data.questions.filter(
    (q) => (selected[q.examQuestionId]?.length ?? 0) > 0 || (numerical[q.examQuestionId] ?? '').trim() !== ''
  ).length

  return (
    <div className="mx-auto w-full min-w-0 max-w-3xl">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex flex-wrap items-center gap-3 font-display text-3xl font-bold tracking-tight">
            <Sparkles className="h-11 w-11 shrink-0 rounded-2xl bg-gradient-to-br from-indigo-700 to-cyan-700 p-2.5 text-white shadow-lg shadow-indigo-500/25" /> Guest sample mock
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {data.questions.length} questions · {data.durationMinutes} minutes · +4/−1 · no account needed. Results aren&apos;t saved.
          </p>
        </div>
        {!grade && (
          <Badge variant="outline" className={cn('rounded-full border-indigo-400/40 bg-indigo-500/10 px-3.5 py-1.5 font-mono text-base font-bold tabular-nums text-indigo-700 dark:text-cyan-300', secondsLeft < 120 && 'border-rose-500/50 bg-rose-500/10 text-rose-600 dark:text-rose-400')}>
            <Timer className="mr-1.5 h-4 w-4" />
            {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, '0')}
          </Badge>
        )}
      </div>

      {data.warnings.length > 0 && !grade && (
        <div className="mb-4 rounded-[1.25rem] border border-amber-400/40 bg-amber-400/10 p-4 text-sm leading-relaxed text-amber-700 backdrop-blur dark:text-amber-300">
          {data.warnings.map((w, i) => <p key={i}>{w}</p>)}
        </div>
      )}

      {grade && (
        <Card className="rounded-[1.5rem] border border-border/70 bg-card/60 bg-gradient-to-br from-indigo-500/[0.05] via-transparent to-cyan-500/[0.04] shadow-[0_14px_40px_-24px_rgba(15,23,42,0.5)] backdrop-blur-xl py-0 mb-6 border-indigo-400/40">
          <CardContent className="p-5 sm:p-7">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Your guest score</p>
                <p className="bg-gradient-to-r from-indigo-700 to-cyan-700 bg-clip-text font-mono text-5xl font-bold tabular-nums text-transparent dark:from-indigo-300 dark:to-cyan-300">{grade.totalMarks} <span className="text-lg text-muted-foreground">/ {grade.maxMarks}</span></p>
                {grade.late && <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">Submitted after the time limit — graded anyway for practice.</p>}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" className="h-auto min-h-11 whitespace-normal rounded-full border-border/80 bg-background/40 backdrop-blur hover:border-indigo-400/50 hover:bg-indigo-500/[0.06] focus-visible:ring-2 focus-visible:ring-cyan-400/70" onClick={onExit}>Back to mocks</Button>
                <Button className="h-auto min-h-11 whitespace-normal rounded-full border-0 bg-gradient-to-r from-indigo-700 via-indigo-600 to-cyan-700 font-semibold text-white shadow-lg shadow-indigo-500/25 hover:from-indigo-600 hover:to-cyan-700 focus-visible:ring-2 focus-visible:ring-cyan-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-background" onClick={onRequireAuth}>Create account to save progress</Button>
              </div>
            </div>
            <div className="mt-4 grid gap-2 sm:grid-cols-3">
              {grade.sections.map((s) => (
                <div key={s.key} className="rounded-2xl border border-border/70 bg-background/40 px-3.5 py-2.5 backdrop-blur text-sm">
                  <span className="font-semibold capitalize">{s.key}</span>{' '}
                  <span className="font-mono tabular-nums">{s.marks}/{s.max}</span>
                  <span className="block text-xs text-muted-foreground">{s.correct} correct · {s.wrong} wrong · {s.unattempted} skipped</span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <div className="space-y-4">
        {data.questions.map((q, i) => {
          const g = gradeById.get(q.examQuestionId)
          const sel = selected[q.examQuestionId] ?? []
          return (
            <Card key={q.examQuestionId} className={cn('rounded-[1.5rem] border border-border/70 bg-card/60 bg-gradient-to-br from-indigo-500/[0.05] via-transparent to-cyan-500/[0.04] shadow-[0_14px_40px_-24px_rgba(15,23,42,0.5)] backdrop-blur-xl py-0', g && (g.isCorrect ? 'border-emerald-500/50' : g.attempted ? 'border-rose-500/50' : ''))}>
              <CardContent className="p-5 sm:p-6">
                <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span className="rounded-full bg-gradient-to-r from-indigo-700 to-cyan-700 px-2.5 py-1 font-mono font-bold text-white">Q{i + 1}</span>
                  <Badge variant="outline" className="capitalize">{q.section}</Badge>
                  <span>{q.question.chapterName}</span>
                  {q.question.sourceYear && <span>· JEE Main {q.question.sourceYear}</span>}
                  {g && (
                    <span className={cn('ml-auto font-mono font-bold', g.marks > 0 ? 'text-emerald-600 dark:text-emerald-400' : g.marks < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-muted-foreground')}>
                      {g.attempted ? (g.isCorrect ? `+${g.marks} correct` : `${g.marks} wrong`) : 'skipped'}
                    </span>
                  )}
                </div>
                <div className="text-sm leading-relaxed"><MathText text={q.question.text} /></div>
                {q.question.images.filter((img)=>!/^option\s*[a-d]$/i.test(img.caption??'')).map((img, j) => (
                  <img key={j} src={img.url} alt={img.altText} loading="lazy" decoding="async" className="mt-2 max-h-64 w-auto max-w-full rounded-2xl border border-border/70 bg-background/30" />
                ))}
                {q.question.type === 'numerical' ? (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <Input
                      aria-label={`Numerical answer for question ${i + 1}`}
                      inputMode="decimal"
                      placeholder="Enter numeric answer"
                      className="h-12 w-full max-w-[240px] rounded-2xl border-border/80 bg-background/50 font-mono text-base shadow-inner focus-visible:ring-cyan-400/60"
                      disabled={!!grade}
                      value={numerical[q.examQuestionId] ?? ''}
                      onChange={(e) => setNumerical((m) => ({ ...m, [q.examQuestionId]: e.target.value }))}
                    />
                    {g && <span className="text-sm text-muted-foreground">Correct answer: <strong className="text-foreground">{g.numericalAnswer}</strong></span>}
                  </div>
                ) : (
                  <div className="mt-3 grid gap-2">
                    {q.question.options.map((o) => {
                      const isSel = sel.includes(o.idx)
                      const isCorrectOpt = g?.correctOptions?.includes(o.idx)
                      return (
                        <button
                          key={o.idx}
                          type="button"
                          disabled={!!grade}
                          onClick={() =>
                            setSelected((m) => {
                              const cur = m[q.examQuestionId] ?? []
                              const next = q.question.type === 'mcq_multi'
                                ? (cur.includes(o.idx) ? cur.filter((x) => x !== o.idx) : [...cur, o.idx])
                                : [o.idx]
                              return { ...m, [q.examQuestionId]: next }
                            })
                          }
                          className={cn(
                            'flex w-full items-start gap-3 min-h-12 rounded-[1.25rem] border px-4 py-3 text-left text-sm leading-relaxed transition-[color,background-color,border-color,box-shadow,transform] duration-200 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                            isSel && !g && 'border-indigo-400/70 bg-gradient-to-r from-indigo-500/[0.14] to-cyan-500/[0.08] font-medium shadow-md shadow-indigo-500/10 ring-1 ring-indigo-400/40',
                            g && isCorrectOpt && 'border-emerald-500/60 bg-emerald-500/10',
                            g && isSel && !isCorrectOpt && 'border-rose-500/60 bg-rose-500/10',
                            !isSel && !g && 'border-border/80 bg-background/30 hover:-translate-y-px hover:border-indigo-400/50 motion-reduce:hover:translate-y-0'
                          )}
                        >
                          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border/80 bg-background/60 align-middle font-mono text-xs font-bold text-muted-foreground">{String.fromCharCode(65 + o.idx)}</span>
                          {(()=>{const img=q.question.images.find((im)=>new RegExp(`^option\\s*${String.fromCharCode(65+o.idx)}$`,'i').test(im.caption??''));return img?<img src={img.url} alt={img.altText} loading="lazy" className="h-28 w-full max-w-80 rounded-2xl border bg-white object-contain p-1.5 align-middle sm:h-36"/>:<span className="min-w-0 flex-1"><MathText option text={o.text}/></span>})()}
                        </button>
                      )
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
          )
        })}
      </div>

      {!grade && (
        <div className="sticky bottom-3 z-10 mt-6 flex flex-wrap items-center justify-between gap-3 rounded-[1.5rem] border border-border/70 bg-card/95 p-3 shadow-[0_20px_50px_-20px_rgba(15,23,42,0.55)] backdrop-blur-xl sm:bottom-4 sm:p-4">
          <span className="flex items-center gap-2 text-sm text-muted-foreground"><span>{answered}/{data.questions.length} answered</span><Badge variant="outline" role="timer" aria-label={`Time remaining ${Math.floor(secondsLeft/60)}:${String(secondsLeft%60).padStart(2,'0')}`} className={cn('rounded-full font-mono font-bold tabular-nums', secondsLeft<120 && 'border-rose-500/50 text-rose-600 dark:text-rose-400')}><Timer className="mr-1 h-3.5 w-3.5" />{Math.floor(secondsLeft/60)}:{String(secondsLeft%60).padStart(2,'0')}</Badge></span>
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" className="min-h-11 rounded-full" onClick={onExit}>Exit</Button>
            <Button className="h-auto min-h-11 whitespace-normal rounded-full border-0 bg-gradient-to-r from-indigo-700 via-indigo-600 to-cyan-700 font-semibold text-white shadow-lg shadow-indigo-500/25 hover:from-indigo-600 hover:to-cyan-700 focus-visible:ring-2 focus-visible:ring-cyan-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-background" onClick={submit} disabled={submitting}>
              {submitting ? <><Loader2 className="mr-2 h-4 w-4 motion-safe:animate-spin" /> Grading…</> : 'Submit & see score'}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

// Percentile/rank now lives only in attempted-mock analysis (ResultScreen).
// ---------- Scheduled-test reminder (local notification + .ics) ----------
interface MockReminder { id: string; title: string; at: string }
const REMINDER_KEY = 'jee-nexus-mock-reminders'

function loadReminders(): MockReminder[] {
  try {
    const raw = localStorage.getItem(REMINDER_KEY)
    const list = raw ? (JSON.parse(raw) as MockReminder[]) : []
    return list.filter((r) => new Date(r.at).getTime() > Date.now() - 60_000)
  } catch {
    return []
  }
}

function downloadIcs(reminder: MockReminder) {
  const start = new Date(reminder.at)
  const end = new Date(start.getTime() + 3 * 3600_000)
  const fmt = (d: Date) => d.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z'
  const ics = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//JEE Nexus//Mock Reminder//EN',
    'BEGIN:VEVENT',
    `UID:${reminder.id}@jee-nexus`,
    `DTSTAMP:${fmt(new Date())}`,
    `DTSTART:${fmt(start)}`,
    `DTEND:${fmt(end)}`,
    `SUMMARY:${reminder.title.replace(/[\n,;]/g, ' ')}`,
    'DESCRIPTION:JEE Nexus mock test — sit it in one sitting, NTA style.',
    'BEGIN:VALARM', 'TRIGGER:-PT15M', 'ACTION:DISPLAY', 'DESCRIPTION:Mock test in 15 minutes', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR',
  ].join('\r\n')
  const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }))
  const a = document.createElement('a')
  a.href = url
  a.download = 'jee-nexus-mock.ics'
  a.click()
  URL.revokeObjectURL(url)
}

/**
 * Custom DD/MM/YYYY + HH:MM (24-hour) entry helpers. The native date-time input
 * renders mm/dd/yyyy in some locales despite lang="en-IN", so the schedule
 * form uses plain text fields that always display day-first. The parsed
 * Date is a local-time instant, exactly what the native input produced, so
 * storage (ISO), notifications and .ics export are unchanged.
 */
function formatDateEntry(raw: string, prev: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 8)
  if (digits.length === 8) return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`
  const cleaned = raw.replace(/[^\d/]/g, '').slice(0, 10)
  // Auto-insert separators only while typing forward, so backspacing over
  // a "/" or ":" deletes it instead of instantly re-adding it.
  if (cleaned.length > prev.length && /^\d{2}$/.test(cleaned)) return `${cleaned}/`
  if (cleaned.length > prev.length && /^\d{2}\/\d{2}$/.test(cleaned)) return `${cleaned}/`
  return cleaned
}

function formatTimeEntry(raw: string, prev: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 4)
  if (digits.length === 4) return `${digits.slice(0, 2)}:${digits.slice(2)}`
  const cleaned = raw.replace(/[^\d:]/g, '').slice(0, 5)
  if (cleaned.length > prev.length && /^\d{2}$/.test(cleaned)) return `${cleaned}:`
  return cleaned
}

/** Pad single-digit parts on blur: 5/1/2027 -> 05/01/2027, 9:5 -> 09:05. */
function padDateEntry(value: string): string {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value.trim())
  return m ? `${m[1].padStart(2, '0')}/${m[2].padStart(2, '0')}/${m[3]}` : value
}
function padTimeEntry(value: string): string {
  const m = /^(\d{1,2}):(\d{1,2})$/.exec(value.trim())
  return m ? `${m[1].padStart(2, '0')}:${m[2].padStart(2, '0')}` : value
}

/**
 * Strictly parse DD/MM/YYYY + HH:MM as local time. Returns null for
 * incomplete input, impossible calendar dates (31/02, 29/02 on non-leap
 * years — caught by round-tripping the components) and bad times.
 */
function parseReminderDateTime(dateText: string, timeText: string): Date | null {
  const d = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(dateText.trim())
  const t = /^(\d{2}):(\d{2})$/.exec(timeText.trim())
  if (!d || !t) return null
  const day = Number(d[1]); const month = Number(d[2]); const year = Number(d[3])
  const hour = Number(t[1]); const minute = Number(t[2])
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null
  const at = new Date(year, month - 1, day, hour, minute, 0, 0)
  if (at.getFullYear() !== year || at.getMonth() !== month - 1 || at.getDate() !== day) return null
  return at
}

function ReminderSection() {
  const { t } = useLanguage()
  // Lazy init from localStorage (client-only view; guarded for SSR).
  const [reminders, setReminders] = useState<MockReminder[]>(() =>
    typeof window === 'undefined' ? [] : loadReminders()
  )
  const [title, setTitle] = useState(() => t('mock.scheduleDefaultTitle'))
  const [dateText, setDateText] = useState('')
  const [timeText, setTimeText] = useState('')

  // Re-arm local notifications for stored reminders while the tab is open.
  useEffect(() => {
    const stored = loadReminders()
    const timers = stored.map((r) => {
      const ms = new Date(r.at).getTime() - Date.now()
      if (ms <= 0 || ms > 2_147_000_000) return null
      return setTimeout(() => {
        if ('Notification' in window && Notification.permission === 'granted') {
          new Notification(t('mock.scheduleTimeTitle'), { body: r.title })
        }
        toast({ title: t('mock.scheduleTimeTitle'), description: r.title })
      }, ms)
    })
    return () => timers.forEach((t) => t && clearTimeout(t))
  }, [])

  const add = async () => {
    const at = parseReminderDateTime(padDateEntry(dateText), padTimeEntry(timeText))
    if (!at || at.getTime() <= Date.now()) {
      toast({ title: t('mock.schedulePickFuture'), variant: 'destructive' })
      return
    }
    const reminder: MockReminder = {
      id: `mock-${at.getTime()}`,
      title: title.trim() || t('mock.scheduleFallbackTitle'),
      at: at.toISOString(),
    }
    const next = [...reminders, reminder].sort((a, b) => a.at.localeCompare(b.at))
    setReminders(next)
    try { localStorage.setItem(REMINDER_KEY, JSON.stringify(next)) } catch { /* private mode */ }
    let notified = false
    if ('Notification' in window) {
      const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission().catch(() => 'denied' as NotificationPermission)
      if (perm === 'granted') {
        notified = true
        const ms = at.getTime() - Date.now()
        if (ms <= 2_147_000_000) {
          setTimeout(() => new Notification(t('mock.scheduleTimeTitle'), { body: reminder.title }), ms)
        }
      }
    }
    toast({
      title: t('mock.scheduleSet'),
      description: notified
        ? t('mock.scheduleNotifyDesc')
        : t('mock.scheduleIcsDesc'),
    })
  }

  const remove = (id: string) => {
    const next = reminders.filter((r) => r.id !== id)
    setReminders(next)
    try { localStorage.setItem(REMINDER_KEY, JSON.stringify(next)) } catch { /* ignore */ }
  }

  const whenDate = parseReminderDateTime(padDateEntry(dateText), padTimeEntry(timeText))
  const whenValid = !!whenDate && whenDate.getTime() > Date.now()
  // Only flag an error once both fields look complete, so typing the first
  // digits doesn't flash a warning; the hint then reuses the existing
  // "pick a future date & time" copy for impossible/past values.
  const whenComplete = dateText.trim().length >= 8 && timeText.trim().length >= 4
  const whenInvalid = whenComplete && !whenValid
  return (
    <section aria-labelledby="reminder-title" className="rounded-[1.75rem] border border-border bg-card bg-gradient-to-br from-indigo-500/[0.07] via-transparent to-cyan-500/[0.05] text-card-foreground shadow-[0_20px_55px_-28px_rgba(15,23,42,0.55)] p-5 sm:p-6">
      <div className="mb-1 flex items-center gap-2">
        <Bell className="h-9 w-9 shrink-0 rounded-2xl bg-gradient-to-br from-indigo-500/20 to-cyan-500/15 p-2 text-indigo-700 ring-1 ring-indigo-400/40 dark:text-cyan-300" />
        <h2 id="reminder-title" className="font-display text-xl font-bold tracking-tight text-slate-950 dark:text-slate-50">{t('mock.scheduleMock')}</h2>
      </div>
      <p className="mb-4 text-sm text-slate-700 dark:text-slate-300">
        {t('mock.scheduleDesc')}
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-1.5">
          <Label htmlFor="reminder-name" className="text-slate-900 dark:text-slate-100">{t('mock.scheduleTest')}</Label>
          <Input id="reminder-name" value={title} onChange={(e) => setTitle(e.target.value)} className="h-11 w-full min-w-0 rounded-2xl border-slate-300 bg-white text-slate-950 shadow-inner placeholder:text-slate-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2 focus-visible:ring-offset-background dark:border-slate-600 dark:bg-slate-900 dark:text-slate-50 dark:placeholder:text-slate-400 dark:focus-visible:ring-cyan-300 sm:w-52" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="reminder-date" className="text-slate-900 dark:text-slate-100">{t('mock.scheduleWhen')}</Label>
          <Input
            id="reminder-date"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            placeholder="DD/MM/YYYY"
            value={dateText}
            onChange={(e) => setDateText((prev) => formatDateEntry(e.target.value, prev))}
            onBlur={() => setDateText((prev) => padDateEntry(prev))}
            aria-describedby="reminder-when-format reminder-when-hint"
            aria-invalid={whenInvalid || undefined}
            className="h-11 w-40 min-w-0 rounded-2xl border-slate-300 bg-white font-mono text-slate-950 shadow-inner placeholder:text-slate-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2 focus-visible:ring-offset-background dark:border-slate-600 dark:bg-slate-900 dark:text-slate-50 dark:placeholder:text-slate-400 dark:focus-visible:ring-cyan-300"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="reminder-time" className="text-slate-900 dark:text-slate-100">HH:MM</Label>
          <Input
            id="reminder-time"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            placeholder="HH:MM"
            value={timeText}
            onChange={(e) => setTimeText((prev) => formatTimeEntry(e.target.value, prev))}
            onBlur={() => setTimeText((prev) => padTimeEntry(prev))}
            aria-label="Time (HH:MM, 24-hour)"
            aria-describedby="reminder-when-format reminder-when-hint"
            aria-invalid={whenInvalid || undefined}
            className="h-11 w-28 min-w-0 rounded-2xl border-slate-300 bg-white font-mono text-slate-950 shadow-inner placeholder:text-slate-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2 focus-visible:ring-offset-background dark:border-slate-600 dark:bg-slate-900 dark:text-slate-50 dark:placeholder:text-slate-400 dark:focus-visible:ring-cyan-300"
          />
        </div>
        <Button className="h-auto min-h-11 whitespace-normal rounded-full border-0 bg-gradient-to-r from-indigo-700 via-indigo-600 to-cyan-700 font-semibold text-white shadow-lg shadow-indigo-500/25 hover:from-indigo-600 hover:to-cyan-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2 focus-visible:ring-offset-background dark:focus-visible:ring-cyan-300 disabled:opacity-80 disabled:saturate-100" onClick={add} disabled={!whenValid} aria-describedby={!whenValid ? 'reminder-when-hint' : undefined}><Bell className="mr-2 h-4 w-4" /> {t('mock.scheduleRemind')}</Button>
      </div>
      <p id="reminder-when-format" className="mt-2 font-mono text-xs font-semibold text-slate-700 dark:text-slate-300">DD/MM/YYYY · HH:MM (24-hour)</p>
      <p id="reminder-when-hint" className={cn('mt-1 text-xs', whenInvalid ? 'font-semibold text-rose-700 dark:text-rose-300' : 'text-slate-700 dark:text-slate-300')}>
        {whenValid && whenDate
          ? whenDate.toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })
          : whenInvalid
            ? t('mock.schedulePickFuture')
            : t('mock.scheduleHint')}
      </p>
      {reminders.length > 0 && (
        <div className="mt-4 space-y-2">
          {reminders.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border bg-background px-3.5 py-2.5 text-sm text-foreground">
              <span>
                <strong>{r.title}</strong>{' '}
                <span className="text-slate-700 dark:text-slate-300">· {new Date(r.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</span>
              </span>
              <span className="flex gap-1.5">
                <Button size="sm" variant="outline" className="min-h-11 rounded-full border-slate-300 bg-white text-slate-900 hover:border-indigo-500 hover:bg-indigo-50 hover:text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2 focus-visible:ring-offset-background dark:border-slate-600 dark:bg-slate-900 dark:text-slate-50 dark:hover:border-cyan-400 dark:hover:bg-slate-800 dark:hover:text-white dark:focus-visible:ring-cyan-300" onClick={() => downloadIcs(r)}>
                  <CalendarPlus className="mr-1.5 h-3.5 w-3.5" /> .ics
                </Button>
                <Button size="sm" variant="ghost" className="min-h-11 min-w-11 text-slate-800 hover:bg-slate-200 hover:text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2 focus-visible:ring-offset-background dark:text-slate-100 dark:hover:bg-slate-800 dark:hover:text-white dark:focus-visible:ring-cyan-300" onClick={() => remove(r.id)} aria-label={t('mock.scheduleRemove', { title: r.title })}>
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

// ---------- Preset tests: DPP chapter sets + Rank Booster / Important ----------
function PresetSection({ loggedIn, authChecked=true, onStart, onRequireAuth, onGenerated }: {
  loggedIn: boolean
  authChecked?: boolean
  onStart: (examId: string) => void
  onRequireAuth: () => void
  onGenerated: () => void
}) {
  const { t } = useLanguage()
  const locked = !authChecked || !loggedIn
  const isGuest = authChecked && !loggedIn
  // Preset surfaces are opaque with explicit foregrounds in both themes.
  // The old translucent bg-background/30 + bg-muted/50 + text-muted-foreground
  // stack (plus Button's disabled:opacity-60/saturate-50 while taxonomy
  // loaded) washed guest cards out to near-blank.
  const focusCls = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2 focus-visible:ring-offset-background dark:focus-visible:ring-cyan-300'
  const lockedCls = `rounded-full border border-amber-500 bg-amber-100 font-semibold text-amber-950 shadow-none hover:bg-amber-200 dark:border-amber-400 dark:bg-amber-950 dark:text-amber-50 dark:hover:bg-amber-900 disabled:opacity-100 disabled:saturate-100 ${focusCls}`
  const outlineCls = `rounded-full border border-slate-300 bg-white font-semibold text-slate-900 hover:border-indigo-500 hover:bg-indigo-50 hover:text-slate-950 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-50 dark:hover:border-cyan-400 dark:hover:bg-slate-800 dark:hover:text-white disabled:opacity-80 disabled:saturate-100 ${focusCls}`
  const primaryCls = `rounded-full border-0 bg-gradient-to-r from-indigo-700 via-indigo-600 to-cyan-700 font-semibold text-white shadow-lg shadow-indigo-500/25 hover:from-indigo-600 hover:to-cyan-700 disabled:opacity-80 disabled:saturate-100 ${focusCls}`
  const presetCardCls = 'rounded-[1.25rem] border border-border bg-background p-3.5 text-foreground shadow-sm'
  const presetTitleCls = 'font-display text-base font-bold tracking-tight text-slate-950 dark:text-slate-50'
  const presetDescCls = 'mt-1 text-sm leading-relaxed text-slate-700 dark:text-slate-300'
  const lockedNoteId = 'preset-sign-in-note'
  const taxonomyApi = useApi<{ subjects: TaxonomySubject[] }>('/api/taxonomy')
  const [dppSubject, setDppSubject] = useState<SubjectKey>('physics')
  const [dppChapter, setDppChapter] = useState('')
  const [dppCount, setDppCount] = useState(15)
  const [busy, setBusy] = useState<string | null>(null)

  const subjects = taxonomyApi.data?.subjects ?? []
  const chapters = subjects.find((s) => s.key === dppSubject)?.chapters.filter((c) => c.questionCount > 0) ?? []
  const activeChapter = chapters.some((c) => c.key === dppChapter) ? dppChapter : chapters[0]?.key ?? ''
  const activeChapterName = chapters.find((c) => c.key === activeChapter)?.name ?? 'Chapter'

  const generate = async (key: string, payload: Record<string, unknown>, label: string) => {
    if (!loggedIn) { onRequireAuth(); return }
    setBusy(key)
    try {
      const r = await api<{ examId: string; warnings: string[] }>('/api/exam/list', payload)
      onGenerated()
      toast({
        title: `${label} ready`,
        description: r.warnings.length ? r.warnings.join(' ') : 'Generated fresh from the PYQ bank — good luck.',
      })
      onStart(r.examId)
    } catch (e) {
      toast({ title: 'Could not generate test', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(null)
    }
  }

  const startDpp = (difficulty: 'easy' | 'medium' | 'hard' | 'mixed') =>
    generate(
      `dpp-${difficulty}`,
      {
        title: `DPP · ${activeChapterName} (${difficulty}) · ${dppCount} Q`,
        kind: 'chapter',
        subjectKey: dppSubject,
        chapterKey: activeChapter,
        totalQuestions: dppCount,
        durationMinutes: dppCount * 2,
        filters: {
          subjectKeys: [dppSubject],
          chapterKeys: [activeChapter],
          ...(difficulty !== 'mixed' ? { difficulties: [difficulty] } : {}),
        },
      },
      `DPP · ${activeChapterName}`
    )

  const startRankBooster = () =>
    generate(
      'rank-booster',
      {
        title: 'Rank Booster · hard-leaning mixed test',
        kind: 'custom',
        composition: 'nta',
        totalQuestions: 30,
        durationMinutes: 60,
        filters: { difficulties: ['medium', 'hard'] },
      },
      'Rank Booster'
    )

  const startImportant = () => {
    // High-weightage chapters = the chapters carrying the most PYQs in the
    // bank (top 2 per subject), medium+hard. Data-driven, not a fixed list.
    const chapterKeys = subjects.flatMap((s) =>
      [...s.chapters].sort((a, b) => b.questionCount - a.questionCount).slice(0, 2).map((c) => c.key)
    )
    return generate(
      'important',
      {
        title: 'Important chapters · high-weightage PYQ test',
        kind: 'custom',
        totalQuestions: 30,
        durationMinutes: 60,
        filters: { chapterKeys, difficulties: ['medium', 'hard'] },
      },
      'Important chapters test'
    )
  }

  return (
    <section aria-labelledby="presets-title" className="rounded-[1.75rem] border border-border bg-card bg-gradient-to-br from-indigo-500/[0.07] via-transparent to-cyan-500/[0.05] text-card-foreground shadow-[0_20px_55px_-28px_rgba(15,23,42,0.55)] p-5 sm:p-6">
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <Zap className="h-9 w-9 shrink-0 rounded-2xl bg-gradient-to-br from-indigo-500/20 to-cyan-500/15 p-2 text-indigo-700 ring-1 ring-indigo-400/40 dark:text-cyan-300" />
        <h2 id="presets-title" className="font-display text-xl font-bold tracking-tight text-slate-950 dark:text-slate-50">{t('mock.presetTests')}</h2>
        <Badge variant="secondary" className="ml-1 rounded-full border border-amber-500/60 bg-amber-100 font-semibold text-amber-900 dark:border-amber-400/50 dark:bg-amber-950 dark:text-amber-200">DPP · rank booster</Badge>
        <Badge variant="secondary" className="rounded-full border border-emerald-500/60 bg-emerald-100 font-semibold text-emerald-900 dark:border-emerald-400/50 dark:bg-emerald-950 dark:text-emerald-200">{t('mock.everythingFreeBadge')}</Badge>
      </div>
      <p className="mb-4 text-sm text-slate-700 dark:text-slate-300">
        {t('mock.presetDesc')} {t('mock.everythingFreeDesc')}
      </p>
      {isGuest && (
        <p id={lockedNoteId} role="note" className="mb-4 flex items-start gap-2 rounded-2xl border border-amber-500/70 bg-amber-50 px-3.5 py-2.5 text-sm font-medium text-amber-950 dark:border-amber-400/60 dark:bg-amber-950 dark:text-amber-50">
          <span aria-hidden="true">🔒</span>
          <span>{t('mock.presetSignIn')}</span>
        </p>
      )}

      <div className="grid gap-3 lg:grid-cols-2">
        <div className={presetCardCls}>
          <h3 className={presetTitleCls}>{t('mock.dppTitle')}</h3>
          <div className="mt-2 flex flex-wrap gap-2">
            {SUBJECT_CHIPS.map((s) => (
              <BuilderChip key={s.key} muted={locked} active={dppSubject === s.key} onClick={() => { setDppSubject(s.key); setDppChapter('') }}>
                {s.label}
              </BuilderChip>
            ))}
          </div>
          {/* Not disabled while loading: a disabled native select greys its
              label to near-invisible in some browsers/themes. The visible
              status line below also guarantees the loading label is seen
              even if the native control renders blank. */}
          <select
            aria-label="DPP chapter"
            aria-busy={taxonomyApi.loading || undefined}
            value={activeChapter}
            onChange={(e) => setDppChapter(e.target.value)}
            className={`mt-3 h-11 w-full min-w-0 rounded-2xl border border-slate-400 bg-white px-3 text-base font-medium text-slate-950 shadow-inner dark:border-slate-500 dark:bg-slate-900 dark:text-slate-50 sm:text-sm ${focusCls}`}
          >
            {chapters.map((c) => (
              <option key={c.key} value={c.key} className="bg-white text-slate-950 dark:bg-slate-900 dark:text-slate-50">{c.name} ({c.questionCount} PYQs)</option>
            ))}
            {chapters.length === 0 && (
              <option value="" className="bg-white text-slate-950 dark:bg-slate-900 dark:text-slate-50">
                {taxonomyApi.error ? t('common.retry') : t('mock.loadingChapters')}
              </option>
            )}
          </select>
          {taxonomyApi.loading && chapters.length === 0 && (
            <p role="status" className="mt-2 flex items-center gap-1.5 text-sm font-medium text-slate-700 dark:text-slate-200">
              <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> {t('mock.loadingChapters')}
            </p>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">{t('mock.dppCount')}</span>
            {[10, 15, 20, 30].map((n) => (
              <BuilderChip key={n} muted={locked} active={dppCount === n} onClick={() => setDppCount(n)}>{n} Q</BuilderChip>
            ))}
            <span className="text-xs text-slate-700 dark:text-slate-300">{t('mock.dppMinutes', { n: dppCount * 2 })}</span>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 min-[420px]:grid-cols-4">
            {(['easy', 'medium', 'hard', 'mixed'] as const).map((d) => (
              <Button
                key={d}
                size="sm"
                variant={locked ? 'outline' : d === 'mixed' ? 'default' : 'outline'}
                className={cn('h-auto min-h-11 whitespace-normal capitalize', locked ? lockedCls : d === 'mixed' ? primaryCls : outlineCls)}
                // Guests must stay clickable (routes to auth) even before
                // taxonomy loads; only logged-in users wait for a chapter.
                disabled={busy !== null || (loggedIn && !activeChapter)}
                aria-describedby={isGuest ? lockedNoteId : undefined}
                title={isGuest ? t('mock.presetSignIn') : undefined}
                onClick={() => startDpp(d)}
              >
                {busy === `dpp-${d}` ? <><Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" /> {t('mock.generating')}</> : (!authChecked ? t('mock.checking') : !loggedIn ? `🔒 ${d}` : d)}
              </Button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-3">
          <div className={presetCardCls}>
            <h3 className={presetTitleCls}>{t('mock.rankBoosterTitle')}</h3>
            <p className={presetDescCls}>
              {t('mock.rankBoosterDesc')}
            </p>
            <Button size="sm" variant={locked ? 'outline' : 'default'} className={cn('mt-3 h-auto min-h-11 whitespace-normal', locked ? lockedCls : primaryCls)} disabled={busy !== null} aria-describedby={isGuest ? lockedNoteId : undefined} title={isGuest ? t('mock.presetSignIn') : undefined} onClick={startRankBooster}>
              {busy === 'rank-booster' ? <><Loader2 className="mr-1.5 h-3.5 w-3.5 motion-safe:animate-spin" /> {t('mock.generating')}</> : (!authChecked ? t('mock.checking') : !loggedIn ? `🔒 ${t('mock.startRankBooster')}` : t('mock.startRankBooster'))}
            </Button>
          </div>
          <div className={presetCardCls}>
            <h3 className={presetTitleCls}>{t('mock.importantTitle')}</h3>
            <p className={presetDescCls}>
              {t('mock.importantDesc')}
            </p>
            <Button size="sm" variant="outline" className={cn('mt-3 h-auto min-h-11 whitespace-normal', locked ? lockedCls : outlineCls)} disabled={busy !== null || (loggedIn && subjects.length === 0)} aria-describedby={isGuest ? lockedNoteId : undefined} title={isGuest ? t('mock.presetSignIn') : undefined} onClick={startImportant}>
              {busy === 'important' ? <><Loader2 className="mr-1.5 h-3.5 w-3.5 motion-safe:animate-spin" /> {t('mock.generating')}</> : (!authChecked ? t('mock.checking') : !loggedIn ? `🔒 ${t('mock.startImportant')}` : t('mock.startImportant'))}
            </Button>
          </div>
        </div>
      </div>
      {taxonomyApi.error && <p className="mt-3 text-sm font-medium text-rose-700 dark:text-rose-300">{taxonomyApi.error} <button type="button" className={`min-h-11 rounded-full px-2 font-semibold underline underline-offset-2 ${focusCls}`} onClick={() => taxonomyApi.reload()}>{t('common.retry')}</button></p>}
    </section>
  )
}

// ---------- Guest sample entry card ----------
function GuestSampleCard({ onGuestStart }: { onGuestStart: (data: GuestStart) => void }) {
  const { t } = useLanguage()
  const [count, setCount] = useState(15)
  const [busy, setBusy] = useState(false)
  const start = async () => {
    setBusy(true)
    try {
      const r = await api<GuestStart>('/api/exam/start/guest', { totalQuestions: count })
      onGuestStart(r)
    } catch (e) {
      toast({ title: 'Could not start guest mock', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }
  return (
    <section aria-labelledby="guest-title" className="relative overflow-hidden rounded-[1.75rem] border border-border/70 bg-card/70 bg-gradient-to-br from-indigo-500/[0.07] via-transparent to-cyan-500/[0.05] shadow-[0_20px_55px_-28px_rgba(15,23,42,0.55)] backdrop-blur-xl border-indigo-400/30 p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 id="guest-title" className="flex items-center gap-2 text-lg font-semibold">
            <Sparkles className="h-9 w-9 shrink-0 rounded-2xl bg-gradient-to-br from-indigo-500/20 to-cyan-500/15 p-2 text-indigo-600 ring-1 ring-indigo-400/25 dark:text-cyan-300" /> {t('mock.guestTitle')}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {t('mock.guestDesc')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {[15, 30].map((n) => (
            <BuilderChip key={n} active={count === n} onClick={() => setCount(n)}>{n} Q</BuilderChip>
          ))}
          <Button className="h-auto min-h-11 whitespace-normal rounded-full border-0 bg-gradient-to-r from-indigo-700 via-indigo-600 to-cyan-700 font-semibold text-white shadow-lg shadow-indigo-500/25 hover:from-indigo-600 hover:to-cyan-700 focus-visible:ring-2 focus-visible:ring-cyan-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-background" onClick={start} disabled={busy}>
            {busy ? <><Loader2 className="mr-2 h-4 w-4 motion-safe:animate-spin" /> {t('mock.guestPreparing')}</> : t('mock.guestStart')}
          </Button>
        </div>
      </div>
    </section>
  )
}

export function MockView({ loggedIn, authChecked=true, onRequireAuth }: { loggedIn: boolean; authChecked?: boolean; onRequireAuth: () => void }) {
  const [activeAttempt, setActiveAttempt] = useState<StartResponse | null>(null)
  const [guestAttempt, setGuestAttempt] = useState<GuestStart | null>(null)
  const [viewingResult, setViewingResult] = useState<ResultView | null>(null)
  const list = useApi<{ exams: ExamListItem[]; myAttempts?: MyAttempt[] }>('/api/exam/list')
  const history = useApi<{ attempts: AttemptListItem[] }>(loggedIn ? '/api/exam/result' : null)

  const [lastAttemptId, setLastAttemptId] = useState<string | null>(null)

  const startExam = async (examId: string) => {
    if (!loggedIn) { onRequireAuth(); return }
    try {
      const r = await api<StartResponse & { warnings?: string[]; resumedFromPause?: boolean }>('/api/exam/start', { examId })
      if (r.resumedFromPause) {
        toast({ title: 'Resumed from pause', description: 'Your remaining time was restored — the paused duration does not count.' })
      }
      if (r.warnings?.length) {
        toast({ title: 'Before you start', description: r.warnings.join(' ') })
      }
      setActiveAttempt(r)
    } catch (e) {
      toast({ title: 'Could not start exam', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const openResult = async (attemptId: string) => {
    try {
      const r = await api<ResultView>(`/api/exam/result?attemptId=${attemptId}`)
      setViewingResult(r)
    } catch (e) {
      toast({ title: 'Could not load result', description: (e as Error).message, variant: 'destructive' })
    }
  }

  if (guestAttempt) {
    return (
      <GuestRunner
        data={guestAttempt}
        onExit={() => { setGuestAttempt(null); window.scrollTo({top:0}) }}
        onRequireAuth={onRequireAuth}
      />
    )
  }

  if (activeAttempt) {
    return (
      <ExamRunner
        data={activeAttempt}
        onFinish={async (attemptId?: string) => {
          setActiveAttempt(null)
          window.scrollTo({top:0})
          list.reload()
          history.reload()
          if (attemptId) {
            setLastAttemptId(attemptId)
            await openResult(attemptId)
          }
        }}
      />
    )
  }

  if (viewingResult) {
    // fresh=true only when this result screen follows a JUST-finished attempt
    // (lastAttemptId still matches) — otherwise it's a history re-view and
    // must not re-award XP (2026-12-15 bug-hunt fix).
    return (
      <ResultScreen
        data={viewingResult}
        onBack={() => { setViewingResult(null); setLastAttemptId(null); window.scrollTo({top:0}) }}
        fresh={!!lastAttemptId && viewingResult.attempt.id === lastAttemptId}
      />
    )
  }

  return (
    <ExamListView
      list={list}
      history={history}
      loggedIn={loggedIn}
      authChecked={authChecked}
      onStart={startExam}
      onOpenResult={openResult}
      onRequireAuth={onRequireAuth}
      onGuestStart={(d)=>{setGuestAttempt(d); window.scrollTo({top:0})}}
    />
  )
}

// ---------- Tests home / Custom list / PYQ list / Create wizard ----------
// Marks-style flow, original design: home cards → custom-test list →
// 4-step create wizard; PYQ papers get their own screen. Everything is
// free — no premium locks anywhere in this flow.
type TestsScreen = 'home' | 'custom' | 'pyq' | 'wizard'

interface PoolEstimate {
  poolBySubject: Partial<Record<SubjectKey, number>>
  poolTotal: number
  requestedBySubject: Partial<Record<SubjectKey, number>>
  requestedTotal: number
  warnings: string[]
}

function ScreenHeader({ title, sub, onBack, action }: {
  title: string; sub?: string; onBack: () => void; action?: ReactNode
}) {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 items-start gap-3">
        <Button variant="outline" size="icon" className="h-11 w-11 shrink-0 rounded-full border-border/80 bg-background/40 backdrop-blur hover:border-indigo-400/50 hover:bg-indigo-500/[0.06] focus-visible:ring-2 focus-visible:ring-cyan-400/70" onClick={onBack} aria-label="Back to Tests">
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div>
          <h1 className="break-words font-display text-3xl font-bold tracking-tight">{title}</h1>
          {sub && <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted-foreground">{sub}</p>}
        </div>
      </div>
      {action}
    </div>
  )
}

const SOURCE_CHIPS: { key: AttemptStateFilter; label: string; sub: string }[] = [
  { key: 'all', label: 'All questions', sub: 'Whole PYQ bank' },
  { key: 'incorrect', label: 'Incorrect', sub: 'Ones you got wrong' },
  { key: 'unattempted', label: 'Unattempted', sub: 'Never seen before' },
  { key: 'bookmarked', label: 'Bookmarked', sub: 'Your saved questions' },
]
const PER_SUBJECT_CHIPS = [5, 10, 15, 20, 25, 30]
const MINUTES_PER_QUESTION = 2.4 // JEE Main: 180 min / 75 questions


const SESSION_MONTHS: { month: number; label: string }[] = [
  { month: 1, label: 'Jan session' },
  { month: 2, label: 'Feb' },
  { month: 3, label: 'Mar' },
  { month: 4, label: 'Apr session' },
  { month: 6, label: 'Jun' },
  { month: 7, label: 'Jul' },
  { month: 8, label: 'Aug' },
  { month: 9, label: 'Sep' },
]

/**
 * Exact-paper picker: search + year/session narrowing over the 164 real
 * papers, checkbox list (top matches), selected papers always shown as
 * removable chips so a pick never hides inside the scroll list.
 */
function PaperPicker({ papers, selected, onToggle, onClear, subjectKey, ariaLabel }: {
  papers: PyqPaper[]
  selected: PaperFilter[]
  onToggle: (p: PaperFilter) => void
  onClear: () => void
  subjectKey?: SubjectKey
  ariaLabel: string
}) {
  const [search, setSearch] = useState('')
  const [year, setYear] = useState<number | null>(null)
  const [month, setMonth] = useState<number | null>(null)
  const selectedKeys = new Set(selected.map(paperFilterKey))
  const years = [...new Set(papers.map((p) => p.year))].sort((a, b) => b - a)
  const months = SESSION_MONTHS.filter((m) => papers.some((p) => Number(p.date.slice(5, 7)) === m.month))
  const q = search.trim().toLowerCase()
  const matches = papers.filter((p) =>
    (year == null || p.year === year) &&
    (month == null || Number(p.date.slice(5, 7)) === month) &&
    (!q || paperLabel(p).toLowerCase().includes(q) || p.date.includes(q) || String(p.year).includes(q))
  )
  const subjectCount = (p: PyqPaper) => subjectKey ? (p.subjects[subjectKey] ?? 0) : p.total
  return (
    <div>
      {selected.length > 0 && (
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          {selected.map((p) => (
            <button key={paperFilterKey(p)} type="button" onClick={() => onToggle(p)}
              aria-label={`Remove paper ${paperLabel(p as PyqPaper)}`}
              className="min-h-9 rounded-full bg-gradient-to-r from-indigo-700 to-cyan-700 px-3 py-1 text-xs font-semibold text-white shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80">
              {paperLabel(p as PyqPaper)} ✕
            </button>
          ))}
          <Button variant="ghost" size="sm" className="h-9 rounded-full px-3 font-semibold" onClick={onClear}>Clear papers</Button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Input aria-label={ariaLabel} placeholder="Search papers — e.g. 8 Apr 2026, Evening…"
          value={search} onChange={(e) => setSearch(e.target.value)}
          className="h-11 w-full min-w-0 rounded-full border-border/80 bg-background/50 px-4 shadow-inner focus-visible:ring-cyan-400/60 sm:max-w-[300px]" />
        <span className="text-xs text-muted-foreground">
          {selected.length ? `${selected.length} paper${selected.length > 1 ? 's' : ''} selected · ` : ''}{matches.length} match{matches.length === 1 ? '' : 'es'}
        </span>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Filter papers by year">
        <BuilderChip active={year == null} onClick={() => setYear(null)}>All years</BuilderChip>
        {years.map((y) => (
          <BuilderChip key={y} active={year === y} onClick={() => setYear(year === y ? null : y)}>{y}</BuilderChip>
        ))}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-1.5" aria-label="Filter papers by session">
        <BuilderChip active={month == null} onClick={() => setMonth(null)}>All sessions</BuilderChip>
        {months.map((m) => (
          <BuilderChip key={m.month} active={month === m.month} onClick={() => setMonth(month === m.month ? null : m.month)}>{m.label}</BuilderChip>
        ))}
      </div>
      <div className="mt-2 max-h-56 overflow-y-auto rounded-[1.25rem] border border-border/70 bg-background/25 p-2">
        {papers.length === 0 && <p className="px-2 py-3 text-sm text-muted-foreground" role="status">Loading papers…</p>}
        {papers.length > 0 && matches.length === 0 && (
          <p className="px-2 py-3 text-sm text-muted-foreground">No paper matches — clear the search, year or session filter.</p>
        )}
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {matches.slice(0, 40).map((p) => {
            const pf: PaperFilter = { year: p.year, date: p.date, shift: p.shift }
            const checked = selectedKeys.has(paperFilterKey(pf))
            return (
              <label key={paperFilterKey(pf)}
                className={cn('flex min-h-11 cursor-pointer items-start gap-2.5 rounded-2xl border px-3 py-2.5 text-sm leading-snug transition-colors focus-within:ring-2 focus-within:ring-cyan-400/70',
                  checked ? 'border-indigo-400/50 bg-indigo-500/[0.08]' : 'border-border/60 bg-background/25 hover:border-indigo-400/40')}>
                <Checkbox checked={checked} onCheckedChange={() => onToggle(pf)} className="mt-0.5 h-4 w-4 shrink-0" />
                <span className="leading-tight">
                  {paperLabel(p)}
                  <span className="ml-1 text-xs text-muted-foreground">
                    ({subjectKey ? `${subjectCount(p)} in this subject` : `${p.total} Q`})
                  </span>
                </span>
              </label>
            )
          })}
        </div>
        {matches.length > 40 && (
          <p className="px-2 pt-2 text-xs text-muted-foreground">Showing first 40 of {matches.length} — search or pick a year/session to narrow down.</p>
        )}
      </div>
    </div>
  )
}

/** 4-step Create Your Own Test wizard (JEE Main only). */
function CreateTestWizard({ seed, onCancel, onCreated }: {
  seed: SavedConfig | null
  onCancel: () => void
  onCreated: (examId: string, start: boolean, warnings: string[]) => void
}) {
  const { t } = useLanguage()
  const cfg = seed?.config ?? {}
  const [step, setStep] = useState(1)
  const [title, setTitle] = useState('')
  const [subjects, setSubjects] = useState<SubjectKey[]>(
    cfg.subjectKeys?.length ? cfg.subjectKeys : ['physics', 'chemistry', 'mathematics']
  )
  const [chapters, setChapters] = useState<string[] | null>(null) // null = not initialised from taxonomy yet
  const [excludeOos, setExcludeOos] = useState(cfg.excludeOutOfSyllabus ?? true)
  const [chapterSearch, setChapterSearch] = useState('')
  const [source, setSource] = useState<AttemptStateFilter>(cfg.attemptState ?? 'all')
  const [perSubject, setPerSubject] = useState(
    cfg.perSubjectCount ?? (cfg.totalQuestions ? Math.max(1, Math.round(cfg.totalQuestions / Math.max(1, subjects.length))) : 10)
  )
  // Unequal per-subject counts (e.g. Physics 25 · Chemistry 15 · Maths 10).
  // Seeded from a saved setup's subjectCounts; the equal-count chips below
  // reset every subject to one number, the steppers tweak one subject.
  const [subjectCounts, setSubjectCounts] = useState<Partial<Record<SubjectKey, number>>>(
    () => ({ ...(cfg.subjectCounts ?? {}) })
  )
  const [activePattern, setActivePattern] = useState<string | null>(cfg.pattern ?? null)
  const [minutes, setMinutes] = useState(cfg.durationMinutes ?? 72)
  const [minutesTouched, setMinutesTouched] = useState(!!cfg.durationMinutes)
  const [difficulties, setDifficulties] = useState<string[]>(cfg.difficulties ?? [])
  const [types, setTypes] = useState<string[]>(cfg.types ?? [])
  const [topics, setTopics] = useState<string[]>(cfg.topics ?? [])
  const [topicSearch, setTopicSearch] = useState('')
  const [shift, setShift] = useState(cfg.shift ?? '')
  const [papers, setPapers] = useState<PaperFilter[]>(cfg.papers ?? [])
  const [subjectFilters, setSubjectFilters] = useState<Partial<Record<SubjectKey, SubjectBuilderFilters>>>(
    () => JSON.parse(JSON.stringify(cfg.subjectFilters ?? {})) as Partial<Record<SubjectKey, SubjectBuilderFilters>>
  )
  const papersApi = useApi<{ papers: PyqPaper[] }>('/api/exam/pyq-papers')
  const allPapers = papersApi.data?.papers ?? []
  const [yearMode, setYearMode] = useState<'all' | 'last3' | 'last5' | 'custom'>(
    cfg.years?.length || cfg.year ? 'custom' : cfg.yearRanges?.length ? 'custom' : 'all'
  )
  const [customYears, setCustomYears] = useState<number[]>(
    cfg.years?.length ? cfg.years : cfg.year ? [cfg.year]
      : (cfg.yearRanges ?? []).flatMap((r) => Array.from({ length: r.to - r.from + 1 }, (_, i) => r.from + i))
  )
  const [estimate, setEstimate] = useState<PoolEstimate | null>(null)
  const [estimating, setEstimating] = useState(false)
  const [creating, setCreating] = useState<'start' | 'list' | null>(null)
  const [pickingWeak, setPickingWeak] = useState(false)
  const [saveName, setSaveName] = useState('')
  const [saving, setSaving] = useState(false)

  const taxonomyApi = useApi<{ subjects: TaxonomySubject[] }>('/api/taxonomy')
  const yearsApi = useApi<{ years: { year: number; total: number }[] }>('/api/pyq')
  const taxonomy = taxonomyApi.data?.subjects ?? null
  const years = useMemo(
    () => [...(yearsApi.data?.years ?? [])].sort((a, b) => b.year - a.year).map((y) => y.year),
    [yearsApi.data]
  )
  const maxYear = years[0] ?? new Date().getFullYear()

  const subjectChapters = useCallback((key: SubjectKey) =>
    (taxonomy?.find((s) => s.key === key)?.chapters ?? []).filter((c) => c.questionCount > 0),
  [taxonomy])
  const allSelectedChapterKeys = useMemo(
    () => subjects.flatMap((k) => subjectChapters(k).map((c) => c.key)),
    [subjects, subjectChapters]
  )

  // Initialise chapter selection once taxonomy lands: seed chapters, else all
  // (minus out-of-syllabus chapters when the toggle starts on).
  useEffect(() => {
    if (!taxonomy || chapters !== null) return
    const all = taxonomy.flatMap((s) => s.chapters.filter((c) => c.questionCount > 0))
    if (cfg.chapterKeys?.length) {
      setChapters(cfg.chapterKeys.filter((k) => all.some((c) => c.key === k)))
    } else {
      setChapters(all.filter((c) => !(excludeOos && isOutOfSyllabusChapter(c.key, c.name))).map((c) => c.key))
    }
  }, [taxonomy])

  const selectedChapters = chapters ?? []
  const countFor = (k: SubjectKey) => subjectCounts[k] ?? perSubject
  const totalQuestions = subjects.reduce((a, k) => a + countFor(k), 0)
  const totalMarks = totalQuestions * 4
  const equalCount = subjects.length && subjects.every((k) => countFor(k) === countFor(subjects[0]))
    ? countFor(subjects[0]) : null
  /** Counts actually sent to the server (selected subjects only). */
  const effectiveCounts = (): Partial<Record<SubjectKey, number>> =>
    Object.fromEntries(subjects.map((k) => [k, countFor(k)]))
  const recommendedMinutes = Math.max(5, Math.round((totalQuestions * MINUTES_PER_QUESTION) / 5) * 5)

  useEffect(() => {
    if (!minutesTouched) setMinutes(recommendedMinutes)
  }, [recommendedMinutes, minutesTouched])

  const toggleSubject = (k: SubjectKey) => {
    setActivePattern(null)
    if (subjects.includes(k)) {
      if (subjects.length > 1) setSubjects(subjects.filter((x) => x !== k))
      return
    }
    setSubjects([...subjects, k])
    // newly added subject starts with all its chapters selected
    setChapters((cs) => {
      const cur = new Set(cs ?? [])
      for (const c of subjectChapters(k)) {
        if (!(excludeOos && isOutOfSyllabusChapter(c.key, c.name))) cur.add(c.key)
      }
      return [...cur]
    })
  }

  const toggleChapter = (key: string) =>
    setChapters((cs) => {
      const cur = cs ?? []
      return cur.includes(key) ? cur.filter((x) => x !== key) : [...cur, key]
    })

  const setSubjectChapters = (key: SubjectKey, selectAll: boolean) =>
    setChapters((cs) => {
      const cur = new Set(cs ?? [])
      for (const c of subjectChapters(key)) {
        if (selectAll && !(excludeOos && isOutOfSyllabusChapter(c.key, c.name))) cur.add(c.key)
        else cur.delete(c.key)
      }
      return [...cur]
    })

  const toggleOos = (on: boolean) => {
    setExcludeOos(on)
    if (on && taxonomy) {
      const oos = new Set(
        taxonomy.flatMap((s) => s.chapters)
          .filter((c) => isOutOfSyllabusChapter(c.key, c.name))
          .map((c) => c.key)
      )
      setChapters((cs) => (cs ?? []).filter((k) => !oos.has(k)))
    }
  }

  const togglePaper = (list: PaperFilter[], p: PaperFilter): PaperFilter[] =>
    list.some((x) => paperFilterKey(x) === paperFilterKey(p))
      ? list.filter((x) => paperFilterKey(x) !== paperFilterKey(p))
      : [...list, p].slice(0, 24)
  const patchSubjectFilter = (k: SubjectKey, patch: Partial<SubjectBuilderFilters>) =>
    setSubjectFilters((m) => {
      const next = { ...(m[k] ?? {}), ...patch }
      for (const key of Object.keys(next) as (keyof SubjectBuilderFilters)[]) {
        const v = next[key]
        if (v == null || (Array.isArray(v) && v.length === 0) || v === '') delete next[key]
      }
      const out = { ...m }
      if (Object.keys(next).length) out[k] = next
      else delete out[k]
      return out
    })
  const subjectFilterCount = (k: SubjectKey) => {
    const f = subjectFilters[k]
    if (!f) return 0
    return (f.difficulties?.length ? 1 : 0) + (f.types?.length ? 1 : 0) +
      (f.shift ? 1 : 0) + (f.years?.length ? 1 : 0) + (f.papers?.length ? 1 : 0)
  }

  const buildFilters = useCallback((): BuilderFilters => {
    const inScope = selectedChapters.filter((k) => allSelectedChapterKeys.includes(k))
    const isAllChapters = inScope.length >= allSelectedChapterKeys.length
    return {
      subjectKeys: subjects,
      ...(isAllChapters ? {} : { chapterKeys: inScope.slice(0, 60) }),
      ...(topics.length ? { topics } : {}),
      ...(difficulties.length ? { difficulties } : {}),
      ...(types.length ? { types } : {}),
      ...(shift ? { shift } : {}),
      ...(papers.length ? { papers } : {}),
      ...(Object.keys(subjectFilters).length
        ? { subjectFilters: Object.fromEntries(Object.entries(subjectFilters).filter(([k]) => subjects.includes(k as SubjectKey))) }
        : {}),
      ...(source !== 'all' ? { attemptState: source } : {}),
      ...(excludeOos ? { excludeOutOfSyllabus: true } : {}),
      ...(yearMode === 'last3' ? { yearRanges: [{ from: maxYear - 2, to: maxYear }] } : {}),
      ...(yearMode === 'last5' ? { yearRanges: [{ from: maxYear - 4, to: maxYear }] } : {}),
      ...(yearMode === 'custom' && customYears.length ? { years: [...customYears].sort((a, b) => a - b) } : {}),
    }
  }, [subjects, selectedChapters, allSelectedChapterKeys, topics, difficulties, types, shift, papers, subjectFilters, source, excludeOos, yearMode, customYears, maxYear])

  // Live pool estimate on the preview step (dry-run, creates nothing).
  useEffect(() => {
    if (step !== 4) return
    let alive = true
    setEstimating(true)
    const t = setTimeout(() => {
      api<{ estimate: PoolEstimate }>('/api/exam/list', {
        dryRun: true,
        filters: buildFilters(),
        perSubjectCount: perSubject,
        subjectCounts: effectiveCounts(),
      })
        .then((r) => alive && setEstimate(r.estimate))
        .catch(() => alive && setEstimate(null))
        .finally(() => alive && setEstimating(false))
    }, 350)
    return () => { alive = false; clearTimeout(t) }
  }, [step, buildFilters, perSubject, subjectCounts, subjects])

  const availableTopics = useMemo(() => {
    if (!taxonomy) return []
    const inScope = new Set(selectedChapters)
    const map = new Map<string, number>()
    for (const s of taxonomy) {
      if (!subjects.includes(s.key)) continue
      for (const c of s.chapters) {
        if (inScope.size && !inScope.has(c.key)) continue
        for (const t of c.subtopics ?? []) map.set(t.name, (map.get(t.name) ?? 0) + t.questionCount)
      }
    }
    return [...map.entries()]
      .map(([name, questionCount]) => ({ name, questionCount }))
      .sort((a, b) => b.questionCount - a.questionCount || a.name.localeCompare(b.name))
  }, [taxonomy, subjects, selectedChapters])

  const chaptersMissingSubject = subjects.some(
    (k) => subjectChapters(k).length > 0 && !subjectChapters(k).some((c) => selectedChapters.includes(c.key))
  )
  const canNext =
    step === 1 ? subjects.length > 0
    : step === 2 ? !!taxonomy && !chaptersMissingSubject
    : step === 3 ? totalQuestions > 0 && minutes >= 5
    : true

  const autoTitle = () => {
    const names = subjects.map((k) => SUBJECT_CHIPS.find((s) => s.key === k)?.label ?? k)
    return `${names.join(' + ')} custom test · ${totalQuestions} Q`
  }

  const generate = async (start: boolean) => {
    setCreating(start ? 'start' : 'list')
    try {
      const r = await api<{ examId: string; warnings: string[] }>('/api/exam/list', {
        title: title.trim() || autoTitle(),
        kind: 'custom',
        durationMinutes: minutes,
        perSubjectCount: perSubject,
        subjectCounts: effectiveCounts(),
        totalQuestions,
        // Pattern presets use true NTA composition (20 MCQ + 5 numerical
        // per subject at full length, scaled for half/sprint).
        ...(activePattern && activePattern !== 'weak' ? { composition: 'nta' } : {}),
        filters: buildFilters(),
      })
      onCreated(r.examId, start, r.warnings ?? [])
    } catch (e) {
      toast({ title: 'Generation failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setCreating(null)
    }
  }

  const saveConfig = async () => {
    const name = saveName.trim()
    if (!name) return
    setSaving(true)
    try {
      await api('/api/exam/configs', {
        name,
        config: { ...buildFilters(), perSubjectCount: perSubject, subjectCounts: effectiveCounts(), totalQuestions, durationMinutes: minutes, ...(activePattern ? { pattern: activePattern } : {}) },
      })
      toast({ title: 'Configuration saved', description: `Load "${name}" any time from Custom Tests.` })
      setSaveName('')
    } catch (e) {
      toast({ title: 'Could not save configuration', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setSaving(false)
    }
  }

  const pickWeakest = async (): Promise<number> => {
    setPickingWeak(true)
    try {
      // /api/stats wraps everything in { stats: { chapters } } — reading
      // s.chapters directly always found nothing ("not enough history").
      const s = await api<{ stats?: { chapters?: { key: string; attempted: number; accuracy: number }[] } }>('/api/stats')
      const weak = new Set(
        (s.stats?.chapters ?? []).filter((c) => c.attempted >= 3)
          .sort((a, b) => a.accuracy - b.accuracy).slice(0, 5).map((c) => c.key)
      )
      // Weak chapters may sit in subjects not currently selected — widen to
      // every subject that owns one so the drill is never silently empty.
      const allKeys = (taxonomy ?? []).flatMap((sub) => sub.chapters.map((c) => c.key))
      const pick = allKeys.filter((k) => weak.has(k))
      if (pick.length) {
        const owners = (taxonomy ?? [])
          .filter((sub) => sub.chapters.some((c) => pick.includes(c.key)))
          .map((sub) => sub.key)
        if (owners.length) setSubjects(owners)
        setChapters(pick)
        toast({ title: `Selected your ${pick.length} weakest chapters`, description: 'Based on your practice and mock accuracy.' })
        return owners.length || subjects.length
      }
      toast({ title: 'Not enough history yet', description: 'Attempt a few questions first, then this builds a drill from your weakest chapters.' })
      return 0
    } catch (e) {
      toast({ title: 'Could not load your weak chapters', description: (e as Error).message, variant: 'destructive' })
      return 0
    } finally {
      setPickingWeak(false)
    }
  }

  // ---------- one-tap pattern presets (set wizard state, still tweakable) ----------
  const applyPattern = async (key: 'full' | 'half' | 'sprint' | 'weak') => {
    const all: SubjectKey[] = ['physics', 'chemistry', 'mathematics']
    const selectAllChapters = () => {
      if (!taxonomy) return
      setChapters(
        taxonomy.flatMap((sub) => sub.chapters.filter((c) => c.questionCount > 0))
          .filter((c) => !(excludeOos && isOutOfSyllabusChapter(c.key, c.name)))
          .map((c) => c.key)
      )
    }
    if (key === 'weak') {
      setPerSubject(10)
      setSubjectCounts({})
      setMinutesTouched(true)
      setSource('all')
      const ownerCount = await pickWeakest()
      // 10 questions/subject at JEE pace (2.4 min/Q) for the subjects
      // that actually own a weak chapter — 72 min when all three do.
      if (ownerCount > 0) setMinutes(ownerCount * 24)
      setActivePattern(ownerCount > 0 ? 'weak' : null)
      return
    }
    const spec = {
      full: { per: 25, minutes: 180 },
      half: { per: 12, minutes: 90 },
      sprint: { per: 5, minutes: 30 },
    }[key]
    setSubjects(all)
    selectAllChapters()
    setPerSubject(spec.per)
    setSubjectCounts({})
    setMinutesTouched(true)
    setMinutes(spec.minutes)
    setSource('all')
    setActivePattern(key)
  }

  const stepLabels = ['Subjects', 'Chapters', 'Questions', 'Years & preview']
  const previewChips = [
    'JEE Main',
    ...subjects.map((k) => SUBJECT_CHIPS.find((s) => s.key === k)?.label ?? k),
    ...(step >= 2 && taxonomy ? [`${selectedChapters.filter((k) => allSelectedChapterKeys.includes(k)).length} chapters`] : []),
    ...(step >= 3 ? [`${totalQuestions} questions`, `${totalMarks} marks`, `${minutes} min`] : []),
    ...(papers.length ? [`${papers.length} exact paper${papers.length > 1 ? 's' : ''}`] : []),
    ...subjects.filter((k) => subjectFilterCount(k) > 0)
      .map((k) => `${SUBJECT_CHIPS.find((x) => x.key === k)?.label} specific`),
  ]

  return (
    <div>
      <ScreenHeader
        title="Create your own test"
        sub="JEE Main · built from real previous-year questions · free, no locks"
        onBack={onCancel}
      />

      {/* progress */}
      <ol className="mb-5 grid grid-cols-2 gap-2 rounded-[1.5rem] border border-border/60 bg-muted/25 p-2 backdrop-blur lg:grid-cols-4" aria-label="Wizard steps">
        {stepLabels.map((label, i) => {
          const n = i + 1
          return (
            <li key={label}>
              <button
                type="button"
                disabled={n > step}
                onClick={() => n < step && setStep(n)}
                className={cn(
                  'flex min-h-11 w-full items-center justify-center gap-2 whitespace-normal break-words rounded-full border px-3 py-2 text-center text-sm font-semibold transition-[color,background-color,border-color,box-shadow,transform] duration-200 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed',
                  n === step ? 'border-transparent bg-gradient-to-r from-indigo-700 to-cyan-700 text-white shadow-md shadow-indigo-500/25'
                    : n < step ? 'border-cyan-400/40 bg-cyan-500/10 text-cyan-700 hover:bg-cyan-500/15 dark:text-cyan-300'
                    : 'border-transparent text-muted-foreground'
                )}
                aria-current={n === step ? 'step' : undefined}
              >
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-current/15 font-mono text-xs font-bold ring-1 ring-current/20">
                  {n < step ? <Check className="h-3.5 w-3.5" /> : n}
                </span>
                {label}
              </button>
            </li>
          )
        })}
      </ol>

      <div className="mb-5 flex flex-wrap gap-1.5" aria-label="Test preview">
        {previewChips.map((chip) => (
          <Badge key={chip} variant="secondary" className="rounded-full border border-indigo-400/25 bg-indigo-500/10 px-3 py-1 font-semibold text-indigo-700 dark:text-cyan-200">{chip}</Badge>
        ))}
        {excludeOos && <Badge variant="outline" className="rounded-full border-amber-400/40 bg-amber-400/10 px-3 py-1 font-semibold text-amber-700 dark:text-amber-300">Current syllabus only</Badge>}
      </div>

      <Card className="rounded-[1.5rem] border border-border/70 bg-card/60 bg-gradient-to-br from-indigo-500/[0.05] via-transparent to-cyan-500/[0.04] shadow-[0_14px_40px_-24px_rgba(15,23,42,0.5)] backdrop-blur-xl py-0">
        <CardContent className="p-5 sm:p-7">
          {step === 1 && (
            <div className="space-y-5">
              <div>
                <Label className="mb-1 block text-sm font-bold tracking-tight">{t('mock.patternPresets')}</Label>
                <p className="mb-2.5 text-xs text-muted-foreground">{t('mock.patternPresetsDesc')} {t('mock.everythingFreeDesc')}</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {([
                    { key: 'full', title: t('mock.presetFullLength'), desc: t('mock.presetFullLengthDesc') },
                    { key: 'half', title: t('mock.presetHalf'), desc: t('mock.presetHalfDesc') },
                    { key: 'sprint', title: t('mock.presetSprint'), desc: t('mock.presetSprintDesc') },
                    { key: 'weak', title: t('mock.presetWeakDrill'), desc: t('mock.presetWeakDrillDesc') },
                  ] as const).map((preset) => (
                    <button
                      key={preset.key}
                      type="button"
                      aria-pressed={activePattern === preset.key}
                      disabled={preset.key === 'weak' && (pickingWeak || !taxonomy)}
                      onClick={() => void applyPattern(preset.key)}
                      className={cn(
                        'min-h-20 rounded-[1.5rem] border p-4 text-left transition-[color,background-color,border-color,box-shadow,transform] duration-200 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-70',
                        activePattern === preset.key ? 'border-indigo-400/70 bg-gradient-to-br from-indigo-500/[0.16] to-cyan-500/[0.08] shadow-lg shadow-indigo-500/10 ring-1 ring-indigo-400/40' : 'border-border/80 bg-background/30 backdrop-blur hover:-translate-y-0.5 hover:border-indigo-400/50 motion-reduce:hover:translate-y-0'
                      )}
                    >
                      <span className="flex items-center justify-between text-sm font-semibold">
                        {preset.title}
                        {preset.key === 'weak' && pickingWeak
                          ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" />
                          : activePattern === preset.key && <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gradient-to-r from-indigo-700 to-cyan-700 text-white shadow-md shadow-indigo-500/25"><Check className="h-3.5 w-3.5" /></span>}
                      </span>
                      <span className="mt-0.5 block text-xs text-muted-foreground">{preset.desc}</span>
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <Label className="mb-2.5 block text-sm font-bold tracking-tight">Exam</Label>
                <div className="flex flex-wrap gap-2">
                  <BuilderChip active onClick={() => {}}>JEE Main</BuilderChip>
                </div>
                <p className="mt-1.5 text-xs text-muted-foreground">Fixed — JEE Nexus tests follow the JEE Main pattern (+4/−1).</p>
              </div>
              <div>
                <Label className="mb-2.5 block text-sm font-bold tracking-tight">Subjects <span className="font-normal text-muted-foreground">(pick one or more)</span></Label>
                <div className="grid gap-2 sm:grid-cols-3">
                  {SUBJECT_CHIPS.map((s) => {
                    const active = subjects.includes(s.key)
                    const count = taxonomy?.find((t) => t.key === s.key)?.chapters
                      .reduce((a, c) => a + c.questionCount, 0)
                    return (
                      <button
                        key={s.key}
                        type="button"
                        aria-pressed={active}
                        onClick={() => toggleSubject(s.key)}
                        className={cn(
                          'min-h-24 rounded-[1.5rem] border p-5 text-left transition-[color,background-color,border-color,box-shadow,transform] duration-200 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                          active ? 'border-indigo-400/70 bg-gradient-to-br from-indigo-500/[0.16] to-cyan-500/[0.08] shadow-lg shadow-indigo-500/10 ring-1 ring-indigo-400/40' : 'border-border/80 bg-background/30 backdrop-blur hover:-translate-y-0.5 hover:border-indigo-400/50 motion-reduce:hover:translate-y-0'
                        )}
                      >
                        <span className="flex items-center justify-between font-semibold">
                          {s.label}
                          {active && <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gradient-to-r from-indigo-700 to-cyan-700 text-white shadow-md shadow-indigo-500/25"><Check className="h-3.5 w-3.5" /></span>}
                        </span>
                        <span className="mt-1 block text-xs text-muted-foreground">
                          {count != null ? t('mock.pyqsInBank', { n: count.toLocaleString('en-IN') }) : t('common.loading')}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="wizard-title">Test name <span className="font-normal text-muted-foreground">(optional)</span></Label>
                <Input id="wizard-title" placeholder={autoTitle()} value={title} onChange={(e) => setTitle(e.target.value)} className="h-12 rounded-2xl border-border/80 bg-background/50 shadow-inner focus-visible:ring-cyan-400/60" />
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[1.25rem] border border-border/70 bg-background/30 p-3.5 backdrop-blur">
                <div className="min-w-0">
                  <p className="text-sm font-medium">Don&apos;t include out-of-syllabus questions</p>
                  <p className="text-xs text-muted-foreground">{OUT_OF_SYLLABUS_NOTE}</p>
                </div>
                <Switch checked={excludeOos} onCheckedChange={toggleOos} aria-label="Don't include out-of-syllabus questions" />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  aria-label="Search chapters"
                  placeholder="Search chapters…"
                  value={chapterSearch}
                  onChange={(e) => setChapterSearch(e.target.value)}
                  className="h-11 w-full min-w-0 rounded-full border-border/80 bg-background/50 px-4 shadow-inner focus-visible:ring-cyan-400/60 sm:max-w-[260px]"
                />
                <Button variant="outline" size="sm" className="h-auto min-h-11 whitespace-normal rounded-full border-border/80 bg-background/40 backdrop-blur hover:border-indigo-400/50 hover:bg-indigo-500/[0.06] focus-visible:ring-2 focus-visible:ring-cyan-400/70" disabled={pickingWeak} onClick={pickWeakest}>
                  {pickingWeak ? <Loader2 className="mr-2 h-3.5 w-3.5 motion-safe:animate-spin" /> : <Target className="mr-2 h-3.5 w-3.5" />}
                  Weakest chapters
                </Button>
                <span className="text-xs text-muted-foreground">
                  {selectedChapters.filter((k) => allSelectedChapterKeys.includes(k)).length} of {allSelectedChapterKeys.length} chapters selected
                </span>
              </div>
              {taxonomyApi.loading && <Skeleton className="rounded-[1.5rem] h-40 w-full" />}
              {taxonomyApi.error && <p className="text-sm text-rose-600 dark:text-rose-400">{taxonomyApi.error}</p>}
              {taxonomy && subjects.map((key) => {
                const subject = taxonomy.find((s) => s.key === key)
                const q = chapterSearch.trim().toLowerCase()
                const chaptersForSubject = subjectChapters(key)
                  .filter((c) => !q || c.name.toLowerCase().includes(q) || (c.unit ?? '').toLowerCase().includes(q))
                const units = new Map<string, typeof chaptersForSubject>()
                for (const c of chaptersForSubject) {
                  const unit = c.unit ?? 'Chapters'
                  units.set(unit, [...(units.get(unit) ?? []), c])
                }
                const selectedCount = subjectChapters(key).filter((c) => selectedChapters.includes(c.key)).length
                return (
                  <div key={key} className="rounded-[1.5rem] border border-border/70 bg-background/25 p-4 backdrop-blur sm:p-5">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-semibold">{subject?.name ?? key}
                        <span className="ml-2 text-xs font-normal text-muted-foreground">{selectedCount}/{subjectChapters(key).length} chapters</span>
                      </h3>
                      <span className="flex gap-1.5">
                        <Button variant="ghost" size="sm" className="h-9 rounded-full px-3 font-semibold text-indigo-600 hover:bg-indigo-500/10 dark:text-cyan-300" onClick={() => setSubjectChapters(key, true)}>Select all</Button>
                        <Button variant="ghost" size="sm" className="h-9 rounded-full px-3 font-semibold" onClick={() => setSubjectChapters(key, false)}>Clear</Button>
                      </span>
                    </div>
                    {selectedCount === 0 && (
                      <p className="mb-2 text-xs text-amber-700 dark:text-amber-300">Pick at least one chapter for this subject, or remove it in step 1.</p>
                    )}
                    {[...units.entries()].map(([unit, unitChapters]) => (
                      <div key={unit} className="mb-3 last:mb-0">
                        <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{unit}</p>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {unitChapters.map((c) => {
                            const oos = isOutOfSyllabusChapter(c.key, c.name)
                            const disabled = oos && excludeOos
                            return (
                              <label key={c.key} className={cn('flex min-h-11 items-start gap-2.5 rounded-2xl border px-3 py-2.5 text-sm leading-snug transition-[color,background-color,border-color,box-shadow,transform] duration-200 motion-reduce:transition-none focus-within:ring-2 focus-within:ring-cyan-400/70', selectedChapters.includes(c.key) ? 'border-indigo-400/50 bg-indigo-500/[0.08]' : 'border-border/60 bg-background/25 hover:border-indigo-400/40', disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer')}>
                                <Checkbox
                                  checked={selectedChapters.includes(c.key)}
                                  disabled={disabled}
                                  onCheckedChange={() => toggleChapter(c.key)}
                                  className="mt-0.5 h-4 w-4 shrink-0"
                                />
                                <span className="leading-tight">
                                  {c.name}
                                  <span className="ml-1 text-xs text-muted-foreground">({c.questionCount})</span>
                                  {oos && (
                                    <Badge variant="outline" className="ml-1.5 border-amber-500/40 text-[10px] text-amber-700 dark:text-amber-300">
                                      out of syllabus
                                    </Badge>
                                  )}
                                </span>
                              </label>
                            )
                          })}
                        </div>
                      </div>
                    ))}
                    {chaptersForSubject.length === 0 && (
                      <p className="text-sm text-muted-foreground">No chapters match “{chapterSearch}”.</p>
                    )}
                  </div>
                )
              })}
            </div>
          )}

          {step === 3 && (
            <div className="space-y-5">
              <div>
                <Label className="mb-2.5 block text-sm font-bold tracking-tight">Question source</Label>
                <div className="grid gap-2 sm:grid-cols-2">
                  {SOURCE_CHIPS.map((s) => (
                    <button
                      key={s.key}
                      type="button"
                      aria-pressed={source === s.key}
                      onClick={() => setSource(s.key)}
                      className={cn(
                        'min-h-20 rounded-[1.5rem] border p-4 text-left transition-[color,background-color,border-color,box-shadow,transform] duration-200 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                        source === s.key ? 'border-indigo-400/70 bg-gradient-to-br from-indigo-500/[0.16] to-cyan-500/[0.08] shadow-lg shadow-indigo-500/10 ring-1 ring-indigo-400/40' : 'border-border/80 bg-background/30 backdrop-blur hover:-translate-y-0.5 hover:border-indigo-400/50 motion-reduce:hover:translate-y-0'
                      )}
                    >
                      <span className="flex items-center justify-between text-sm font-semibold">
                        {s.label}
                        {source === s.key && <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gradient-to-r from-indigo-700 to-cyan-700 text-white shadow-md shadow-indigo-500/25"><Check className="h-3.5 w-3.5" /></span>}
                      </span>
                      <span className="mt-0.5 block text-xs text-muted-foreground">{s.sub}</span>
                    </button>
                  ))}
                </div>
                {source !== 'all' && (
                  <p className="mt-1.5 text-xs text-muted-foreground">
                    Drawn from your own history — if too few match, the preview step shows the real pool before you generate.
                  </p>
                )}
              </div>

              <div>
                <Label className="mb-2.5 block text-sm font-bold tracking-tight">{t('mock.perSubjectCounts')}</Label>
                <p className="mb-2 text-xs text-muted-foreground">{t('mock.equalForAll')}</p>
                <div className="flex flex-wrap gap-2">
                  {PER_SUBJECT_CHIPS.map((n) => (
                    <BuilderChip key={n} active={equalCount === n} onClick={() => { setPerSubject(n); setSubjectCounts({}); setActivePattern(null) }}>{n}</BuilderChip>
                  ))}
                </div>
                <div className="mt-3 grid gap-2 sm:grid-cols-3">
                  {subjects.map((k) => {
                    const label = SUBJECT_CHIPS.find((x) => x.key === k)?.label ?? k
                    const count = countFor(k)
                    const setCount = (n: number) => {
                      setSubjectCounts((m) => ({ ...m, [k]: Math.min(30, Math.max(1, n)) }))
                      setActivePattern(null)
                    }
                    return (
                      <div key={k} className="rounded-[1.25rem] border border-border/70 bg-background/30 p-3 backdrop-blur">
                        <p className="text-xs font-semibold">{label}</p>
                        <div className="mt-2 flex items-center justify-between gap-1">
                          <Button variant="outline" size="icon" className="h-10 w-10 shrink-0 rounded-full" aria-label={`One less ${label} question`} disabled={count <= 1} onClick={() => setCount(count - 1)}>
                            <Minus className="h-4 w-4" />
                          </Button>
                          <span className="min-w-10 text-center font-mono text-xl font-bold tabular-nums" aria-label={`${label}: ${count} questions`}>{count}</span>
                          <Button variant="outline" size="icon" className="h-10 w-10 shrink-0 rounded-full" aria-label={`One more ${label} question`} disabled={count >= 30} onClick={() => setCount(count + 1)}>
                            <Plus className="h-4 w-4" />
                          </Button>
                        </div>
                        <p className="mt-1 text-center text-[11px] text-muted-foreground">{count * 4} marks</p>
                      </div>
                    )
                  })}
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  {subjects.map((k) => `${SUBJECT_CHIPS.find((x) => x.key === k)?.label ?? k} ${countFor(k)}`).join(' · ')}
                  {' = '}<strong className="text-foreground">{totalQuestions} questions · {totalMarks} marks</strong> (+4 per question)
                </p>
              </div>

              <div>
                <Label className="mb-2.5 block text-sm font-bold tracking-tight">Duration</Label>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-1 rounded-full border border-border/70 bg-background/40 p-1 backdrop-blur">
                    <Button variant="outline" size="icon" className="h-10 w-10 rounded-full border-transparent bg-transparent shadow-none hover:bg-indigo-500/10" aria-label="5 minutes less"
                      onClick={() => { setMinutesTouched(true); setMinutes((m) => Math.max(5, m - 5)) }}>
                      <Minus className="h-4 w-4" />
                    </Button>
                    <span className="min-w-[104px] text-center font-mono text-xl font-bold tabular-nums">
                      <Clock className="mr-1 inline h-4 w-4 text-muted-foreground" />{minutes} min
                    </span>
                    <Button variant="outline" size="icon" className="h-10 w-10 rounded-full border-transparent bg-transparent shadow-none hover:bg-indigo-500/10" aria-label="5 minutes more"
                      onClick={() => { setMinutesTouched(true); setMinutes((m) => Math.min(240, m + 5)) }}>
                      <Plus className="h-4 w-4" />
                    </Button>
                  </div>
                  <span className="text-sm text-muted-foreground">
                    Recommended: <strong className="text-foreground">{recommendedMinutes} min</strong> ({MINUTES_PER_QUESTION} min/question, JEE Main pace)
                  </span>
                  {minutes !== recommendedMinutes && (
                    <Button variant="ghost" size="sm" onClick={() => { setMinutesTouched(false); setMinutes(recommendedMinutes) }}>
                      Use recommended
                    </Button>
                  )}
                </div>
              </div>

              <details open className="group rounded-[1.5rem] border border-border/70 bg-background/25 p-4 backdrop-blur sm:p-5">
                <summary className="flex min-h-11 cursor-pointer list-none items-center rounded-full px-2 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-background">{t('mock.moreFilters')} <span className="font-normal text-muted-foreground">{t('mock.moreFiltersDesc')}</span></summary>
                <div className="mt-4 space-y-4">
                  <div className="grid gap-4 sm:grid-cols-3">
                    <div>
                      <Label className="mb-2.5 block text-sm font-bold tracking-tight">Difficulty</Label>
                      <div className="flex flex-wrap gap-2">
                        {DIFFICULTY_CHIPS.map((d) => (
                          <BuilderChip key={d.key} active={difficulties.includes(d.key)}
                            onClick={() => setDifficulties((a) => a.includes(d.key) ? a.filter((x) => x !== d.key) : [...a, d.key])}>
                            {d.label}
                          </BuilderChip>
                        ))}
                      </div>
                    </div>
                    <div>
                      <Label className="mb-2.5 block text-sm font-bold tracking-tight">Question type</Label>
                      <div className="flex flex-wrap gap-2">
                        {TYPE_CHIPS.map((t) => (
                          <BuilderChip key={t.key} active={types.includes(t.key)}
                            onClick={() => setTypes((a) => a.includes(t.key) ? a.filter((x) => x !== t.key) : [...a, t.key])}>
                            {t.label}
                          </BuilderChip>
                        ))}
                      </div>
                    </div>
                    <div>
                      <Label className="mb-2.5 block text-sm font-bold tracking-tight">Shift</Label>
                      <div className="flex flex-wrap gap-2">
                        <BuilderChip active={!shift} onClick={() => setShift('')}>Any</BuilderChip>
                        {SHIFT_CHIPS.map((s) => (
                          <BuilderChip key={s.key} active={shift === s.key} onClick={() => setShift(shift === s.key ? '' : s.key)}>
                            {s.label}
                          </BuilderChip>
                        ))}
                      </div>
                    </div>
                  </div>
                  {availableTopics.length > 0 && (
                    <div>
                      <Label className="mb-2.5 block text-sm font-bold tracking-tight">
                        Topics {topics.length > 0 && <span className="font-bold text-indigo-600 dark:text-cyan-300">({topics.length} selected)</span>}
                      </Label>
                      <Input aria-label="Search topics" placeholder="Search topics…" value={topicSearch}
                        onChange={(e) => setTopicSearch(e.target.value)} className="mb-2 h-11 w-full min-w-0 rounded-full border-border/80 bg-background/50 px-4 shadow-inner sm:max-w-[240px]" />
                      <div className="max-h-44 overflow-y-auto rounded-[1.25rem] border border-border/70 bg-background/25 p-2.5">
                        <div className="flex flex-wrap gap-1.5">
                          {availableTopics
                            .filter((t) => !topicSearch.trim() || t.name.toLowerCase().includes(topicSearch.trim().toLowerCase()) || displayTopicLabel(t.name).toLowerCase().includes(topicSearch.trim().toLowerCase()))
                            .slice(0, 100)
                            .map((t) => (
                              <BuilderChip key={t.name} active={topics.includes(t.name)}
                                onClick={() => setTopics((a) => a.includes(t.name) ? a.filter((x) => x !== t.name) : [...a, t.name])}>
                                {displayTopicLabel(t.name)} <span className="ml-1 text-[11px] opacity-60">{t.questionCount}</span>
                              </BuilderChip>
                            ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </details>

              {/* Exact papers for every subject (date + shift) */}
              <div className="rounded-[1.5rem] border border-border/70 bg-background/25 p-4 backdrop-blur sm:p-5">
                <Label className="mb-1 block text-sm font-bold tracking-tight">{t('mock.exactPapers')}</Label>
                <p className="mb-3 text-xs leading-relaxed text-muted-foreground">{t('mock.exactPapersDesc')}</p>
                <PaperPicker
                  papers={allPapers}
                  selected={papers}
                  onToggle={(pf) => setPapers((a) => togglePaper(a, pf))}
                  onClear={() => setPapers([])}
                  ariaLabel="Search exact papers for all subjects"
                />
                {papersApi.error && <p className="mt-2 text-sm text-rose-600 dark:text-rose-400">{papersApi.error}</p>}
              </div>

              {/* Per-subject specifics: e.g. Physics only from 8 Apr 2026
                  Evening, Chemistry hard only, Maths numerical only. */}
              <div className="rounded-[1.5rem] border border-border/70 bg-background/25 p-4 backdrop-blur sm:p-5">
                <Label className="mb-1 block text-sm font-bold tracking-tight">{t('mock.perSubjectSpecifics')}</Label>
                <p className="mb-3 text-xs leading-relaxed text-muted-foreground">{t('mock.perSubjectSpecificsDesc')}</p>
                <div className="space-y-3">
                  {subjects.map((k) => {
                    const label = SUBJECT_CHIPS.find((x) => x.key === k)?.label ?? k
                    const f = subjectFilters[k] ?? {}
                    const n = subjectFilterCount(k)
                    return (
                      <details key={k} open={n > 0} className="rounded-[1.25rem] border border-border/70 bg-background/30 p-4 backdrop-blur">
                        <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-2 rounded-full px-2 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80">
                          {label} {t('mock.onlyFrom')}
                          {n > 0
                            ? <Badge variant="secondary" className="rounded-full border border-indigo-400/25 bg-indigo-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700 dark:text-cyan-200">{n} specific</Badge>
                            : <span className="text-xs font-normal text-muted-foreground">{t('mock.usingGlobal')}</span>}
                        </summary>
                        <div className="mt-3 space-y-4">
                          <div className="grid gap-4 sm:grid-cols-3">
                            <div>
                              <Label className="mb-2 block text-xs font-bold">{label} difficulty</Label>
                              <div className="flex flex-wrap gap-1.5">
                                {DIFFICULTY_CHIPS.map((d) => (
                                  <BuilderChip key={d.key} active={(f.difficulties ?? []).includes(d.key)}
                                    onClick={() => patchSubjectFilter(k, { difficulties: (f.difficulties ?? []).includes(d.key) ? (f.difficulties ?? []).filter((x) => x !== d.key) : [...(f.difficulties ?? []), d.key] })}>
                                    {d.label}
                                  </BuilderChip>
                                ))}
                              </div>
                            </div>
                            <div>
                              <Label className="mb-2 block text-xs font-bold">{label} type</Label>
                              <div className="flex flex-wrap gap-1.5">
                                {TYPE_CHIPS.map((tp) => (
                                  <BuilderChip key={tp.key} active={(f.types ?? []).includes(tp.key)}
                                    onClick={() => patchSubjectFilter(k, { types: (f.types ?? []).includes(tp.key) ? (f.types ?? []).filter((x) => x !== tp.key) : [...(f.types ?? []), tp.key] })}>
                                    {tp.label}
                                  </BuilderChip>
                                ))}
                              </div>
                            </div>
                            <div>
                              <Label className="mb-2 block text-xs font-bold">{label} shift</Label>
                              <div className="flex flex-wrap gap-1.5">
                                <BuilderChip active={!f.shift} onClick={() => patchSubjectFilter(k, { shift: '' })}>Any</BuilderChip>
                                {SHIFT_CHIPS.map((sh) => (
                                  <BuilderChip key={sh.key} active={f.shift === sh.key}
                                    onClick={() => patchSubjectFilter(k, { shift: f.shift === sh.key ? '' : sh.key })}>
                                    {sh.label}
                                  </BuilderChip>
                                ))}
                              </div>
                            </div>
                          </div>
                          <div>
                            <Label className="mb-2 block text-xs font-bold">{label} years</Label>
                            <div className="flex flex-wrap gap-1.5">
                              {years.map((y) => (
                                <BuilderChip key={y} active={(f.years ?? []).includes(y)}
                                  onClick={() => patchSubjectFilter(k, { years: (f.years ?? []).includes(y) ? (f.years ?? []).filter((x) => x !== y) : [...(f.years ?? []), y] })}>
                                  {y}
                                </BuilderChip>
                              ))}
                              {years.length === 0 && <span className="text-xs text-muted-foreground" role="status">{t('mock.loadingYears')}</span>}
                            </div>
                          </div>
                          <div>
                            <Label className="mb-2 block text-xs font-bold">{label} {t('mock.exactPapers')}</Label>
                            <PaperPicker
                              papers={allPapers}
                              selected={f.papers ?? []}
                              onToggle={(pf) => patchSubjectFilter(k, { papers: togglePaper(f.papers ?? [], pf) })}
                              onClear={() => patchSubjectFilter(k, { papers: [] })}
                              subjectKey={k}
                              ariaLabel={`Search exact papers for ${label}`}
                            />
                          </div>
                          {n > 0 && (
                            <Button variant="ghost" size="sm" className="h-9 rounded-full px-3 font-semibold"
                              onClick={() => patchSubjectFilter(k, { difficulties: [], types: [], shift: '', years: [], papers: [] })}>
                              Clear {label} specifics
                            </Button>
                          )}
                        </div>
                      </details>
                    )
                  })}
                </div>
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-5">
              <div>
                <Label className="mb-2.5 block text-sm font-bold tracking-tight">Question years</Label>
                {(papers.length > 0 || subjects.some((k) => (subjectFilters[k]?.papers?.length ?? 0) > 0)) && (
                  <p className="mb-2 rounded-2xl border border-indigo-400/30 bg-indigo-500/10 px-3 py-2 text-xs text-indigo-800 dark:text-cyan-200">
                    {t('mock.exactPapersYearNote')}
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  <BuilderChip active={yearMode === 'all'} onClick={() => setYearMode('all')}>All years</BuilderChip>
                  <BuilderChip active={yearMode === 'last3'} onClick={() => setYearMode('last3')}>
                    Last 3 years ({maxYear - 2}–{maxYear})
                  </BuilderChip>
                  <BuilderChip active={yearMode === 'last5'} onClick={() => setYearMode('last5')}>
                    Last 5 years ({maxYear - 4}–{maxYear})
                  </BuilderChip>
                  <BuilderChip active={yearMode === 'custom'} onClick={() => setYearMode('custom')}>Custom</BuilderChip>
                </div>
                {yearMode === 'custom' && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {years.map((y) => (
                      <BuilderChip key={y} active={customYears.includes(y)}
                        onClick={() => setCustomYears((a) => a.includes(y) ? a.filter((x) => x !== y) : [...a, y])}>
                        {y}
                      </BuilderChip>
                    ))}
                    {yearsApi.loading && years.length === 0 && <span className="text-sm text-muted-foreground" role="status">{t('mock.loadingYears')}</span>}
                    {customYears.length === 0 && !yearsApi.loading && (
                      <p className="w-full text-xs text-muted-foreground">No years picked yet — that means all years.</p>
                    )}
                  </div>
                )}
              </div>

              <Separator />

              <div aria-live="polite">
                <h3 className="mb-3 break-words font-display text-xl font-bold tracking-tight">{title.trim() || autoTitle()}</h3>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-2xl border border-border/70 bg-background/40 px-3.5 py-2.5 backdrop-blur">
                    <p className="text-xs text-muted-foreground">Questions</p>
                    <p className="mt-1 bg-gradient-to-r from-indigo-700 to-cyan-700 bg-clip-text font-mono text-3xl font-bold tabular-nums text-transparent dark:from-indigo-300 dark:to-cyan-300">
                      {estimating ? '…' : estimate ? estimate.requestedTotal : totalQuestions}
                      {estimate && estimate.requestedTotal !== totalQuestions && (
                        <span className="ml-1 text-sm font-normal text-muted-foreground">of {totalQuestions} wanted</span>
                      )}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-border/70 bg-background/40 px-3.5 py-2.5 backdrop-blur">
                    <p className="text-xs text-muted-foreground">Duration</p>
                    <p className="mt-1 bg-gradient-to-r from-indigo-700 to-cyan-700 bg-clip-text font-mono text-3xl font-bold tabular-nums text-transparent dark:from-indigo-300 dark:to-cyan-300">{minutes} <span className="text-sm font-normal text-muted-foreground">min</span></p>
                  </div>
                  <div className="rounded-2xl border border-border/70 bg-background/40 px-3.5 py-2.5 backdrop-blur">
                    <p className="text-xs text-muted-foreground">{t('mock.maxMarks')}</p>
                    <p className="mt-1 bg-gradient-to-r from-indigo-700 to-cyan-700 bg-clip-text font-mono text-3xl font-bold tabular-nums text-transparent dark:from-indigo-300 dark:to-cyan-300">
                      {estimating ? '…' : (estimate ? estimate.requestedTotal : totalQuestions) * 4}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-border/70 bg-background/40 px-3.5 py-2.5 backdrop-blur">
                    <p className="text-xs text-muted-foreground">Matching pool</p>
                    <p className="mt-1 bg-gradient-to-r from-indigo-700 to-cyan-700 bg-clip-text font-mono text-3xl font-bold tabular-nums text-transparent dark:from-indigo-300 dark:to-cyan-300">
                      {estimating ? '…' : estimate ? estimate.poolTotal.toLocaleString('en-IN') : '—'}
                    </p>
                  </div>
                </div>
                {estimate && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    {subjects.map((k) =>
                      `${SUBJECT_CHIPS.find((s) => s.key === k)?.label}: ${estimate.requestedBySubject[k] ?? 0} of ${estimate.poolBySubject[k] ?? 0} matching`
                    ).join(' · ')}
                  </p>
                )}
                {estimate?.warnings.map((w, i) => (
                  <p key={i} className="mt-2 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                    <AlertTriangle className="mr-1 inline h-3 w-3" />{w}
                  </p>
                ))}
                {!estimating && !estimate && (
                  <p className="mt-2 text-xs text-muted-foreground">Pool estimate unavailable right now — generation will still only use real bank questions and warn if it has to shorten the test.</p>
                )}
              </div>

              <div className="flex flex-wrap items-end gap-2">
                <div className="space-y-1.5">
                  <Label htmlFor="wizard-save-name">Save this setup <span className="font-normal text-muted-foreground">(optional)</span></Label>
                  <Input id="wizard-save-name" placeholder="e.g. Weak chapters drill" value={saveName}
                    onChange={(e) => setSaveName(e.target.value)} className="h-11 w-full min-w-0 rounded-2xl border-border/80 bg-background/50 shadow-inner sm:w-56" />
                </div>
                <Button variant="outline" className="h-auto min-h-11 whitespace-normal rounded-full border-border/80 bg-background/40 backdrop-blur hover:border-indigo-400/50 hover:bg-indigo-500/[0.06] focus-visible:ring-2 focus-visible:ring-cyan-400/70" onClick={saveConfig} disabled={saving || !saveName.trim()}>
                  <Save className="mr-2 h-4 w-4" /> {saving ? 'Saving…' : 'Save setup'}
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="sticky bottom-3 z-10 mt-5 flex flex-wrap items-center justify-between gap-2 rounded-[1.5rem] border border-border/70 bg-card/95 p-2.5 shadow-[0_20px_50px_-22px_rgba(15,23,42,0.55)] backdrop-blur-xl sm:rounded-full">
        <Button variant="ghost" className="min-h-11 rounded-full px-4 font-semibold" onClick={() => (step === 1 ? onCancel() : setStep(step - 1))}>
          <ArrowLeft className="mr-2 h-4 w-4" /> {step === 1 ? 'Cancel' : 'Back'}
        </Button>
        {step < 4 ? (
          <Button className="h-auto min-h-11 flex-1 whitespace-normal px-6 sm:flex-none rounded-full border-0 bg-gradient-to-r from-indigo-700 via-indigo-600 to-cyan-700 font-semibold text-white shadow-lg shadow-indigo-500/25 hover:from-indigo-600 hover:to-cyan-700 focus-visible:ring-2 focus-visible:ring-cyan-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-background" onClick={() => setStep(step + 1)} disabled={!canNext}>
            Next <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        ) : (
          <div className="flex flex-1 flex-wrap gap-2 sm:flex-none">
            <Button variant="outline" className="h-auto min-h-11 flex-1 whitespace-normal px-4 sm:flex-none rounded-full border-border/80 bg-background/40 backdrop-blur hover:border-indigo-400/50 hover:bg-indigo-500/[0.06] focus-visible:ring-2 focus-visible:ring-cyan-400/70" onClick={() => generate(false)}
              disabled={creating !== null || estimating || estimate?.requestedTotal === 0}>
              {creating === 'list' ? <><Loader2 className="mr-2 h-4 w-4 motion-safe:animate-spin" /> Generating…</> : 'Generate & save to list'}
            </Button>
            <Button className="h-auto min-h-11 flex-1 whitespace-normal px-5 sm:flex-none rounded-full border-0 bg-gradient-to-r from-indigo-700 via-indigo-600 to-cyan-700 font-semibold text-white shadow-lg shadow-indigo-500/25 hover:from-indigo-600 hover:to-cyan-700 focus-visible:ring-2 focus-visible:ring-cyan-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-background" onClick={() => generate(true)}
              disabled={creating !== null || estimating || estimate?.requestedTotal === 0}>
              {creating === 'start' ? <><Loader2 className="mr-2 h-4 w-4 motion-safe:animate-spin" /> Generating…</> : 'Generate test & start'}
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}

/** The user's own created tests: filter, attempted state, score, reattempt, delete. */
function CustomTestsScreen({ exams, loading, configs, configsLoading, onBack, onCreate, onStart, onDelete, onLoadConfig, onDeleteConfig }: {
  exams: ExamListItem[]
  loading: boolean
  configs: SavedConfig[]
  configsLoading: boolean
  onBack: () => void
  onCreate: () => void
  onStart: (examId: string) => void
  onDelete: (exam: ExamListItem) => void
  onLoadConfig: (c: SavedConfig) => void
  onDeleteConfig: (c: SavedConfig) => void
}) {
  const [filter, setFilter] = useState<'all' | 'attempted' | 'not-attempted'>('all')
  const attempted = exams.filter((e) => (e.myAttemptCount ?? 0) > 0)
  const visible = filter === 'attempted' ? attempted
    : filter === 'not-attempted' ? exams.filter((e) => (e.myAttemptCount ?? 0) === 0)
    : exams

  return (
    <div>
      <ScreenHeader
        title="Custom Tests"
        sub="Tests you created — reattempt any time, everything free"
        onBack={onBack}
        action={<Button className="h-auto min-h-11 whitespace-normal rounded-full border-0 bg-gradient-to-r from-indigo-700 via-indigo-600 to-cyan-700 font-semibold text-white shadow-lg shadow-indigo-500/25 hover:from-indigo-600 hover:to-cyan-700 focus-visible:ring-2 focus-visible:ring-cyan-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-background" onClick={onCreate}><Plus className="mr-2 h-4 w-4" /> Create new</Button>}
      />

      <div className="mb-5 flex w-fit max-w-full flex-wrap gap-1.5 rounded-[1.5rem] border border-border/60 bg-muted/30 p-1.5 backdrop-blur sm:rounded-full" role="tablist" aria-label="Filter custom tests">
        {([
          { key: 'all', label: `All (${exams.length})` },
          { key: 'attempted', label: `Attempted (${attempted.length})` },
          { key: 'not-attempted', label: `Not Attempted (${exams.length - attempted.length})` },
        ] as const).map((f) => (
          <button
            key={f.key}
            type="button"
            role="tab"
            aria-selected={filter === f.key}
            onClick={() => setFilter(f.key)}
            className={cn(
              'min-h-11 rounded-full border px-4 py-2 text-sm font-semibold transition-[color,background-color,border-color,box-shadow,transform] duration-200 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-background',
              filter === f.key
                ? 'border-transparent bg-gradient-to-r from-indigo-700 to-cyan-700 text-white shadow-md shadow-indigo-500/25'
                : 'border-border/80 bg-background/40 text-muted-foreground backdrop-blur hover:border-indigo-400/50 hover:text-foreground'
            )}
          >
            {f.label}
          </button>
        ))}
      </div>

      {loading && <div className="space-y-3"><Skeleton className="rounded-[1.5rem] h-24" /><Skeleton className="rounded-[1.5rem] h-24" /></div>}

      {!loading && exams.length === 0 && (
        <div className="relative overflow-hidden rounded-[1.75rem] border border-dashed border-indigo-400/35 bg-indigo-500/[0.04] backdrop-blur p-10 text-center">
          <HyperGeometry intensity={0.55} className="absolute left-1/2 top-1/2 h-72 w-72 -translate-x-1/2 -translate-y-1/2 opacity-50 [mask-image:radial-gradient(closest-side,black_50%,transparent_98%)]" />
          <div className="relative">
          <Layers className="mx-auto h-10 w-10 text-muted-foreground/60" />
          <h2 className="mt-3 font-semibold">No custom tests yet</h2>
          <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
            Build a test around exactly what you want to practise — subjects, chapters, years, even just the questions you got wrong.
          </p>
          <Button className="mt-5 h-auto min-h-11 whitespace-normal rounded-full border-0 bg-gradient-to-r from-indigo-700 via-indigo-600 to-cyan-700 font-semibold text-white shadow-lg shadow-indigo-500/25 hover:from-indigo-600 hover:to-cyan-700 focus-visible:ring-2 focus-visible:ring-cyan-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-background" onClick={onCreate}><Plus className="mr-2 h-4 w-4" /> Create new test</Button>
          </div>
        </div>
      )}

      {!loading && exams.length > 0 && visible.length === 0 && (
        <p className="rounded-[1.5rem] border border-dashed border-indigo-400/35 bg-indigo-500/[0.04] backdrop-blur p-6 text-center text-sm text-muted-foreground">
          {filter === 'attempted'
            ? 'Nothing attempted yet — start one of your tests and it will show up here with its score.'
            : 'Every custom test has been attempted. Create a fresh one to keep going.'}
        </p>
      )}

      <div className="space-y-3">
        {visible.map((e) => {
          const subjectLabels = (e.summary?.subjectKeys ?? [])
            .map((k) => SUBJECT_CHIPS.find((s) => s.key === k)?.label ?? k)
          return (
            <Card key={e.id} className="rounded-[1.5rem] border border-border/70 bg-card/60 bg-gradient-to-br from-indigo-500/[0.05] via-transparent to-cyan-500/[0.04] shadow-[0_14px_40px_-24px_rgba(15,23,42,0.5)] backdrop-blur-xl py-0 transition-[color,background-color,border-color,box-shadow,transform] duration-200 motion-reduce:transition-none hover:-translate-y-0.5 hover:border-indigo-400/50 hover:shadow-[0_22px_50px_-26px_rgba(79,70,229,0.45)] motion-reduce:hover:translate-y-0">
              <CardContent className="flex flex-wrap items-center justify-between gap-4 p-5 sm:p-6">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="min-w-0 break-words font-display text-lg font-bold tracking-tight">{e.title}</h3>
                    {e.myInProgress
                      ? <Badge variant="outline" className="border-amber-500/40 text-amber-700 dark:text-amber-300">in progress</Badge>
                      : (e.myAttemptCount ?? 0) > 0
                        ? <Badge variant="secondary">Attempted</Badge>
                        : <Badge variant="outline">Not attempted</Badge>}
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {e.questionCount} questions · {e.durationMinutes} minutes · +4/−1
                    {subjectLabels.length > 0 && ` · ${subjectLabels.join(', ')}`}
                    {e.summary && e.summary.chapterCount > 0 && ` · ${e.summary.chapterCount} chapters`}
                    {e.summary?.excludeOutOfSyllabus && ' · current syllabus'}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Created {e.createdAt ? new Date(e.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : ''}
                    {(e.myAttemptCount ?? 0) > 0 && ` · ${e.myAttemptCount} attempt${(e.myAttemptCount ?? 0) > 1 ? 's' : ''}`}
                    {e.myBestMarks != null && (
                      <> · best score <strong className="font-mono text-foreground">{e.myBestMarks}/{e.myBestMaxMarks ?? '—'}</strong></>
                    )}
                  </p>
                  {e.warnings?.map((w, i) => (
                    <p key={i} className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                      <AlertTriangle className="mr-1 inline h-3 w-3" />{w}
                    </p>
                  ))}
                </div>
                <div className="flex w-full shrink-0 flex-wrap items-center gap-1.5 sm:w-auto">
                  <Button className="h-auto min-h-11 flex-1 whitespace-normal rounded-full border-0 bg-gradient-to-r from-indigo-700 via-indigo-600 to-cyan-700 font-semibold text-white shadow-lg shadow-indigo-500/25 hover:from-indigo-600 hover:to-cyan-700 focus-visible:ring-2 focus-visible:ring-cyan-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-background sm:flex-none" onClick={() => onStart(e.id)}>
                    <RotateCcw className="mr-2 h-4 w-4" />
                    {e.myInProgress ? 'Continue' : (e.myAttemptCount ?? 0) > 0 ? 'Reattempt' : 'Start test'}
                  </Button>
                  <Button
                    variant="ghost" size="icon"
                    className="h-11 w-11 rounded-full text-rose-600 hover:bg-rose-500/10 hover:text-rose-700 dark:text-rose-400 dark:hover:text-rose-300"
                    aria-label={`Delete ${e.title}`}
                    onClick={() => onDelete(e)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          )
        })}
      </div>

      {(configsLoading || configs.length > 0) && (
        <div className="mt-8">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <Save className="h-9 w-9 shrink-0 rounded-2xl bg-gradient-to-br from-indigo-500/20 to-cyan-500/15 p-2 text-indigo-600 ring-1 ring-indigo-400/25 dark:text-cyan-300" /> Saved setups
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">Load a saved configuration into the wizard and generate a fresh test from it.</p>
          {configsLoading && <Skeleton className="rounded-[1.5rem] mt-3 h-16" />}
          <div className="mt-3 space-y-2">
            {configs.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center justify-between gap-3 rounded-[1.5rem] border border-border/70 bg-card/60 bg-gradient-to-br from-indigo-500/[0.05] via-transparent to-cyan-500/[0.04] shadow-[0_14px_40px_-24px_rgba(15,23,42,0.5)] backdrop-blur-xl px-4 py-3">
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium">{c.name}</div>
                  <div className="text-xs text-muted-foreground">
                    {c.config.subjectCounts && Object.keys(c.config.subjectCounts).length
                      ? SUBJECT_CHIPS.filter((x) => c.config.subjectCounts?.[x.key] != null)
                          .map((x) => `${x.label} ${c.config.subjectCounts?.[x.key]}`).join(' · ')
                      : c.config.perSubjectCount
                        ? `${c.config.perSubjectCount} per subject`
                        : `${c.config.totalQuestions ?? '—'} questions`}
                    {' · '}{c.config.durationMinutes ?? '—'} min · updated {new Date(c.updatedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                  </div>
                </div>
                <div className="flex shrink-0 gap-1.5">
                  <Button variant="outline" size="sm" className="h-auto min-h-10 whitespace-normal rounded-full border-border/80 bg-background/40 backdrop-blur hover:border-indigo-400/50 hover:bg-indigo-500/[0.06] focus-visible:ring-2 focus-visible:ring-cyan-400/70" onClick={() => onLoadConfig(c)}>
                    <Upload className="mr-1.5 h-3.5 w-3.5" /> Load in wizard
                  </Button>
                  <Button variant="ghost" size="sm" className="h-10 w-10 rounded-full text-rose-600 hover:bg-rose-500/10 hover:text-rose-700 dark:text-rose-400"
                    aria-label={`Delete saved setup ${c.name}`} onClick={() => onDeleteConfig(c)}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function ExamListView({ list, history, loggedIn, authChecked=true, onStart, onOpenResult, onRequireAuth, onGuestStart }: {
  list: { data: { exams: ExamListItem[]; myAttempts?: MyAttempt[] } | null; loading: boolean; error: string | null; reload: () => void }
  history: { data: { attempts: AttemptListItem[] } | null; loading: boolean; reload: () => void }
  loggedIn: boolean
  authChecked?: boolean
  onStart: (examId: string) => void
  onOpenResult: (attemptId: string) => void
  onRequireAuth: () => void
  onGuestStart: (data: GuestStart) => void
}) {
  const { t } = useLanguage()
  const [screen, setScreen] = useState<TestsScreen>('home')
  const [wizardSeed, setWizardSeed] = useState<SavedConfig | null>(null)
  const [wizardNonce, setWizardNonce] = useState(0)
  const [warnings, setWarnings] = useState<string[]>([])
  const [generatingFull, setGeneratingFull] = useState(false)
  const [startingPaperKey, setStartingPaperKey] = useState<string | null>(null)
  const [pauseBusy, setPauseBusy] = useState<string | null>(null)
  const reduceMotion = useReducedMotion()

  const configsApi = useApi<{ configs: SavedConfig[] }>(
    loggedIn && screen === 'custom' ? '/api/exam/configs' : null
  )

  // Smart-notebook deep link: #/mock?source=incorrect|unattempted|bookmarked
  // opens the wizard pre-set to that question source (once per mount).
  useEffect(() => {
    if (!loggedIn) return
    const q = window.location.hash.split('?')[1] ?? ''
    const source = new URLSearchParams(q).get('source')
    if (source === 'incorrect' || source === 'unattempted' || source === 'bookmarked') {
      setWizardSeed({
        id: `smart-${source}`,
        name: source,
        config: { attemptState: source },
        createdAt: '',
        updatedAt: '',
        lastUsedAt: null,
      })
      setWizardNonce((n) => n + 1)
      setScreen('wizard')
    }
  }, [loggedIn])

  const exams = list.data?.exams ?? []
  const myCustomExams = exams.filter(
    (e) => e.createdByMe && ['custom', 'chapter', 'subject'].includes(e.kind)
  )
  const hasDefault = exams.some((e) => e.kind === 'full_length')

  // NTA Test Series mocks removed per Mayank — excluded from shared list.
  // Shared tests only on home — your own custom tests live on their screen.
  const otherExams = exams.filter(
    (e) => !e.title.startsWith('NTA Test Series · Mock ') &&
      e.title !== 'Guest sample mock' && !(e.createdByMe && ['custom', 'chapter', 'subject'].includes(e.kind))
  )

  const openWizard = (seed: SavedConfig | null) => {
    if (!loggedIn) { onRequireAuth(); return }
    setWizardSeed(seed)
    setWizardNonce((n) => n + 1)
    setScreen('wizard')
    window.scrollTo({ top: 0 })
  }

  const togglePause = async (attemptId: string, action: 'pause' | 'resume') => {
    setPauseBusy(attemptId)
    try {
      const r = await api<{ remainingSeconds?: number }>('/api/exam/start/pause', { attemptId, action })
      toast({
        title: action === 'pause' ? 'Test paused' : 'Test resumed',
        description: action === 'pause'
          ? 'The clock is frozen. Resume any time from attempt history — paused time does not count.'
          : `Clock running again${r.remainingSeconds ? ` with ${Math.round(r.remainingSeconds / 60)} minutes left` : ''}.`,
      })
      list.reload()
      history.reload()
    } catch (e) {
      toast({ title: 'Could not pause test', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setPauseBusy(null)
    }
  }

  /** Materialise an original paper as an Exam, then start it through the normal flow. */
  const takePaper = async (paper: PyqPaper, mode: 'simulated' | 'full', subjectKey?: SubjectKey) => {
    if (!loggedIn) { onRequireAuth(); return }
    const key = `${paper.year}-${paper.date}-${paper.shift}::${mode === 'simulated' ? 'sim' : 'full'}${subjectKey ? `-${subjectKey}` : ''}`
    setStartingPaperKey(key)
    try {
      type PaperResponse = { examId: string; questionCount: number; mode: string; subjectKey?: SubjectKey | null; durationMinutes?: number; warnings?: string[] }
      let r: PaperResponse
      try {
        r = await api<PaperResponse>('/api/exam/pyq-paper', {
          year: paper.year, date: paper.date, shift: paper.shift, mode, subjectKey,
        })
      } catch (e) {
        const msg = (e as Error).message
        if (!msg.includes('more than any real JEE Main paper')) throw e
        if (!window.confirm(`${msg}\n\nStart it anyway with all questions included?`)) return
        r = await api<PaperResponse>('/api/exam/pyq-paper', {
          year: paper.year, date: paper.date, shift: paper.shift, mode, subjectKey, allowInflated: true,
        })
      }
      toast({
        title: `${paperLabel(paper)} ready`,
        description: [
          subjectKey
            ? `Only ${SUBJECT_CHIPS.find((x) => x.key === subjectKey)?.label ?? subjectKey} from this exact shift · ${r.questionCount} questions · ${r.durationMinutes ?? 60} minutes · max 100 marks.`
            : mode === 'simulated'
              ? `The real ${r.questionCount}-question paper · 180 minutes · +4/−1 marking.`
              : `The real ${r.questionCount}-question paper · self-paced (240-minute ceiling, pausable).`,
          ...(r.warnings ?? []),
        ].join(' '),
      })
      onStart(r.examId)
    } catch (e) {
      toast({ title: 'Could not open paper', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setStartingPaperKey(null)
    }
  }

  const generateFullLength = async () => {
    if (!loggedIn) { onRequireAuth(); return }
    setGeneratingFull(true)
    try {
      const r = await api<{ examId: string; warnings: string[] }>('/api/exam/list', {
        title: 'JEE Main Full-Length Mock',
        kind: 'full_length',
        composition: 'nta',
      })
      list.reload()
      toast({
        title: 'Full-length mock created',
        description: r.warnings.length
          ? r.warnings.join(' ')
          : '75 questions · 180 minutes · per subject 20 MCQ + 5 numerical, difficulty mix, chapter spread.',
      })
    } catch (e) {
      toast({ title: 'Could not create mock', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setGeneratingFull(false)
    }
  }

  const deleteTest = async (exam: ExamListItem) => {
    if (!window.confirm(`Delete "${exam.title}"? Its attempts and scores will be removed too.`)) return
    try {
      await api(`/api/exam/list?id=${encodeURIComponent(exam.id)}`, undefined, 'DELETE')
      toast({ title: 'Test deleted' })
      list.reload()
      history.reload()
    } catch (e) {
      toast({ title: 'Could not delete test', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const deleteConfig = async (c: SavedConfig) => {
    try {
      await api(`/api/exam/configs?id=${encodeURIComponent(c.id)}`, undefined, 'DELETE')
      configsApi.reload()
    } catch (e) {
      toast({ title: 'Could not delete configuration', description: (e as Error).message, variant: 'destructive' })
    }
  }

  if (screen === 'wizard') {
    return (
      <div className="mx-auto w-full min-w-0 max-w-5xl">
        <CreateTestWizard
          key={wizardNonce}
          seed={wizardSeed}
          onCancel={() => setScreen('custom')}
          onCreated={(examId, start, w) => {
            setWarnings(w)
            list.reload()
            if (w.length) toast({ title: 'Test generated with warnings', description: w.join(' ') })
            else toast({ title: start ? 'Test ready — good luck' : 'Test saved to your list' })
            if (start) onStart(examId)
            else setScreen('custom')
          }}
        />
      </div>
    )
  }

  if (screen === 'custom') {
    return (
      <div className="mx-auto w-full min-w-0 max-w-5xl">
        <CustomTestsScreen
          exams={myCustomExams}
          loading={list.loading}
          configs={configsApi.data?.configs ?? []}
          configsLoading={configsApi.loading}
          onBack={() => setScreen('home')}
          onCreate={() => openWizard(null)}
          onStart={onStart}
          onDelete={deleteTest}
          onLoadConfig={(c) => {
            // bump the preset's last-used timestamp (fire and forget)
            api('/api/exam/configs', { id: c.id, config: c.config }, 'PATCH').catch(() => {})
            openWizard(c)
          }}
          onDeleteConfig={deleteConfig}
        />
      </div>
    )
  }

  if (screen === 'pyq') {
    return (
      <div className="mx-auto w-full min-w-0 max-w-5xl">
        <ScreenHeader
          title={t('mock.pyqMocks')}
          sub={t('mock.pyqMocksSub')}
          onBack={() => setScreen('home')}
        />
        <PyqPapersSection loggedIn={loggedIn} onTakePaper={takePaper} startingKey={startingPaperKey} />
      </div>
    )
  }

  return (
    <div className="mx-auto w-full min-w-0 max-w-5xl">
      <div className="relative mb-6 overflow-hidden rounded-[2rem] border border-border/70 bg-card/70 bg-gradient-to-br from-indigo-500/[0.14] via-card/60 to-cyan-500/[0.10] p-6 shadow-[0_24px_60px_-30px_rgba(15,23,42,0.6)] backdrop-blur-xl sm:p-8">
        <span aria-hidden className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-cyan-400/20 blur-3xl" />
        <span aria-hidden className="pointer-events-none absolute -bottom-24 left-1/3 h-48 w-48 rounded-full bg-indigo-500/20 blur-3xl" />
        <h1 className="relative flex flex-wrap items-center gap-3 font-display text-4xl font-bold tracking-tight">
          <ClipboardList className="h-12 w-12 shrink-0 rounded-[1.1rem] bg-gradient-to-br from-indigo-700 to-cyan-700 p-2.5 text-white shadow-lg shadow-indigo-500/30" /> {t('mock.tests')}
        </h1>
        <p className="relative mt-3 max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
          {t('mock.testsSub')}
        </p>
        <p className="relative mt-4 flex flex-wrap items-center gap-2 text-sm">
          <Badge variant="secondary" className="rounded-full border border-emerald-500/60 bg-emerald-100 px-3 py-1 font-semibold text-emerald-900 dark:border-emerald-400/50 dark:bg-emerald-950 dark:text-emerald-200">{t('mock.everythingFreeBadge')}</Badge>
          <span className="text-muted-foreground">{t('mock.everythingFreeDesc')}</span>
        </p>
      </div>

      {warnings.length > 0 && (
        <div className="mb-4 rounded-[1.25rem] border border-amber-400/40 bg-amber-400/10 p-4 text-sm leading-relaxed text-amber-700 backdrop-blur dark:text-amber-300">
          {warnings.map((w, i) => <p key={i}><AlertTriangle className="mr-1.5 inline h-3.5 w-3.5" />{w}</p>)}
        </div>
      )}

      {/* Marks-style entry cards */}
      <div className="mb-8 grid gap-4 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => (loggedIn ? setScreen('custom') : onRequireAuth())}
          className="group relative min-h-44 overflow-hidden rounded-[1.75rem] border border-indigo-400/35 bg-gradient-to-br from-indigo-600/[0.16] via-card/70 to-cyan-500/[0.10] p-6 text-left shadow-[0_22px_55px_-28px_rgba(79,70,229,0.65)] backdrop-blur-xl transition-[color,background-color,border-color,box-shadow,transform] duration-200 motion-reduce:transition-none hover:-translate-y-1 hover:border-indigo-400/60 hover:shadow-[0_28px_60px_-26px_rgba(79,70,229,0.7)] motion-reduce:hover:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        >
          <span className="flex items-center justify-between">
            <Layers className="h-12 w-12 rounded-2xl bg-gradient-to-br from-indigo-700 to-cyan-700 p-2.5 text-white shadow-lg shadow-indigo-500/30" />
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-border/70 bg-background/50 backdrop-blur"><ArrowRight className="h-5 w-5 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none motion-safe:group-hover:translate-x-1" /></span>
          </span>
          <span className="mt-5 block break-words font-display text-2xl font-bold tracking-tight">{t('mock.createOwn')}</span>
          <span className="mt-2 block max-w-md text-sm leading-relaxed text-muted-foreground">
            {t('mock.createOwnDesc')}
            {loggedIn && myCustomExams.length > 0 && t('mock.customCount', { n: myCustomExams.length })}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setScreen('pyq')}
          className="group relative min-h-44 overflow-hidden rounded-[1.75rem] border border-border/70 bg-gradient-to-br from-amber-400/[0.12] via-card/70 to-cyan-500/[0.08] p-6 text-left shadow-[0_22px_55px_-30px_rgba(15,23,42,0.6)] backdrop-blur-xl transition-[color,background-color,border-color,box-shadow,transform] duration-200 motion-reduce:transition-none hover:-translate-y-1 hover:border-amber-400/50 motion-reduce:hover:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        >
          <span className="flex items-center justify-between">
            <FileText className="h-12 w-12 rounded-2xl bg-gradient-to-br from-amber-700 to-orange-700 p-2.5 text-white shadow-lg shadow-amber-500/25" />
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-border/70 bg-background/50 backdrop-blur"><ArrowRight className="h-5 w-5 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none motion-safe:group-hover:translate-x-1" /></span>
          </span>
          <span className="mt-5 block break-words font-display text-2xl font-bold tracking-tight">{t('mock.pyqMocks')}</span>
          <span className="mt-2 block max-w-md text-sm leading-relaxed text-muted-foreground">
            {t('mock.pyqMocksDesc')}
          </span>
        </button>
      </div>

      {authChecked && !loggedIn && (
        <div className="mb-6">
          <GuestSampleCard onGuestStart={onGuestStart} />
        </div>
      )}

      {/* Shared mocks (test series removed) */}
      {list.loading && <div className="space-y-3"><Skeleton className="rounded-[1.5rem] h-28" /><Skeleton className="rounded-[1.5rem] h-28" /></div>}
      {list.error && <p className="text-sm text-rose-600 dark:text-rose-400">{list.error}</p>}

      {list.data && (
        <div className="space-y-3">
          {!hasDefault && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[1.5rem] border border-dashed border-indigo-400/35 bg-indigo-500/[0.04] backdrop-blur p-4">
              <p className="min-w-0 flex-1 text-sm text-muted-foreground">
                {t('mock.noFullMock')}
              </p>
              <Button variant="outline" className="h-auto min-h-11 whitespace-normal rounded-full border-border/80 bg-background/40 backdrop-blur hover:border-indigo-400/50 hover:bg-indigo-500/[0.06] focus-visible:ring-2 focus-visible:ring-cyan-400/70" onClick={generateFullLength} disabled={generatingFull}>
                {generatingFull ? t('mock.generating') : t('mock.generateFull')}
              </Button>
            </div>
          )}
          {otherExams.map((e) => (
            <Card key={e.id} className="rounded-[1.5rem] border border-border/70 bg-card/60 bg-gradient-to-br from-indigo-500/[0.05] via-transparent to-cyan-500/[0.04] shadow-[0_14px_40px_-24px_rgba(15,23,42,0.5)] backdrop-blur-xl py-0 transition-[color,background-color,border-color,box-shadow,transform] duration-200 motion-reduce:transition-none hover:-translate-y-0.5 hover:border-indigo-400/50 hover:shadow-[0_22px_50px_-26px_rgba(79,70,229,0.45)] motion-reduce:hover:translate-y-0">
              <CardContent className="flex flex-wrap items-center justify-between gap-4 p-5 sm:p-6">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="min-w-0 break-words font-display text-lg font-bold tracking-tight">{e.title}</h3>
                    <Badge variant="outline" className="capitalize">{e.kind.replace('_', ' ')}</Badge>
                    {e.myBestMarks != null && (
                      <Badge variant="secondary">best {e.myBestMarks}/{e.myBestMaxMarks ?? '—'}</Badge>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t('mock.questionsMinutes', { q: e.questionCount, m: e.durationMinutes })}
                    {e.composition === 'nta' && ' · NTA composition (20 MCQ + 5 numerical per subject)'}
                  </p>
                  {e.warnings?.map((w, i) => (
                    <p key={i} className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                      <AlertTriangle className="mr-1 inline h-3 w-3" />{w}
                    </p>
                  ))}
                </div>
                <Button className="h-auto min-h-11 w-full whitespace-normal rounded-full border-0 bg-gradient-to-r from-indigo-700 via-indigo-600 to-cyan-700 font-semibold text-white shadow-lg shadow-indigo-500/25 hover:from-indigo-600 hover:to-cyan-700 focus-visible:ring-2 focus-visible:ring-cyan-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-background sm:w-auto" onClick={() => onStart(e.id)}>
                  <RotateCcw className="mr-2 h-4 w-4" /> {(e.myAttemptCount ?? 0) > 0 ? t('mock.reattempt') : t('common.startTest')}
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* DPP chapter sets + Rank Booster / Important presets */}
      <div className="mt-6">
        <PresetSection
          loggedIn={loggedIn}
          authChecked={authChecked}
          onStart={onStart}
          onRequireAuth={onRequireAuth}
          onGenerated={() => list.reload()}
        />
      </div>

      {loggedIn && (
        <div className="mt-8">
          <h2 className="flex items-center gap-2 text-lg font-semibold"><History className="h-9 w-9 shrink-0 rounded-2xl bg-gradient-to-br from-indigo-500/20 to-cyan-500/15 p-2 text-indigo-600 ring-1 ring-indigo-400/25 dark:text-cyan-300" /> {t('mock.attemptHistory')}</h2>
          {history.loading && <div className="mt-3 space-y-2"><Skeleton className="rounded-[1.5rem] h-14" /><Skeleton className="rounded-[1.5rem] h-14" /></div>}
          {history.data && history.data.attempts.length === 0 && (
            <p className="mt-3 text-sm text-muted-foreground">{t('mock.noAttemptsYet')}</p>
          )}
          {history.data && history.data.attempts.length > 0 && (
            <div className="mt-3 space-y-2">
              {history.data.attempts.map((a) => {
                const live = (list.data?.myAttempts ?? []).find((m) => m.attemptId === a.id)
                const inProgress = a.status === 'in_progress'
                return (
                  <div
                    key={a.id}
                    className="flex w-full flex-wrap items-center justify-between gap-3 rounded-[1.5rem] border border-border/70 bg-card/60 bg-gradient-to-br from-indigo-500/[0.05] via-transparent to-cyan-500/[0.04] shadow-[0_14px_40px_-24px_rgba(15,23,42,0.5)] backdrop-blur-xl px-4 py-3.5 text-sm transition-[color,background-color,border-color,box-shadow,transform] duration-200 motion-reduce:transition-none hover:border-indigo-400/45 sm:px-5"
                  >
                    <div className="min-w-0">
                      <div className="font-medium">{a.examTitle}</div>
                      <div className="text-xs text-muted-foreground">
                        {new Date(a.startedAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })} ·{' '}
                        {inProgress
                          ? live?.paused
                            ? t('mock.pausedClock')
                            : t('mock.inProgress')
                          : a.status === 'expired'
                            ? `auto-graded at time limit · ${formatDuration(a.timeSpentSeconds ?? 0)}`
                            : formatDuration(a.timeSpentSeconds ?? 0)}
                      </div>
                    </div>
                    {!inProgress ? (
                      <button type="button" onClick={() => onOpenResult(a.id)} className="min-h-11 rounded-2xl px-3 py-1.5 text-right transition-[color,background-color,border-color,box-shadow,transform] duration-200 motion-reduce:transition-none hover:bg-indigo-500/[0.07] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-background">
                        <div className="font-mono text-lg font-bold tabular-nums text-indigo-700 dark:text-cyan-300">{a.totalMarks ?? 0} / {a.maxMarks ?? 0}</div>
                        <div className="text-[11px] text-muted-foreground">{t('mock.viewResult')}</div>
                      </button>
                    ) : (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {live?.paused && <Badge variant="outline" className="text-amber-700 dark:text-amber-400">{t('mock.paused')}</Badge>}
                        {live?.pausable && !live.paused && (
                          <Button size="sm" variant="outline" className="min-h-10 rounded-full border-border/80 bg-background/40 backdrop-blur hover:border-indigo-400/50 hover:bg-indigo-500/[0.06] focus-visible:ring-2 focus-visible:ring-cyan-400/70" disabled={pauseBusy === a.id} onClick={() => togglePause(a.id, 'pause')}>
                            <Pause className="mr-1 h-3.5 w-3.5" /> Pause
                          </Button>
                        )}
                        {live && (
                          <Button size="sm" className="min-h-10 rounded-full border-0 bg-gradient-to-r from-indigo-700 via-indigo-600 to-cyan-700 font-semibold text-white shadow-lg shadow-indigo-500/25 hover:from-indigo-600 hover:to-cyan-700 focus-visible:ring-2 focus-visible:ring-cyan-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-background" disabled={pauseBusy === a.id} onClick={() => onStart(live.examId)}>
                            <Play className="mr-1 h-3.5 w-3.5" /> {live.paused ? t('mock.resume') : t('mock.continue')}
                          </Button>
                        )}
                        {!live && <Badge variant="outline" className="text-amber-700 dark:text-amber-400">resume from list</Badge>}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
          {history.data && history.data.attempts.some((a) => a.status === 'in_progress') && (
            <p className="mt-3 text-xs text-muted-foreground">
              Self-paced and custom tests can be paused — the clock freezes and resumes where you left it.
              Timed full mocks and PYQ simulations cannot be paused, and expired attempts are auto-graded.
            </p>
          )}
        </div>
      )}

      <div className="mt-8 grid gap-4">
        <ReminderSection />
      </div>
    </div>
  )
}
