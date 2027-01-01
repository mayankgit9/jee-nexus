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
      <button type="button" onClick={() => setZoom(!zoom)} className="block w-full rounded-[1.5rem] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60" aria-label="Toggle figure size">
        <img
          src={src}
          alt={alt}
          loading="lazy"
          className={cn(
            'rounded-[1.5rem] border border-border/80 bg-white object-contain p-2 shadow-[var(--shadow-card)] ring-1 ring-inset ring-black/5 transition-all',
            zoom ? 'mx-auto max-h-[80vh] w-auto max-w-full' : 'mx-auto max-h-72 w-auto max-w-full',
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
  // NaN guard: #/pyq/abc used to yield year=NaN (truthy path, broken
  // /api/pyq?year=NaN fetch, "JEE Main NaN" heading). Invalid -> grid.
  const parsedYear = yearParam ? Number(yearParam) : null
  const year =
    parsedYear !== null && Number.isInteger(parsedYear) && parsedYear >= 2000 && parsedYear <= 2100
      ? parsedYear
      : null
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
        <div className="mb-7">
          <span className="inline-flex items-center gap-2 rounded-full border border-primary/25 bg-primary/[0.08] px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-primary backdrop-blur">
            <ListChecks className="size-3.5" /> CBT practice
          </span>
          <h1 className="mt-4 font-display text-4xl font-bold tracking-tight sm:text-5xl">Session <span className="text-gradient-nexus">summary</span></h1>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            { label: 'Score', value: `${stats.score >= 0 ? '+' : ''}${stats.score}`, sub: '+4 correct · −1 wrong · partial on multi' },
            { label: 'Accuracy', value: `${acc}%`, sub: `${stats.correct}/${stats.checked} checked` },
            { label: 'Attempted', value: `${stats.checked}/${stats.total}`, sub: `${stats.total - stats.checked} left unchecked` },
            { label: 'Time', value: `${Math.floor(stats.time / 60)}m ${stats.time % 60}s`, sub: `avg ${stats.checked ? Math.round(stats.time / stats.checked) : 0}s / Q` },
          ].map((s) => (
            <div key={s.label} className="surface surface-hover relative overflow-hidden rounded-[1.75rem] p-5 backdrop-blur-xl before:absolute before:inset-x-6 before:top-0 before:h-px before:bg-gradient-to-r before:from-transparent before:via-primary/55 before:to-transparent before:content-['']">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{s.label}</p>
              <p className="mt-2.5 font-display text-[1.9rem] font-bold leading-none tracking-tight tabular-nums">{s.value}</p>
              <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">{s.sub}</p>
            </div>
          ))}
        </div>
        <div className="mt-7 flex flex-wrap gap-3 [&>*]:h-12 [&>*]:rounded-full [&>*]:px-6">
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
        <div className="sticky top-0 z-20 -mx-4 mb-6 border-b border-border/70 bg-background/95 px-4 py-3 shadow-[0_18px_40px_-28px] shadow-black/60 backdrop-blur-2xl supports-[backdrop-filter]:bg-background/90 md:-mx-6 md:px-6">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2">
            <div className="flex min-w-0 items-center gap-2">
              <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[image:var(--nx-grad)] text-white shadow-[0_10px_24px_-10px] shadow-primary/70"><MonitorPlay className="h-4 w-4" /></span>
              <span className="truncate font-display text-[15px] font-semibold tracking-tight">
                JEE Main {current.sourceYear ?? year} · <span style={{ color: SUBJECT_COLORS[current.subject.key] }}>{current.subject.name}</span>
              </span>
              <Badge variant="outline" className="hidden shrink-0 sm:inline-flex">CBT Practice</Badge>
            </div>
            <div className="ml-auto flex items-center gap-4 text-sm">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-card/70 px-3 py-1.5 font-mono text-[13px] tabular-nums backdrop-blur"><Timer className="h-3.5 w-3.5 text-primary" />{Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}</span>
              <span className="inline-flex items-center rounded-full border border-amber-500/40 bg-amber-500/[0.12] px-3 py-1.5 font-mono text-[13px] font-bold tabular-nums text-amber-700 dark:text-amber-200">{stats.score >= 0 ? '+' : ''}{stats.score}</span>
              <Button size="sm" variant="outline" className="h-9 rounded-full px-4" onClick={() => setFinished(true)}>End session</Button>
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-5 lg:flex-row lg:gap-6">
          {/* main question panel */}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span className="rounded-full border border-border/70 bg-card/70 px-3 py-1 font-mono text-[11px] font-semibold tabular-nums backdrop-blur">Question {idx + 1} of {questions.length}</span>
              <SourceBadges q={current} />
            </div>

            <div aria-hidden className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted/80">
              <div className="h-full rounded-full bg-[image:var(--nx-grad)] transition-[width] duration-500 motion-reduce:transition-none" style={{ width: `${((idx + 1) / questions.length) * 100}%` }} />
            </div>
            <div className="surface relative mt-4 overflow-hidden rounded-[2rem] p-5 backdrop-blur-xl before:absolute before:inset-x-10 before:top-0 before:h-px before:bg-gradient-to-r before:from-transparent before:via-subj-physics/70 before:to-transparent before:content-[''] sm:p-7 md:p-8">
              <div className="text-base leading-[1.72] sm:text-[1.05rem]"><MathText text={current.text} /></div>
              {current.images.filter((img) => !/^option\s*[a-d]$/i.test(img.caption ?? '')).map((img, i) => (
                <FigureImage key={i} src={img.url} alt={img.altText} caption={img.caption ?? undefined} />
              ))}

              {/* options / input */}
              {isMcq ? (
                <div className="mt-7 space-y-3">
                  {current.options.map((opt) => {
                    const active = currentAnswer.selected.includes(opt.idx)
                    const isRight = checked && (currentAnswer.result?.correctOptions ? currentAnswer.result.correctOptions.includes(opt.idx) : !!(correct && active))
                    const isWrongPick = checked && active && !isRight && correct === false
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
                          'group flex w-full items-start gap-3.5 rounded-[1.35rem] border border-border/80 bg-background/45 p-4 text-left shadow-sm backdrop-blur transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 disabled:cursor-default',
                          active ? 'border-primary/70 bg-gradient-to-r from-primary/[0.14] to-subj-physics/[0.09] shadow-[0_16px_36px_-20px] shadow-primary/80' : 'motion-safe:hover:-translate-y-px hover:border-primary/50 hover:bg-primary/[0.05] hover:shadow-[var(--shadow-card)]',
                          isRight && 'border-emerald-500/60 bg-emerald-500/[0.09] shadow-[0_14px_34px_-20px] shadow-emerald-500/70',
                          isWrongPick && 'border-rose-500/60 bg-rose-500/[0.09] shadow-[0_14px_34px_-20px] shadow-rose-500/70',
                        )}
                      >
                        <span className={cn(
                          'flex size-8 shrink-0 items-center justify-center rounded-full border font-display text-[13px] font-bold transition-colors',
                          active ? 'border-transparent bg-[image:var(--nx-grad)] text-white shadow-[0_8px_18px_-8px] shadow-primary/80' : 'border-border bg-background/70 text-muted-foreground group-hover:border-primary/40 group-hover:text-primary',
                          isRight && 'border-emerald-600 bg-emerald-600 text-white',
                          isWrongPick && 'border-rose-600 bg-rose-600 text-white',
                        )}>
                          {OPTION_LABELS[opt.idx] ?? String(opt.idx + 1)}
                        </span>
                        <span className="min-w-0 flex-1 pt-1 text-[15px] leading-relaxed">{/see diagram/i.test(opt.text)
                          ? (() => { const img = current.images.find((im) => new RegExp(`^option\\s*${OPTION_LABELS[opt.idx]}$`, 'i').test(im.caption ?? '')); return img ? <img src={img.url} alt={img.altText} loading="lazy" className="h-28 w-full max-w-80 rounded-2xl border border-border/80 bg-white object-contain p-1.5 shadow-sm sm:h-36" /> : <MathText option text={opt.text} /> })()
                          : <MathText option text={opt.text} />}</span>
                      </button>
                    )
                  })}
                </div>
              ) : (
                <div className="mt-5">
                  <label className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Your answer (numeric)</label>
                  <Input
                    className="mt-2.5 h-12 max-w-xs rounded-2xl border-border/80 bg-background/60 px-4 font-mono text-lg tabular-nums backdrop-blur"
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
                    'mt-6 flex flex-wrap items-center gap-2.5 rounded-[1.35rem] border px-5 py-4 font-display text-base font-semibold backdrop-blur',
                    correct ? 'border-emerald-500/50 bg-gradient-to-r from-emerald-500/[0.14] to-emerald-400/[0.05] text-emerald-700 shadow-[0_18px_40px_-24px] shadow-emerald-500/80 dark:text-emerald-200'
                      : 'border-rose-500/50 bg-gradient-to-r from-rose-500/[0.14] to-rose-400/[0.05] text-rose-700 shadow-[0_18px_40px_-24px] shadow-rose-500/80 dark:text-rose-200',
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
            <div className="mt-5 flex flex-wrap items-center gap-2.5 [&>button]:h-12 [&>button]:rounded-full [&>button]:px-6">
              <Button variant="outline" size="sm" disabled={idx === 0} onClick={() => goto(idx - 1)}>
                <ChevronLeft className="h-4 w-4" /> Previous
              </Button>
              {!checked ? (
                <Button onClick={check} disabled={checking} className="min-w-[180px] gap-1.5 text-[15px] bg-[image:var(--nx-grad)] text-white shadow-[0_12px_30px_-12px] shadow-primary/60 hover:brightness-110">
                  {checking ? 'Checking…' : <>Check answer <ChevronRight className="h-4 w-4" /></>}
                </Button>
              ) : (
                <Button onClick={next} className="min-w-[180px] gap-1.5 text-[15px] bg-[image:var(--nx-grad)] text-white shadow-[0_12px_30px_-12px] shadow-primary/60 hover:brightness-110">
                  {idx >= questions.length - 1 ? 'Finish session' : 'Next question'} <ArrowRight className="h-4 w-4" />
                </Button>
              )}
              <Button variant="ghost" size="sm" onClick={next}>Skip</Button>
              <span className="ml-auto hidden items-center gap-1.5 text-xs text-muted-foreground sm:flex">
                <Sparkles className="h-3.5 w-3.5" /> instant feedback · detailed solution after each check
              </span>
            </div>

            {/* solution after check */}
            {checked && !currentAnswer.result?.solution && (
              <p className="mt-5 rounded-[1.75rem] border border-dashed border-border bg-card/60 p-6 text-sm leading-relaxed text-muted-foreground backdrop-blur-xl">Worked solution not available for this question yet.</p>
            )}
            {checked && currentAnswer.result?.solution && (
              <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
                <h3 className="sr-only">Detailed solution</h3>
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
            <div className="surface rounded-[1.75rem] p-5 backdrop-blur-xl lg:sticky lg:top-24">
              <p className="mb-3.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Question palette</p>
              <div className="grid grid-cols-8 gap-2 sm:grid-cols-10 lg:grid-cols-5">
                {questions.map((q, i) => {
                  const st = paletteState(q, i)
                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => goto(i)}
                      className={cn(
                        'flex h-10 items-center justify-center rounded-xl border font-mono text-xs tabular-nums transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 motion-safe:hover:-translate-y-px',
                        st === 'untouched' && 'border-border bg-transparent text-muted-foreground hover:border-primary/50',
                        st === 'seen' && 'border-border bg-muted text-foreground',
                        st === 'answered' && 'border-primary/60 bg-primary/15 font-semibold text-primary',
                        st === 'correct' && 'border-emerald-600/60 bg-emerald-500/20 font-semibold text-emerald-700 dark:text-emerald-300',
                        st === 'wrong' && 'border-rose-600/60 bg-rose-500/20 font-semibold text-rose-700 dark:text-rose-300',
                        st === 'current' && 'border-primary/70 bg-gradient-to-br from-primary/25 to-subj-physics/15 font-bold text-primary ring-2 ring-primary/60 ring-offset-2 ring-offset-background',
                      )}
                      aria-label={`Question ${i + 1}`}
                    >
                      {i + 1}
                    </button>
                  )
                })}
              </div>
              <div className="mt-4 space-y-2 border-t border-border/60 pt-3.5 text-[11px] text-muted-foreground [&_span]:rounded-full">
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
        <div className="relative overflow-hidden rounded-[2rem] border border-border/70 bg-gradient-to-br from-primary/[0.12] via-card/80 to-subj-physics/[0.08] p-6 shadow-[var(--shadow-pop)] backdrop-blur-xl sm:p-8">
          <div aria-hidden className="pointer-events-none absolute -right-16 -top-20 size-56 rounded-full bg-subj-physics/15 blur-3xl" />
          <div aria-hidden className="pointer-events-none absolute -bottom-24 left-1/3 size-48 rounded-full bg-amber-400/10 blur-3xl" />
          <div className="relative">
            <span className="inline-flex items-center gap-2 rounded-full border border-primary/25 bg-background/50 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-primary backdrop-blur">
              <MonitorPlay className="size-3.5" /> CBT mode · instant feedback
            </span>
            <h1 className="mt-4 font-display text-4xl font-bold tracking-tight sm:text-5xl">
              PYQ <span className="text-gradient-nexus">Practice</span>
            </h1>
            <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-[15px]">
              Real exam questions in an NTA-style computer-based practice runner: pick a year and subject, answer one question at a time, and get instant feedback with a full detailed solution after every check.
            </p>
          </div>
        </div>
        <div className="h-6" aria-hidden />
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
                      'group relative w-full overflow-hidden rounded-[1.75rem] p-6 text-left backdrop-blur-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60',
                      total > 0 ? 'surface surface-hover' : 'border border-dashed border-border/60 bg-card/40 opacity-70',
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <span aria-hidden className="flex size-10 items-center justify-center rounded-2xl bg-gradient-to-br from-primary/25 to-subj-physics/15 text-primary ring-1 ring-inset ring-primary/30"><Library className="h-5 w-5" /></span>
                      {total > 0 && <span aria-hidden className="flex size-8 items-center justify-center rounded-full border border-border/70 bg-background/60 text-muted-foreground transition group-hover:border-primary/40 group-hover:text-primary"><ChevronRight className="h-4 w-4" /></span>}
                    </div>
                    <div className="mt-5 font-display text-4xl font-bold tracking-tight tabular-nums">{y}</div>
                    <div className="mt-1 text-xs font-medium text-muted-foreground">
                      {total > 0 ? `${total.toLocaleString('en-IN')} questions` : 'coming soon'}
                    </div>
                    {d && (
                      <div className="mt-4 flex flex-wrap gap-1.5">
                        {Object.entries(d.subjects).map(([k, v]) => (
                          <span key={k} className="rounded-full px-2.5 py-1 text-[11px] font-semibold tabular-nums ring-1 ring-inset ring-current/20"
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
      <Button variant="ghost" size="sm" onClick={() => navigate('/pyq-practice')} className="mb-5 rounded-full border border-border/70 bg-card/70 px-4 backdrop-blur hover:bg-primary/[0.08] hover:text-primary">
        <ArrowLeft className="mr-2 h-4 w-4" /> All years
      </Button>
      <h1 className="font-display text-4xl font-bold tracking-tight sm:text-5xl">JEE Main <span className="text-gradient-nexus">{year}</span></h1>
      <p className="mt-3 text-sm leading-relaxed text-muted-foreground sm:text-[15px]">Pick a subject, optionally filter chapters, and start your CBT practice session.</p>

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
                  'surface surface-hover group relative overflow-hidden rounded-[1.75rem] p-6 text-left backdrop-blur-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60',
                  totalQ === 0 && 'pointer-events-none border-dashed opacity-60',
                )}
              >
                <div aria-hidden className="absolute inset-x-6 top-0 h-px opacity-70" style={{ background: `linear-gradient(90deg, transparent, ${SUBJECT_COLORS[s.key]}, transparent)` }} />
                <div className="font-display text-2xl font-bold tracking-tight" style={{ color: SUBJECT_COLORS[s.key] }}>{s.name}</div>
                <div className="mt-2 text-xs font-medium tabular-nums text-muted-foreground">{totalQ.toLocaleString('en-IN')} questions · {s.chapters.filter((c) => c.questionCount > 0).length} chapters</div>
              </button>
            )
          })}
        </div>
      )}

      {subject && (
        <div className="mt-6">
          <div className="flex items-center gap-2.5">
            <h2 className="font-display text-2xl font-bold tracking-tight" style={{ color: SUBJECT_COLORS[subject] }}>
              {breakdown.data?.subjects.find((s) => s.key === subject)?.name ?? subject}
            </h2>
            {chapters.length > 0 && (
              <Badge variant="secondary">{chapters.length} chapter{chapters.length > 1 ? 's' : ''} selected</Badge>
            )}
            <Button variant="ghost" size="sm" className="ml-auto rounded-full border border-border/70 bg-card/70 px-4 backdrop-blur" onClick={() => { setSubject(null); setChapters([]) }}>
              <Flag className="mr-1.5 h-3.5 w-3.5" /> change subject
            </Button>
          </div>

          <div className="surface mt-5 rounded-[2rem] p-5 backdrop-blur-xl sm:p-7">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Chapters (optional — leave empty for all)</p>
            <div className="mt-4 flex flex-wrap gap-1.5">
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
                        'min-h-10 rounded-full border px-3.5 py-2 text-xs backdrop-blur transition-all duration-200 motion-safe:hover:-translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60',
                        active ? 'border-primary/60 bg-gradient-to-r from-primary/20 to-subj-physics/15 font-semibold text-primary shadow-[0_10px_26px_-14px] shadow-primary/70 dark:text-cyan-100' : 'border-border/80 bg-background/50 text-muted-foreground hover:border-primary/45 hover:text-foreground',
                      )}
                    >
                      {c.name} <span className="opacity-60">({c.questionCount})</span>
                    </button>
                  )
                })}
            </div>

            <p className="mt-7 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Session size</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {SESSION_SIZES.map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setSize(n)}
                  className={cn(
                    'h-12 w-16 rounded-2xl border font-display text-base tabular-nums backdrop-blur transition-all duration-200 motion-safe:hover:-translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60',
                    size === n ? 'border-transparent bg-[image:var(--nx-grad)] font-bold text-white shadow-[0_14px_30px_-14px] shadow-primary/80' : 'border-border/80 bg-background/50 text-muted-foreground hover:border-primary/45 hover:text-foreground',
                  )}
                >
                  {n}
                </button>
              ))}
            </div>

            <Button className="mt-8 h-13 w-full gap-2 rounded-full px-8 text-base sm:w-auto bg-[image:var(--nx-grad)] text-white shadow-[0_12px_30px_-12px] shadow-primary/60 hover:brightness-110" onClick={() => startSession()}>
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
