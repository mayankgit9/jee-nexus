'use client'

// JEE NEXUS — NTA-style CBT exam runner
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Timer, ChevronLeft, BookmarkPlus, Eraser, Save, FileCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { MathText } from '@/components/MathText'
import type { SubjectKey } from '@/lib/types'
import { api, SUBJECT_COLORS } from '@/lib/client'
import { dispatchCompanionEvent } from '@/components/nexus/Companion'
import { toast } from '@/hooks/use-toast'
import { cn } from '@/lib/utils'

const OPTION_LABELS = ['A', 'B', 'C', 'D', 'E', 'F']

export interface ExamQuestionPayload {
  examQuestionId: string; order: number; section: SubjectKey
  question: {
    id: string; publicId: string; type: string; text: string
    options: { idx: number; text: string }[]
    images: { url: string; altText: string; caption?: string; isOriginalExamImage?: boolean }[]
    difficulty: string; chapterName: string; sourceYear: number | null; sourceShift: string | null
  }
}
export interface StartResponse {
  attemptId: string
  endsAt: string
  serverNow?: string
  exam: { id: string; title: string; durationMinutes: number; pattern: { name: string } }
  savedAnswers: Record<string, { selectedOptions?: number[]; numericalValue?: string; visited: boolean; markedForReview?: boolean }>
  questions: ExamQuestionPayload[]
}
export type AnswerState = { selectedOptions: number[]; numericalValue: string; visited: boolean; markedForReview: boolean }

export function ExamRunner({ data, onFinish }: { data: StartResponse; onFinish: (attemptId?: string) => void }) {
  const questions = data.questions
  const sections = useMemo(() => {
    const seen = new Map<string, { key: SubjectKey; label: string; ids: string[] }>()
    for (const q of questions) {
      const s = seen.get(q.section) ?? { key: q.section, label: q.section.charAt(0).toUpperCase() + q.section.slice(1), ids: [] }
      s.ids.push(q.examQuestionId)
      seen.set(q.section, s)
    }
    return [...seen.values()]
  }, [questions])

  const [sectionIdx, setSectionIdx] = useState(0)
  const [currentId, setCurrentId] = useState(questions[0]?.examQuestionId ?? '')
  const [answers, setAnswers] = useState<Record<string, AnswerState>>(() => {
    const init: Record<string, AnswerState> = {}
    for (const q of questions) {
      const saved = data.savedAnswers[q.examQuestionId]
      init[q.examQuestionId] = {
        selectedOptions: saved?.selectedOptions ?? [],
        numericalValue: saved?.numericalValue ?? '',
        visited: saved?.visited ?? false,
        markedForReview: saved?.markedForReview ?? false,
      }
    }
    return init
  })
  // Server clock skew — computed ONCE on mount. `data.serverNow` is a fixed
  // timestamp captured when the attempt was fetched; recomputing skew on every
  // render made remaining time = endsAt − serverNow (a CONSTANT), freezing the
  // countdown at the full duration for the whole exam.
  const serverSkewRef = useRef<number | null>(null)
  if (serverSkewRef.current === null) {
    const skew = data.serverNow ? Date.now() - new Date(data.serverNow).getTime() : 0
    serverSkewRef.current = Math.abs(skew) > 2000 ? skew : 0
  }
  const [remainingMs, setRemainingMs] = useState(() => new Date(data.endsAt).getTime() - (Date.now() - (serverSkewRef.current ?? 0)))
  const [submitOpen, setSubmitOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const submittedRef = useRef(false)

  // 8.0: companion "proctors" the mock — one line when the runner opens
  useEffect(() => {
    dispatchCompanionEvent({ kind: 'mock-intro' })
  }, [])
  const questionStartRef = useRef(Date.now())

  const currentIndex = questions.findIndex((q) => q.examQuestionId === currentId)
  const current = questions[currentIndex] ?? questions[0]

  // mark visited on view
  useEffect(() => {
    setAnswers((a) => (a[currentId]?.visited ? a : { ...a, [currentId]: { ...a[currentId], visited: true } }))
    questionStartRef.current = Date.now()
  }, [currentId])

  // countdown
  useEffect(() => {
    const t = setInterval(() => setRemainingMs(new Date(data.endsAt).getTime() - (Date.now() - (serverSkewRef.current ?? 0))), 1000)
    return () => clearInterval(t)
  }, [data.endsAt])

  const persist = useCallback(
    async (examQuestionId: string, patch: Partial<AnswerState>) => {
      const timeDeltaSeconds = Math.round((Date.now() - questionStartRef.current) / 1000)
      questionStartRef.current = Date.now()
      try {
        await api('/api/exam/answer', {
          attemptId: data.attemptId,
          examQuestionId,
          ...(patch.selectedOptions !== undefined && { selectedOptions: patch.selectedOptions }),
          ...(patch.numericalValue !== undefined && { numericalValue: patch.numericalValue }),
          ...(patch.markedForReview !== undefined && { markedForReview: patch.markedForReview }),
          visited: true,
          timeDeltaSeconds,
        })
      } catch {
        // autosave failures are non-fatal; grading uses last saved state
      }
    },
    [data.attemptId]
  )

  const doSubmit = useCallback(async () => {
    if (submittedRef.current) return
    submittedRef.current = true
    setSubmitting(true)
    try {
      const r = await api<{ totalMarks: number; maxMarks: number; status: string }>('/api/exam/submit', {
        attemptId: data.attemptId,
      })
      toast({
        title: `Submitted — ${r.totalMarks}/${r.maxMarks}`,
        description: r.status === 'expired' ? 'Auto-submitted at time limit.' : 'Opening your analysis…',
      })
      onFinish(data.attemptId)
    } catch (e) {
      // retry with backoff — never hammer the endpoint every second
      submittedRef.current = false
      setSubmitting(false)
      submitRetryRef.current = Math.min((submitRetryRef.current ?? 0) + 1, 5)
      toast({ title: 'Submission failed', description: (e as Error).message, variant: 'destructive' })
    }
  }, [data.attemptId, onFinish])

  // auto-submit at zero (client trigger; server remains authoritative on grading).
  // Backoff so a failing submit is retried a few seconds apart, not every tick.
  const retryRef = useRef(0)
  const submitRetryRef = useRef(0)
  useEffect(() => {
    if (remainingMs > 0 || submittedRef.current) return
    const delay = Math.min(1000 * Math.pow(2, retryRef.current), 8000)
    const t = setTimeout(() => {
      retryRef.current += 1
      doSubmit()
    }, delay)
    return () => clearTimeout(t)
  }, [remainingMs, doSubmit])

  const counts = useMemo(() => {
    let answered = 0, notAnswered = 0, marked = 0, answeredMarked = 0, notVisited = 0
    for (const q of questions) {
      const a = answers[q.examQuestionId]
      const has = a && (a.selectedOptions.length > 0 || a.numericalValue.trim() !== '')
      if (!a?.visited) notVisited++
      else if (a.markedForReview && has) answeredMarked++
      else if (a.markedForReview) marked++
      else if (has) answered++
      else notAnswered++
    }
    return { answered, notAnswered, marked, answeredMarked, notVisited }
  }, [answers, questions])

  if (!current) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4 p-8 text-center">
        <p className="text-lg font-medium">This test has no questions.</p>
        <button className="underline text-sm" onClick={() => onFinish()}>Back to mock tests</button>
      </div>
    )
  }

  const setAnswer = (patch: Partial<AnswerState>, persistPatch: Partial<AnswerState>) => {
    setAnswers((a) => ({ ...a, [currentId]: { ...a[currentId], ...patch } }))
    persist(currentId, persistPatch)
  }

  const goTo = (id: string) => {
    // flush the outgoing question's time so palette-heavy users get honest
    // time analytics (the answer API upserts; visited-only rows are fine)
    const cur = questions.find((q) => q.examQuestionId === currentId)
    const spent = Math.round((Date.now() - questionStartRef.current) / 1000)
    questionStartRef.current = Date.now()
    if (cur && spent >= 1) {
      api('/api/exam/answer', {
        attemptId: data.attemptId,
        examQuestionId: cur.examQuestionId,
        visited: true,
        timeDeltaSeconds: Math.min(spent, 600),
      }).catch(() => {})
    }
    setCurrentId(id)
  }
  const nextQ = () => {
    const ids = sections[sectionIdx].ids
    const pos = ids.indexOf(currentId)
    if (pos < ids.length - 1) setCurrentId(ids[pos + 1])
  }

  // NTA-style HH:MM:SS (180 minutes rendered as 2:59:58, not 179:58)
  const hh = Math.max(0, Math.floor(remainingMs / 3600000))
  const mm = Math.max(0, Math.floor((remainingMs % 3600000) / 60000))
  const ss = Math.max(0, Math.floor((remainingMs % 60000) / 1000))
  const timeLabel = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`
  const lowTime = remainingMs < 5 * 60 * 1000

  const q = current.question

  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-background">
      {/* exam header */}
      <header className="border-b border-border bg-card shadow-sm">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-3 px-4">
          <div className="flex min-w-0 items-center gap-3">
            <span className="truncate text-sm font-semibold">{data.exam.title}</span>
            <Badge variant="outline" className="hidden sm:inline-flex">{data.exam.pattern.name}</Badge>
          </div>
          <div className={cn('flex items-center gap-2 rounded-lg border px-3 py-1.5 font-mono text-sm font-bold',
            lowTime ? 'animate-pulse border-rose-500/50 bg-rose-500/10 text-rose-700 dark:text-rose-300' : 'border-primary/30 bg-primary/10 text-primary')}>
            <Timer className="h-4 w-4" />
            {timeLabel}
          </div>
        </div>
      </header>

      <div className="mx-auto flex w-full max-w-7xl flex-1 gap-4 overflow-hidden p-4">
        {/* question column */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* section tabs */}
          <div className="mb-3 flex flex-wrap gap-2">
            {sections.map((s, i) => (
              <button
                key={s.key}
                type="button"
                onClick={() => { setSectionIdx(i); setCurrentId(s.ids[0]) }}
                className={cn('rounded-lg border px-4 py-2 text-sm font-medium transition-colors',
                  sectionIdx === i ? 'border-primary bg-primary/15 text-primary' : 'border-border hover:border-primary/40')}
                style={sectionIdx === i ? { color: SUBJECT_COLORS[s.key], borderColor: SUBJECT_COLORS[s.key] } : undefined}
              >
                {s.label} <span className="ml-1 text-xs opacity-70">({s.ids.length})</span>
              </button>
            ))}
          </div>

          {/* question card */}
          <ScrollArea className="surface flex-1 rounded-2xl p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span className="font-medium text-foreground">Question {currentIndex + 1} of {questions.length}</span>
              <span className="capitalize">{q.sourceShift ?? ''} {q.sourceYear ? `· ${q.sourceYear}` : ''} · {q.chapterName}</span>
            </div>
            {/* original-paper scans are the authoritative rendering; plain
                diagrams render alongside the text instead */}
            {(() => {
              const hasScan = q.images.some((img) => img.isOriginalExamImage)
              return (
                <>
                  {hasScan && (
                    <div className="mb-3 flex flex-wrap items-center gap-2">
                      <span className="rounded-md border border-primary/30 bg-primary/[0.07] px-2 py-0.5 text-[11px] font-medium text-primary">
                        Original paper scan — the exact printed question
                      </span>
                    </div>
                  )}
                  {q.images.map((img, i) => (
                    <figure key={i}>
                      <img src={img.url} alt={img.altText} className="mx-auto my-3 max-h-[560px] w-auto max-w-full rounded-lg border border-border p-2" loading="lazy" />
                      {img.caption && <figcaption className="pb-1 text-center text-[11px] text-muted-foreground">{img.caption}</figcaption>}
                    </figure>
                  ))}
                  {hasScan ? (
                    <details className="mb-2">
                      <summary className="cursor-pointer select-none text-xs font-medium text-muted-foreground hover:text-foreground">
                        View extracted text (for copy / search)
                      </summary>
                      <div className="mt-2 whitespace-pre-wrap break-words text-[14px] leading-relaxed text-muted-foreground"><MathText text={q.text} /></div>
                    </details>
                  ) : (
                    <div className="min-w-0 break-words text-[15px] leading-relaxed"><MathText text={q.text} /></div>
                  )}
                </>
              )
            })()}

            {q.type === 'mcq_single' && (
              <div className="mt-5 space-y-2.5">
                {q.options.map((opt) => {
                  const sel = currentAnswerIncludes(answers, currentId, opt.idx)
                  return (
                    <label key={opt.idx} className={cn('flex cursor-pointer items-start gap-3 rounded-xl border px-4 py-3 text-sm transition-colors',
                      sel ? 'border-primary/60 bg-primary/[0.08]' : 'hover:border-primary/40')}>
                      <input
                        type="radio"
                        name={`exam-${currentId}`}
                        checked={sel}
                        onChange={() => setAnswer({ selectedOptions: [opt.idx] }, { selectedOptions: [opt.idx] })}
                        className="mt-1 accent-[var(--primary)]"
                      />
                      <span className="font-semibold text-muted-foreground">{OPTION_LABELS[opt.idx]}.</span>
                      <span className="min-w-0 flex-1 leading-relaxed"><MathText option text={opt.text} /></span>
                    </label>
                  )
                })}
              </div>
            )}
            {q.type === 'mcq_multi' && (
              <div className="mt-5 space-y-2.5">
                <p className="text-xs text-muted-foreground">One or more options may be correct — partial marking applies.</p>
                {q.options.map((opt) => {
                  const sel = currentAnswerIncludes(answers, currentId, opt.idx)
                  return (
                    <label key={opt.idx} className={cn('flex cursor-pointer items-start gap-3 rounded-xl border px-4 py-3 text-sm transition-colors',
                      sel ? 'border-primary/60 bg-primary/[0.08]' : 'hover:border-primary/40')}>
                      <input
                        type="checkbox"
                        checked={sel}
                        onChange={() => {
                          const cur = answers[currentId]?.selectedOptions ?? []
                          const next = sel ? cur.filter((i) => i !== opt.idx) : [...cur, opt.idx].sort((a, b) => a - b)
                          setAnswer({ selectedOptions: next }, { selectedOptions: next })
                        }}
                        className="mt-1 accent-[var(--primary)]"
                      />
                      <span className="font-semibold text-muted-foreground">{OPTION_LABELS[opt.idx]}.</span>
                      <span className="min-w-0 flex-1 leading-relaxed"><MathText option text={opt.text} /></span>
                    </label>
                  )
                })}
              </div>
            )}
            {q.type === 'numerical' && (
              <div className="mt-5">
                <Label htmlFor="exam-num" className="text-sm text-muted-foreground">Your answer (numerical value)</Label>
                <Input
                  id="exam-num"
                  inputMode="decimal"
                  placeholder="e.g. 12.5"
                  value={answers[currentId]?.numericalValue ?? ''}
                  onChange={(e) => setAnswers((a) => ({ ...a, [currentId]: { ...a[currentId], numericalValue: e.target.value } }))}
                  onBlur={() => persist(currentId, { numericalValue: answers[currentId]?.numericalValue ?? '' })}
                  className="mt-2 max-w-[220px] font-mono text-base"
                />
              </div>
            )}
          </ScrollArea>

          {/* action bar (NTA layout) */}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button variant="outline" className="min-h-11" onClick={() => setCurrentId(questions[Math.max(0, currentIndex - 1)].examQuestionId)} disabled={currentIndex === 0}>
              <ChevronLeft className="mr-1 h-4 w-4" /> Previous
            </Button>
            <Button variant="outline" className="min-h-11" onClick={() => { setAnswer({ markedForReview: true }, { markedForReview: true }); nextQ() }}>
              <BookmarkPlus className="mr-1 h-4 w-4" /> Mark for Review &amp; Next
            </Button>
            <Button
              variant="outline"
              className="min-h-11"
              onClick={() => {
                const patch = q.type === 'numerical' ? { numericalValue: '' } : { selectedOptions: [] }
                setAnswer(patch, patch)
              }}
            >
              <Eraser className="mr-1 h-4 w-4" /> Clear Response
            </Button>
            <div className="flex-1" />
            <Button className="min-h-11" onClick={() => { persist(currentId, {}); nextQ() }}>
              <Save className="mr-1 h-4 w-4" /> Save &amp; Next
            </Button>
          </div>
        </div>

        {/* palette sidebar (desktop) */}
        <aside className="surface hidden w-[300px] shrink-0 flex-col rounded-2xl lg:flex">
          <div className="border-b border-border px-4 py-3">
            <div className="grid grid-cols-2 gap-1.5 text-[11px]">
              <Legend color="border border-emerald-600/50 bg-emerald-500/25 dark:border-emerald-400/50" label={`Answered (${counts.answered})`} />
              <Legend color="border border-rose-600/50 bg-rose-500/25 dark:border-rose-400/50" label={`Not answered (${counts.notAnswered})`} />
              <Legend color="border border-violet-600/50 bg-violet-500/25 dark:border-violet-400/50" label={`Marked (${counts.marked})`} />
              <Legend color="border border-violet-600/50 bg-violet-500/25 ring-2 ring-emerald-500 dark:border-violet-400/50 dark:ring-emerald-400" label={`Ans+Marked (${counts.answeredMarked})`} />
              <Legend color="border border-border bg-muted" label={`Not visited (${counts.notVisited})`} />
            </div>
          </div>
          <ScrollArea className="flex-1 p-4">
            <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              {sections[sectionIdx].label}
            </div>
            <div className="grid grid-cols-6 gap-2">
              {sections[sectionIdx].ids.map((id) => {
                const a = answers[id]
                const num = questions.findIndex((x) => x.examQuestionId === id) + 1
                const has = a && (a.selectedOptions.length > 0 || a.numericalValue.trim() !== '')
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => goTo(id)}
                    aria-label={`Go to question ${num}`}
                    className={cn(
                      'relative flex h-9 w-9 items-center justify-center rounded-lg border text-xs font-semibold transition-transform hover:scale-105',
                      id === currentId && 'ring-2 ring-primary ring-offset-2 ring-offset-card',
                      a?.markedForReview && has && 'border-violet-600/50 bg-violet-500/20 text-violet-700 ring-2 ring-emerald-500 dark:border-violet-400/50 dark:text-violet-300 dark:ring-emerald-400',
                      a?.markedForReview && !has && 'border-violet-600/50 bg-violet-500/20 text-violet-700 dark:border-violet-400/50 dark:text-violet-300',
                      !a?.markedForReview && has && 'border-emerald-600/50 bg-emerald-500/20 text-emerald-700 dark:border-emerald-400/50 dark:text-emerald-300',
                      !a?.markedForReview && a?.visited && !has && 'border-rose-600/50 bg-rose-500/20 text-rose-700 dark:border-rose-400/50 dark:text-rose-300',
                      !a?.visited && 'border-border bg-muted text-muted-foreground'
                    )}
                  >
                    {num}
                  </button>
                )
              })}
            </div>
          </ScrollArea>
          <div className="border-t border-border p-4">
            <Button className="w-full" variant="destructive" onClick={() => setSubmitOpen(true)}>
              <FileCheck className="mr-2 h-4 w-4" /> Submit exam
            </Button>
          </div>
        </aside>
      </div>

      {/* mobile palette */}
      <div className="border-t border-border p-3 lg:hidden">
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center justify-center text-center text-sm font-medium text-primary">Question palette</summary>
          <div className="mt-3 grid grid-cols-5 gap-2 sm:grid-cols-6">
            {questions.map((x, i) => {
              const a = answers[x.examQuestionId]
              const has = a && (a.selectedOptions.length > 0 || a.numericalValue.trim() !== '')
              return (
                <button key={x.examQuestionId} type="button" onClick={() => goTo(x.examQuestionId)}
                  className={cn('flex min-h-11 items-center justify-center rounded-lg border text-xs font-semibold',
                    a?.markedForReview && has && 'border-violet-600/50 bg-violet-500/20 text-violet-700 ring-2 ring-emerald-500 dark:border-violet-400/50 dark:text-violet-300 dark:ring-emerald-400',
                    a?.markedForReview && !has && 'border-violet-600/50 bg-violet-500/20 text-violet-700 dark:border-violet-400/50 dark:text-violet-300',
                    !a?.markedForReview && has && 'border-emerald-600/50 bg-emerald-500/20 text-emerald-700 dark:border-emerald-400/50 dark:text-emerald-300',
                    !a?.markedForReview && a?.visited && !has && 'border-rose-600/50 bg-rose-500/20 text-rose-700 dark:border-rose-400/50 dark:text-rose-300',
                    !a?.visited && 'border-border bg-muted text-muted-foreground')}>
                  {i + 1}
                </button>
              )
            })}
          </div>
          <Button className="mt-3 h-11 w-full" variant="destructive" onClick={() => setSubmitOpen(true)}>
            <FileCheck className="mr-2 h-4 w-4" /> Submit exam
          </Button>
        </details>
      </div>

      {/* submit confirmation (NTA-style) */}
      <Dialog open={submitOpen} onOpenChange={setSubmitOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Submit examination?</DialogTitle>
            <DialogDescription>Please review your attempt summary before final submission.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-2 text-sm">
            <SummaryRow label="Answered" value={counts.answered} className="text-emerald-700 dark:text-emerald-300" />
            <SummaryRow label="Not answered" value={counts.notAnswered} className="text-rose-700 dark:text-rose-300" />
            <SummaryRow label="Marked for review" value={counts.marked} className="text-violet-700 dark:text-violet-300" />
            <SummaryRow label="Answered + marked" value={counts.answeredMarked} className="text-violet-700 dark:text-violet-300" />
            <SummaryRow label="Not visited" value={counts.notVisited} className="text-muted-foreground" />
            <SummaryRow label="Time remaining" value={timeLabel} className="text-primary" />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setSubmitOpen(false)}>Continue exam</Button>
            <Button variant="destructive" onClick={doSubmit} disabled={submitting}>
              {submitting ? 'Submitting…' : 'Yes, submit'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function currentAnswerIncludes(answers: Record<string, AnswerState>, currentId: string, idx: number): boolean {
  return answers[currentId]?.selectedOptions.includes(idx) ?? false
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <span className={cn('h-3.5 w-3.5 shrink-0 rounded', color)} />
      <span className="truncate text-muted-foreground">{label}</span>
    </div>
  )
}

function SummaryRow({ label, value, className }: { label: string; value: string | number; className?: string }) {
  return (
    <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
      <span className="text-muted-foreground">{label}</span>
      <span className={cn('font-bold', className)}>{value}</span>
    </div>
  )
}
