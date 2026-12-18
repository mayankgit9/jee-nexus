'use client'

// JEE NEXUS — PYQ CBT Practice (Marks-app / Mathango style)
// Year → subject (+ optional chapter filter) → an NTA-style computer-based
// practice session: one question at a time, CBT palette, options with
// A/B/C/D radio rows, instant server-side grading on check, then the full
// detailed solution inline. NOT a mock test: no deadline, free navigation,
// feedback after every question.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import {
  Library, ChevronRight, ChevronLeft, ArrowLeft, ArrowRight, CheckCircle2, XCircle,
  Timer, Flag, ListChecks, RotateCcw, Sparkles, MonitorPlay,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Input } from '@/components/ui/input'
import { MathText } from '@/components/MathText'
import { SolutionView, SourceBadges } from '@/components/QuestionCard'
import { useApi, api, navigate, SUBJECT_COLORS } from '@/lib/client'
import { buildQuestionContext, usePublishAiQuestion } from '@/lib/aiContext'
import type { PublicQuestion, QuestionSolution, SubmittedResult } from '@/lib/types'
import { toast } from '@/hooks/use-toast'
import { cn } from '@/lib/utils'

const OPTION_LABELS = ['A', 'B', 'C', 'D', 'E', 'F']
const ALL_YEARS = [2026, 2025, 2024, 2023, 2022, 2021, 2020, 2019]
const SESSION_SIZES = [10, 20, 30, 50]

interface YearData { year: number; total: number; subjects: Record<string, number> }
interface YearBreakdown {
  year: number
  subjects: { key: string; name: string; chapters: { key: string; name: string; unit: string | null; questionCount: number; attempted: number; accuracy: number | null }[] }[]
}

interface AnswerState {
  selected: number[]
  numerical: string
  checked: boolean
  result: SubmittedResult | null
  timeSpent: number
}

function FigureImage({ src, alt, caption }: { src: string; alt: string; caption?: string }) {
  const [zoom, setZoom] = useState(false)
  return (
    <figure className="mt-3">
      <button type="button" onClick={() => setZoom(!zoom)} className="block w-full text-left" aria-label="Toggle figure size">
        <img
          src={src}
          alt={alt}
          loading="lazy"
          className={cn(
            'rounded-lg border border-border bg-white object-contain transition-all',
            zoom ? 'max-h-[80vh] w-auto' : 'max-h-72 w-auto max-w-full',
          )}
        />
      </button>
      {caption && <figcaption className="mt-1 text-xs text-muted-foreground">{caption}</figcaption>}
    </figure>
  )
}

export function PyqPracticeView({ yearParam, subjectParam, chapterParam, loggedIn, onRequireAuth }: {
  yearParam?: string
  subjectParam?: string
  chapterParam?: string
  loggedIn: boolean
  onRequireAuth: () => void
}) {
  const year = yearParam ? Number(yearParam) : null
  const [subject, setSubject] = useState<string | null>(subjectParam ?? null)
  const [chapters, setChapters] = useState<string[]>(chapterParam ? [chapterParam] : [])
  const [size, setSize] = useState(20)

  // session state
  const [questions, setQuestions] = useState<PublicQuestion[] | null>(null)
  const [idx, setIdx] = useState(0)
  const [answers, setAnswers] = useState<Record<string, AnswerState>>({})
  const [checking, setChecking] = useState(false)
  const [startedAt, setStartedAt] = useState<number>(0)
  const [elapsed, setElapsed] = useState(0)
  const [finished, setFinished] = useState(false)
  const qStartRef = useRef<number>(0)

  const yearsData = useApi<{ years: YearData[] }>(year == null && !questions ? '/api/pyq' : null)
  const breakdown = useApi<YearBreakdown>(year != null && !subject && !questions ? `/api/pyq?year=${year}` : null)

  // fetch questions when a session is requested
  const startSession = useCallback(async (n?: number) => {
    if (!year || !subject) return
    try {
      const r = await api<{ questions: PublicQuestion[] }>('/api/questions/random', {
        subject,
        years: [year],
        chapterKeys: chapters.length ? chapters : undefined,
        count: n ?? size,
        includeAttempted: true,
      })
      if (!r.questions?.length) {
        toast({ title: 'No questions found', description: 'This year/subject/chapter combination has no questions yet.' })
        return
      }
      setQuestions(r.questions)
      setIdx(0)
      setAnswers({})
      setFinished(false)
      const now = Date.now()
      setStartedAt(now)
      qStartRef.current = now
    } catch (e) {
      toast({ title: 'Could not start session', description: (e as Error).message, variant: 'destructive' })
    }
  }, [year, subject, chapters, size])

  const endSession = useCallback(() => {
    setQuestions(null)
    setFinished(false)
    setAnswers({})
    setElapsed(0)
  }, [])

  // timer
  useEffect(() => {
    if (!questions || finished) return
    const t = setInterval(() => setElapsed(Math.floor((Date.now() - startedAt) / 1000)), 1000)
    return () => clearInterval(t)
  }, [questions, finished, startedAt])

  const current = questions?.[idx] ?? null
  const currentAnswer: AnswerState = (current && answers[current.id]) || { selected: [], numerical: '', checked: false, result: null, timeSpent: 0 }

  // Gemini assistant context (PYQ CBT *practice* — instant feedback, not a
  // mock test, so the assistant stays available; answer/solution context
  // is only attached after the student checks the question).
  usePublishAiQuestion(
    'pyq-practice',
    current && !finished
      ? buildQuestionContext(current, {
          selected: currentAnswer.selected,
          numerical: currentAnswer.numerical,
          result: currentAnswer.checked ? currentAnswer.result : null,
        })
      : null
  )

  const setAnswer = (patch: Partial<AnswerState>) => {
    if (!current) return
    setAnswers((prev) => {
      const base: AnswerState = prev[current.id] ?? { selected: [], numerical: '', checked: false, result: null, timeSpent: 0 }
      return { ...prev, [current.id]: { ...base, ...patch } }
    })
  }

  const check = async () => {
    if (!current || checking) return
    const a = answers[current.id]
    const isMcq = current.type !== 'numerical'
    if (isMcq && (!a || a.selected.length === 0)) { toast({ title: 'Select an option first' }); return }
    if (!isMcq && (!a || a.numerical.trim() === '')) { toast({ title: 'Enter your answer first' }); return }
    setChecking(true)
    try {
      const timeSpentSeconds = Math.max(1, Math.round((Date.now() - qStartRef.current) / 1000))
      const body = isMcq
        ? { questionId: current.id, selectedOptions: a.selected, timeSpentSeconds, mode: 'practice' }
        : { questionId: current.id, numericalValue: a.numerical, timeSpentSeconds, mode: 'practice' }
      const r = await api<{ result: SubmittedResult }>('/api/questions/submit', body)
      setAnswer({ checked: true, result: r.result, timeSpent: timeSpentSeconds })
    } catch (e) {
      toast({ title: 'Check failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setChecking(false)
    }
  }

  const goto = (n: number) => {
    if (!questions) return
    const next = Math.max(0, Math.min(questions.length - 1, n))
    setIdx(next)
    qStartRef.current = Date.now()
  }

  const next = () => {
    if (!questions) return
    if (idx >= questions.length - 1) {
      setFinished(true)
      return
    }
    goto(idx + 1)
  }

  // ============================== SUMMARY ==============================
  const stats = useMemo(() => {
    const values = questions ? questions.map((q) => ({ q, a: answers[q.id] })).filter((x) => x.a) : []
    let correct = 0, wrong = 0, checked = 0, score = 0, time = 0
    for (const { q, a } of values) {
      if (!a?.checked) continue
      checked++
      time += a.timeSpent
      if (a.result?.isCorrect) { correct++; score += 4; continue }
      // 2026-12-15 bug-hunt fix: multi-correct (mcq_multi) papers use JEE
      // partial marking (+1/+2/+3, NO negative) — the summary used to charge
      // −1 for a 3-of-4 answer worth +3. Single-correct and numerical keep
      // the +4/−1 scheme. Guests (no correctOptions returned server-side)
      // score 0 on a wrong multi — never negative.
      if (q.type === 'mcq_multi') {
        const co = a.result?.correctOptions
        if (co) {
          const selected = a.selected ?? []
          const right = selected.filter((s) => co.includes(s))
          if (right.length > 0 && right.length === selected.length) score += right.length === co.length ? 4 : right.length
        }
        wrong++
      } else {
        score -= 1
        wrong++
      }
    }
    return { correct, wrong, checked, score, time, total: questions?.length ?? 0 }
  }, [questions, answers])

  // ============================== VIEWS ==============================

  // ---- session summary ----
  if (questions && finished) {
    const acc = stats.checked ? Math.round((stats.correct / stats.checked) * 100) : 0
    return (
      <div className="mx-auto max-w-3xl">
        <div className="mb-5 flex items-center gap-2.5">
          <ListChecks className="h-6 w-6 text-primary" />
          <h1 className="text-2xl font-bold tracking-tight">Session summary</h1>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            { label: 'Score', value: `${stats.score >= 0 ? '+' : ''}${stats.score}`, sub: '+4 correct · −1 wrong · partial on multi' },
            { label: 'Accuracy', value: `${acc}%`, sub: `${stats.correct}/${stats.checked} checked` },
            { label: 'Attempted', value: `${stats.checked}/${stats.total}`, sub: `${stats.total - stats.checked} left unchecked` },
            { label: 'Time', value: `${Math.floor(stats.time / 60)}m ${stats.time % 60}s`, sub: `avg ${stats.checked ? Math.round(stats.time / stats.checked) : 0}s / Q` },
          ].map((s) => (
            <div key={s.label} className="surface rounded-2xl p-4">
              <p className="text-xs uppercase tracking-wider text-muted-foreground">{s.label}</p>
              <p className="mt-1 font-mono text-xl font-bold">{s.value}</p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">{s.sub}</p>
            </div>
          ))}
        </div>
        <div className="mt-6 flex flex-wrap gap-3">
          <Button onClick={() => { setFinished(false); setIdx(0); qStartRef.current = Date.now() }} variant="secondary">
            <RotateCcw className="mr-2 h-4 w-4" /> Review solutions
          </Button>
          <Button onClick={endSession} variant="outline">New session</Button>
        </div>
        <p className="mt-6 text-sm text-muted-foreground">
          Keep practising — attempt history and chapter analytics update in Performance.
        </p>
      </div>
    )
  }

  // ---- active CBT session ----
  if (questions && current) {
    const isMcq = current.type !== 'numerical'
    const checked = currentAnswer.checked
    const correct = currentAnswer.result?.isCorrect
    const paletteState = (q: PublicQuestion, i: number) => {
      const a = answers[q.id]
      if (a?.checked) return a.result?.isCorrect ? 'correct' : 'wrong'
      if (a && (a.selected.length > 0 || a.numerical.trim() !== '')) return 'answered'
      if (i === idx) return 'current'
      if (a) return 'seen'
      return 'untouched'
    }
    return (
      <div className="mx-auto max-w-6xl">
        {/* CBT-style exam header band */}
        <div className="sticky top-0 z-20 -mx-4 mb-4 border-b border-border bg-background/95 px-4 py-2.5 backdrop-blur supports-[backdrop-filter]:bg-background/75 md:-mx-6 md:px-6">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2">
            <div className="flex min-w-0 items-center gap-2">
              <MonitorPlay className="h-4 w-4 shrink-0 text-primary" />
              <span className="truncate text-sm font-semibold">
                JEE Main {current.sourceYear ?? year} · <span style={{ color: SUBJECT_COLORS[current.subject.key] }}>{current.subject.name}</span>
              </span>
              <Badge variant="outline" className="hidden shrink-0 sm:inline-flex">CBT Practice</Badge>
            </div>
            <div className="ml-auto flex items-center gap-4 text-sm">
              <span className="font-mono"><Timer className="mr-1 inline h-3.5 w-3.5 align-[-2px]" />{Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}</span>
              <span className="font-mono font-semibold text-primary">{stats.score >= 0 ? '+' : ''}{stats.score}</span>
              <Button size="sm" variant="outline" onClick={() => setFinished(true)}>End session</Button>
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-6 lg:flex-row">
          {/* main question panel */}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span className="font-mono">Question {idx + 1} of {questions.length}</span>
              <SourceBadges q={current} />
            </div>

            <div className="surface mt-3 rounded-2xl p-5 md:p-6">
              <MathText text={current.text} />
              {current.images.map((img, i) => (
                <FigureImage key={i} src={img.url} alt={img.altText} caption={img.caption ?? undefined} />
              ))}

              {/* options / input */}
              {isMcq ? (
                <div className="mt-5 space-y-2.5">
                  {current.options.map((opt) => {
                    const active = currentAnswer.selected.includes(opt.idx)
                    const isRight = checked && (currentAnswer.result?.correctOptions ?? []).includes(opt.idx)
                    const isWrongPick = checked && active && !isRight
                    return (
                      <button
                        key={opt.idx}
                        type="button"
                        disabled={checked}
                        onClick={() => {
                          if (current.type === 'mcq_single') setAnswer({ selected: [opt.idx] })
                          else setAnswer({ selected: active ? currentAnswer.selected.filter((x) => x !== opt.idx) : [...currentAnswer.selected, opt.idx] })
                        }}
                        className={cn(
                          'flex w-full items-start gap-3 rounded-xl border p-3.5 text-left transition-colors',
                          active ? 'border-primary bg-primary/[0.07]' : 'border-border hover:border-primary/40',
                          isRight && 'border-emerald-500 bg-emerald-500/[0.08]',
                          isWrongPick && 'border-rose-500 bg-rose-500/[0.08]',
                        )}
                      >
                        <span className={cn(
                          'flex h-6 w-6 shrink-0 items-center justify-center rounded-full border font-mono text-xs font-bold',
                          active ? 'border-primary bg-primary text-primary-foreground' : 'border-border text-muted-foreground',
                          isRight && 'border-emerald-600 bg-emerald-600 text-white',
                          isWrongPick && 'border-rose-600 bg-rose-600 text-white',
                        )}>
                          {OPTION_LABELS[opt.idx] ?? String(opt.idx + 1)}
                        </span>
                        <span className="min-w-0 flex-1 text-sm leading-relaxed"><MathText option text={opt.text} /></span>
                      </button>
                    )
                  })}
                </div>
              ) : (
                <div className="mt-5">
                  <label className="text-xs font-medium text-muted-foreground">Your answer (numeric)</label>
                  <Input
                    className="mt-1.5 max-w-xs font-mono"
                    placeholder="e.g. 12.50"
                    inputMode="decimal"
                    disabled={checked}
                    value={currentAnswer.numerical}
                    onChange={(e) => setAnswer({ numerical: e.target.value })}
                    onKeyDown={(e) => { if (e.key === 'Enter') check() }}
                  />
                </div>
              )}

              {/* result banner */}
              {checked && (
                <motion.div
                  initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}
                  className={cn(
                    'mt-5 flex items-center gap-2.5 rounded-xl border p-3.5 text-sm font-medium',
                    correct ? 'border-emerald-500/40 bg-emerald-500/[0.08] text-emerald-700 dark:text-emerald-300'
                      : 'border-rose-500/40 bg-rose-500/[0.08] text-rose-700 dark:text-rose-300',
                  )}
                >
                  {correct ? <CheckCircle2 className="h-5 w-5" /> : <XCircle className="h-5 w-5" />}
                  {correct ? 'Correct — +4 marks' : 'Incorrect — −1 mark'}
                  {!correct && currentAnswer.result?.correctOptions && (
                    <span className="font-mono">
                      · correct: {currentAnswer.result.correctOptions.map((i) => OPTION_LABELS[i]).join(', ')}
                    </span>
                  )}
                  {!correct && currentAnswer.result?.numericalAnswer !== undefined && (
                    <span className="font-mono">· correct: {currentAnswer.result.numericalAnswer}</span>
                  )}
                </motion.div>
              )}
            </div>

            {/* nav row */}
            <div className="mt-4 flex flex-wrap items-center gap-2.5">
              <Button variant="outline" size="sm" disabled={idx === 0} onClick={() => goto(idx - 1)}>
                <ChevronLeft className="h-4 w-4" /> Previous
              </Button>
              {!checked ? (
                <Button onClick={check} disabled={checking} className="gap-1.5">
                  {checking ? 'Checking…' : <>Check answer <ChevronRight className="h-4 w-4" /></>}
                </Button>
              ) : (
                <Button onClick={next} className="gap-1.5">
                  {idx >= questions.length - 1 ? 'Finish session' : 'Next question'} <ArrowRight className="h-4 w-4" />
                </Button>
              )}
              <Button variant="ghost" size="sm" onClick={next}>Skip</Button>
              <span className="ml-auto hidden items-center gap-1.5 text-xs text-muted-foreground sm:flex">
                <Sparkles className="h-3.5 w-3.5" /> instant feedback · detailed solution after each check
              </span>
            </div>

            {/* solution after check */}
            {checked && currentAnswer.result?.solution && (
              <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="surface mt-4 rounded-2xl p-5 md:p-6">
                <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-muted-foreground">
                  Detailed solution
                </h3>
                <SolutionView
                  solution={currentAnswer.result.solution}
                  result={currentAnswer.result}
                  questionId={current.id}
                  loggedIn={loggedIn}
                  onRequireAuth={onRequireAuth}
                />
              </motion.div>
            )}
          </div>

          {/* palette */}
          <aside className="lg:w-56 lg:shrink-0">
            <div className="surface rounded-2xl p-4 lg:sticky lg:top-20">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Question palette</p>
              <div className="grid grid-cols-8 gap-1.5 sm:grid-cols-10 lg:grid-cols-5">
                {questions.map((q, i) => {
                  const st = paletteState(q, i)
                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => goto(i)}
                      className={cn(
                        'flex h-8 items-center justify-center rounded-md border font-mono text-xs transition-colors',
                        st === 'untouched' && 'border-border bg-transparent text-muted-foreground hover:border-primary/50',
                        st === 'seen' && 'border-border bg-muted text-foreground',
                        st === 'answered' && 'border-primary/60 bg-primary/15 font-semibold text-primary',
                        st === 'correct' && 'border-emerald-600/60 bg-emerald-500/20 font-semibold text-emerald-700 dark:text-emerald-300',
                        st === 'wrong' && 'border-rose-600/60 bg-rose-500/20 font-semibold text-rose-700 dark:text-rose-300',
                        st === 'current' && 'ring-2 ring-primary ring-offset-2 ring-offset-background',
                      )}
                      aria-label={`Question ${i + 1}`}
                    >
                      {i + 1}
                    </button>
                  )
                })}
              </div>
              <div className="mt-3 space-y-1.5 text-[11px] text-muted-foreground">
                <p className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-primary/25 ring-1 ring-primary/50" /> answered — not checked yet</p>
                <p className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-emerald-500/30 ring-1 ring-emerald-600/50" /> correct (+4)</p>
                <p className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-rose-500/30 ring-1 ring-rose-600/50" /> wrong (−1)</p>
              </div>
            </div>
          </aside>
        </div>
      </div>
    )
  }

  // ============================== SETUP ==============================

  // year grid
  if (year == null) {
    return (
      <div className="mx-auto max-w-4xl">
        <div className="mb-6">
          <h1 className="flex items-center gap-2.5 text-2xl font-bold tracking-tight">
            <MonitorPlay className="h-6 w-6 text-primary" /> PYQ Practice — CBT mode
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Real exam questions in an NTA-style computer-based practice runner: pick a year and subject, answer one question at a time, and get instant feedback with a full detailed solution after every check.
          </p>
        </div>
        {yearsData.loading && <div className="grid gap-4 sm:grid-cols-2"><Skeleton className="h-24" /><Skeleton className="h-24" /><Skeleton className="h-24" /><Skeleton className="h-24" /></div>}
        {yearsData.error && <p className="text-sm text-rose-700 dark:text-rose-300">{yearsData.error}</p>}
        {yearsData.data && (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {ALL_YEARS.map((y) => {
              const d = yearsData.data?.years.find((x) => x.year === y)
              const total = d?.total ?? 0
              return (
                <motion.div key={y} whileHover={total > 0 ? { y: -3 } : undefined}>
                  <button
                    type="button"
                    disabled={total === 0}
                    onClick={() => navigate(`/pyq-practice/${y}`)}
                    className={cn(
                      'w-full rounded-2xl p-5 text-left transition-colors',
                      total > 0 ? 'surface surface-hover' : 'border border-dashed border-border/60 opacity-70',
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <Library className="h-5 w-5 text-primary" />
                      {total > 0 && <ChevronRight className="h-4 w-4 text-muted-foreground" />}
                    </div>
                    <div className="mt-3 font-mono text-xl font-bold">{y}</div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      {total > 0 ? `${total.toLocaleString('en-IN')} questions` : 'coming soon'}
                    </div>
                    {d && (
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {Object.entries(d.subjects).map(([k, v]) => (
                          <span key={k} className="rounded-md px-1.5 py-0.5 text-[11px] font-medium"
                            style={{ color: SUBJECT_COLORS[k], background: `color-mix(in oklab, ${SUBJECT_COLORS[k]} 12%, transparent)` }}>
                            {k[0].toUpperCase()} {v.toLocaleString('en-IN')}
                          </span>
                        ))}
                      </div>
                    )}
                  </button>
                </motion.div>
              )
            })}
          </div>
        )}
      </div>
    )
  }

  // subject + chapter selection
  return (
    <div className="mx-auto max-w-4xl">
      <Button variant="ghost" size="sm" onClick={() => navigate('/pyq-practice')} className="mb-4">
        <ArrowLeft className="mr-2 h-4 w-4" /> All years
      </Button>
      <h1 className="text-2xl font-bold tracking-tight">JEE Main {year}</h1>
      <p className="mt-1 text-sm text-muted-foreground">Pick a subject, optionally filter chapters, and start your CBT practice session.</p>

      {breakdown.loading && <div className="mt-6 space-y-3"><Skeleton className="h-20" /><Skeleton className="h-20" /></div>}
      {breakdown.data && !subject && (
        <div className="mt-6 grid gap-4 sm:grid-cols-3">
          {breakdown.data.subjects.map((s) => {
            const totalQ = s.chapters.reduce((a, c) => a + c.questionCount, 0)
            return (
              <button
                key={s.key}
                type="button"
                disabled={totalQ === 0}
                onClick={() => { setSubject(s.key); setChapters([]) }}
                className={cn(
                  'surface surface-hover rounded-2xl p-5 text-left',
                  totalQ === 0 && 'pointer-events-none border-dashed opacity-60',
                )}
              >
                <div className="text-lg font-bold" style={{ color: SUBJECT_COLORS[s.key] }}>{s.name}</div>
                <div className="mt-1 text-xs text-muted-foreground">{totalQ.toLocaleString('en-IN')} questions · {s.chapters.filter((c) => c.questionCount > 0).length} chapters</div>
              </button>
            )
          })}
        </div>
      )}

      {subject && (
        <div className="mt-6">
          <div className="flex items-center gap-2.5">
            <h2 className="text-lg font-semibold" style={{ color: SUBJECT_COLORS[subject] }}>
              {breakdown.data?.subjects.find((s) => s.key === subject)?.name ?? subject}
            </h2>
            {chapters.length > 0 && (
              <Badge variant="secondary">{chapters.length} chapter{chapters.length > 1 ? 's' : ''} selected</Badge>
            )}
            <Button variant="ghost" size="sm" className="ml-auto" onClick={() => { setSubject(null); setChapters([]) }}>
              <Flag className="mr-1.5 h-3.5 w-3.5" /> change subject
            </Button>
          </div>

          <div className="surface mt-4 rounded-2xl p-5">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Chapters (optional — leave empty for all)</p>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {(breakdown.data?.subjects.find((s) => s.key === subject)?.chapters ?? [])
                .filter((c) => c.questionCount > 0)
                .map((c) => {
                  const active = chapters.includes(c.key)
                  return (
                    <button
                      key={c.key}
                      type="button"
                      onClick={() => setChapters(active ? chapters.filter((k) => k !== c.key) : [...chapters, c.key])}
                      className={cn(
                        'rounded-lg border px-2.5 py-1 text-xs transition-colors',
                        active ? 'border-primary bg-primary/10 font-medium text-primary' : 'border-border text-muted-foreground hover:border-primary/40',
                      )}
                    >
                      {c.name} <span className="opacity-60">({c.questionCount})</span>
                    </button>
                  )
                })}
            </div>

            <p className="mt-5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Session size</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {SESSION_SIZES.map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setSize(n)}
                  className={cn(
                    'h-9 w-14 rounded-lg border font-mono text-sm transition-colors',
                    size === n ? 'border-primary bg-primary/10 font-bold text-primary' : 'border-border text-muted-foreground hover:border-primary/40',
                  )}
                >
                  {n}
                </button>
              ))}
            </div>

            <Button className="mt-6 w-full gap-1.5 sm:w-auto" onClick={() => startSession()}>
              <MonitorPlay className="h-4 w-4" /> Start CBT practice
            </Button>
            <p className="mt-2 text-xs text-muted-foreground">
              NTA-style runner · instant +4/−1 feedback after each check · full detailed solution with every question
            </p>
          </div>
        </div>
      )}
    </div>
  )
}
