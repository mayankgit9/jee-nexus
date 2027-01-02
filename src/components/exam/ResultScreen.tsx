'use client'

// JEE NEXUS — exam result screen with question-wise review + analytics (Part E)
import { useEffect, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import {
  Trophy, Clock, ChevronLeft, BarChart3, Timer, BookOpen, Crosshair, TrendingUp, TrendingDown,
  AlertTriangle, RefreshCw, Gauge, Target, ChevronRight, Bookmark, Download, RotateCcw, Users, Layers,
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
import { DifficultyTag } from '@/components/DifficultyTag'
import { TopicRevisionCard } from '@/components/TopicRevision'
import type { QuestionSolution } from '@/lib/types'
import { SUBJECT_COLORS, api, formatDuration, navigate } from '@/lib/client'
import { useLanguage } from '@/lib/i18n'
import { buildMockLoop, planWeakFocus, WEAK_FOCUS_DEFAULT, WEAK_FOCUS_MAX, WEAK_FOCUS_MIN, type WeakFocusPlan } from '@/lib/mockAnalysisLoop'
import { dispatchStatsEvent } from '@/components/nexus/Progress'
import { ExamRunner, type StartResponse } from '@/components/exam/ExamRunner'
import { toast } from '@/hooks/use-toast'
import { cn, displayTopicLabel } from '@/lib/utils'
import { estimateForCustom, estimateForPaper, identifyPaper, type DifficultyMix } from '@/lib/percentile'

const OPTION_LABELS = ['A', 'B', 'C', 'D', 'E', 'F']

export interface ResultView {
  attempt: {
    id: string; examTitle: string; patternName: string; status: string; examKind?: string; durationMinutes?: number | null
    totalMarks: number | null; maxMarks: number | null; timeSpentSeconds: number | null
  }
  sections: { key: string; marks: number; max: number; correct: number; partial?: number; wrong: number; unattempted: number }[]
  review: {
    examQuestionId: string; order: number; section: string
    question: {
      id?: string; publicId: string; type: string; text: string
      options: { idx: number; text: string; isCorrect: boolean }[]
      images: { url: string; altText: string }[]
      chapterName: string; chapterKey?: string | null; subtopic?: string | null; difficulty: string; sourceYear: number | null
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
      <h3>Q${r.order + 1} · ${escapeHtml(r.question.publicId)} · ${escapeHtml(r.section)} · ${escapeHtml(r.question.chapterName)}${r.question.subtopic ? ` · ${escapeHtml(displayTopicLabel(r.question.subtopic))}` : ''} · ${escapeHtml(r.question.difficulty)}</h3>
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


// ---------- Marks-style improvement loop ----------
// 1) where marks went  2) classify errors  3) revisit weak chapters  4) re-test
function ImprovementLoopPanel({ data, tagState, busyKey, onTagCta, onRetest, onWeakFocus }: {
  data: ResultView
  tagState: Record<string, string>
  busyKey: string | null
  onTagCta: () => void
  onRetest: () => void
  onWeakFocus: (plan: WeakFocusPlan) => void
}) {
  const [focusCount, setFocusCount] = useState<number>(WEAK_FOCUS_DEFAULT)
  const [focusCustom, setFocusCustom] = useState('')
  const { t } = useLanguage()
  const loop = buildMockLoop(data.review.map((r) => ({
    section: r.section,
    chapterName: r.question.chapterName,
    chapterKey: r.question.chapterKey ?? null,
    difficulty: r.question.difficulty,
    outcome: outcomeOf(r),
    marksAwarded: r.yourAnswer.marksAwarded,
    timeSpentSeconds: r.yourAnswer.timeSpentSeconds,
    visited: r.yourAnswer.visited,
    markedForReview: r.yourAnswer.markedForReview,
    mistakeCategory: r.question.id ? (tagState[r.question.id] ?? r.mistakeCategory ?? null) : r.mistakeCategory ?? null,
  })))
  const leverKey = {
    tag_errors: 'loop.leverTag', easy_skipped: 'loop.leverEasy', negative: 'loop.leverNegative',
    slow_wrong: 'loop.leverSlow', weak_chapter: 'loop.leverChapter', clean: 'loop.leverClean',
  }[loop.topLever] as Parameters<typeof t>[0]
  const card = 'rounded-2xl border border-border/70 bg-background/40 px-4 py-3 backdrop-blur'
  return (
    <section aria-label={t('loop.title')} className="mt-6 overflow-hidden rounded-[1.75rem] border border-emerald-400/25 bg-card/70 bg-gradient-to-br from-emerald-500/[0.08] via-card/60 to-indigo-500/[0.07] p-5 shadow-[0_24px_60px_-32px_rgba(15,23,42,0.6)] backdrop-blur-xl sm:p-7">
      <h2 className="flex items-center gap-2.5 font-display text-xl font-bold tracking-tight">
        <Crosshair className="h-9 w-9 shrink-0 rounded-2xl bg-gradient-to-br from-emerald-700 to-teal-700 p-2 text-white shadow-lg shadow-emerald-500/25" />
        {t('loop.title')}
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">{t('loop.sub')}</p>
      <p className="mt-1 text-xs font-semibold text-muted-foreground">
        {t('loop.attemptAccuracy', { attemptRate: loop.attemptRate, accuracy: loop.accuracy })}
      </p>
      <p className="mt-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/[0.08] px-4 py-3 text-sm font-semibold">
        {t(leverKey)}
      </p>

      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <div className={card}>
          <p className="text-xs font-medium text-muted-foreground">{t('loop.negative')}</p>
          <p className="mt-1 font-mono text-3xl font-bold tabular-nums text-rose-600 dark:text-rose-300">−{loop.negativeMarks}</p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">{t('loop.negativeNote', { n: loop.scoreIfWrongSkippedGain })}</p>
        </div>
        <div className={card}>
          <p className="text-xs font-medium text-muted-foreground">{t('loop.easySkipped')}</p>
          <p className="mt-1 font-mono text-3xl font-bold tabular-nums text-amber-600 dark:text-amber-300">{loop.easySkipped}</p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">{t('loop.easySkippedNote', { n: loop.easySkippedMarks })}</p>
        </div>
        <div className={card}>
          <p className="text-xs font-medium text-muted-foreground">{t('loop.slowWrong')}</p>
          <p className="mt-1 font-mono text-3xl font-bold tabular-nums">{loop.slowWrong}</p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">{t('loop.slowWrongNote', { n: loop.slowWrong, time: formatDuration(loop.slowWrongSeconds) })}</p>
        </div>
      </div>

      {loop.wrong > 0 && (
        <div className={`mt-3 ${card}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-bold">{t('loop.tagTitle')}</p>
            <span className="font-mono text-xs tabular-nums text-muted-foreground">
              {t('loop.tagProgress', { tagged: loop.taggedWrong, total: loop.wrong })}
            </span>
          </div>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted/70" role="progressbar" aria-valuenow={loop.taggedWrong} aria-valuemin={0} aria-valuemax={loop.wrong} aria-label={t('loop.tagTitle')}>
            <div className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-500 transition-all duration-500" style={{ width: `${loop.wrong > 0 ? (loop.taggedWrong / loop.wrong) * 100 : 100}%` }} />
          </div>
          {loop.categoryCounts.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {loop.categoryCounts.map((c) => (
                <Badge key={c.key} variant="outline" className="rounded-full border-rose-500/30 bg-rose-500/10 font-semibold text-rose-700 dark:text-rose-300">
                  {MISTAKE_CATEGORIES.find((m) => m.key === c.key)?.label ?? c.key} × {c.count}
                </Badge>
              ))}
            </div>
          )}
          {loop.untaggedWrong > 0 ? (
            <Button size="sm" variant="outline" className="mt-3 min-h-11 rounded-full px-4 font-semibold" onClick={onTagCta}>
              {t('loop.tagCta')} ({loop.untaggedWrong})
            </Button>
          ) : (
            <p className="mt-2 text-xs text-muted-foreground">{t('loop.tagDone')}</p>
          )}
        </div>
      )}

      {loop.weakChapters.length > 0 && (
        <div className="mt-4">
          <p className="text-sm font-bold">{t('loop.weakChapters')}</p>
          <div className="mt-2 grid gap-3 sm:grid-cols-3">
            {loop.weakChapters.map((c) => (
              <div key={`${c.section}-${c.chapterKey ?? c.chapterName}`} className={card}>
                <p className="text-sm font-bold leading-snug">{c.chapterName}</p>
                <p className="mt-0.5 text-[11px] capitalize text-muted-foreground" style={{ color: SUBJECT_COLORS[c.section] }}>{c.section}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t('loop.chapterLoss', { wrong: c.wrong, skipped: c.skipped, lost: c.marksLost })}
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {c.chapterKey && (
                    <Button size="sm" className="min-h-10 rounded-full px-3 text-xs font-semibold" onClick={() => navigate(`/practice?chapters=${encodeURIComponent(c.chapterKey!)}`)}>
                      {t('loop.practiceChapter')}
                    </Button>
                  )}
                  <Button size="sm" variant="outline" className="min-h-10 rounded-full px-3 text-xs font-semibold" onClick={() => navigate('/formulas')}>
                    {t('loop.formulas')}
                  </Button>
                  {c.chapterKey && (
                    <Button size="sm" variant="outline" className="min-h-10 rounded-full border-violet-400/50 px-3 text-xs font-semibold text-violet-700 dark:text-violet-300" onClick={() => navigate(`/mindmaps?chapter=${encodeURIComponent(c.chapterKey!)}`)}>
                      Mind map
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Focus on weak areas — adjustable-size set from the weakest chapters */}
      <div className={`mt-4 ${card}`}>
        <p className="flex items-center gap-2 text-sm font-bold">
          <Target className="h-4 w-4 text-emerald-600 dark:text-emerald-300" />
          {t('loop.focusTitle')}
        </p>
        {(() => {
          const plan = planWeakFocus(loop.focusChapters, focusCount)
          if (!plan) return <p className="mt-1 text-xs text-muted-foreground">{t('loop.focusNone')}</p>
          const split = Object.entries(plan.subjectCounts)
            .map(([sk, n]) => `${sk.charAt(0).toUpperCase()}${sk.slice(1)} ${n}`)
            .join(' · ')
          const mins = Math.min(240, Math.max(10, Math.ceil(plan.total * 2.4)))
          return (
            <>
              <p className="mt-1 text-xs text-muted-foreground">{t('loop.focusSub')}</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {plan.chapters.map((c) => (
                  <Badge key={`${c.section}-${c.chapterKey}`} variant="outline" className="rounded-full font-semibold" style={{ color: SUBJECT_COLORS[c.section] }}>
                    {c.chapterName} · −{c.marksLost}
                  </Badge>
                ))}
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label={t('loop.focusTitle')}>
                {[20, 30, 40].map((n) => (
                  <Button
                    key={n}
                    size="sm"
                    variant={focusCount === n && !focusCustom ? 'default' : 'outline'}
                    aria-pressed={focusCount === n && !focusCustom}
                    className="min-h-11 rounded-full px-4 font-semibold"
                    onClick={() => { setFocusCount(n); setFocusCustom('') }}
                  >
                    {n}
                  </Button>
                ))}
                <label className="flex min-h-11 items-center gap-2 rounded-full border border-border/80 bg-background/40 px-3 text-xs font-semibold">
                  {t('loop.focusCustom')}
                  <input
                    type="number"
                    inputMode="numeric"
                    min={WEAK_FOCUS_MIN}
                    max={WEAK_FOCUS_MAX}
                    value={focusCustom}
                    placeholder={String(WEAK_FOCUS_DEFAULT)}
                    aria-label={t('loop.focusCustom')}
                    className="w-16 rounded-lg border border-border/70 bg-background px-2 py-1.5 text-sm font-bold tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/60"
                    onChange={(e) => {
                      setFocusCustom(e.target.value)
                      const n = Number(e.target.value)
                      if (Number.isFinite(n) && n > 0) setFocusCount(n)
                    }}
                  />
                </label>
                <span className="text-xs font-semibold text-muted-foreground">
                  {plan.total} {t('loop.focusQuestions')}
                </span>
              </div>
              <p className="mt-2 text-[11px] text-muted-foreground">
                {t('loop.focusSplit', { split, mins })}
              </p>
              <Button
                size="sm"
                className="mt-3 min-h-11 rounded-full border-0 bg-gradient-to-r from-emerald-700 to-teal-700 px-4 font-semibold text-white shadow-lg shadow-emerald-500/25"
                disabled={!!busyKey}
                onClick={() => onWeakFocus(plan)}
              >
                <Crosshair className="mr-1.5 h-3.5 w-3.5" />
                {busyKey === 'weak-focus' ? t('loop.focusCreating') : `${t('loop.focusStart')} (${plan.total})`}
              </Button>
            </>
          )
        })()}
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <Button
          size="sm"
          className="min-h-11 rounded-full border-0 bg-gradient-to-r from-emerald-700 to-teal-700 px-4 font-semibold text-white shadow-lg shadow-emerald-500/25"
          disabled={loop.wrong + loop.skipped === 0 || !!busyKey}
          onClick={onRetest}
        >
          <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
          {busyKey === 'reattempt-wrongSkipped' ? 'Creating…' : `${t('loop.retest')} (${loop.wrong + loop.skipped})`}
        </Button>
        <Button size="sm" variant="outline" className="min-h-11 rounded-full px-4 font-semibold" onClick={() => navigate('/revision')}>
          {t('loop.revision')}
        </Button>
        <Button size="sm" variant="outline" className="min-h-11 rounded-full px-4 font-semibold" onClick={() => navigate('/notebook')}>
          Mistake Notebook
        </Button>
      </div>
    </section>
  )
}

// ---------- per-mock percentile (attempted mock analysis only) ----------
function PercentilePanel({ data }: { data: ResultView }) {
  const a = data.attempt
  const mix: DifficultyMix = { easy: 0, medium: 0, tough: 0, unknown: 0 }
  for (const r of data.review) {
    const d = (r.question.difficulty || '').toLowerCase()
    if (d.includes('easy')) mix.easy++
    else if (d.includes('hard') || d.includes('tough') || d.includes('difficult')) mix.tough++
    else if (d.includes('med')) mix.medium++
    else mix.unknown++
  }
  const paper = data.sections.length > 1 ? identifyPaper(data.review.map((r) => r.question.publicId)) : null
  const attempted = data.review.filter((r) => outcomeOf(r) !== 'skipped').length
  const correct = data.review.filter((r) => outcomeOf(r) === 'correct').length
  const est = paper
    ? estimateForPaper({ paper, marks: a.totalMarks ?? 0, maxMarks: a.maxMarks ?? 300, mix })
    : estimateForCustom({
        marks: a.totalMarks ?? 0, maxMarks: a.maxMarks ?? 300, mix,
        subjects: Math.max(1, data.sections.length), questions: data.review.length,
        durationMinutes: a.durationMinutes ?? null,
        accuracy: attempted > 0 ? (correct / attempted) * 100 : 0,
      })
  return (
    <section aria-label="Percentile estimate for this mock" className="mt-6 overflow-hidden rounded-[1.75rem] border border-indigo-400/25 bg-card/70 bg-gradient-to-br from-indigo-500/[0.10] via-card/60 to-cyan-500/[0.07] p-5 shadow-[0_24px_60px_-32px_rgba(15,23,42,0.6)] backdrop-blur-xl sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2.5 font-display text-xl font-bold tracking-tight">
          <Gauge className="h-9 w-9 shrink-0 rounded-2xl bg-gradient-to-br from-indigo-700 to-cyan-700 p-2 text-white shadow-lg shadow-indigo-500/25" />
          Percentile for this mock
        </h2>
        <Badge variant="secondary" className="rounded-full bg-amber-400/15 font-semibold text-amber-700 ring-1 ring-amber-400/30 dark:text-amber-300">estimate</Badge>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">{est.basisLabel} — computed only from this attempt, not a general calculator.</p>
      <div className="mt-5 grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-border/70 bg-background/40 px-4 py-3 backdrop-blur">
          <p className="text-xs font-medium text-muted-foreground">Approx. percentile</p>
          <p className="mt-1 bg-gradient-to-r from-indigo-700 to-cyan-700 bg-clip-text font-mono text-4xl font-bold tabular-nums text-transparent dark:from-indigo-300 dark:to-cyan-300">{est.percentile.toFixed(2)}</p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">likely {est.percentileBand[0].toFixed(2)}–{est.percentileBand[1].toFixed(2)}</p>
        </div>
        <div className="rounded-2xl border border-border/70 bg-background/40 px-4 py-3 backdrop-blur">
          <p className="text-xs font-medium text-muted-foreground">Approx. rank band</p>
          <p className="mt-1 bg-gradient-to-r from-indigo-700 to-cyan-700 bg-clip-text font-mono text-3xl font-bold tabular-nums text-transparent dark:from-indigo-300 dark:to-cyan-300">{est.rankRange[0].toLocaleString('en-IN')}–{est.rankRange[1].toLocaleString('en-IN')}</p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">of ~{(est.candidateBase/100000).toFixed(1)} lakh candidates</p>
        </div>
        <div className="rounded-2xl border border-border/70 bg-background/40 px-4 py-3 backdrop-blur">
          <p className="text-xs font-medium text-muted-foreground">99 percentile on this {paper ? 'paper' : 'test model'}</p>
          <p className="mt-1 bg-gradient-to-r from-amber-500 to-orange-500 bg-clip-text font-mono text-4xl font-bold tabular-nums text-transparent">~{est.marksFor99}</p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">marks out of 300</p>
        </div>
      </div>
      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        {est.factors.map((f) => (
          <div key={f.label} className="rounded-2xl border border-border/60 bg-background/30 px-3.5 py-2.5 text-xs backdrop-blur">
            <span className="font-bold">{f.label}: </span><span className="text-muted-foreground">{f.detail}</span>
          </div>
        ))}
      </div>
      <p className="mt-3 text-[11px] leading-snug text-muted-foreground">{est.sourceNote}</p>
    </section>
  )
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
  const reduceMotion = useReducedMotion()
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
  const reattempt = async (kind: 'wrong' | 'skipped' | 'marked' | 'wrongSkipped') => {
    const rows = data.review.filter((r) =>
      kind === 'marked' ? r.yourAnswer.markedForReview
        : kind === 'wrongSkipped' ? outcomeOf(r) === 'wrong' || outcomeOf(r) === 'skipped'
          : outcomeOf(r) === kind)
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
      const label = kind === 'wrong' ? 'incorrect' : kind === 'wrongSkipped' ? 'wrong + skipped' : kind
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

  /**
   * Focus on weak areas: a fresh custom set drawn only from this mock's
   * weakest chapters, sized by the user (20/30/40/any, clamped 5–90 by
   * planWeakFocus) and split across subjects by marks lost. Fresh
   * questions only (attemptState 'unattempted') so it tests the chapter,
   * not memory of this paper.
   */
  const weakFocus = async (plan: WeakFocusPlan) => {
    if (busyKey) return
    setBusyKey('weak-focus')
    try {
      const subjectFilters = Object.fromEntries(
        Object.entries(plan.chaptersBySubject).map(([sk, chapterKeys]) => [sk, { chapterKeys }]),
      )
      const created = await api<{ examId: string; warnings: string[] }>('/api/exam/list', {
        title: `Focus on weak areas (${plan.total}Q) — ${a.examTitle}`.slice(0, 120),
        kind: 'custom',
        totalQuestions: plan.total,
        subjectCounts: plan.subjectCounts,
        durationMinutes: Math.min(240, Math.max(10, Math.ceil(plan.total * 2.4))),
        filters: {
          attemptState: 'unattempted',
          subjectKeys: Object.keys(plan.subjectCounts),
          chapterKeys: [...new Set(Object.values(plan.chaptersBySubject).flat())],
          subjectFilters,
        },
      })
      if (created.warnings.length) {
        toast({ title: 'Focus set created with warnings', description: created.warnings.join(' ') })
      }
      const started = await api<StartResponse>('/api/exam/start', { examId: created.examId })
      setActiveReattempt(started)
    } catch (e) {
      toast({ title: 'Could not create focus set', description: (e as Error).message, variant: 'destructive' })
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
    <div className="mx-auto w-full min-w-0 max-w-5xl">
      <Button variant="ghost" size="sm" onClick={onBack} className="mb-4 min-h-11 rounded-full px-4 font-semibold hover:bg-indigo-500/[0.07]">
        <ChevronLeft className="mr-2 h-4 w-4" /> Back to mock tests
      </Button>

      <motion.div initial={reduceMotion ? false : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={reduceMotion ? { duration: 0 } : { duration: 0.35, ease: [0.2, 0.8, 0.2, 1] }}>
        <Card className="rounded-[1.5rem] border border-border/70 bg-card/60 bg-gradient-to-br from-indigo-500/[0.05] via-transparent to-cyan-500/[0.04] shadow-[0_14px_40px_-24px_rgba(15,23,42,0.5)] backdrop-blur-xl py-0 nexus-glow">
          <CardHeader className="px-5 pt-7 text-center sm:px-8">
            <Trophy className="mx-auto h-16 w-16 rounded-[1.4rem] bg-gradient-to-br from-amber-700 to-orange-700 p-3.5 text-white shadow-lg shadow-amber-500/30" />
            <CardTitle className="break-words font-display text-3xl font-bold leading-tight tracking-tight">{a.examTitle}</CardTitle>
            <p className="text-sm text-muted-foreground">{a.patternName}{a.status === 'expired' && ' · auto-submitted at time limit'}</p>
          </CardHeader>
          <CardContent className="px-5 pb-7 sm:px-8 sm:pb-8">
            <div className="text-center">
              <div className="bg-gradient-to-r from-indigo-700 via-indigo-600 to-cyan-700 bg-clip-text font-mono text-6xl font-bold tabular-nums text-transparent dark:from-indigo-300 dark:via-indigo-300 dark:to-cyan-300 sm:text-7xl">
                {a.totalMarks ?? 0}<span className="text-xl text-muted-foreground"> / {a.maxMarks ?? 0}</span>
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                {correct} correct{partial > 0 && ` · ${partial} partial`} · {wrong} incorrect · {skipped} unattempted · accuracy {accuracy}%
              </p>
              <p className="mt-1 flex items-center justify-center gap-1.5 text-sm text-muted-foreground">
                <Clock className="h-4 w-4" /> Time spent: {formatDuration(a.timeSpentSeconds ?? 0)}
              </p>
            </div>
            <div className="mt-7 grid gap-3 sm:grid-cols-3">
              {data.sections.map((s) => (
                <div key={s.key} className="rounded-[1.5rem] border border-border/70 bg-card/60 bg-gradient-to-br from-indigo-500/[0.05] via-transparent to-cyan-500/[0.04] shadow-[0_14px_40px_-24px_rgba(15,23,42,0.5)] backdrop-blur-xl p-4 sm:p-5 text-center">
                  <div className="text-sm font-semibold capitalize" style={{ color: SUBJECT_COLORS[s.key] }}>{s.key}</div>
                  <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums">{s.marks} / {s.max}</div>
                  <div className="mt-0.5 text-[11px] text-muted-foreground">
                    {s.correct} ✓{(s.partial ?? 0) > 0 && ` · ${s.partial} partial`} · {s.wrong} ✗ · {s.unattempted} —
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </motion.div>

      <PercentilePanel data={data} />
      <ImprovementLoopPanel
        data={data}
        tagState={tagState}
        busyKey={busyKey}
        onTagCta={() => {
          setFilter('wrong')
          document.getElementById('question-review')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
        }}
        onRetest={() => reattempt('wrongSkipped')}
        onWeakFocus={weakFocus}
      />

      {/* ---------- reattempt + response sheet ---------- */}
      <div className="mt-6 rounded-[1.5rem] border border-border/70 bg-card/60 bg-gradient-to-br from-indigo-500/[0.05] via-transparent to-cyan-500/[0.04] shadow-[0_14px_40px_-24px_rgba(15,23,42,0.5)] backdrop-blur-xl p-4 sm:p-5">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" className="h-auto min-h-11 whitespace-normal break-words px-4 py-2 leading-tight rounded-full border-0 bg-gradient-to-r from-indigo-700 via-indigo-600 to-cyan-700 font-semibold text-white shadow-lg shadow-indigo-500/25 hover:from-indigo-600 hover:to-cyan-700 focus-visible:ring-2 focus-visible:ring-cyan-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-background" disabled={wrong === 0 || !!busyKey} onClick={() => reattempt('wrong')}>
            <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
            {busyKey === 'reattempt-wrong' ? 'Creating…' : `Reattempt incorrect (${wrong})`}
          </Button>
          <Button size="sm" variant="outline" className="h-auto min-h-11 whitespace-normal break-words px-4 py-2 leading-tight rounded-full border-border/80 bg-background/40 backdrop-blur hover:border-indigo-400/50 hover:bg-indigo-500/[0.06] focus-visible:ring-2 focus-visible:ring-cyan-400/70" disabled={skipped === 0 || !!busyKey} onClick={() => reattempt('skipped')}>
            <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
            {busyKey === 'reattempt-skipped' ? 'Creating…' : `Reattempt skipped (${skipped})`}
          </Button>
          <Button size="sm" variant="outline" className="h-auto min-h-11 whitespace-normal break-words px-4 py-2 leading-tight rounded-full border-border/80 bg-background/40 backdrop-blur hover:border-indigo-400/50 hover:bg-indigo-500/[0.06] focus-visible:ring-2 focus-visible:ring-cyan-400/70" disabled={marked === 0 || !!busyKey} onClick={() => reattempt('marked')}>
            <Bookmark className="mr-1.5 h-3.5 w-3.5" />
            {busyKey === 'reattempt-marked' ? 'Creating…' : `Reattempt marked (${marked})`}
          </Button>
          <span className="flex-1" />
          <Button
            size="sm" variant="outline" className="h-auto min-h-11 whitespace-normal break-words px-4 py-2 leading-tight rounded-full border-border/80 bg-background/40 backdrop-blur hover:border-indigo-400/50 hover:bg-indigo-500/[0.06] focus-visible:ring-2 focus-visible:ring-cyan-400/70"
            onClick={() => downloadBlob(buildResponseSheetHtml(data), `response-sheet-${a.id}.html`, 'text/html')}
          >
            <Download className="mr-1.5 h-3.5 w-3.5" /> Response sheet (HTML)
          </Button>
          <Button
            size="sm" variant="outline" className="h-auto min-h-11 whitespace-normal break-words px-4 py-2 leading-tight rounded-full border-border/80 bg-background/40 backdrop-blur hover:border-indigo-400/50 hover:bg-indigo-500/[0.06] focus-visible:ring-2 focus-visible:ring-cyan-400/70"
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
        <h2 className="flex items-center gap-3 font-display text-2xl font-bold tracking-tight">
          <BarChart3 className="h-10 w-10 shrink-0 rounded-2xl bg-gradient-to-br from-indigo-700 to-cyan-700 p-2 text-white shadow-lg shadow-indigo-500/25" /> Analytics
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Time, chapter and question-selection insights from this attempt, plus your mock-to-mock trend.
        </p>
        <div className="mt-3">
          <AnalyticsSection attemptId={a.id} />
        </div>
      </div>

      <div id="question-review" className="mt-8 flex scroll-mt-24 flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-2xl font-bold tracking-tight">Question-wise review</h2>
        <div className="flex max-w-full flex-wrap gap-1.5 rounded-[1.5rem] border border-border/60 bg-muted/25 p-1.5 backdrop-blur sm:rounded-full">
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
              aria-pressed={filter === key}
              className={cn('min-h-10 rounded-full border px-3.5 py-1.5 text-xs font-bold transition-[color,background-color,border-color,box-shadow,transform] duration-200 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                filter === key
                  ? 'border-transparent bg-gradient-to-r from-indigo-700 to-cyan-700 text-white shadow-md shadow-indigo-500/25'
                  : 'border-transparent text-muted-foreground hover:bg-background/70 hover:text-foreground')}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-3 space-y-3">
        {filteredReview.length === 0 && (
          <p className="rounded-[1.5rem] border border-dashed border-indigo-400/35 bg-indigo-500/[0.04] backdrop-blur p-6 text-center text-sm text-muted-foreground">
            Nothing in this category — nice work.
          </p>
        )}
        {filteredReview.map((r) => {
          const open = !!openSolutions[r.examQuestionId]
          const outcome = outcomeOf(r)
          const bookmarked = isBookmarked(r)
          const tag = r.question.id ? (tagState[r.question.id] ?? r.mistakeCategory ?? null) : null
          return (
            <Card key={r.examQuestionId} className="rounded-[1.5rem] border border-border/70 bg-card/60 bg-gradient-to-br from-indigo-500/[0.05] via-transparent to-cyan-500/[0.04] shadow-[0_14px_40px_-24px_rgba(15,23,42,0.5)] backdrop-blur-xl py-0">
              <CardContent className="p-5 sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span>Q{r.order + 1} · {r.question.publicId} · {r.question.chapterName}
                      {r.question.subtopic && ` · ${displayTopicLabel(r.question.subtopic)}`}</span>
                    <DifficultyTag difficulty={r.question.difficulty} />
                    {outcome === 'partial' && (
                      <Badge variant="outline" className="border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300">partial credit</Badge>
                    )}
                    {r.yourAnswer.markedForReview && (
                      <Badge variant="outline" className="rounded-full border-violet-400/50 bg-violet-500/15 font-bold text-violet-700 dark:text-violet-300">marked</Badge>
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
                        className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-full border transition-[color,background-color,border-color,box-shadow,transform] duration-200 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-50',
                          bookmarked
                            ? 'border-amber-400/60 bg-amber-400/15 text-amber-600 dark:text-amber-300'
                            : 'border-border/80 bg-background/40 text-muted-foreground hover:border-amber-400/50')}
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
                        <div key={opt.idx} className={cn('flex min-h-12 items-start gap-3 rounded-[1.25rem] border px-4 py-3 text-sm leading-relaxed',
                          opt.isCorrect && 'border-emerald-500/60 bg-emerald-500/[0.08]',
                          chosen && !opt.isCorrect && 'border-rose-500/60 bg-rose-500/[0.08]',
                          !chosen && !opt.isCorrect && 'border-border/50 opacity-60')}>
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border/80 bg-background/60 font-mono text-xs font-bold text-muted-foreground">{OPTION_LABELS[opt.idx]}</span>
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
                    <span className="font-mono font-bold text-indigo-600 dark:text-cyan-300">{r.question.numericalAnswer}</span>
                  </p>
                )}
                {outcome === 'wrong' && <TopicRevisionCard chapterKey={r.question.chapterKey} subtopic={r.question.subtopic} questionText={r.question.text} />}
                {outcome === 'wrong' && r.question.id && (
                  <div className="mt-4 rounded-[1.25rem] border border-amber-400/25 bg-amber-400/[0.05] p-4 backdrop-blur">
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
                          className={cn('rounded-full border px-2.5 py-1 text-[11px] font-medium transition-[color,background-color,border-color,box-shadow,transform] duration-200 motion-reduce:transition-none disabled:opacity-50',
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
                  <Button variant="ghost" size="sm" className="mt-3 h-auto min-h-11 whitespace-normal rounded-full px-4 font-bold text-indigo-600 hover:bg-indigo-500/[0.07] dark:text-cyan-300" onClick={() => setOpenSolutions((s) => ({ ...s, [r.examQuestionId]: !s[r.examQuestionId] }))}>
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
        <Skeleton className="rounded-[1.5rem] h-10 w-full max-w-md" />
        <Skeleton className="rounded-[1.5rem] h-56 w-full" />
      </div>
    )
  }

  if (error || !report) {
    return (
      <div className="rounded-[1.5rem] border border-dashed border-indigo-400/35 bg-indigo-500/[0.04] backdrop-blur p-5">
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
          {error ?? 'Analytics are unavailable for this attempt.'}
        </p>
        <Button variant="outline" size="sm" className="mt-3 h-auto min-h-11 whitespace-normal rounded-full border-border/80 bg-background/40 backdrop-blur hover:border-indigo-400/50 hover:bg-indigo-500/[0.06] focus-visible:ring-2 focus-visible:ring-cyan-400/70" onClick={() => setReloadNonce((n) => n + 1)}>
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
      <div className="mb-3 rounded-[1.5rem] border border-border/70 bg-card/60 bg-gradient-to-br from-indigo-500/[0.05] via-transparent to-cyan-500/[0.04] shadow-[0_14px_40px_-24px_rgba(15,23,42,0.5)] backdrop-blur-xl p-4 sm:p-5">
        <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          <Users className="h-3.5 w-3.5" /> Site cohort — this exam
        </p>
        {report.cohort.sufficient ? (
          <>
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="text-center">
                <div className="font-mono text-2xl font-bold tabular-nums">{report.cohort.percentile}</div>
                <div className="text-xs text-muted-foreground">Percentile (% of attempts below you)</div>
              </div>
              <div className="text-center">
                <div className="font-mono text-2xl font-bold tabular-nums">{report.cohort.yourScore}</div>
                <div className="text-xs text-muted-foreground">Your score</div>
              </div>
              <div className="text-center">
                <div className="font-mono text-2xl font-bold tabular-nums">{report.cohort.averageScore}</div>
                <div className="text-xs text-muted-foreground">Cohort average</div>
              </div>
              <div className="text-center">
                <div className="font-mono text-2xl font-bold tabular-nums">{report.cohort.topScore}</div>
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

      <TabsList className="flex h-auto w-full max-w-full justify-start gap-1 overflow-x-auto rounded-[1.5rem] border border-border/60 bg-muted/30 p-1.5 backdrop-blur sm:rounded-full">
        <TabsTrigger value="time" className="min-h-10 shrink-0 gap-1.5 rounded-full px-4 font-semibold data-[state=active]:bg-gradient-to-r data-[state=active]:from-indigo-700 data-[state=active]:to-cyan-700 data-[state=active]:text-white data-[state=active]:shadow-md data-[state=active]:shadow-indigo-500/25"><Timer className="h-3.5 w-3.5" /> Time</TabsTrigger>
        <TabsTrigger value="chapters" className="min-h-10 shrink-0 gap-1.5 rounded-full px-4 font-semibold data-[state=active]:bg-gradient-to-r data-[state=active]:from-indigo-700 data-[state=active]:to-cyan-700 data-[state=active]:text-white data-[state=active]:shadow-md data-[state=active]:shadow-indigo-500/25"><BookOpen className="h-3.5 w-3.5" /> Chapters</TabsTrigger>
        <TabsTrigger value="breakdown" className="min-h-10 shrink-0 gap-1.5 rounded-full px-4 font-semibold data-[state=active]:bg-gradient-to-r data-[state=active]:from-indigo-700 data-[state=active]:to-cyan-700 data-[state=active]:text-white data-[state=active]:shadow-md data-[state=active]:shadow-indigo-500/25"><Layers className="h-3.5 w-3.5" /> Breakdown</TabsTrigger>
        <TabsTrigger value="selection" className="min-h-10 shrink-0 gap-1.5 rounded-full px-4 font-semibold data-[state=active]:bg-gradient-to-r data-[state=active]:from-indigo-700 data-[state=active]:to-cyan-700 data-[state=active]:text-white data-[state=active]:shadow-md data-[state=active]:shadow-indigo-500/25"><Crosshair className="h-3.5 w-3.5" /> Selection</TabsTrigger>
        <TabsTrigger value="compare" className="min-h-10 shrink-0 gap-1.5 rounded-full px-4 font-semibold data-[state=active]:bg-gradient-to-r data-[state=active]:from-indigo-700 data-[state=active]:to-cyan-700 data-[state=active]:text-white data-[state=active]:shadow-md data-[state=active]:shadow-indigo-500/25"><TrendingUp className="h-3.5 w-3.5" /> Compare</TabsTrigger>
      </TabsList>

      {/* ---------- Time ---------- */}
      <TabsContent value="time" className="mt-3 space-y-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div className="rounded-[1.5rem] border border-border/70 bg-card/60 bg-gradient-to-br from-indigo-500/[0.05] via-transparent to-cyan-500/[0.04] shadow-[0_14px_40px_-24px_rgba(15,23,42,0.5)] backdrop-blur-xl p-4 sm:p-5 text-center">
            <Clock className="mx-auto mb-2 h-9 w-9 rounded-xl bg-gradient-to-br from-indigo-500/20 to-cyan-500/15 p-2 text-indigo-600 ring-1 ring-indigo-400/25 dark:text-cyan-300" />
            <div className="font-mono text-2xl font-bold tabular-nums">{formatDuration(report.time.total)}</div>
            <div className="text-xs text-muted-foreground">Time on questions</div>
          </div>
          <div className="rounded-[1.5rem] border border-border/70 bg-card/60 bg-gradient-to-br from-indigo-500/[0.05] via-transparent to-cyan-500/[0.04] shadow-[0_14px_40px_-24px_rgba(15,23,42,0.5)] backdrop-blur-xl p-4 sm:p-5 text-center">
            <Timer className="mx-auto mb-2 h-9 w-9 rounded-xl bg-gradient-to-br from-indigo-500/20 to-cyan-500/15 p-2 text-indigo-600 ring-1 ring-indigo-400/25 dark:text-cyan-300" />
            <div className="font-mono text-2xl font-bold tabular-nums">{report.time.averagePerQuestion}s</div>
            <div className="text-xs text-muted-foreground">Average per question</div>
          </div>
          <div className="rounded-[1.5rem] border border-border/70 bg-card/60 bg-gradient-to-br from-indigo-500/[0.05] via-transparent to-cyan-500/[0.04] shadow-[0_14px_40px_-24px_rgba(15,23,42,0.5)] backdrop-blur-xl p-4 sm:p-5 text-center">
            <Target className="mx-auto mb-2 h-9 w-9 rounded-xl bg-gradient-to-br from-indigo-500/20 to-cyan-500/15 p-2 text-indigo-600 ring-1 ring-indigo-400/25 dark:text-cyan-300" />
            <div className="font-mono text-2xl font-bold tabular-nums">{report.score.accuracy}%</div>
            <div className="text-xs text-muted-foreground">Accuracy on attempted</div>
          </div>
        </div>

        {report.score.subjects.length > 0 && (
          <div className="rounded-[1.5rem] border border-border/70 bg-card/60 bg-gradient-to-br from-indigo-500/[0.05] via-transparent to-cyan-500/[0.04] shadow-[0_14px_40px_-24px_rgba(15,23,42,0.5)] backdrop-blur-xl p-4 sm:p-5">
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
                  <div className="h-2.5 overflow-hidden rounded-full bg-muted/80 shadow-inner">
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

        <div className="rounded-[1.5rem] border border-border/70 bg-card/60 bg-gradient-to-br from-indigo-500/[0.05] via-transparent to-cyan-500/[0.04] shadow-[0_14px_40px_-24px_rgba(15,23,42,0.5)] backdrop-blur-xl p-4 sm:p-5">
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
          <div className="rounded-[1.5rem] border border-rose-500/25 bg-rose-500/[0.06] p-4 backdrop-blur sm:p-5">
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
          <p className="rounded-[1.5rem] border border-dashed border-indigo-400/35 bg-indigo-500/[0.04] backdrop-blur p-6 text-center text-sm text-muted-foreground">
            No chapter data for this test.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-[1.5rem] border border-border/70 bg-card/50 shadow-[0_14px_40px_-26px_rgba(15,23,42,0.5)] backdrop-blur-xl">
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
                            <div className="h-2 w-12 shrink-0 overflow-hidden rounded-full bg-muted/80 shadow-inner">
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
        <div className="overflow-x-auto rounded-[1.5rem] border border-border/70 bg-card/50 shadow-[0_14px_40px_-26px_rgba(15,23,42,0.5)] backdrop-blur-xl">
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

        <div className="overflow-x-auto rounded-[1.5rem] border border-border/70 bg-card/50 shadow-[0_14px_40px_-26px_rgba(15,23,42,0.5)] backdrop-blur-xl">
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
                    <TableCell className="max-w-[180px] truncate font-medium">{displayTopicLabel(t.name)}</TableCell>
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
          <p className="rounded-[1.5rem] border border-dashed border-indigo-400/35 bg-indigo-500/[0.04] backdrop-blur p-6 text-center text-sm text-muted-foreground">
            No inefficient question selection detected in this test.
          </p>
        ) : (
          report.selection.observations.map((o) => (
            <Card key={o.questionId} className="rounded-[1.5rem] border border-border/70 bg-card/60 bg-gradient-to-br from-indigo-500/[0.05] via-transparent to-cyan-500/[0.04] shadow-[0_14px_40px_-24px_rgba(15,23,42,0.5)] backdrop-blur-xl py-0">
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
            <Skeleton className="rounded-[1.5rem] h-52 w-full" />
            <Skeleton className="rounded-[1.5rem] h-24 w-full" />
          </div>
        )}

        {!historyLoading && historyError && (
          <div className="rounded-[1.5rem] border border-dashed border-indigo-400/35 bg-indigo-500/[0.04] backdrop-blur p-5">
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" /> {historyError}
            </p>
            <Button variant="outline" size="sm" className="mt-3 h-auto min-h-11 whitespace-normal rounded-full border-border/80 bg-background/40 backdrop-blur hover:border-indigo-400/50 hover:bg-indigo-500/[0.06] focus-visible:ring-2 focus-visible:ring-cyan-400/70" onClick={() => setHistoryNonce((n) => n + 1)}>
              <RefreshCw className="mr-2 h-3.5 w-3.5" /> Retry
            </Button>
          </div>
        )}

        {!historyLoading && !historyError && timeline.length < 2 && (
          <p className="rounded-[1.5rem] border border-dashed border-indigo-400/35 bg-indigo-500/[0.04] backdrop-blur p-6 text-center text-sm text-muted-foreground">
            Take more mocks to unlock comparisons.
          </p>
        )}

        {!historyLoading && !historyError && latest && previous && (
          <>
            <div className="rounded-[1.5rem] border border-border/70 bg-card/60 bg-gradient-to-br from-indigo-500/[0.05] via-transparent to-cyan-500/[0.04] shadow-[0_14px_40px_-24px_rgba(15,23,42,0.5)] backdrop-blur-xl p-4 sm:p-5">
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
                      stroke="#6366f1"
                      strokeWidth={2.5}
                      dot={{ r: 3.5, fill: '#22d3ee', stroke: '#6366f1', strokeWidth: 2 }}
                      connectNulls
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-[1.5rem] border border-border/70 bg-card/60 bg-gradient-to-br from-indigo-500/[0.05] via-transparent to-cyan-500/[0.04] shadow-[0_14px_40px_-24px_rgba(15,23,42,0.5)] backdrop-blur-xl p-4 sm:p-5">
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
