'use client'

// JEE NEXUS — mock test hub: exam list, custom test builder (Part F), attempt history
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { motion } from 'framer-motion'
import { ClipboardList, AlertTriangle, Plus, Minus, History, RotateCcw, Save, Trash2, Upload, Library, Loader2, Target, Pause, Play, Bell, CalendarPlus, Gauge, Zap, Sparkles, Timer, ArrowLeft, ArrowRight, Check, Clock, Layers, FileText } from 'lucide-react'
import { MathText } from '@/components/MathText'
import { estimatePercentile, marksForPercentile, PERCENTILE_SOURCE_NOTE } from '@/lib/percentile'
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
import { cn } from '@/lib/utils'
import { isOutOfSyllabusChapter, OUT_OF_SYLLABUS_NOTE } from '@/lib/syllabus'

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
  { key: 'hard', label: 'Hard' },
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
function BuilderChip({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'rounded-lg border px-3 py-2 text-sm transition-colors',
        active ? 'border-primary bg-primary/15 font-semibold text-primary' : 'border-border text-muted-foreground hover:border-primary/40'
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
function PaperCard({ paper, busyKey, onTake }: { paper: PyqPaper; busyKey: string | null; onTake: (mode: 'simulated' | 'full') => void }) {
  const busy = `${paper.year}-${paper.date}-${paper.shift}`
  return (
    <Card className="transition-colors hover:border-primary/40">
      <CardContent className="flex flex-col gap-3 p-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h4 className="font-semibold leading-tight">{paperLabel(paper)}</h4>
            <p className="mt-0.5 text-xs text-muted-foreground">JEE Main {paper.year} · real paper</p>
          </div>
          <Badge variant="outline" className="shrink-0 border-primary/30 text-primary">PYQ</Badge>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">{paper.total} questions</span>
          <span aria-hidden>·</span>
          {SUBJECT_SPLIT.map((s) => (
            <span key={s.key}>{s.label} {paper.subjects[s.key] ?? 0}</span>
          ))}
          {paper.maxMarks != null && <span>· max {paper.maxMarks}</span>}
        </div>
        {paper.completeness === 'inflated' && (
          <p className="rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-1.5 text-[11px] leading-snug text-rose-700 dark:text-rose-300">
            <AlertTriangle className="mr-1 inline h-3 w-3" />
            Inflated: {paper.total} questions in the bank vs {paper.expectedTotal ?? 90} in the real paper — duplicates included, score won&apos;t be comparable.
            {paper.total > 90 ? ' You will be asked to confirm before starting.' : ''}
          </p>
        )}
        {paper.completeness === 'incomplete' && (
          <p className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-[11px] leading-snug text-amber-700 dark:text-amber-300">
            <AlertTriangle className="mr-1 inline h-3 w-3" />
            Incomplete: {paper.total} of {paper.expectedTotal ?? '—'} questions present for this shift — treat the score as practice, not a full simulation.
          </p>
        )}
        {paper.optionalNumerical && (
          <p className="text-[11px] leading-snug text-muted-foreground">
            Optional numerical rule: attempt any <strong>5 of the 10</strong> numerical questions per subject — only the first 5 attempted per subject count. Maximum 300.
          </p>
        )}
        <div className="grid grid-cols-2 gap-2">
          <Button size="sm" onClick={() => onTake('simulated')} disabled={busyKey !== null && busyKey.startsWith(busy)}>
            {busyKey === `${busy}::sim`
              ? <><Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> Preparing…</>
              : 'Timed Mock · 180 min'}
          </Button>
          <Button size="sm" variant="outline" onClick={() => onTake('full')} disabled={busyKey !== null && busyKey.startsWith(busy)}>
            {busyKey === `${busy}::full`
              ? <><Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> Preparing…</>
              : 'Self-paced'}
          </Button>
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
  onTakePaper: (paper: PyqPaper, mode: 'simulated' | 'full') => void
  startingKey: string | null
}) {
  const papersApi = useApi<{ papers: PyqPaper[] }>('/api/exam/pyq-papers')
  const [year, setYear] = useState<number | null>(null)

  const papers = papersApi.data?.papers ?? []
  const years = useMemo(() => [...new Set(papers.map((p) => p.year))].sort((a, b) => b - a), [papers])
  // derived default: newest year until the user picks one (no effect needed)
  const activeYear = year ?? years[0] ?? null
  const visible = papers.filter((p) => p.year === activeYear)

  return (
    <section aria-labelledby="pyq-papers-title" className="rounded-xl border border-border bg-card/60 p-4 sm:p-5">
      <div className="mb-1 flex items-center gap-2">
        <Library className="h-5 w-5 text-primary" />
        <h2 id="pyq-papers-title" className="text-lg font-semibold">Previous Year Papers</h2>
        <Badge variant="secondary" className="ml-1">as mock tests</Badge>
      </div>
      <p className="mb-4 text-sm text-muted-foreground">
        Sit the REAL original JEE Main papers — every dated shift from 2019 to 2026, its actual questions in original order, as a timed mock (180 min, +4/−1) or self-paced.
        Papers from 2021–2024 use the optional numerical rule: attempt any 5 of 10 numericals per subject, maximum 300.
        Cards flag incomplete or inflated shifts honestly before you start.
      </p>

      {papersApi.loading && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"><Skeleton className="h-36" /><Skeleton className="h-36" /><Skeleton className="h-36" /></div>}
      {papersApi.error && <p className="text-sm text-rose-600 dark:text-rose-400">{papersApi.error}</p>}

      {papers.length > 0 && (
        <>
          <div className="mb-4 flex flex-wrap gap-1.5" role="tablist" aria-label="Paper year">
            {years.map((y) => (
              <button
                key={y}
                type="button"
                role="tab"
                aria-selected={y === activeYear}
                onClick={() => setYear(y)}
                className={cn(
                  'rounded-full border px-3 py-1.5 text-sm font-semibold transition-colors',
                  y === activeYear
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border text-muted-foreground hover:border-primary/40 hover:text-foreground'
                )}
              >
                {y}
              </button>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {visible.map((p) => (
              <PaperCard
                key={`${p.year}-${p.date}-${p.shift}`}
                paper={p}
                busyKey={startingKey}
                onTake={(mode) => onTakePaper(p, mode)}
              />
            ))}
          </div>
          {!loggedIn && <p className="mt-3 text-xs text-muted-foreground">Sign in to start a paper — attempts are saved to your account.</p>}
        </>
      )}
      {papersApi.data && papers.length === 0 && (
        <p className="text-sm text-muted-foreground">No papers available yet.</p>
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
    <div className="mx-auto max-w-3xl">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <Sparkles className="h-6 w-6 text-primary" /> Guest sample mock
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {data.questions.length} questions · {data.durationMinutes} minutes · +4/−1 · no account needed. Results aren&apos;t saved.
          </p>
        </div>
        {!grade && (
          <Badge variant="outline" className={cn('font-mono text-sm', secondsLeft < 120 && 'border-rose-500/50 text-rose-600 dark:text-rose-400')}>
            <Timer className="mr-1.5 h-4 w-4" />
            {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, '0')}
          </Badge>
        )}
      </div>

      {data.warnings.length > 0 && !grade && (
        <div className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-300">
          {data.warnings.map((w, i) => <p key={i}>{w}</p>)}
        </div>
      )}

      {grade && (
        <Card className="mb-6 border-primary/30">
          <CardContent className="p-5">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Your guest score</p>
                <p className="font-mono text-4xl font-bold tabular-nums">{grade.totalMarks} <span className="text-lg text-muted-foreground">/ {grade.maxMarks}</span></p>
                {grade.late && <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">Submitted after the time limit — graded anyway for practice.</p>}
              </div>
              <div className="flex gap-2">
                <Button variant="outline" onClick={onExit}>Back to mocks</Button>
                <Button onClick={onRequireAuth}>Create account to save progress</Button>
              </div>
            </div>
            <div className="mt-4 grid gap-2 sm:grid-cols-3">
              {grade.sections.map((s) => (
                <div key={s.key} className="rounded-lg border border-border px-3 py-2 text-sm">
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
            <Card key={q.examQuestionId} className={cn(g && (g.isCorrect ? 'border-emerald-500/40' : g.attempted ? 'border-rose-500/40' : ''))}>
              <CardContent className="p-4">
                <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span className="font-mono font-bold">Q{i + 1}</span>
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
                {q.question.images.map((img, j) => (
                  <img key={j} src={img.url} alt={img.altText} className="mt-2 max-h-64 rounded-lg border border-border" />
                ))}
                {q.question.type === 'numerical' ? (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <Input
                      aria-label={`Numerical answer for question ${i + 1}`}
                      inputMode="decimal"
                      placeholder="Enter numeric answer"
                      className="max-w-[220px]"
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
                            'rounded-lg border px-3 py-2 text-left text-sm transition-colors',
                            isSel && !g && 'border-primary bg-primary/10 font-medium',
                            g && isCorrectOpt && 'border-emerald-500/60 bg-emerald-500/10',
                            g && isSel && !isCorrectOpt && 'border-rose-500/60 bg-rose-500/10',
                            !isSel && !g && 'border-border hover:border-primary/40'
                          )}
                        >
                          <span className="mr-2 font-mono text-xs text-muted-foreground">{String.fromCharCode(65 + o.idx)}.</span>
                          <MathText option text={o.text} />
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
        <div className="sticky bottom-4 mt-6 flex items-center justify-between gap-3 rounded-xl border border-border bg-card/95 p-3 shadow-lg backdrop-blur">
          <span className="text-sm text-muted-foreground">{answered}/{data.questions.length} answered</span>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onExit}>Exit</Button>
            <Button onClick={submit} disabled={submitting}>
              {submitting ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Grading…</> : 'Submit & see score'}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

// ---------- Percentile / rank estimator (honest estimate) ----------
function PercentileEstimator({ latest }: { latest: { marks: number; maxMarks: number; title: string } | null }) {
  const [marks, setMarks] = useState(150)
  const est = estimatePercentile(marks)
  return (
    <section aria-labelledby="percentile-title" className="rounded-xl border border-border bg-card/60 p-4 sm:p-5">
      <div className="mb-1 flex items-center gap-2">
        <Gauge className="h-5 w-5 text-primary" />
        <h2 id="percentile-title" className="text-lg font-semibold">Percentile &amp; rank estimator</h2>
        <Badge variant="secondary" className="ml-1">estimate</Badge>
      </div>
      <p className="mb-4 text-sm text-muted-foreground">
        Slide to a score out of 300 to see the approximate percentile and rank band it has corresponded to in recent JEE Main sessions.
      </p>
      <div className="flex flex-wrap items-center gap-4">
        <input
          type="range"
          min={0}
          max={300}
          step={1}
          value={marks}
          onChange={(e) => setMarks(Number(e.target.value))}
          aria-label="Marks out of 300"
          className="min-w-[200px] flex-1 accent-primary"
        />
        <div className="flex items-center gap-2">
          <Input
            type="number"
            min={0}
            max={300}
            value={marks}
            onChange={(e) => setMarks(Math.min(300, Math.max(0, Number(e.target.value) || 0)))}
            aria-label="Marks"
            className="w-20"
          />
          <span className="text-sm text-muted-foreground">/ 300</span>
        </div>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-border px-3 py-2">
          <p className="text-xs text-muted-foreground">Approx. percentile</p>
          <p className="font-mono text-2xl font-bold tabular-nums">{est.percentile.toFixed(2)}</p>
        </div>
        <div className="rounded-lg border border-border px-3 py-2">
          <p className="text-xs text-muted-foreground">Approx. rank band</p>
          <p className="font-mono text-2xl font-bold tabular-nums">
            {est.rankRange[0].toLocaleString('en-IN')}–{est.rankRange[1].toLocaleString('en-IN')}
          </p>
        </div>
        <div className="rounded-lg border border-border px-3 py-2">
          <p className="text-xs text-muted-foreground">Marks for 99 percentile</p>
          <p className="font-mono text-2xl font-bold tabular-nums">~{marksForPercentile(99)}</p>
        </div>
      </div>
      {latest && (
        <button
          type="button"
          className="mt-3 text-sm font-medium text-primary hover:underline"
          onClick={() => setMarks(Math.round((latest.marks / Math.max(1, latest.maxMarks)) * 300))}
        >
          Use my latest mock score ({latest.marks}/{latest.maxMarks} · {latest.title})
        </button>
      )}
      <p className="mt-3 text-[11px] leading-snug text-muted-foreground">{PERCENTILE_SOURCE_NOTE}</p>
    </section>
  )
}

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

function ReminderSection() {
  // Lazy init from localStorage (client-only view; guarded for SSR).
  const [reminders, setReminders] = useState<MockReminder[]>(() =>
    typeof window === 'undefined' ? [] : loadReminders()
  )
  const [title, setTitle] = useState('Full-length mock test')
  const [when, setWhen] = useState('')

  // Re-arm local notifications for stored reminders while the tab is open.
  useEffect(() => {
    const stored = loadReminders()
    const timers = stored.map((r) => {
      const ms = new Date(r.at).getTime() - Date.now()
      if (ms <= 0 || ms > 2_147_000_000) return null
      return setTimeout(() => {
        if ('Notification' in window && Notification.permission === 'granted') {
          new Notification('JEE Nexus mock time', { body: r.title })
        }
        toast({ title: 'Mock test time', description: r.title })
      }, ms)
    })
    return () => timers.forEach((t) => t && clearTimeout(t))
  }, [])

  const add = async () => {
    const at = when ? new Date(when) : null
    if (!at || isNaN(at.getTime()) || at.getTime() <= Date.now()) {
      toast({ title: 'Pick a future date & time', variant: 'destructive' })
      return
    }
    const reminder: MockReminder = {
      id: `mock-${at.getTime()}`,
      title: title.trim() || 'Mock test',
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
          setTimeout(() => new Notification('JEE Nexus mock time', { body: reminder.title }), ms)
        }
      }
    }
    toast({
      title: 'Reminder set',
      description: notified
        ? 'We will notify you here if this tab stays open. Download the .ics for a calendar alarm that works anywhere.'
        : 'Download the .ics to get a calendar alarm — browser notifications are off.',
    })
  }

  const remove = (id: string) => {
    const next = reminders.filter((r) => r.id !== id)
    setReminders(next)
    try { localStorage.setItem(REMINDER_KEY, JSON.stringify(next)) } catch { /* ignore */ }
  }

  return (
    <section aria-labelledby="reminder-title" className="rounded-xl border border-border bg-card/60 p-4 sm:p-5">
      <div className="mb-1 flex items-center gap-2">
        <Bell className="h-5 w-5 text-primary" />
        <h2 id="reminder-title" className="text-lg font-semibold">Schedule a mock</h2>
      </div>
      <p className="mb-4 text-sm text-muted-foreground">
        Book a slot like a real shift. We can notify you in this browser, and the calendar file adds a 15-minute alarm anywhere.
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-1.5">
          <Label htmlFor="reminder-name">Test</Label>
          <Input id="reminder-name" value={title} onChange={(e) => setTitle(e.target.value)} className="w-52" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="reminder-when">Date &amp; time</Label>
          <Input id="reminder-when" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
        </div>
        <Button onClick={add}><Bell className="mr-2 h-4 w-4" /> Remind me</Button>
      </div>
      {reminders.length > 0 && (
        <div className="mt-4 space-y-2">
          {reminders.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm">
              <span>
                <strong>{r.title}</strong>{' '}
                <span className="text-muted-foreground">· {new Date(r.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</span>
              </span>
              <span className="flex gap-1.5">
                <Button size="sm" variant="outline" onClick={() => downloadIcs(r)}>
                  <CalendarPlus className="mr-1.5 h-3.5 w-3.5" /> .ics
                </Button>
                <Button size="sm" variant="ghost" onClick={() => remove(r.id)} aria-label={`Remove reminder ${r.title}`}>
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
function PresetSection({ loggedIn, onStart, onRequireAuth, onGenerated }: {
  loggedIn: boolean
  onStart: (examId: string) => void
  onRequireAuth: () => void
  onGenerated: () => void
}) {
  const taxonomyApi = useApi<{ subjects: TaxonomySubject[] }>('/api/taxonomy')
  const [dppSubject, setDppSubject] = useState<SubjectKey>('physics')
  const [dppChapter, setDppChapter] = useState('')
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
        title: `DPP · ${activeChapterName} (${difficulty})`,
        kind: 'chapter',
        subjectKey: dppSubject,
        chapterKey: activeChapter,
        totalQuestions: 15,
        durationMinutes: 30,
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
    <section aria-labelledby="presets-title" className="rounded-xl border border-border bg-card/60 p-4 sm:p-5">
      <div className="mb-1 flex items-center gap-2">
        <Zap className="h-5 w-5 text-primary" />
        <h2 id="presets-title" className="text-lg font-semibold">Preset tests</h2>
        <Badge variant="secondary" className="ml-1">DPP · rank booster</Badge>
      </div>
      <p className="mb-4 text-sm text-muted-foreground">
        One-tap tests generated fresh from the PYQ bank. DPPs drill one chapter at one level; the boosters mix subjects at exam pressure.
      </p>

      <div className="grid gap-3 lg:grid-cols-2">
        <div className="rounded-lg border border-border p-3">
          <h3 className="text-sm font-semibold">Daily Practice Problem (DPP) · 15 Q · 30 min</h3>
          <div className="mt-2 flex flex-wrap gap-2">
            {SUBJECT_CHIPS.map((s) => (
              <BuilderChip key={s.key} active={dppSubject === s.key} onClick={() => { setDppSubject(s.key); setDppChapter('') }}>
                {s.label}
              </BuilderChip>
            ))}
          </div>
          <select
            aria-label="DPP chapter"
            value={activeChapter}
            onChange={(e) => setDppChapter(e.target.value)}
            className="mt-2 h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
          >
            {chapters.map((c) => (
              <option key={c.key} value={c.key}>{c.name} ({c.questionCount} PYQs)</option>
            ))}
            {chapters.length === 0 && <option value="">Loading chapters…</option>}
          </select>
          <div className="mt-2 grid grid-cols-4 gap-2">
            {(['easy', 'medium', 'hard', 'mixed'] as const).map((d) => (
              <Button
                key={d}
                size="sm"
                variant={d === 'mixed' ? 'default' : 'outline'}
                className="capitalize"
                disabled={busy !== null || !activeChapter}
                onClick={() => startDpp(d)}
              >
                {busy === `dpp-${d}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : d}
              </Button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-3">
          <div className="rounded-lg border border-border p-3">
            <h3 className="text-sm font-semibold">Rank Booster · 30 Q · 60 min</h3>
            <p className="mt-1 text-xs text-muted-foreground">
              Medium + hard across all three subjects, NTA composition (MCQ + numerical). The test that separates 98 from 99.
            </p>
            <Button size="sm" className="mt-2" disabled={busy !== null} onClick={startRankBooster}>
              {busy === 'rank-booster' ? <><Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> Generating…</> : 'Start Rank Booster'}
            </Button>
          </div>
          <div className="rounded-lg border border-border p-3">
            <h3 className="text-sm font-semibold">Important chapters · 30 Q · 60 min</h3>
            <p className="mt-1 text-xs text-muted-foreground">
              The highest-weightage chapters by PYQ count in each subject, medium + hard.
            </p>
            <Button size="sm" variant="outline" className="mt-2" disabled={busy !== null || subjects.length === 0} onClick={startImportant}>
              {busy === 'important' ? <><Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> Generating…</> : 'Start Important test'}
            </Button>
          </div>
        </div>
      </div>
      {!loggedIn && <p className="mt-3 text-xs text-muted-foreground">Sign in to start preset tests — or try the guest sample mock below, no account needed.</p>}
    </section>
  )
}

// ---------- Guest sample entry card ----------
function GuestSampleCard({ onGuestStart }: { onGuestStart: (data: GuestStart) => void }) {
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
    <section aria-labelledby="guest-title" className="rounded-xl border border-primary/30 bg-primary/5 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 id="guest-title" className="flex items-center gap-2 text-lg font-semibold">
            <Sparkles className="h-5 w-5 text-primary" /> Try a sample mock — no account
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Real PYQs, NTA composition, graded instantly on the server. Nothing is saved until you sign up.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {[15, 30].map((n) => (
            <BuilderChip key={n} active={count === n} onClick={() => setCount(n)}>{n} Q</BuilderChip>
          ))}
          <Button onClick={start} disabled={busy}>
            {busy ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Preparing…</> : 'Start guest mock'}
          </Button>
        </div>
      </div>
    </section>
  )
}

export function MockView({ loggedIn, onRequireAuth }: { loggedIn: boolean; onRequireAuth: () => void }) {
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
        onExit={() => setGuestAttempt(null)}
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
        onBack={() => { setViewingResult(null); setLastAttemptId(null) }}
        fresh={!!lastAttemptId && viewingResult.attempt.id === lastAttemptId}
      />
    )
  }

  return (
    <ExamListView
      list={list}
      history={history}
      loggedIn={loggedIn}
      onStart={startExam}
      onOpenResult={openResult}
      onRequireAuth={onRequireAuth}
      onGuestStart={setGuestAttempt}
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
      <div className="flex items-start gap-3">
        <Button variant="outline" size="icon" onClick={onBack} aria-label="Back to Tests">
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
          {sub && <p className="mt-1 text-sm text-muted-foreground">{sub}</p>}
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

/** 4-step Create Your Own Test wizard (JEE Main only). */
function CreateTestWizard({ seed, onCancel, onCreated }: {
  seed: SavedConfig | null
  onCancel: () => void
  onCreated: (examId: string, start: boolean, warnings: string[]) => void
}) {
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
  const [minutes, setMinutes] = useState(cfg.durationMinutes ?? 72)
  const [minutesTouched, setMinutesTouched] = useState(!!cfg.durationMinutes)
  const [difficulties, setDifficulties] = useState<string[]>(cfg.difficulties ?? [])
  const [types, setTypes] = useState<string[]>(cfg.types ?? [])
  const [topics, setTopics] = useState<string[]>(cfg.topics ?? [])
  const [topicSearch, setTopicSearch] = useState('')
  const [shift, setShift] = useState(cfg.shift ?? '')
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
  const totalQuestions = perSubject * subjects.length
  const recommendedMinutes = Math.max(5, Math.round((totalQuestions * MINUTES_PER_QUESTION) / 5) * 5)

  useEffect(() => {
    if (!minutesTouched) setMinutes(recommendedMinutes)
  }, [recommendedMinutes, minutesTouched])

  const toggleSubject = (k: SubjectKey) => {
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
      ...(source !== 'all' ? { attemptState: source } : {}),
      ...(excludeOos ? { excludeOutOfSyllabus: true } : {}),
      ...(yearMode === 'last3' ? { yearRanges: [{ from: maxYear - 2, to: maxYear }] } : {}),
      ...(yearMode === 'last5' ? { yearRanges: [{ from: maxYear - 4, to: maxYear }] } : {}),
      ...(yearMode === 'custom' && customYears.length ? { years: [...customYears].sort((a, b) => a - b) } : {}),
    }
  }, [subjects, selectedChapters, allSelectedChapterKeys, topics, difficulties, types, shift, source, excludeOos, yearMode, customYears, maxYear])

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
      })
        .then((r) => alive && setEstimate(r.estimate))
        .catch(() => alive && setEstimate(null))
        .finally(() => alive && setEstimating(false))
    }, 350)
    return () => { alive = false; clearTimeout(t) }
  }, [step, buildFilters, perSubject])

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
    : step === 3 ? perSubject > 0 && minutes >= 5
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
        config: { ...buildFilters(), perSubjectCount: perSubject, totalQuestions, durationMinutes: minutes },
      })
      toast({ title: 'Configuration saved', description: `Load "${name}" any time from Custom Tests.` })
      setSaveName('')
    } catch (e) {
      toast({ title: 'Could not save configuration', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setSaving(false)
    }
  }

  const pickWeakest = async () => {
    setPickingWeak(true)
    try {
      const s = await api<{ chapters: { key: string; attempted: number; accuracy: number }[] }>('/api/stats')
      const weak = new Set(
        (s.chapters ?? []).filter((c) => c.attempted >= 3)
          .sort((a, b) => a.accuracy - b.accuracy).slice(0, 5).map((c) => c.key)
      )
      const pick = allSelectedChapterKeys.filter((k) => weak.has(k))
      if (pick.length) {
        setChapters(pick)
        toast({ title: `Selected your ${pick.length} weakest chapters`, description: 'Based on your practice and mock accuracy.' })
      } else {
        toast({ title: 'Not enough history yet', description: 'Attempt a few questions first, then this builds a drill from your weakest chapters.' })
      }
    } catch (e) {
      toast({ title: 'Could not load your weak chapters', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setPickingWeak(false)
    }
  }

  const stepLabels = ['Subjects', 'Chapters', 'Questions', 'Years & preview']
  const previewChips = [
    'JEE Main',
    ...subjects.map((k) => SUBJECT_CHIPS.find((s) => s.key === k)?.label ?? k),
    ...(step >= 2 && taxonomy ? [`${selectedChapters.filter((k) => allSelectedChapterKeys.includes(k)).length} chapters`] : []),
    ...(step >= 3 ? [`${totalQuestions} questions`, `${minutes} min`] : []),
  ]

  return (
    <div>
      <ScreenHeader
        title="Create your own test"
        sub="JEE Main · built from real previous-year questions · free, no locks"
        onBack={onCancel}
      />

      {/* progress */}
      <ol className="mb-5 flex flex-wrap gap-2" aria-label="Wizard steps">
        {stepLabels.map((label, i) => {
          const n = i + 1
          return (
            <li key={label}>
              <button
                type="button"
                disabled={n > step}
                onClick={() => n < step && setStep(n)}
                className={cn(
                  'flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm font-medium transition-colors',
                  n === step ? 'border-primary bg-primary text-primary-foreground'
                    : n < step ? 'border-primary/40 text-primary hover:bg-primary/10'
                    : 'border-border text-muted-foreground'
                )}
                aria-current={n === step ? 'step' : undefined}
              >
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-current/10 font-mono text-xs">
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
          <Badge key={chip} variant="secondary">{chip}</Badge>
        ))}
        {excludeOos && <Badge variant="outline">Current syllabus only</Badge>}
      </div>

      <Card>
        <CardContent className="p-4 sm:p-5">
          {step === 1 && (
            <div className="space-y-5">
              <div>
                <Label className="mb-2 block">Exam</Label>
                <div className="flex flex-wrap gap-2">
                  <BuilderChip active onClick={() => {}}>JEE Main</BuilderChip>
                </div>
                <p className="mt-1.5 text-xs text-muted-foreground">Fixed — JEE Nexus tests follow the JEE Main pattern (+4/−1).</p>
              </div>
              <div>
                <Label className="mb-2 block">Subjects <span className="font-normal text-muted-foreground">(pick one or more)</span></Label>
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
                          'rounded-xl border p-4 text-left transition-colors',
                          active ? 'border-primary bg-primary/10' : 'border-border hover:border-primary/40'
                        )}
                      >
                        <span className="flex items-center justify-between font-semibold">
                          {s.label}
                          {active && <Check className="h-4 w-4 text-primary" />}
                        </span>
                        <span className="mt-1 block text-xs text-muted-foreground">
                          {count != null ? `${count.toLocaleString('en-IN')} PYQs in the bank` : 'Loading…'}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="wizard-title">Test name <span className="font-normal text-muted-foreground">(optional)</span></Label>
                <Input id="wizard-title" placeholder={autoTitle()} value={title} onChange={(e) => setTitle(e.target.value)} />
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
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
                  className="h-9 max-w-[240px]"
                />
                <Button variant="outline" size="sm" disabled={pickingWeak} onClick={pickWeakest}>
                  {pickingWeak ? <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" /> : <Target className="mr-2 h-3.5 w-3.5" />}
                  Weakest chapters
                </Button>
                <span className="text-xs text-muted-foreground">
                  {selectedChapters.filter((k) => allSelectedChapterKeys.includes(k)).length} of {allSelectedChapterKeys.length} chapters selected
                </span>
              </div>
              {taxonomyApi.loading && <Skeleton className="h-40 w-full" />}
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
                  <div key={key} className="rounded-lg border border-border p-3">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-semibold">{subject?.name ?? key}
                        <span className="ml-2 text-xs font-normal text-muted-foreground">{selectedCount}/{subjectChapters(key).length} chapters</span>
                      </h3>
                      <span className="flex gap-1.5">
                        <Button variant="ghost" size="sm" className="h-7" onClick={() => setSubjectChapters(key, true)}>Select all</Button>
                        <Button variant="ghost" size="sm" className="h-7" onClick={() => setSubjectChapters(key, false)}>Clear</Button>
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
                              <label key={c.key} className={cn('flex items-start gap-2 text-sm', disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer')}>
                                <Checkbox
                                  checked={selectedChapters.includes(c.key)}
                                  disabled={disabled}
                                  onCheckedChange={() => toggleChapter(c.key)}
                                  className="mt-0.5"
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
                <Label className="mb-2 block">Question source</Label>
                <div className="grid gap-2 sm:grid-cols-2">
                  {SOURCE_CHIPS.map((s) => (
                    <button
                      key={s.key}
                      type="button"
                      aria-pressed={source === s.key}
                      onClick={() => setSource(s.key)}
                      className={cn(
                        'rounded-xl border p-3 text-left transition-colors',
                        source === s.key ? 'border-primary bg-primary/10' : 'border-border hover:border-primary/40'
                      )}
                    >
                      <span className="flex items-center justify-between text-sm font-semibold">
                        {s.label}
                        {source === s.key && <Check className="h-4 w-4 text-primary" />}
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
                <Label className="mb-2 block">Questions per subject</Label>
                <div className="flex flex-wrap gap-2">
                  {PER_SUBJECT_CHIPS.map((n) => (
                    <BuilderChip key={n} active={perSubject === n} onClick={() => setPerSubject(n)}>{n}</BuilderChip>
                  ))}
                </div>
                <p className="mt-1.5 text-xs text-muted-foreground">
                  {perSubject} × {subjects.length} subject{subjects.length > 1 ? 's' : ''} = <strong className="text-foreground">{totalQuestions} questions</strong>
                </p>
              </div>

              <div>
                <Label className="mb-2 block">Duration</Label>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-1">
                    <Button variant="outline" size="icon" aria-label="5 minutes less"
                      onClick={() => { setMinutesTouched(true); setMinutes((m) => Math.max(5, m - 5)) }}>
                      <Minus className="h-4 w-4" />
                    </Button>
                    <span className="min-w-[92px] text-center font-mono text-lg font-bold tabular-nums">
                      <Clock className="mr-1 inline h-4 w-4 text-muted-foreground" />{minutes} min
                    </span>
                    <Button variant="outline" size="icon" aria-label="5 minutes more"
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

              <details className="rounded-lg border border-border p-3">
                <summary className="cursor-pointer text-sm font-medium">More filters <span className="font-normal text-muted-foreground">(optional — difficulty, type, shift, topics)</span></summary>
                <div className="mt-4 space-y-4">
                  <div className="grid gap-4 sm:grid-cols-3">
                    <div>
                      <Label className="mb-2 block">Difficulty</Label>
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
                      <Label className="mb-2 block">Question type</Label>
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
                      <Label className="mb-2 block">Shift</Label>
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
                      <Label className="mb-2 block">
                        Topics {topics.length > 0 && <span className="font-semibold text-primary">({topics.length} selected)</span>}
                      </Label>
                      <Input aria-label="Search topics" placeholder="Search topics…" value={topicSearch}
                        onChange={(e) => setTopicSearch(e.target.value)} className="mb-2 h-8 max-w-[220px]" />
                      <div className="max-h-36 overflow-y-auto rounded-lg border border-border p-2">
                        <div className="flex flex-wrap gap-1.5">
                          {availableTopics
                            .filter((t) => !topicSearch.trim() || t.name.toLowerCase().includes(topicSearch.trim().toLowerCase()))
                            .slice(0, 100)
                            .map((t) => (
                              <BuilderChip key={t.name} active={topics.includes(t.name)}
                                onClick={() => setTopics((a) => a.includes(t.name) ? a.filter((x) => x !== t.name) : [...a, t.name])}>
                                {t.name} <span className="ml-1 text-[11px] opacity-60">{t.questionCount}</span>
                              </BuilderChip>
                            ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </details>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-5">
              <div>
                <Label className="mb-2 block">Question years</Label>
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
                    {yearsApi.loading && years.length === 0 && <span className="text-sm text-muted-foreground">Loading years…</span>}
                    {customYears.length === 0 && !yearsApi.loading && (
                      <p className="w-full text-xs text-muted-foreground">No years picked yet — that means all years.</p>
                    )}
                  </div>
                )}
              </div>

              <Separator />

              <div aria-live="polite">
                <h3 className="mb-2 font-semibold">{title.trim() || autoTitle()}</h3>
                <div className="grid gap-2 sm:grid-cols-3">
                  <div className="rounded-lg border border-border px-3 py-2">
                    <p className="text-xs text-muted-foreground">Questions</p>
                    <p className="font-mono text-2xl font-bold tabular-nums">
                      {estimating ? '…' : estimate ? estimate.requestedTotal : totalQuestions}
                      {estimate && estimate.requestedTotal !== totalQuestions && (
                        <span className="ml-1 text-sm font-normal text-muted-foreground">of {totalQuestions} wanted</span>
                      )}
                    </p>
                  </div>
                  <div className="rounded-lg border border-border px-3 py-2">
                    <p className="text-xs text-muted-foreground">Duration</p>
                    <p className="font-mono text-2xl font-bold tabular-nums">{minutes} <span className="text-sm font-normal text-muted-foreground">min</span></p>
                  </div>
                  <div className="rounded-lg border border-border px-3 py-2">
                    <p className="text-xs text-muted-foreground">Matching pool</p>
                    <p className="font-mono text-2xl font-bold tabular-nums">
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
                  <p key={i} className="mt-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-xs text-amber-700 dark:text-amber-300">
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
                    onChange={(e) => setSaveName(e.target.value)} className="w-56" />
                </div>
                <Button variant="outline" onClick={saveConfig} disabled={saving || !saveName.trim()}>
                  <Save className="mr-2 h-4 w-4" /> {saving ? 'Saving…' : 'Save setup'}
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" onClick={() => (step === 1 ? onCancel() : setStep(step - 1))}>
          <ArrowLeft className="mr-2 h-4 w-4" /> {step === 1 ? 'Cancel' : 'Back'}
        </Button>
        {step < 4 ? (
          <Button onClick={() => setStep(step + 1)} disabled={!canNext}>
            Next <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => generate(false)}
              disabled={creating !== null || estimating || estimate?.requestedTotal === 0}>
              {creating === 'list' ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Generating…</> : 'Generate & save to list'}
            </Button>
            <Button onClick={() => generate(true)}
              disabled={creating !== null || estimating || estimate?.requestedTotal === 0}>
              {creating === 'start' ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Generating…</> : 'Generate test & start'}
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
        action={<Button onClick={onCreate}><Plus className="mr-2 h-4 w-4" /> Create new</Button>}
      />

      <div className="mb-4 flex flex-wrap gap-1.5" role="tablist" aria-label="Filter custom tests">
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
              'rounded-full border px-3 py-1.5 text-sm font-semibold transition-colors',
              filter === f.key
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border text-muted-foreground hover:border-primary/40 hover:text-foreground'
            )}
          >
            {f.label}
          </button>
        ))}
      </div>

      {loading && <div className="space-y-3"><Skeleton className="h-24" /><Skeleton className="h-24" /></div>}

      {!loading && exams.length === 0 && (
        <div className="rounded-2xl border border-dashed border-border p-10 text-center">
          <Layers className="mx-auto h-10 w-10 text-muted-foreground/60" />
          <h2 className="mt-3 font-semibold">No custom tests yet</h2>
          <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
            Build a test around exactly what you want to practise — subjects, chapters, years, even just the questions you got wrong.
          </p>
          <Button className="mt-4" onClick={onCreate}><Plus className="mr-2 h-4 w-4" /> Create new test</Button>
        </div>
      )}

      {!loading && exams.length > 0 && visible.length === 0 && (
        <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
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
            <Card key={e.id} className="transition-colors hover:border-primary/40">
              <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4 sm:p-5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-semibold">{e.title}</h3>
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
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button onClick={() => onStart(e.id)}>
                    <RotateCcw className="mr-2 h-4 w-4" />
                    {e.myInProgress ? 'Continue' : (e.myAttemptCount ?? 0) > 0 ? 'Reattempt' : 'Start test'}
                  </Button>
                  <Button
                    variant="ghost" size="icon"
                    className="text-rose-600 hover:text-rose-700 dark:text-rose-400 dark:hover:text-rose-300"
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
            <Save className="h-5 w-5 text-primary" /> Saved setups
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">Load a saved configuration into the wizard and generate a fresh test from it.</p>
          {configsLoading && <Skeleton className="mt-3 h-16" />}
          <div className="mt-3 space-y-2">
            {configs.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2">
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium">{c.name}</div>
                  <div className="text-xs text-muted-foreground">
                    {c.config.perSubjectCount
                      ? `${c.config.perSubjectCount} per subject`
                      : `${c.config.totalQuestions ?? '—'} questions`}
                    {' · '}{c.config.durationMinutes ?? '—'} min · updated {new Date(c.updatedAt).toLocaleDateString()}
                  </div>
                </div>
                <div className="flex shrink-0 gap-1.5">
                  <Button variant="outline" size="sm" className="h-8" onClick={() => onLoadConfig(c)}>
                    <Upload className="mr-1.5 h-3.5 w-3.5" /> Load in wizard
                  </Button>
                  <Button variant="ghost" size="sm" className="h-8 text-rose-600 hover:text-rose-700 dark:text-rose-400"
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

function ExamListView({ list, history, loggedIn, onStart, onOpenResult, onRequireAuth, onGuestStart }: {
  list: { data: { exams: ExamListItem[]; myAttempts?: MyAttempt[] } | null; loading: boolean; error: string | null; reload: () => void }
  history: { data: { attempts: AttemptListItem[] } | null; loading: boolean; reload: () => void }
  loggedIn: boolean
  onStart: (examId: string) => void
  onOpenResult: (attemptId: string) => void
  onRequireAuth: () => void
  onGuestStart: (data: GuestStart) => void
}) {
  const [screen, setScreen] = useState<TestsScreen>('home')
  const [wizardSeed, setWizardSeed] = useState<SavedConfig | null>(null)
  const [wizardNonce, setWizardNonce] = useState(0)
  const [warnings, setWarnings] = useState<string[]>([])
  const [generatingFull, setGeneratingFull] = useState(false)
  const [startingPaperKey, setStartingPaperKey] = useState<string | null>(null)
  const [pauseBusy, setPauseBusy] = useState<string | null>(null)

  const configsApi = useApi<{ configs: SavedConfig[] }>(
    loggedIn && screen === 'custom' ? '/api/exam/configs' : null
  )

  const exams = list.data?.exams ?? []
  const myCustomExams = exams.filter(
    (e) => e.createdByMe && ['custom', 'chapter', 'subject'].includes(e.kind)
  )
  const hasDefault = exams.some((e) => e.kind === 'full_length')

  const seriesExams = exams
    .filter((e) => e.title.startsWith('NTA Test Series · Mock '))
    .sort((a, b) => {
      const n = (x: string) => Number(x.match(/Mock (\d+)/)?.[1] ?? 0)
      return n(a.title) - n(b.title)
    })
  const seriesTier = (title: string): { label: string; chip: string } => {
    const n = Number(title.match(/Mock (\d+)/)?.[1] ?? 0)
    if (n <= 2) return { label: 'Easy', chip: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300' }
    if (n <= 5) return { label: 'Medium', chip: 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300' }
    if (n <= 9) return { label: 'Tough', chip: 'border-orange-500/40 bg-orange-500/10 text-orange-600 dark:text-orange-300' }
    if (n <= 12) return { label: 'Harder', chip: 'border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-300' }
    return { label: 'Brutal', chip: 'border-[var(--subj-chemistry)]/50 bg-[var(--subj-chemistry)]/15 text-[var(--subj-chemistry)]' }
  }
  // Shared tests only on home — your own custom tests live on their screen.
  const otherExams = exams.filter(
    (e) => !e.title.startsWith('NTA Test Series · Mock ') &&
      !(e.createdByMe && ['custom', 'chapter', 'subject'].includes(e.kind))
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
  const takePaper = async (paper: PyqPaper, mode: 'simulated' | 'full') => {
    if (!loggedIn) { onRequireAuth(); return }
    const key = `${paper.year}-${paper.date}-${paper.shift}::${mode}`
    setStartingPaperKey(key)
    try {
      type PaperResponse = { examId: string; questionCount: number; mode: string; warnings?: string[] }
      let r: PaperResponse
      try {
        r = await api<PaperResponse>('/api/exam/pyq-paper', {
          year: paper.year, date: paper.date, shift: paper.shift, mode,
        })
      } catch (e) {
        const msg = (e as Error).message
        if (!msg.includes('more than any real JEE Main paper')) throw e
        if (!window.confirm(`${msg}\n\nStart it anyway with all questions included?`)) return
        r = await api<PaperResponse>('/api/exam/pyq-paper', {
          year: paper.year, date: paper.date, shift: paper.shift, mode, allowInflated: true,
        })
      }
      toast({
        title: `${paperLabel(paper)} ready`,
        description: [
          mode === 'simulated'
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
      <div className="mx-auto max-w-4xl">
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
      <div className="mx-auto max-w-4xl">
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
      <div className="mx-auto max-w-4xl">
        <ScreenHeader
          title="PYQ Mock Tests"
          sub="Real JEE Main papers, shift by shift — timed like the exam or self-paced"
          onBack={() => setScreen('home')}
        />
        <PyqPapersSection loggedIn={loggedIn} onTakePaper={takePaper} startingKey={startingPaperKey} />
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-4xl">
      <div className="mb-6">
        <h1 className="flex items-center gap-2.5 text-2xl font-bold tracking-tight">
          <ClipboardList className="h-6 w-6 text-primary" /> Tests
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          NTA-style computer based tests — question palette, mark for review, server-authoritative timer with auto-submit. Everything free.
        </p>
      </div>

      {warnings.length > 0 && (
        <div className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-300">
          {warnings.map((w, i) => <p key={i}><AlertTriangle className="mr-1.5 inline h-3.5 w-3.5" />{w}</p>)}
        </div>
      )}

      {/* Marks-style entry cards */}
      <div className="mb-8 grid gap-3 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => (loggedIn ? setScreen('custom') : onRequireAuth())}
          className="group rounded-2xl border border-primary/30 bg-primary/5 p-5 text-left transition-colors hover:border-primary/60"
        >
          <span className="flex items-center justify-between">
            <Layers className="h-7 w-7 text-primary" />
            <ArrowRight className="h-5 w-5 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
          </span>
          <span className="mt-3 block text-lg font-bold">Create Your Own Test</span>
          <span className="mt-1 block text-sm text-muted-foreground">
            Pick subjects, chapters, years and question count — or drill only your incorrect and bookmarked questions.
            {loggedIn && myCustomExams.length > 0 && ` You have ${myCustomExams.length} custom test${myCustomExams.length > 1 ? 's' : ''}.`}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setScreen('pyq')}
          className="group rounded-2xl border border-border bg-card/60 p-5 text-left transition-colors hover:border-primary/50"
        >
          <span className="flex items-center justify-between">
            <FileText className="h-7 w-7 text-primary" />
            <ArrowRight className="h-5 w-5 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
          </span>
          <span className="mt-3 block text-lg font-bold">PYQ Mock Tests</span>
          <span className="mt-1 block text-sm text-muted-foreground">
            Sit the real JEE Main papers from 2019–2026, every shift, in original order — 180 minutes, +4/−1.
          </span>
        </button>
      </div>

      {!loggedIn && (
        <div className="mb-8">
          <GuestSampleCard onGuestStart={onGuestStart} />
        </div>
      )}

      {/* Test series + shared mocks */}
      {list.loading && <div className="space-y-3"><Skeleton className="h-28" /><Skeleton className="h-28" /></div>}
      {list.error && <p className="text-sm text-rose-600 dark:text-rose-400">{list.error}</p>}

      {list.data && (
        <div className="space-y-3">
          {seriesExams.length > 0 && (
            <div className="relative overflow-hidden rounded-2xl border border-border/70 bg-card/60 p-5 backdrop-blur">
              <div className="nexus-orb nexus-orb-2" aria-hidden />
              <div className="relative z-10">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="flex items-center gap-2 font-display text-xl font-bold">
                      <ClipboardList className="h-5 w-5 text-primary" /> NTA Test Series
                    </h2>
                    <p className="mt-1 max-w-xl text-xs leading-relaxed text-muted-foreground">
                      Fifteen full-length mocks · 75 questions · 180 minutes · +4/−1 — with full
                      solutions after every attempt. The paper level climbs every step: warm-up
                      to rank-decider.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider">
                    <span className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 text-emerald-600 dark:text-emerald-300">1–2 Easy</span>
                    <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-amber-600 dark:text-amber-300">3–5 Medium</span>
                    <span className="rounded-full border border-orange-500/40 bg-orange-500/10 px-2 py-1 text-orange-600 dark:text-orange-300">6–9 Tough</span>
                    <span className="rounded-full border border-rose-500/40 bg-rose-500/10 px-2 py-1 text-rose-600 dark:text-rose-300">10–12 Harder</span>
                    <span className="rounded-full border border-[var(--subj-chemistry)]/50 bg-[var(--subj-chemistry)]/15 px-2 py-1 text-[var(--subj-chemistry)]">13–15 Brutal</span>
                  </div>
                </div>
                <div className="mt-4 grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                  {seriesExams.map((e, i) => {
                    const tier = seriesTier(e.title)
                    const name = e.title.split('— ')[1] ?? e.title
                    return (
                      <motion.div
                        key={e.id}
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: Math.min(i * 0.03, 0.35), duration: 0.3, ease: [0.2, 0.8, 0.2, 1] }}
                        className="group relative flex flex-col justify-between rounded-xl border border-border/60 bg-card p-3.5 transition-colors hover:border-primary/45"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs font-bold text-muted-foreground">MOCK {String(i + 1).padStart(2, '0')}</span>
                          <span className={`rounded-full border px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider ${tier.chip}`}>{tier.label}</span>
                        </div>
                        <div className="mt-1.5 font-display text-base font-semibold leading-tight">{name}</div>
                        <div className="mt-1 text-[11px] text-muted-foreground">
                          {e.questionCount} Q · {e.durationMinutes} min · solutions included
                          {e.myBestMarks != null && ` · best ${e.myBestMarks}/${e.myBestMaxMarks ?? '—'}`}
                        </div>
                        <Button size="sm" className="mt-2.5 w-full gap-1.5" onClick={() => onStart(e.id)}>
                          <RotateCcw className="h-3.5 w-3.5" /> {(e.myAttemptCount ?? 0) > 0 ? 'Re-attempt' : 'Start mock'}
                        </Button>
                      </motion.div>
                    )
                  })}
                </div>
              </div>
            </div>
          )}

          {!hasDefault && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-border p-4">
              <p className="min-w-0 flex-1 text-sm text-muted-foreground">
                No full-length mock yet — generate one from the live PYQ bank (fresh question mix every time you create a new one).
              </p>
              <Button variant="outline" onClick={generateFullLength} disabled={generatingFull}>
                {generatingFull ? 'Generating…' : 'Generate full-length mock'}
              </Button>
            </div>
          )}
          {otherExams.map((e) => (
            <Card key={e.id} className="transition-colors hover:border-primary/40">
              <CardContent className="flex flex-wrap items-center justify-between gap-4 p-5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-semibold">{e.title}</h3>
                    <Badge variant="outline" className="capitalize">{e.kind.replace('_', ' ')}</Badge>
                    {e.myBestMarks != null && (
                      <Badge variant="secondary">best {e.myBestMarks}/{e.myBestMaxMarks ?? '—'}</Badge>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {e.questionCount} questions · {e.durationMinutes} minutes · +4/−1 marking
                    {e.composition === 'nta' && ' · NTA composition (20 MCQ + 5 numerical per subject)'}
                  </p>
                  {e.warnings?.map((w, i) => (
                    <p key={i} className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                      <AlertTriangle className="mr-1 inline h-3 w-3" />{w}
                    </p>
                  ))}
                </div>
                <Button onClick={() => onStart(e.id)}>
                  <RotateCcw className="mr-2 h-4 w-4" /> {(e.myAttemptCount ?? 0) > 0 ? 'Re-attempt' : 'Start test'}
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* DPP chapter sets + Rank Booster / Important presets */}
      <div className="mt-8">
        <PresetSection
          loggedIn={loggedIn}
          onStart={onStart}
          onRequireAuth={onRequireAuth}
          onGenerated={() => list.reload()}
        />
      </div>

      {loggedIn && (
        <div className="mt-8">
          <h2 className="flex items-center gap-2 text-lg font-semibold"><History className="h-5 w-5 text-primary" /> Attempt history</h2>
          {history.loading && <div className="mt-3 space-y-2"><Skeleton className="h-14" /><Skeleton className="h-14" /></div>}
          {history.data && history.data.attempts.length === 0 && (
            <p className="mt-3 text-sm text-muted-foreground">No exam attempts yet.</p>
          )}
          {history.data && history.data.attempts.length > 0 && (
            <div className="mt-3 space-y-2">
              {history.data.attempts.map((a) => {
                const live = (list.data?.myAttempts ?? []).find((m) => m.attemptId === a.id)
                const inProgress = a.status === 'in_progress'
                return (
                  <div
                    key={a.id}
                    className="flex w-full flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 text-sm"
                  >
                    <div className="min-w-0">
                      <div className="font-medium">{a.examTitle}</div>
                      <div className="text-xs text-muted-foreground">
                        {new Date(a.startedAt).toLocaleString()} ·{' '}
                        {inProgress
                          ? live?.paused
                            ? 'paused — clock frozen'
                            : 'in progress'
                          : a.status === 'expired'
                            ? `auto-graded at time limit · ${formatDuration(a.timeSpentSeconds ?? 0)}`
                            : formatDuration(a.timeSpentSeconds ?? 0)}
                      </div>
                    </div>
                    {!inProgress ? (
                      <button type="button" onClick={() => onOpenResult(a.id)} className="text-right">
                        <div className="font-mono font-bold tabular-nums">{a.totalMarks ?? 0} / {a.maxMarks ?? 0}</div>
                        <div className="text-[11px] text-muted-foreground">view result →</div>
                      </button>
                    ) : (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {live?.paused && <Badge variant="outline" className="text-amber-700 dark:text-amber-400">paused</Badge>}
                        {live?.pausable && !live.paused && (
                          <Button size="sm" variant="outline" disabled={pauseBusy === a.id} onClick={() => togglePause(a.id, 'pause')}>
                            <Pause className="mr-1 h-3.5 w-3.5" /> Pause
                          </Button>
                        )}
                        {live && (
                          <Button size="sm" disabled={pauseBusy === a.id} onClick={() => onStart(live.examId)}>
                            <Play className="mr-1 h-3.5 w-3.5" /> {live.paused ? 'Resume' : 'Continue'}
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
        <PercentileEstimator
          latest={(() => {
            const a = history.data?.attempts.find(
              (x) => x.status !== 'in_progress' && x.totalMarks != null && (x.maxMarks ?? 0) >= 100
            )
            return a ? { marks: a.totalMarks ?? 0, maxMarks: a.maxMarks ?? 300, title: a.examTitle } : null
          })()}
        />
        <ReminderSection />
      </div>
    </div>
  )
}
