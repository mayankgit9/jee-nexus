'use client'

// JEE NEXUS — exam result screen with question-wise review + analytics (Part E)
import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import {
  Trophy, Clock, ChevronLeft, BarChart3, Timer, BookOpen, Crosshair, TrendingUp, TrendingDown,
  AlertTriangle, RefreshCw, Target, ChevronRight, Bookmark, Download, RotateCcw, Users, Layers,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Line, LineChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { MathText } from '@/components/MathText'
import { SolutionView } from '@/components/QuestionCard'
import type { QuestionSolution } from '@/lib/types'
import { SUBJECT_COLORS, api, formatDuration } from '@/lib/client'
import { dispatchStatsEvent } from '@/components/nexus/Progress'
import { ExamRunner, type StartResponse } from '@/components/exam/ExamRunner'
import { toast } from '@/hooks/use-toast'
import { cn } from '@/lib/utils'

const OPTION_LABELS = ['A', 'B', 'C', 'D', 'E', 'F']

export interface ResultView {
  attempt: {
    id: string; examTitle: string; patternName: string; status: string
    totalMarks: number | null; maxMarks: number | null; timeSpentSeconds: number | null
  }
  sections: { key: string; marks: number; max: number; correct: number; partial?: number; wrong: number; unattempted: number }[]
  review: {
    examQuestionId: string; order: number; section: string
    question: {
      id?: string; publicId: string; type: string; text: string
      options: { idx: number; text: string; isCorrect: boolean }[]
      images: { url: string; altText: string }[]
      chapterName: string; subtopic?: string | null; difficulty: string; sourceYear: number | null
      numericalAnswer: string | null; numericalTolerance: string | null
    }
    yourAnswer: {
      selectedOptions: number[]; numericalValue: string | null; isCorrect: boolean | null
      marksAwarded: number; timeSpentSeconds: number; visited?: boolean; markedForReview?: boolean
    }
    bookmarked?: boolean
    mistakeCategory?: string | null
    peer?: {
      attempts: number; sufficient: boolean
      percentCorrect: number | null; percentPartial: number | null; avgTimeSeconds: number | null
    }
    solution: QuestionSolution | null
  }[]
}

type ReviewRow = ResultView['review'][number]

/**
 * Consistent outcome buckets (mirrors lib/analysis classifyOutcome):
 * partial credit (mcq_multi, marks > 0, not fully correct) is neither
 * correct nor incorrect, everywhere on this screen.
 */
function outcomeOf(r: ReviewRow): 'correct' | 'partial' | 'wrong' | 'skipped' {
  if (r.yourAnswer.isCorrect === null) return 'skipped'
  if (r.yourAnswer.isCorrect === true) return 'correct'
  return r.yourAnswer.marksAwarded > 0 ? 'partial' : 'wrong'
}

const MISTAKE_CATEGORIES: { key: string; label: string }[] = [
  { key: 'conceptual', label: 'Conceptual' },
  { key: 'calculation', label: 'Calculation' },
  { key: 'formula_forgotten', label: 'Forgot formula' },
  { key: 'misread', label: 'Misread' },
  { key: 'time_management', label: 'Time' },
  { key: 'incorrect_guess', label: 'Bad guess' },
  { key: 'other', label: 'Other' },
]

// ---------- response-sheet download (client-side, no server round trip) ----------
function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}
function downloadBlob(content: string, filename: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
function answerLabel(r: ReviewRow, correct: boolean): string {
  if (r.question.type === 'numerical') {
    return correct ? String(r.question.numericalAnswer ?? '—') : (r.yourAnswer.numericalValue ?? '—')
  }
  const idxs = correct
    ? r.question.options.filter((o) => o.isCorrect).map((o) => o.idx)
    : r.yourAnswer.selectedOptions
  return idxs.length ? idxs.map((i) => OPTION_LABELS[i] ?? String(i + 1)).join(', ') : '—'
}
function buildResponseSheetHtml(data: ResultView): string {
  const a = data.attempt
  const rows = data.review.map((r) => {
    const outcome = outcomeOf(r)
    const opts = r.question.type === 'numerical' ? '' :
      `<ol type="A">${r.question.options.map((o) =>
        `<li${o.isCorrect ? ' style="font-weight:bold"' : ''}>${escapeHtml(o.text)}${o.isCorrect ? ' ✓' : ''}${r.yourAnswer.selectedOptions.includes(o.idx) ? ' (your answer)' : ''}</li>`).join('')}</ol>`
    return `<section>
      <h3>Q${r.order + 1} · ${escapeHtml(r.question.publicId)} · ${escapeHtml(r.section)} · ${escapeHtml(r.question.chapterName)}${r.question.subtopic ? ` · ${escapeHtml(r.question.subtopic)}` : ''} · ${escapeHtml(r.question.difficulty)}</h3>
      <p><strong>${outcome}</strong> · ${r.yourAnswer.marksAwarded > 0 ? '+' : ''}${r.yourAnswer.marksAwarded} marks · ${r.yourAnswer.timeSpentSeconds}s${r.yourAnswer.markedForReview ? ' · marked for review' : ''}</p>
      <p style="white-space:pre-wrap">${escapeHtml(r.question.text)}</p>
      ${opts}
      <p>Your answer: <strong>${escapeHtml(answerLabel(r, false))}</strong> · Correct: <strong>${escapeHtml(answerLabel(r, true))}</strong></p>
      ${r.solution?.body ? `<details><summary>Solution</summary><p style="white-space:pre-wrap">${escapeHtml(r.solution.body)}</p></details>` : ''}
    </section>`
  }).join('\n')
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(a.examTitle)} — response sheet</title>
<style>body{font-family:system-ui,sans-serif;max-width:800px;margin:24px auto;padding:0 16px;line-height:1.5}section{border-top:1px solid #ccc;padding:12px 0}h3{margin:0 0 4px}@media print{details{display:block}details>*{display:block}}</style></head>
<body><h1>${escapeHtml(a.examTitle)}</h1>
<p>${escapeHtml(a.patternName)} · Score <strong>${a.totalMarks ?? 0} / ${a.maxMarks ?? 0}</strong> · Time ${formatDuration(a.timeSpentSeconds ?? 0)}</p>
<p>Generated by JEE Nexus. Question text keeps its original LaTeX ($…$) notation.</p>
${rows}</body></html>`
}
function buildResponseSheetCsv(data: ResultView): string {
  const cell = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`
  const header = ['Q', 'Public ID', 'Section', 'Chapter', 'Subtopic', 'Difficulty', 'Type', 'Outcome', 'Marks', 'Time (s)', 'Your answer', 'Correct answer', 'Marked for review', 'Question']
  const lines = data.review.map((r) => [
    r.order + 1, r.question.publicId, r.section, r.question.chapterName, r.question.subtopic ?? '',
    r.question.difficulty, r.question.type, outcomeOf(r), r.yourAnswer.marksAwarded,
    r.yourAnswer.timeSpentSeconds, answerLabel(r, false), answerLabel(r, true),
    r.yourAnswer.markedForReview ? 'yes' : 'no', r.question.text,
  ].map(cell).join(','))
  return [header.map(cell).join(','), ...lines].join('\n')
}

// ---------- advanced analytics types (GET /api/exam/analytics, Part E) ----------
interface AnalyticsSubjectScore {
  key: string; marks: number; max: number; correct: number; partial: number; incorrect: number
  unattempted: number; unvisited: number; negative: number; accuracy: number; time: number; total: number
}
interface AnalyticsBreakdownRow {
  key: string; total: number; correct: number; partial: number; incorrect: number
  unattempted: number; unvisited: number; marks: number; negative: number; time: number
  accuracy: number | null
}
interface AnalyticsTopicRow extends AnalyticsBreakdownRow {
  name: string; chapterName: string; subject: string
}
interface AnalyticsCohort {
  sufficient: boolean; attempts: number; minAttempts: number
  yourScore: number; maxMarks: number
  percentile: number | null; averageScore: number | null; topScore: number | null
  label: string
}
interface AnalyticsPerQuestion {
  questionId: string; publicId: string; order: number; section: string
  chapterName: string; type: string; difficulty: string; subtopic: string | null
  seconds: number; isCorrect: boolean | null; outcome: string; marksAwarded: number; attempted: boolean
}
interface AnalyticsChapter {
  key: string; name: string; subject: string; total: number; correct: number; partial: number; incorrect: number
  unattempted: number; unvisited: number; marks: number; negative: number; time: number; accuracy: number | null
}
interface AnalyticsObservation {
  questionId: string; publicId: string; section: string; chapterName: string; order: number
  timeSpentSeconds: number; yourAverageSeconds: number | null
  problem: 'slow_and_wrong' | 'slow_but_right' | 'fast_and_wrong'
  message: string
}
interface AnalyticsReport {
  attempt: { id: string; examTitle: string; kind: string; submittedAt: string | null; timeSpentSeconds: number | null }
  score: {
    totalMarks: number; maxMarks: number; percentage: number; accuracy: number
    correct: number; partial: number; incorrect: number; unattempted: number; negative: number
    subjects: AnalyticsSubjectScore[]
  }
  cohort: AnalyticsCohort
  breakdowns: { difficulties: AnalyticsBreakdownRow[]; topics: AnalyticsTopicRow[] }
  time: {
    total: number; averagePerQuestion: number; perQuestion: AnalyticsPerQuestion[]
    typeAverage: Record<string, number | null>; slowest: AnalyticsPerQuestion[]
  }
  chapters: {
    all: AnalyticsChapter[]; weakest: AnalyticsChapter[]; strongest: AnalyticsChapter[]
    mostNegative: AnalyticsChapter[]; needsRevision: AnalyticsChapter[]
  }
  selection: { observations: AnalyticsObservation[] }
}
interface HistoryTimelineEntry {
  index: number; attemptId: string; title: string; kind: string; submittedAt: string | null
  totalMarks: number; maxMarks: number; accuracy: number | null; correct: number; partial: number; incorrect: number
  negative: number; avgSecondsPerQuestion: number | null
  subjects: { key: string; marks: number; accuracy: number | null }[]
}
interface HistoryTrends {
  timeline: HistoryTimelineEntry[]
  chapterTrends: Record<string, { name: string; points: { attemptIndex: number; accuracy: number | null }[] }>
}

export function ResultScreen({ data: initialData, onBack, fresh = false }: { data: ResultView; onBack: () => void; fresh?: boolean }) {
  // After a reattempt finishes, its result replaces this screen in place.
  const [overrideData, setOverrideData] = useState<ResultView | null>(null)
  const [activeReattempt, setActiveReattempt] = useState<StartResponse | null>(null)
  const data = overrideData ?? initialData
  const a = data.attempt
  const totalQ = data.review.length
  const correct = data.review.filter((r) => outcomeOf(r) === 'correct').length
  const partial = data.review.filter((r) => outcomeOf(r) === 'partial').length
  const wrong = data.review.filter((r) => outcomeOf(r) === 'wrong').length
  const skipped = data.review.filter((r) => outcomeOf(r) === 'skipped').length
  const marked = data.review.filter((r) => r.yourAnswer.markedForReview).length
  const attempted = correct + partial + wrong
  const accuracy = attempted > 0 ? Math.round((correct / attempted) * 100) : 0
  const [openSolutions, setOpenSolutions] = useState<Record<string, boolean>>({})
  const [filter, setFilter] = useState<'all' | 'wrong' | 'partial' | 'unattempted' | 'correct' | 'marked'>('all')
  const [bookmarkState, setBookmarkState] = useState<Record<string, boolean>>({})
  const [tagState, setTagState] = useState<Record<string, string>>({})
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const filteredReview = data.review.filter((r) =>
    filter === 'all' ? true
      : filter === 'marked' ? !!r.yourAnswer.markedForReview
        : filter === 'unattempted' ? outcomeOf(r) === 'skipped'
          : outcomeOf(r) === filter
  )
  const isBookmarked = (r: ReviewRow) =>
    r.question.id ? (bookmarkState[r.question.id] ?? r.bookmarked ?? false) : false

  // 2026-12-15 bug-hunt fix: `fresh` only on a just-finished attempt —
  // re-opening OLD results from history used to re-award +25 bond/+10
  // sparks every time (unlimited farm).
  useEffect(() => {
    if (!fresh) return
    const pct = (a.maxMarks ?? 0) > 0 ? (a.totalMarks ?? 0) / (a.maxMarks ?? 1) : 0
    dispatchStatsEvent({ kind: 'result', good: pct >= 0.5 })
  }, [fresh])

  /**
   * Reattempt wrong / skipped / marked as a fresh custom test.
   * examService has no exact-question-IDs filter — only attemptState pools
   * (incorrect / bookmarked / unattempted) — so:
   *  - wrong:   attemptState 'incorrect', sized per subject like this mock
   *  - skipped/marked: those questions are bookmarked first, then
   *    attemptState 'bookmarked' with the same per-subject sizes
   * The pool is bank-wide (all your incorrect/bookmarked questions), not
   * only this mock's — the UI note under the buttons says exactly that.
   */
  const reattempt = async (kind: 'wrong' | 'skipped' | 'marked') => {
    const rows = data.review.filter((r) =>
      kind === 'marked' ? r.yourAnswer.markedForReview : outcomeOf(r) === kind)
    if (rows.length === 0 || busyKey) return
    setBusyKey(`reattempt-${kind}`)
    try {
      if (kind !== 'wrong') {
        const toBookmark = rows.filter((r) => r.question.id && !isBookmarked(r))
        for (let i = 0; i < toBookmark.length; i += 8) {
          await Promise.all(toBookmark.slice(i, i + 8).map(async (r) => {
            const res = await api<{ bookmarked: boolean }>('/api/bookmarks', { questionId: r.question.id })
            setBookmarkState((s) => ({ ...s, [r.question.id!]: res.bookmarked }))
          }))
        }
      }
      const subjectCounts: Record<string, number> = {}
      for (const r of rows) subjectCounts[r.section] = (subjectCounts[r.section] ?? 0) + 1
      const label = kind === 'wrong' ? 'incorrect' : kind
      const created = await api<{ examId: string; warnings: string[] }>('/api/exam/list', {
        title: `Reattempt ${label} — ${a.examTitle}`.slice(0, 120),
        kind: 'custom',
        totalQuestions: rows.length,
        subjectCounts,
        durationMinutes: Math.min(240, Math.max(10, Math.ceil(rows.length * 2.4))),
        filters: {
          attemptState: kind === 'wrong' ? 'incorrect' : 'bookmarked',
          // without this, subjects with zero rows still get filler questions
          subjectKeys: Object.keys(subjectCounts),
        },
      })
      if (created.warnings.length) {
        toast({ title: 'Reattempt test created with warnings', description: created.warnings.join(' ') })
      }
      const started = await api<StartResponse>('/api/exam/start', { examId: created.examId })
      setActiveReattempt(started)
    } catch (e) {
      toast({ title: 'Could not create reattempt test', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusyKey(null)
    }
  }

  const toggleBookmark = async (r: ReviewRow) => {
    if (!r.question.id || busyKey) return
    setBusyKey(`bookmark-${r.question.id}`)
    try {
      const res = await api<{ bookmarked: boolean }>('/api/bookmarks', { questionId: r.question.id })
      setBookmarkState((s) => ({ ...s, [r.question.id!]: res.bookmarked }))
    } catch (e) {
      toast({ title: 'Bookmark failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusyKey(null)
    }
  }

  const tagMistake = async (r: ReviewRow, category: string) => {
    if (!r.question.id || busyKey) return
    setBusyKey(`tag-${r.question.id}`)
    try {
      // POST /api/mistakes upserts the notebook entry with this category
      // (mock wrongs are auto-added on submit; tagging just re-categorises)
      await api('/api/mistakes', { questionId: r.question.id, category })
      setTagState((s) => ({ ...s, [r.question.id!]: category }))
    } catch (e) {
      toast({ title: 'Could not save error tag', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusyKey(null)
    }
  }

  if (activeReattempt) {
    return (
      <ExamRunner
        data={activeReattempt}
        onFinish={async (attemptId?: string) => {
          setActiveReattempt(null)
          if (!attemptId) return
          try {
            const r = await api<ResultView>(`/api/exam/result?attemptId=${attemptId}`)
            setOverrideData(r)
            setFilter('all')
            setOpenSolutions({})
            window.scrollTo({ top: 0 })
          } catch (e) {
            toast({ title: 'Could not load reattempt result', description: (e as Error).message, variant: 'destructive' })
          }
        }}
      />
    )
  }

  return (
    <div className="mx-auto max-w-4xl">
      <Button variant="ghost" size="sm" onClick={onBack} className="mb-4">
        <ChevronLeft className="mr-2 h-4 w-4" /> Back to mock tests
      </Button>

      <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
        <Card className="nexus-glow">
          <CardHeader className="text-center">
            <Trophy className="mx-auto h-10 w-10 text-primary" />
            <CardTitle className="text-2xl">{a.examTitle}</CardTitle>
            <p className="text-sm text-muted-foreground">{a.patternName}{a.status === 'expired' && ' · auto-submitted at time limit'}</p>
          </CardHeader>
          <CardContent>
            <div className="text-center">
              <div className="font-mono text-5xl font-bold text-primary">
                {a.totalMarks ?? 0}<span className="text-xl text-muted-foreground"> / {a.maxMarks ?? 0}</span>
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                {correct} correct{partial > 0 && ` · ${partial} partial`} · {wrong} incorrect · {skipped} unattempted · accuracy {accuracy}%
              </p>
              <p className="mt-1 flex items-center justify-center gap-1.5 text-sm text-muted-foreground">
                <Clock className="h-4 w-4" /> Time spent: {formatDuration(a.timeSpentSeconds ?? 0)}
              </p>
            </div>
            <div className="mt-6 grid gap-3 sm:grid-cols-3">
              {data.sections.map((s) => (
                <div key={s.key} className="rounded-xl border border-border bg-muted/40 p-4 text-center">
                  <div className="text-sm font-semibold capitalize" style={{ color: SUBJECT_COLORS[s.key] }}>{s.key}</div>
                  <div className="mt-1 font-mono text-xl font-bold">{s.marks} / {s.max}</div>
                  <div className="mt-0.5 text-[11px] text-muted-foreground">
                    {s.correct} ✓{(s.partial ?? 0) > 0 && ` · ${s.partial} partial`} · {s.wrong} ✗ · {s.unattempted} —
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </motion.div>

      {/* ---------- reattempt + response sheet ---------- */}
      <div className="mt-6 rounded-xl border border-border p-4">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={wrong === 0 || !!busyKey} onClick={() => reattempt('wrong')}>
            <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
            {busyKey === 'reattempt-wrong' ? 'Creating…' : `Reattempt incorrect (${wrong})`}
          </Button>
          <Button size="sm" variant="outline" disabled={skipped === 0 || !!busyKey} onClick={() => reattempt('skipped')}>
            <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
            {busyKey === 'reattempt-skipped' ? 'Creating…' : `Reattempt skipped (${skipped})`}
          </Button>
          <Button size="sm" variant="outline" disabled={marked === 0 || !!busyKey} onClick={() => reattempt('marked')}>
            <Bookmark className="mr-1.5 h-3.5 w-3.5" />
            {busyKey === 'reattempt-marked' ? 'Creating…' : `Reattempt marked (${marked})`}
          </Button>
          <span className="flex-1" />
          <Button
            size="sm" variant="outline"
            onClick={() => downloadBlob(buildResponseSheetHtml(data), `response-sheet-${a.id}.html`, 'text/html')}
          >
            <Download className="mr-1.5 h-3.5 w-3.5" /> Response sheet (HTML)
          </Button>
          <Button
            size="sm" variant="outline"
            onClick={() => downloadBlob(buildResponseSheetCsv(data), `response-sheet-${a.id}.csv`, 'text/csv')}
          >
            <Download className="mr-1.5 h-3.5 w-3.5" /> CSV
          </Button>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          Reattempt builds a custom test sized like this mock&apos;s incorrect / skipped / marked set.
          Exact question lists aren&apos;t supported by the test builder yet, so questions are drawn from
          your whole incorrect / bookmarked pool — skipped and marked questions are bookmarked first so
          they&apos;re in that pool. Wrong answers from this mock were added to your Mistake Notebook
          and revision queue on submit.
        </p>
      </div>

      <div className="mt-8">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <BarChart3 className="h-5 w-5 text-primary" /> Analytics
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Time, chapter and question-selection insights from this attempt, plus your mock-to-mock trend.
        </p>
        <div className="mt-3">
          <AnalyticsSection attemptId={a.id} />
        </div>
      </div>

      <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Question-wise review</h2>
        <div className="flex flex-wrap gap-1.5">
          {([
            ['all', `All ${totalQ}`],
            ['wrong', `Incorrect ${wrong}`],
            ...(partial > 0 ? [['partial', `Partial ${partial}`] as const] : []),
            ['unattempted', `Skipped ${skipped}`],
            ...(marked > 0 ? [['marked', `Marked ${marked}`] as const] : []),
            ['correct', `Correct ${correct}`],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={cn('rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors',
                filter === key
                  ? 'border-primary bg-primary/15 text-primary'
                  : 'border-border text-muted-foreground hover:border-primary/40')}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-3 space-y-3">
        {filteredReview.length === 0 && (
          <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
            Nothing in this category — nice work.
          </p>
        )}
        {filteredReview.map((r) => {
          const open = !!openSolutions[r.examQuestionId]
          const outcome = outcomeOf(r)
          const bookmarked = isBookmarked(r)
          const tag = r.question.id ? (tagState[r.question.id] ?? r.mistakeCategory ?? null) : null
          return (
            <Card key={r.examQuestionId}>
              <CardContent className="p-5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span>Q{r.order + 1} · {r.question.publicId} · {r.question.chapterName}
                      {r.question.subtopic && ` · ${r.question.subtopic}`} · {r.question.difficulty}</span>
                    {outcome === 'partial' && (
                      <Badge variant="outline" className="border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300">partial credit</Badge>
                    )}
                    {r.yourAnswer.markedForReview && (
                      <Badge variant="outline" className="border-primary/30 bg-primary/10 text-primary">marked</Badge>
                    )}
                    {outcome === 'skipped' && r.yourAnswer.visited === false && (
                      <Badge variant="outline" className="text-muted-foreground">never visited</Badge>
                    )}
                  </span>
                  <span className="flex items-center gap-2">
                    {r.question.id && (
                      <button
                        type="button"
                        aria-label={bookmarked ? 'Remove bookmark' : 'Bookmark question'}
                        title={bookmarked ? 'Remove bookmark' : 'Bookmark question'}
                        disabled={!!busyKey}
                        onClick={() => toggleBookmark(r)}
                        className={cn('rounded-md border p-1.5 transition-colors disabled:opacity-50',
                          bookmarked
                            ? 'border-primary bg-primary/15 text-primary'
                            : 'border-border text-muted-foreground hover:border-primary/40')}
                      >
                        <Bookmark className="h-3.5 w-3.5" fill={bookmarked ? 'currentColor' : 'none'} />
                      </button>
                    )}
                    <span className={cn('font-bold',
                      r.yourAnswer.marksAwarded > 0 ? 'text-emerald-700 dark:text-emerald-300' : r.yourAnswer.marksAwarded < 0 ? 'text-rose-700 dark:text-rose-300' : 'text-muted-foreground')}>
                      {r.yourAnswer.marksAwarded > 0 ? '+' : ''}{r.yourAnswer.marksAwarded} marks
                    </span>
                  </span>
                </div>
                <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
                  <span>Your time: {formatDuration(r.yourAnswer.timeSpentSeconds)}</span>
                  {r.peer?.sufficient ? (
                    <span className="inline-flex items-center gap-1">
                      <Users className="h-3 w-3" />
                      Peers on this exam: {r.peer.percentCorrect}% correct
                      {(r.peer.percentPartial ?? 0) > 0 && ` · ${r.peer.percentPartial}% partial`}
                      {r.peer.avgTimeSeconds !== null && ` · avg ${formatDuration(r.peer.avgTimeSeconds)}`}
                      {` (${r.peer.attempts} answers)`}
                    </span>
                  ) : r.peer ? (
                    <span>Peer data: not enough answers yet ({r.peer.attempts} so far)</span>
                  ) : null}
                </p>
                <div className="mt-2 min-w-0 break-words text-sm leading-relaxed"><MathText text={r.question.text} /></div>
                {r.question.type !== 'numerical' && (
                  <div className="mt-3 space-y-1.5">
                    {r.question.options.map((opt) => {
                      const chosen = r.yourAnswer.selectedOptions.includes(opt.idx)
                      return (
                        <div key={opt.idx} className={cn('flex items-start gap-2.5 rounded-lg border px-3 py-2 text-sm',
                          opt.isCorrect && 'border-emerald-500/60 bg-emerald-500/[0.08]',
                          chosen && !opt.isCorrect && 'border-rose-500/60 bg-rose-500/[0.08]',
                          !chosen && !opt.isCorrect && 'border-border/50 opacity-60')}>
                          <span className="font-semibold text-muted-foreground">{OPTION_LABELS[opt.idx]}.</span>
                          <span className="min-w-0 flex-1"><MathText option text={opt.text} /></span>
                          {opt.isCorrect && <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">correct</span>}
                          {chosen && !opt.isCorrect && <span className="text-[11px] font-semibold text-rose-700 dark:text-rose-300">your answer</span>}
                        </div>
                      )
                    })}
                  </div>
                )}
                {r.question.type === 'numerical' && (
                  <p className="mt-3 text-sm">
                    <span className="text-muted-foreground">Your answer: </span>
                    <span className={cn('font-mono font-semibold', r.yourAnswer.isCorrect ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300')}>
                      {r.yourAnswer.numericalValue ?? '—'}
                    </span>
                    <span className="text-muted-foreground"> · Correct: </span>
                    <span className="font-mono font-semibold text-primary">{r.question.numericalAnswer}</span>
                  </p>
                )}
                {outcome === 'wrong' && r.question.id && (
                  <div className="mt-3 rounded-lg border border-border/60 bg-muted/30 p-3">
                    <p className="text-xs font-medium text-muted-foreground">
                      Why did this go wrong?{tag ? ' Tagged in your Mistake Notebook:' : ' Tag it for your Mistake Notebook:'}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {MISTAKE_CATEGORIES.map((c) => (
                        <button
                          key={c.key}
                          type="button"
                          disabled={!!busyKey}
                          onClick={() => tagMistake(r, c.key)}
                          className={cn('rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-50',
                            tag === c.key
                              ? 'border-rose-500/50 bg-rose-500/15 text-rose-700 dark:text-rose-300'
                              : 'border-border text-muted-foreground hover:border-rose-500/40')}
                        >
                          {busyKey === `tag-${r.question.id}` ? 'Saving…' : c.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {r.solution && (
                  <Button variant="ghost" size="sm" className="mt-2 text-primary" onClick={() => setOpenSolutions((s) => ({ ...s, [r.examQuestionId]: !s[r.examQuestionId] }))}>
                    {open ? 'Hide solution' : 'Show detailed solution'}
                  </Button>
                )}
                {open && r.solution && <SolutionView solution={r.solution} />}
              </CardContent>
            </Card>
          )
        })}
      </div>
    </div>
  )
}

/** Small chip: how a question ended up (correct / incorrect / skipped). */
function QuestionStateBadge({ isCorrect, attempted, outcome }: { isCorrect: boolean | null; attempted: boolean; outcome?: string }) {
  if (!attempted) return <Badge variant="outline" className="text-muted-foreground">skipped</Badge>
  if (isCorrect) return <Badge variant="outline" className="border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">correct</Badge>
  if (outcome === 'partial') return <Badge variant="outline" className="border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300">partial</Badge>
  return <Badge variant="outline" className="border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300">incorrect</Badge>
}

/** Delta pill for the Compare tab — emerald when the change is an improvement. */
function DeltaChip({ delta, good }: { delta: number; good: 'higher' | 'lower' }) {
  if (Math.abs(delta) < 0.005) return <span className="text-[11px] text-muted-foreground">no change</span>
  const up = delta > 0
  const improved = good === 'higher' ? up : !up
  const Icon = up ? TrendingUp : TrendingDown
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold',
      improved ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300')}>
      <Icon className="h-3 w-3" />
      {delta > 0 ? '+' : ''}{delta}
    </span>
  )
}

/** One "previous → latest" stat row in the Compare tab. */
function ComparisonRow({ label, latest, previous, good, suffix = '' }: {
  label: string; latest: number | null; previous: number | null; good: 'higher' | 'lower'; suffix?: string
}) {
  const delta = latest !== null && previous !== null ? Math.round((latest - previous) * 100) / 100 : null
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm">
      <span className="capitalize text-muted-foreground">{label}</span>
      <span className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-xs text-muted-foreground">
          {previous === null ? '—' : `${previous}${suffix}`}
          <ChevronRight className="mx-0.5 inline h-3 w-3" />
          <span className="text-foreground">{latest === null ? '—' : `${latest}${suffix}`}</span>
        </span>
        {delta !== null && <DeltaChip delta={delta} good={good} />}
      </span>
    </div>
  )
}

/** Advanced analytics area (Part E) — tabs of insights below the score summary. */
function AnalyticsSection({ attemptId }: { attemptId: string }) {
  const [report, setReport] = useState<AnalyticsReport | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [tab, setTab] = useState('time')
  const [history, setHistory] = useState<HistoryTrends | null>(null)
  const [historyError, setHistoryError] = useState<string | null>(null)
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyNonce, setHistoryNonce] = useState(0)

  // per-mock analytics load with the section
  useEffect(() => {
    let alive = true
    const run = () => {
      setLoading(true)
      setError(null)
      api<AnalyticsReport>(`/api/exam/analytics?attemptId=${encodeURIComponent(attemptId)}`)
        .then((r) => { if (alive) setReport(r) })
        .catch((e) => { if (alive) setError((e as Error).message) })
        .finally(() => { if (alive) setLoading(false) })
    }
    // defer to microtask: avoids synchronous setState inside the effect body
    Promise.resolve().then(run)
    return () => { alive = false }
  }, [attemptId, reloadNonce])

  // cross-mock history loads the first time the Compare tab is opened
  // (historyOpen is set from the Tabs onValueChange handler)
  useEffect(() => {
    if (!historyOpen) return
    let alive = true
    const run = () => {
      setHistoryLoading(true)
      setHistoryError(null)
      api<HistoryTrends>('/api/exam/analytics')
        .then((h) => { if (alive) setHistory(h) })
        .catch((e) => { if (alive) setHistoryError((e as Error).message) })
        .finally(() => { if (alive) setHistoryLoading(false) })
    }
    // defer to microtask: avoids synchronous setState inside the effect body
    Promise.resolve().then(run)
    return () => { alive = false }
  }, [historyOpen, historyNonce])

  if (loading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-10 w-full max-w-md" />
        <Skeleton className="h-56 w-full" />
      </div>
    )
  }

  if (error || !report) {
    return (
      <div className="rounded-xl border border-dashed border-border p-5">
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
          {error ?? 'Analytics are unavailable for this attempt.'}
        </p>
        <Button variant="outline" size="sm" className="mt-3" onClick={() => setReloadNonce((n) => n + 1)}>
          <RefreshCw className="mr-2 h-3.5 w-3.5" /> Retry
        </Button>
      </div>
    )
  }

  const strongKeys = new Set(report.chapters.strongest.map((c) => c.key))
  const weakKeys = new Set(report.chapters.weakest.map((c) => c.key))
  const maxSubjectTime = Math.max(1, ...report.score.subjects.map((s) => s.time))
  const timeline = history?.timeline ?? []
  const latest = timeline.length >= 2 ? timeline[timeline.length - 1] : null
  const previous = timeline.length >= 2 ? timeline[timeline.length - 2] : null

  return (
    <Tabs
      value={tab}
      onValueChange={(v) => {
        setTab(v)
        if (v === 'compare') setHistoryOpen(true)
      }}
    >
      {/* ---------- site-cohort comparison (same exam) ---------- */}
      <div className="mb-3 rounded-xl border border-border p-4">
        <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          <Users className="h-3.5 w-3.5" /> Site cohort — this exam
        </p>
        {report.cohort.sufficient ? (
          <>
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="text-center">
                <div className="text-xl font-bold">{report.cohort.percentile}</div>
                <div className="text-xs text-muted-foreground">Percentile (% of attempts below you)</div>
              </div>
              <div className="text-center">
                <div className="text-xl font-bold">{report.cohort.yourScore}</div>
                <div className="text-xs text-muted-foreground">Your score</div>
              </div>
              <div className="text-center">
                <div className="text-xl font-bold">{report.cohort.averageScore}</div>
                <div className="text-xs text-muted-foreground">Cohort average</div>
              </div>
              <div className="text-center">
                <div className="text-xl font-bold">{report.cohort.topScore}</div>
                <div className="text-xs text-muted-foreground">Top score</div>
              </div>
            </div>
            <p className="mt-2 text-[11px] text-muted-foreground">
              {report.cohort.label} · {report.cohort.attempts} attempts · max {report.cohort.maxMarks}.
              This is not an official JEE percentile.
            </p>
          </>
        ) : (
          <p className="mt-2 text-sm text-muted-foreground">
            Not enough data yet — {report.cohort.attempts} submitted attempt{report.cohort.attempts === 1 ? '' : 's'} of
            this exam on JEE Nexus so far; cohort percentile, average and top score unlock at {report.cohort.minAttempts}.
          </p>
        )}
      </div>

      <TabsList className="w-full justify-start overflow-x-auto">
        <TabsTrigger value="time"><Timer className="h-3.5 w-3.5" /> Time</TabsTrigger>
        <TabsTrigger value="chapters"><BookOpen className="h-3.5 w-3.5" /> Chapters</TabsTrigger>
        <TabsTrigger value="breakdown"><Layers className="h-3.5 w-3.5" /> Breakdown</TabsTrigger>
        <TabsTrigger value="selection"><Crosshair className="h-3.5 w-3.5" /> Selection</TabsTrigger>
        <TabsTrigger value="compare"><TrendingUp className="h-3.5 w-3.5" /> Compare</TabsTrigger>
      </TabsList>

      {/* ---------- Time ---------- */}
      <TabsContent value="time" className="mt-3 space-y-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-border p-4 text-center">
            <Clock className="mx-auto mb-1.5 h-4 w-4 text-primary" />
            <div className="text-xl font-bold">{formatDuration(report.time.total)}</div>
            <div className="text-xs text-muted-foreground">Time on questions</div>
          </div>
          <div className="rounded-xl border border-border p-4 text-center">
            <Timer className="mx-auto mb-1.5 h-4 w-4 text-primary" />
            <div className="text-xl font-bold">{report.time.averagePerQuestion}s</div>
            <div className="text-xs text-muted-foreground">Average per question</div>
          </div>
          <div className="rounded-xl border border-border p-4 text-center">
            <Target className="mx-auto mb-1.5 h-4 w-4 text-primary" />
            <div className="text-xl font-bold">{report.score.accuracy}%</div>
            <div className="text-xs text-muted-foreground">Accuracy on attempted</div>
          </div>
        </div>

        {report.score.subjects.length > 0 && (
          <div className="rounded-xl border border-border p-4">
            <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Time by subject</p>
            <div className="space-y-3">
              {report.score.subjects.map((s) => (
                <div key={s.key}>
                  <div className="mb-1 flex items-center justify-between gap-2 text-sm">
                    <span className="font-semibold capitalize" style={{ color: SUBJECT_COLORS[s.key] }}>{s.key}</span>
                    <span className="text-xs text-muted-foreground">
                      {formatDuration(s.time)}
                      {report.time.total > 0 && ` · ${Math.round((s.time / report.time.total) * 100)}%`}
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${Math.max(2, Math.round((s.time / maxSubjectTime) * 100))}%`, background: SUBJECT_COLORS[s.key] }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="rounded-xl border border-border p-4">
          <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">5 slowest questions</p>
          {report.time.slowest.length === 0 ? (
            <p className="text-sm text-muted-foreground">No timing data recorded for this test.</p>
          ) : (
            <div className="space-y-2">
              {report.time.slowest.map((q) => (
                <div key={q.questionId} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="min-w-0 truncate">
                    <span className="font-semibold">Q{q.order + 1}</span>
                    <span className="text-muted-foreground"> · {q.chapterName}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    <span className="font-mono text-xs text-muted-foreground">{formatDuration(q.seconds)}</span>
                    <QuestionStateBadge isCorrect={q.isCorrect} attempted={q.attempted} outcome={q.outcome} />
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </TabsContent>

      {/* ---------- Chapters ---------- */}
      <TabsContent value="chapters" className="mt-3 space-y-4">
        {report.chapters.needsRevision.length > 0 && (
          <div className="rounded-xl border border-rose-500/25 bg-rose-500/[0.06] p-4">
            <p className="flex items-center gap-2 text-sm font-semibold text-rose-700 dark:text-rose-300">
              <Target className="h-4 w-4" /> Needs revision
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {report.chapters.needsRevision.map((c) => (
                <Badge key={c.key} variant="outline" className="border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300">
                  {c.name}{c.accuracy !== null && ` · ${c.accuracy}%`}
                </Badge>
              ))}
            </div>
          </div>
        )}

        {report.chapters.all.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
            No chapter data for this test.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border">
            <p className="border-b border-border px-3 py-2 text-[11px] text-muted-foreground">
              Every chapter in this exam is listed — including chapters you never visited (Unvisited &gt; 0).
              Partial = partial credit, counted separately from correct/incorrect.
            </p>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Chapter</TableHead>
                  <TableHead>Subject</TableHead>
                  <TableHead className="text-center">Attempted</TableHead>
                  <TableHead className="text-center">Correct</TableHead>
                  <TableHead className="text-center">Partial</TableHead>
                  <TableHead className="text-center">Unvisited</TableHead>
                  <TableHead>Accuracy</TableHead>
                  <TableHead className="text-right">Marks</TableHead>
                  <TableHead className="text-right">Negative</TableHead>
                  <TableHead className="text-right">Time</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {report.chapters.all.map((c) => {
                  const isStrong = strongKeys.has(c.key)
                  const isWeak = weakKeys.has(c.key)
                  return (
                    <TableRow key={c.key} className={cn(isStrong && 'bg-emerald-500/[0.06]', isWeak && 'bg-rose-500/[0.06]')}>
                      <TableCell className="max-w-[180px] truncate font-medium">
                        {c.name}
                        {isStrong && <span className="ml-2 whitespace-nowrap text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-300">strongest</span>}
                        {isWeak && <span className="ml-2 whitespace-nowrap text-[10px] font-bold uppercase text-rose-700 dark:text-rose-300">weakest</span>}
                      </TableCell>
                      <TableCell className="capitalize" style={{ color: SUBJECT_COLORS[c.subject] }}>{c.subject}</TableCell>
                      <TableCell className="text-center">{c.total - c.unattempted}<span className="text-muted-foreground"> / {c.total}</span></TableCell>
                      <TableCell className="text-center">{c.correct}</TableCell>
                      <TableCell className="text-center">{c.partial}</TableCell>
                      <TableCell className={cn('text-center', c.unvisited > 0 && 'font-semibold text-amber-700 dark:text-amber-300')}>{c.unvisited}</TableCell>
                      <TableCell>
                        {c.accuracy === null ? (
                          <span className="text-xs text-muted-foreground">—</span>
                        ) : (
                          <div className="flex items-center gap-2">
                            <div className="h-1.5 w-12 shrink-0 overflow-hidden rounded-full bg-muted">
                              <div
                                className={cn('h-full rounded-full',
                                  c.accuracy >= 60 ? 'bg-emerald-500 dark:bg-emerald-400' : c.accuracy >= 40 ? 'bg-amber-500 dark:bg-amber-400' : 'bg-rose-500 dark:bg-rose-400')}
                                style={{ width: `${c.accuracy}%` }}
                              />
                            </div>
                            <span className="text-xs text-muted-foreground">{c.accuracy}%</span>
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="text-right font-semibold">{c.marks}</TableCell>
                      <TableCell className={cn('text-right', c.negative < 0 && 'text-rose-700 dark:text-rose-300')}>{c.negative}</TableCell>
                      <TableCell className="text-right text-xs text-muted-foreground">{formatDuration(c.time)}</TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </TabsContent>

      {/* ---------- Difficulty + topic/subtopic breakdown ---------- */}
      <TabsContent value="breakdown" className="mt-3 space-y-4">
        <div className="overflow-x-auto rounded-xl border border-border">
          <p className="border-b border-border px-3 py-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            By difficulty
          </p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Difficulty</TableHead>
                <TableHead className="text-center">Attempted</TableHead>
                <TableHead className="text-center">Correct</TableHead>
                <TableHead className="text-center">Partial</TableHead>
                <TableHead className="text-center">Incorrect</TableHead>
                <TableHead className="text-center">Unvisited</TableHead>
                <TableHead>Accuracy</TableHead>
                <TableHead className="text-right">Marks</TableHead>
                <TableHead className="text-right">Time</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {report.breakdowns.difficulties.map((d) => (
                <TableRow key={d.key}>
                  <TableCell className="font-medium capitalize">{d.key}</TableCell>
                  <TableCell className="text-center">{d.total - d.unattempted}<span className="text-muted-foreground"> / {d.total}</span></TableCell>
                  <TableCell className="text-center">{d.correct}</TableCell>
                  <TableCell className="text-center">{d.partial}</TableCell>
                  <TableCell className="text-center">{d.incorrect}</TableCell>
                  <TableCell className="text-center">{d.unvisited}</TableCell>
                  <TableCell>{d.accuracy === null ? '—' : `${d.accuracy}%`}</TableCell>
                  <TableCell className="text-right font-semibold">{d.marks}</TableCell>
                  <TableCell className="text-right text-xs text-muted-foreground">{formatDuration(d.time)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>

        <div className="overflow-x-auto rounded-xl border border-border">
          <p className="border-b border-border px-3 py-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            By topic / subtopic — weakest first{report.breakdowns.topics.length > 15 && ` (showing 15 of ${report.breakdowns.topics.length})`}
          </p>
          {report.breakdowns.topics.length === 0 ? (
            <p className="p-6 text-center text-sm text-muted-foreground">No topic data for this test.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Topic</TableHead>
                  <TableHead>Chapter</TableHead>
                  <TableHead>Subject</TableHead>
                  <TableHead className="text-center">Attempted</TableHead>
                  <TableHead className="text-center">Correct</TableHead>
                  <TableHead className="text-center">Partial</TableHead>
                  <TableHead className="text-center">Incorrect</TableHead>
                  <TableHead className="text-center">Unvisited</TableHead>
                  <TableHead>Accuracy</TableHead>
                  <TableHead className="text-right">Marks</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {report.breakdowns.topics.slice(0, 15).map((t) => (
                  <TableRow key={t.key}>
                    <TableCell className="max-w-[180px] truncate font-medium">{t.name}</TableCell>
                    <TableCell className="max-w-[160px] truncate text-muted-foreground">{t.chapterName}</TableCell>
                    <TableCell className="capitalize" style={{ color: SUBJECT_COLORS[t.subject] }}>{t.subject}</TableCell>
                    <TableCell className="text-center">{t.total - t.unattempted}<span className="text-muted-foreground"> / {t.total}</span></TableCell>
                    <TableCell className="text-center">{t.correct}</TableCell>
                    <TableCell className="text-center">{t.partial}</TableCell>
                    <TableCell className="text-center">{t.incorrect}</TableCell>
                    <TableCell className="text-center">{t.unvisited}</TableCell>
                    <TableCell>
                      {t.accuracy === null ? (
                        <span className="text-xs text-muted-foreground">—</span>
                      ) : (
                        <span className={cn('font-semibold',
                          t.accuracy >= 60 ? 'text-emerald-700 dark:text-emerald-300' : t.accuracy >= 40 ? 'text-amber-700 dark:text-amber-300' : 'text-rose-700 dark:text-rose-300')}>
                          {t.accuracy}%
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="text-right font-semibold">{t.marks}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
      </TabsContent>

      {/* ---------- Selection insights ---------- */}
      <TabsContent value="selection" className="mt-3 space-y-3">
        {report.selection.observations.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
            No inefficient question selection detected in this test.
          </p>
        ) : (
          report.selection.observations.map((o) => (
            <Card key={o.questionId}>
              <CardContent className="p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span className="min-w-0 truncate">Q{o.order + 1} · {o.publicId} · {o.chapterName}</span>
                  <span className="flex shrink-0 items-center gap-2">
                    <span className="font-mono">{formatDuration(o.timeSpentSeconds)}</span>
                    {o.problem === 'slow_but_right' ? (
                      <Badge variant="outline" className="border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300">slow but right</Badge>
                    ) : o.problem === 'slow_and_wrong' ? (
                      <Badge variant="outline" className="border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300">slow and wrong</Badge>
                    ) : (
                      <Badge variant="outline" className="border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300">rushed and wrong</Badge>
                    )}
                  </span>
                </div>
                <p className="mt-2 text-sm leading-relaxed">&ldquo;{o.message}&rdquo;</p>
              </CardContent>
            </Card>
          ))
        )}
      </TabsContent>

      {/* ---------- Compare (mock-to-mock trend) ---------- */}
      <TabsContent value="compare" className="mt-3 space-y-4">
        {historyLoading && (
          <div className="space-y-3">
            <Skeleton className="h-52 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        )}

        {!historyLoading && historyError && (
          <div className="rounded-xl border border-dashed border-border p-5">
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" /> {historyError}
            </p>
            <Button variant="outline" size="sm" className="mt-3" onClick={() => setHistoryNonce((n) => n + 1)}>
              <RefreshCw className="mr-2 h-3.5 w-3.5" /> Retry
            </Button>
          </div>
        )}

        {!historyLoading && !historyError && timeline.length < 2 && (
          <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
            Take more mocks to unlock comparisons.
          </p>
        )}

        {!historyLoading && !historyError && latest && previous && (
          <>
            <div className="rounded-xl border border-border p-4">
              <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Accuracy across mocks</p>
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={timeline} margin={{ top: 8, right: 8, bottom: 0, left: -22 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                    <XAxis
                      dataKey="index"
                      tickFormatter={(v) => `#${v}`}
                      tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <YAxis
                      domain={[0, 100]}
                      tickFormatter={(v) => `${v}%`}
                      tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <Tooltip
                      formatter={(value) => [`${value}%`, 'Accuracy']}
                      contentStyle={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 8, fontSize: 12 }}
                    />
                    <Line
                      type="monotone"
                      dataKey="accuracy"
                      name="Accuracy"
                      stroke="var(--primary)"
                      strokeWidth={2.5}
                      dot={{ r: 3, fill: 'var(--primary)' }}
                      connectNulls
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-xl border border-border p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {latest.attemptId === attemptId ? 'This mock vs previous mock' : 'Latest two attempts'}
              </p>
              <p className="mt-1 truncate text-xs text-muted-foreground">{previous.title} → {latest.title}</p>
              <div className="mt-3 space-y-2.5">
                <ComparisonRow label="Marks" latest={latest.totalMarks} previous={previous.totalMarks} good="higher" />
                <ComparisonRow label="Accuracy" latest={latest.accuracy} previous={previous.accuracy} good="higher" suffix="%" />
                <ComparisonRow label="Incorrect" latest={latest.incorrect} previous={previous.incorrect} good="lower" />
                <ComparisonRow label="Partial credit" latest={latest.partial} previous={previous.partial} good="higher" />
                <ComparisonRow label="Negative marks" latest={latest.negative} previous={previous.negative} good="lower" />
                {['physics', 'chemistry', 'mathematics'].map((sk) => {
                  const l = latest.subjects.find((s) => s.key === sk)
                  const p = previous.subjects.find((s) => s.key === sk)
                  if (!l || !p) return null
                  return <ComparisonRow key={sk} label={`${sk} marks`} latest={l.marks} previous={p.marks} good="higher" />
                })}
              </div>
            </div>
          </>
        )}
      </TabsContent>
    </Tabs>
  )
}
