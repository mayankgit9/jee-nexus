'use client'

// JEE NEXUS — NTA-style CBT exam runner
// Palette (5-state), server timer, queued autosave with retry, instructions /
// declaration gate, scientific calculator, rough-work scratchpad, keyboard
// shortcuts, font-size + fullscreen controls, tab-switch warnings, bookmark,
// unmark-for-review, cross-section Save & Next, per-section position memory,
// debounced numerical saving, Save & Exit (attempt stays resumable) and —
// for self-paced/custom tests only (start payload `pausable`) — a real
// server pause: POST /api/exam/start/pause freezes the clock server-side,
// the overlay freezes the countdown, and Resume shifts the deadline by the
// paused duration. Timed mocks/PYQ simulations get no Pause button.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle, Bookmark, BookmarkCheck, Calculator, Check, ChevronLeft, Eraser,
  FileCheck, Flag, Keyboard, Loader2, LogOut, Maximize, Minimize, NotebookPen,
  Pause, Play, RefreshCw, Save, Timer,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { MathText } from '@/components/MathText'
import { DifficultyTag } from '@/components/DifficultyTag'
import type { SubjectKey } from '@/lib/types'
import { api, SUBJECT_COLORS } from '@/lib/client'
import { toast } from '@/hooks/use-toast'
import { cn } from '@/lib/utils'
import { ExamCalculator } from './ExamCalculator'
import { ExamScratchpad } from './ExamScratchpad'
import { ExamInstructions, type ExamMarking } from './ExamInstructions'

const OPTION_LABELS = ['A', 'B', 'C', 'D', 'E', 'F']
const FONT_SCALES = [0.9, 1, 1.15, 1.3]
const MAX_SAVE_ATTEMPTS = 6

export interface ExamQuestionPayload {
  examQuestionId: string; order: number; section: SubjectKey
  question: {
    id: string; publicId: string; type: string; text: string
    options: { idx: number; text: string }[]
    images: { url: string; altText: string; caption?: string; isOriginalExamImage?: boolean }[]
    difficulty: string; chapterName: string; sourceYear: number | null; sourceShift: string | null
  }
}
export type { ExamMarking }
export interface StartResponse {
  attemptId: string
  endsAt: string
  serverNow?: string
  /** Self-paced/custom attempts may pause via POST /api/exam/start/pause. */
  pausable?: boolean
  optionalNumerical?: { printedPerSubject: number; attemptAny: number } | null
  warnings?: string[]
  /** Question ids the user had already bookmarked before this attempt. */
  bookmarkedQuestionIds?: string[]
  resumedFromPause?: boolean
  pausedSeconds?: number
  exam: {
    id: string; title: string; durationMinutes: number
    pattern: { name: string; marking?: ExamMarking }
  }
  savedAnswers: Record<string, { selectedOptions?: number[]; numericalValue?: string; visited: boolean; markedForReview?: boolean }>
  questions: ExamQuestionPayload[]
}
export type AnswerState = { selectedOptions: number[]; numericalValue: string; visited: boolean; markedForReview: boolean }

interface SaveJob { id: string; patch: Partial<AnswerState>; timeDeltaSeconds: number; attempts: number }
type SaveStatus = { state: 'idle' | 'saving' | 'saved' | 'error'; lastSavedAt: number | null; pending: number; failed: number }

function readLocal(key: string): string | null {
  try { return typeof window === 'undefined' ? null : localStorage.getItem(key) } catch { return null }
}
function writeLocal(key: string, value: string) {
  try { localStorage.setItem(key, value) } catch { /* best-effort */ }
}
function readSession(key: string): string | null {
  try { return typeof window === 'undefined' ? null : sessionStorage.getItem(key) } catch { return null }
}

const DEFAULT_MARKING: ExamMarking = {
  mcqSingle: { correct: 4, incorrect: -1, unattempted: 0 },
  mcqMulti: { correct: 4, partial: true, incorrect: 0, unattempted: 0 },
  numerical: { correct: 4, incorrect: -1, unattempted: 0 },
}
const fmtMarks = (n: number) => (n > 0 ? `+${n}` : `${n}`)
function typeLabel(type: string, marking: ExamMarking): string {
  switch (type) {
    case 'mcq_single': return `Single correct · ${fmtMarks(marking.mcqSingle.correct)} / ${fmtMarks(marking.mcqSingle.incorrect)}`
    case 'mcq_multi': return `Multiple correct · ${fmtMarks(marking.mcqMulti.correct)}${marking.mcqMulti.partial ? ', partial' : ''}${marking.mcqMulti.incorrect === 0 ? ', no negative' : ` / ${fmtMarks(marking.mcqMulti.incorrect)}`}`
    case 'numerical': return `Numerical value · ${fmtMarks(marking.numerical.correct)} / ${fmtMarks(marking.numerical.incorrect)}`
    default: return type
  }
}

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
  const typeCounts = useMemo(() => ({
    single: questions.filter((q) => q.question.type === 'mcq_single').length,
    multi: questions.filter((q) => q.question.type === 'mcq_multi').length,
    numerical: questions.filter((q) => q.question.type === 'numerical').length,
  }), [questions])
  const marking = data.exam.pattern.marking ?? DEFAULT_MARKING
  const pausable = data.pausable === true
  // Exact paper maximum: per-type correct marks, with the optional-numerical
  // cap (only the first `attemptAny` numericals per subject count).
  const { maxMarks, sectionMaxMarks } = useMemo(() => {
    const perSection = new Map<string, number>()
    const numericalSeen = new Map<string, number>()
    let total = 0
    for (const q of questions) {
      let marks = 0
      if (q.question.type === 'numerical') {
        const seen = (numericalSeen.get(q.section) ?? 0) + 1
        numericalSeen.set(q.section, seen)
        if (!data.optionalNumerical || seen <= data.optionalNumerical.attemptAny) marks = marking.numerical.correct
      } else if (q.question.type === 'mcq_multi') marks = marking.mcqMulti.correct
      else marks = marking.mcqSingle.correct
      total += marks
      perSection.set(q.section, (perSection.get(q.section) ?? 0) + marks)
    }
    return { maxMarks: total, sectionMaxMarks: perSection }
  }, [questions, marking, data.optionalNumerical])
  const resumed = useMemo(
    () => Object.values(data.savedAnswers).some((a) => a.visited || (a.selectedOptions?.length ?? 0) > 0 || (a.numericalValue ?? '') !== '' || a.markedForReview),
    [data.savedAnswers]
  )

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
  // Deadline is state, not a prop constant: Resume returns a shifted endsAt.
  const [endsAtMs, setEndsAtMs] = useState(() => new Date(data.endsAt).getTime())
  const [remainingMs, setRemainingMs] = useState(() => new Date(data.endsAt).getTime() - (Date.now() - (serverSkewRef.current ?? 0)))
  const [paused, setPaused] = useState(false)
  const [pauseBusy, setPauseBusy] = useState(false)
  const pausedRef = useRef(false)
  pausedRef.current = paused
  const [submitOpen, setSubmitOpen] = useState(false)
  const [exitOpen, setExitOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [exiting, setExiting] = useState(false)
  const submittedRef = useRef(false)
  const questionStartRef = useRef(Date.now())

  // instructions gate — acknowledged once per attempt per tab session, so a
  // remount mid-exam does not eat timer behind the declaration again.
  const ackKey = `jee-nexus:exam-ack:${data.attemptId}`
  const [started, setStarted] = useState(() => readSession(ackKey) === '1')
  const startedRef = useRef(started)
  startedRef.current = started

  const [calcOpen, setCalcOpen] = useState(false)
  const [scratchOpen, setScratchOpen] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)
  // Pseudo-fullscreen fallback for browsers without element fullscreen
  // (iPhone Safari, some WebViews): runner expands edge-to-edge instead.
  const [immersive, setImmersive] = useState(false)
  const runnerRef = useRef<HTMLDivElement>(null)
  const [fontScaleIdx, setFontScaleIdx] = useState(() => {
    const saved = parseFloat(readLocal('jee-nexus:exam-font-scale') ?? '1')
    const idx = FONT_SCALES.indexOf(saved)
    return idx >= 0 ? idx : 1
  })
  const fontScale = FONT_SCALES[fontScaleIdx]
  const tabWarnKey = `jee-nexus:tab-warnings:${data.attemptId}`
  const [tabWarnings, setTabWarnings] = useState(() => parseInt(readLocal(tabWarnKey) ?? '0', 10) || 0)
  const [bookmarks, setBookmarks] = useState<Record<string, boolean>>(() =>
    Object.fromEntries((data.bookmarkedQuestionIds ?? []).map((id) => [id, true]))
  )
  const [bookmarkBusy, setBookmarkBusy] = useState(false)
  const [saveStatus, setSaveStatus] = useState<SaveStatus>({ state: 'idle', lastSavedAt: null, pending: 0, failed: 0 })

  const currentIndex = questions.findIndex((q) => q.examQuestionId === currentId)
  const current = questions[currentIndex] ?? questions[0]
  const currentIdRef = useRef(currentId)
  currentIdRef.current = currentId
  const answersRef = useRef(answers)
  answersRef.current = answers
  // last question viewed in each section, so switching back resumes there
  const sectionPosRef = useRef<Record<string, string>>({})

  // ---- autosave queue: sequential, coalescing, retrying with backoff ----
  const queueRef = useRef<SaveJob[]>([])
  const failedRef = useRef<SaveJob[]>([])
  const inFlightRef = useRef<SaveJob | null>(null)
  const processingRef = useRef(false)
  const flushWaitersRef = useRef<(() => void)[]>([])

  const syncSaveStatus = useCallback((state?: SaveStatus['state']) => {
    setSaveStatus((s) => ({
      state: state ?? (failedRef.current.length > 0 ? 'error' : processingRef.current || queueRef.current.length > 0 ? 'saving' : s.lastSavedAt ? 'saved' : 'idle'),
      lastSavedAt: s.lastSavedAt,
      pending: queueRef.current.length,
      failed: failedRef.current.length,
    }))
  }, [])

  const processQueue = useCallback(async () => {
    if (processingRef.current) return
    processingRef.current = true
    syncSaveStatus('saving')
    while (queueRef.current.length > 0) {
      const job = queueRef.current[0]
      inFlightRef.current = job
      try {
        await api('/api/exam/answer', {
          attemptId: data.attemptId,
          examQuestionId: job.id,
          ...(job.patch.selectedOptions !== undefined && { selectedOptions: job.patch.selectedOptions }),
          ...(job.patch.numericalValue !== undefined && { numericalValue: job.patch.numericalValue }),
          ...(job.patch.markedForReview !== undefined && { markedForReview: job.patch.markedForReview }),
          visited: true,
          timeDeltaSeconds: job.timeDeltaSeconds,
        })
        queueRef.current.shift()
        inFlightRef.current = null
        setSaveStatus((s) => ({ ...s, lastSavedAt: Date.now(), pending: queueRef.current.length, failed: failedRef.current.length }))
      } catch {
        job.attempts += 1
        inFlightRef.current = null
        if (job.attempts >= MAX_SAVE_ATTEMPTS) {
          // park it — the header indicator offers a manual retry; grading
          // uses whatever the server last received.
          queueRef.current.shift()
          failedRef.current.push(job)
          syncSaveStatus('error')
        } else {
          syncSaveStatus('saving')
          await new Promise((r) => setTimeout(r, Math.min(1000 * Math.pow(2, job.attempts - 1), 8000)))
        }
      }
    }
    processingRef.current = false
    syncSaveStatus()
    const waiters = flushWaitersRef.current
    flushWaitersRef.current = []
    waiters.forEach((w) => w())
  }, [data.attemptId, syncSaveStatus])

  const enqueueSave = useCallback((examQuestionId: string, patch: Partial<AnswerState>) => {
    let timeDeltaSeconds = 0
    if (examQuestionId === currentIdRef.current) {
      timeDeltaSeconds = Math.min(Math.round((Date.now() - questionStartRef.current) / 1000), 600)
      questionStartRef.current = Date.now()
    }
    // coalesce into a queued (not in-flight) job for the same question —
    // latest field values win, time spent accumulates.
    const existing = queueRef.current.find((j) => j.id === examQuestionId && j !== inFlightRef.current)
    if (existing) {
      existing.patch = { ...existing.patch, ...patch }
      existing.timeDeltaSeconds = Math.min(existing.timeDeltaSeconds + timeDeltaSeconds, 600)
    } else {
      queueRef.current.push({ id: examQuestionId, patch, timeDeltaSeconds, attempts: 0 })
    }
    syncSaveStatus('saving')
    void processQueue()
  }, [processQueue, syncSaveStatus])

  const retryFailedSaves = useCallback(() => {
    const failed = failedRef.current
    failedRef.current = []
    for (const job of failed) queueRef.current.push({ ...job, attempts: 0 })
    syncSaveStatus('saving')
    void processQueue()
  }, [processQueue, syncSaveStatus])

  /** Wait (bounded) for the queue to drain — used before submit / exit. */
  const flushSaves = useCallback((timeoutMs: number) => {
    if (queueRef.current.length === 0 && !processingRef.current) return Promise.resolve()
    return Promise.race([
      new Promise<void>((resolve) => flushWaitersRef.current.push(resolve)),
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
    ])
  }, [])

  // ---- numerical debounce: save while typing, not only on blur ----
  const numTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingNumRef = useRef<{ id: string; value: string } | null>(null)
  const flushPendingNumerical = useCallback(() => {
    if (numTimerRef.current) { clearTimeout(numTimerRef.current); numTimerRef.current = null }
    const pending = pendingNumRef.current
    pendingNumRef.current = null
    if (pending) enqueueSave(pending.id, { numericalValue: pending.value })
  }, [enqueueSave])
  const scheduleNumericalSave = useCallback((id: string, value: string) => {
    pendingNumRef.current = { id, value }
    if (numTimerRef.current) clearTimeout(numTimerRef.current)
    numTimerRef.current = setTimeout(() => {
      numTimerRef.current = null
      const pending = pendingNumRef.current
      pendingNumRef.current = null
      if (pending) enqueueSave(pending.id, { numericalValue: pending.value })
    }, 800)
  }, [enqueueSave])
  useEffect(() => () => { if (numTimerRef.current) clearTimeout(numTimerRef.current) }, [])

  // mark visited on view (only once the paper is actually open)
  useEffect(() => {
    if (!started) return
    setAnswers((a) => (a[currentId]?.visited ? a : { ...a, [currentId]: { ...a[currentId], visited: true } }))
    questionStartRef.current = Date.now()
  }, [currentId, started])
  useEffect(() => { document.querySelector('#exam-question-scroll [data-slot="scroll-area-viewport"]')?.scrollTo({top:0}) }, [currentId])

  // countdown — frozen while paused (server clock is frozen too; Resume
  // shifts endsAtMs by the paused duration, so no client-side faking).
  useEffect(() => {
    if (paused) return
    const tick = () => setRemainingMs(endsAtMs - (Date.now() - (serverSkewRef.current ?? 0)))
    tick()
    const t = setInterval(tick, 1000)
    return () => clearInterval(t)
  }, [endsAtMs, paused])

  // low-time warnings at 5:00 and 1:00
  const warnedRef = useRef({ five: false, one: false })
  useEffect(() => {
    if (!started || paused || remainingMs <= 0) return
    if (remainingMs <= 60_000 && !warnedRef.current.one) {
      warnedRef.current.one = true
      toast({ title: '1 minute remaining', description: 'The paper will auto-submit at zero.', variant: 'destructive' })
    } else if (remainingMs <= 5 * 60_000 && !warnedRef.current.five) {
      warnedRef.current.five = true
      toast({ title: '5 minutes remaining', description: 'Check your marked-for-review questions.' })
    }
  }, [remainingMs, started, paused])

  // tab-switch / minimise warnings (timer keeps running regardless)
  const tabWarnPendingRef = useRef(false)
  useEffect(() => {
    if (!started || paused) return
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        tabWarnPendingRef.current = true
        setTabWarnings((n) => {
          const next = n + 1
          writeLocal(tabWarnKey, String(next))
          return next
        })
      } else if (tabWarnPendingRef.current) {
        tabWarnPendingRef.current = false
        toast({
          title: 'Tab switch detected',
          description: 'The exam timer kept running while you were away.',
          variant: 'destructive',
        })
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [started, paused, tabWarnKey])

  // Full screen: native element fullscreen where the browser allows it,
  // with an immersive edge-to-edge fallback where it does not (iPhone
  // Safari and some in-app WebViews have no element fullscreen at all,
  // so the old icon-only button silently did nothing there).
  useEffect(() => {
    const onChange = () => setIsFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])
  const enterFullscreen = useCallback(async () => {
    const el = runnerRef.current ?? document.documentElement
    const request = el.requestFullscreen?.bind(el)
      ?? (el as unknown as { webkitRequestFullscreen?: () => Promise<void> }).webkitRequestFullscreen?.bind(el)
    if (request) {
      try { await request(); return } catch { /* fall through to immersive */ }
    }
    setImmersive(true)
    toast({ title: 'Full screen on', description: 'This browser does not allow true fullscreen, so the test now fills the whole screen. Tap Exit full screen to go back.' })
  }, [])
  const exitFullscreen = useCallback(async () => {
    setImmersive(false)
    try { if (document.fullscreenElement) await document.exitFullscreen() } catch { /* already out */ }
  }, [])
  const toggleFullscreen = useCallback(async () => {
    if (document.fullscreenElement || immersive) await exitFullscreen()
    else await enterFullscreen()
  }, [immersive, enterFullscreen, exitFullscreen])
  const fullscreenActive = isFullscreen || immersive

  const doSubmit = useCallback(async () => {
    if (submittedRef.current) return
    submittedRef.current = true
    setSubmitting(true)
    flushPendingNumerical()
    await flushSaves(6000)
    if (failedRef.current.length > 0) {
      toast({
        title: `${failedRef.current.length} answer save(s) never reached the server`,
        description: 'Submitting with the last state the server received.',
        variant: 'destructive',
      })
    }
    try {
      const r = await api<{ totalMarks: number; maxMarks: number; status: string }>('/api/exam/submit', {
        attemptId: data.attemptId,
      })
      toast({
        title: `Submitted — ${r.totalMarks}/${r.maxMarks}`,
        description: r.status === 'expired' ? 'Auto-submitted at time limit.' : 'Opening your analysis…',
      })
      void exitFullscreen()
      onFinish(data.attemptId)
    } catch (e) {
      // retry with backoff — never hammer the endpoint every second
      submittedRef.current = false
      setSubmitting(false)
      submitRetryRef.current = Math.min((submitRetryRef.current ?? 0) + 1, 5)
      toast({ title: 'Submission failed', description: (e as Error).message, variant: 'destructive' })
    }
  }, [data.attemptId, onFinish, flushPendingNumerical, flushSaves, exitFullscreen])

  // auto-submit at zero (client trigger; server remains authoritative on grading).
  // Backoff so a failing submit is retried a few seconds apart, not every tick.
  const retryRef = useRef(0)
  const submitRetryRef = useRef(0)
  useEffect(() => {
    if (paused || remainingMs > 0 || submittedRef.current) return
    const delay = Math.min(1000 * Math.pow(2, retryRef.current), 8000)
    const t = setTimeout(() => {
      retryRef.current += 1
      doSubmit()
    }, delay)
    return () => clearTimeout(t)
  }, [remainingMs, doSubmit, paused])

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

  // ---- navigation / answer actions (plain functions over latest state) ----
  const currentAnswer = current ? answers[current.examQuestionId] : undefined
  const currentMarked = currentAnswer?.markedForReview ?? false

  const answerPatchFor = (id: string): Partial<AnswerState> => {
    const a = answersRef.current[id]
    const q = questions.find((x) => x.examQuestionId === id)
    if (!a || !q) return {}
    return q.question.type === 'numerical'
      ? { numericalValue: a.numericalValue }
      : { selectedOptions: a.selectedOptions }
  }

  const goTo = (id: string) => {
    if (!id || id === currentId) return
    flushPendingNumerical()
    // flush the outgoing question's time so palette-heavy users get honest
    // time analytics (the answer API upserts; visited-only rows are fine)
    enqueueSave(currentId, {})
    const target = questions.find((q) => q.examQuestionId === id)
    const outgoing = questions.find((q) => q.examQuestionId === currentId)
    if (outgoing) sectionPosRef.current[outgoing.section] = currentId
    if (target) {
      sectionPosRef.current[target.section] = id
      const idx = sections.findIndex((s) => s.key === target.section)
      if (idx >= 0) setSectionIdx(idx)
    }
    setCurrentId(id)
  }
  const switchSection = (i: number) => {
    const s = sections[i]
    if (!s) return
    const remembered = sectionPosRef.current[s.key]
    goTo(remembered && s.ids.includes(remembered) ? remembered : s.ids[0])
    setSectionIdx(i)
  }
  /** Advance in paper order, crossing into the next section at its boundary. */
  const advance = () => {
    const next = questions[currentIndex + 1]
    if (next) goTo(next.examQuestionId)
    else setSubmitOpen(true) // Save & Next on the last question = review & submit
  }
  const saveAndNext = () => {
    flushPendingNumerical()
    enqueueSave(currentId, answerPatchFor(currentId))
    advance()
  }
  const markAndNext = () => {
    flushPendingNumerical()
    const nextMarked = !currentMarked
    setAnswers((a) => ({ ...a, [currentId]: { ...a[currentId], markedForReview: nextMarked } }))
    enqueueSave(currentId, { ...answerPatchFor(currentId), markedForReview: nextMarked })
    advance()
  }
  const toggleMark = () => {
    const nextMarked = !currentMarked
    setAnswers((a) => ({ ...a, [currentId]: { ...a[currentId], markedForReview: nextMarked } }))
    enqueueSave(currentId, { ...answerPatchFor(currentId), markedForReview: nextMarked })
  }
  const clearResponse = () => {
    if (!current) return
    // cancel any debounced numerical save so it cannot resurrect the value
    if (numTimerRef.current) { clearTimeout(numTimerRef.current); numTimerRef.current = null }
    pendingNumRef.current = null
    const patch: Partial<AnswerState> = current.question.type === 'numerical' ? { numericalValue: '' } : { selectedOptions: [] }
    setAnswers((a) => ({ ...a, [currentId]: { ...a[currentId], ...patch } }))
    enqueueSave(currentId, patch)
  }
  const selectOption = (optIdx: number) => {
    if (!current) return
    const type = current.question.type
    if (type === 'mcq_single') {
      setAnswers((a) => ({ ...a, [currentId]: { ...a[currentId], selectedOptions: [optIdx] } }))
      enqueueSave(currentId, { selectedOptions: [optIdx] })
    } else if (type === 'mcq_multi') {
      const cur = answersRef.current[currentId]?.selectedOptions ?? []
      const next = cur.includes(optIdx) ? cur.filter((i) => i !== optIdx) : [...cur, optIdx].sort((a, b) => a - b)
      setAnswers((a) => ({ ...a, [currentId]: { ...a[currentId], selectedOptions: next } }))
      enqueueSave(currentId, { selectedOptions: next })
    }
  }

  const toggleBookmark = async () => {
    if (!current || bookmarkBusy) return
    setBookmarkBusy(true)
    try {
      // same payload as QuestionCard: POST /api/bookmarks { questionId }
      const r = await api<{ bookmarked: boolean }>('/api/bookmarks', { questionId: current.question.id })
      setBookmarks((b) => ({ ...b, [current.question.id]: r.bookmarked }))
      toast({ title: r.bookmarked ? 'Bookmarked' : 'Bookmark removed' })
    } catch (e) {
      const message = (e as Error).message
      toast({
        title: /sign|auth|unauthor|login/i.test(message) ? 'Sign in to bookmark questions' : 'Could not bookmark',
        description: message,
        variant: 'destructive',
      })
    } finally {
      setBookmarkBusy(false)
    }
  }

  const saveAndExit = async () => {
    setExiting(true)
    flushPendingNumerical()
    enqueueSave(currentId, answerPatchFor(currentId))
    await flushSaves(4000)
    // No attemptId => MockView returns to the list without opening a result.
    // The attempt stays in_progress server-side and resumes on re-entry
    // (a paused attempt auto-resumes on Start, shifting its deadline);
    // exiting unpaused leaves the timer running.
    void exitFullscreen()
    onFinish()
  }

  // ---- pause / resume (self-paced & custom tests only) ----
  // Contract: POST /api/exam/start/pause { attemptId, action: 'pause'|'resume' }
  // pause  -> { ok, paused: true, pausedAt, pauseCount?, remainingSeconds }
  // resume -> { ok, paused: false, endsAt (shifted), shiftedSeconds, remainingSeconds }
  // 403 for timed mocks, 409 if not in progress / not paused, 429 at 10 pauses.
  const pauseExam = useCallback(async () => {
    if (!pausable || pausedRef.current || pauseBusy) return
    setPauseBusy(true)
    try {
      // Flush answers first so nothing is stranded client-side while paused.
      flushPendingNumerical()
      enqueueSave(currentIdRef.current, {})
      await flushSaves(4000)
      const r = await api<{ paused: boolean; remainingSeconds?: number }>('/api/exam/start/pause', {
        attemptId: data.attemptId, action: 'pause',
      })
      if (typeof r.remainingSeconds === 'number') setRemainingMs(r.remainingSeconds * 1000)
      setPaused(true)
      toast({ title: 'Test paused', description: 'The clock is frozen — paused time does not count.' })
    } catch (e) {
      toast({ title: 'Could not pause', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setPauseBusy(false)
    }
  }, [pausable, pauseBusy, data.attemptId, flushPendingNumerical, enqueueSave, flushSaves])

  const resumeExam = useCallback(async () => {
    if (pauseBusy) return
    setPauseBusy(true)
    try {
      const r = await api<{ paused: boolean; endsAt?: string; remainingSeconds?: number; shiftedSeconds?: number }>(
        '/api/exam/start/pause', { attemptId: data.attemptId, action: 'resume' }
      )
      // Adopt the server-shifted deadline; remainingSeconds is the fallback.
      const shifted = r.endsAt ? new Date(r.endsAt).getTime() : NaN
      if (Number.isFinite(shifted)) {
        setEndsAtMs(shifted)
        setRemainingMs(shifted - (Date.now() - (serverSkewRef.current ?? 0)))
      } else if (typeof r.remainingSeconds === 'number') {
        setEndsAtMs(Date.now() - (serverSkewRef.current ?? 0) + r.remainingSeconds * 1000)
        setRemainingMs(r.remainingSeconds * 1000)
      }
      questionStartRef.current = Date.now()
      setPaused(false)
      toast({
        title: 'Test resumed',
        description: r.shiftedSeconds ? `Deadline shifted by ${Math.round(r.shiftedSeconds / 60)} min of paused time.` : 'Clock running again.',
      })
    } catch (e) {
      toast({ title: 'Could not resume', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setPauseBusy(false)
    }
  }, [pauseBusy, data.attemptId])

  // ---- keyboard shortcuts ----
  const keyActionsRef = useRef<(e: KeyboardEvent) => void>(() => {})
  keyActionsRef.current = (e: KeyboardEvent) => {
    if (!startedRef.current || pausedRef.current || submitOpen || exitOpen || helpOpen) return
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const target = e.target as HTMLElement | null
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return
    if (!current) return
    const key = e.key
    if (/^[1-6]$/.test(key)) {
      const opt = current.question.options[parseInt(key, 10) - 1]
      if (opt) { selectOption(opt.idx); e.preventDefault() }
    } else if (key === 'ArrowRight') {
      const next = questions[currentIndex + 1]
      if (next) { goTo(next.examQuestionId); e.preventDefault() }
    } else if (key === 'ArrowLeft') {
      const prev = questions[currentIndex - 1]
      if (prev) { goTo(prev.examQuestionId); e.preventDefault() }
    } else if (key === 's' || key === 'S') { saveAndNext(); e.preventDefault() }
    else if (key === 'm' || key === 'M') { toggleMark(); e.preventDefault() }
    else if (key === 'c' || key === 'C') { clearResponse(); e.preventDefault() }
    else if (key === 'b' || key === 'B') { void toggleBookmark(); e.preventDefault() }
    else if ((key === 'p' || key === 'P') && pausable) { void pauseExam(); e.preventDefault() }
    else if (key === 'f' || key === 'F') { void toggleFullscreen(); e.preventDefault() }
    else if (key === '?') { setHelpOpen(true); e.preventDefault() }
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keyActionsRef.current(e)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // NTA-style HH:MM:SS (180 minutes rendered as 2:59:58, not 179:58)
  const hh = Math.max(0, Math.floor(remainingMs / 3600000))
  const mm = Math.max(0, Math.floor((remainingMs % 3600000) / 60000))
  const ss = Math.max(0, Math.floor((remainingMs % 60000) / 1000))
  const timeLabel = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`
  const lowTime = !paused && remainingMs < 5 * 60 * 1000

  if (!current) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background bg-[radial-gradient(60rem_30rem_at_50%_-10%,rgba(99,102,241,0.18),transparent_65%)] p-6 text-center">
        <p className="text-lg font-medium">This test has no questions.</p>
        <button className="min-h-11 rounded-full px-4 text-sm font-semibold text-indigo-600 underline-offset-4 hover:underline dark:text-cyan-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-background" onClick={() => onFinish()}>Back to mock tests</button>
      </div>
    )
  }

  if (!started) {
    return (
      <ExamInstructions
        title={data.exam.title}
        patternName={data.exam.pattern.name}
        durationMinutes={data.exam.durationMinutes}
        totalQuestions={questions.length}
        sections={sections.map((s) => ({ label: s.label, count: s.ids.length, maxMarks: sectionMaxMarks.get(s.key) }))}
        pausable={pausable}
        warnings={data.warnings}
        optionalNumerical={data.optionalNumerical}
        marking={marking}
        maxMarks={maxMarks}
        typeCounts={typeCounts}
        timeLabel={timeLabel}
        lowTime={lowTime}
        resumed={resumed}
        answeredCount={counts.answered + counts.answeredMarked}
        onStart={(fullscreen) => {
          try { sessionStorage.setItem(ackKey, '1') } catch { /* ignore */ }
          questionStartRef.current = Date.now()
          setStarted(true)
          // Must run inside this tap/click for the browser to allow it;
          // the runner root mounts on the next paint, so retry once then.
          if (fullscreen) {
            void enterFullscreen()
            requestAnimationFrame(() => { if (!document.fullscreenElement) void enterFullscreen() })
          }
        }}
      />
    )
  }

  const q = current.question
  const bookmarked = bookmarks[q.id] ?? false
  const headerBtn = 'flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-border/80 bg-background/40 text-muted-foreground backdrop-blur transition-[color,background-color,border-color,box-shadow,transform] duration-200 motion-reduce:transition-none hover:-translate-y-px hover:border-indigo-400/50 hover:text-foreground motion-reduce:hover:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-background'

  return (
    <div ref={runnerRef} data-fullscreen={fullscreenActive || undefined} className="fixed inset-0 z-[60] flex h-[100dvh] flex-col overflow-hidden bg-background bg-[radial-gradient(70rem_34rem_at_15%_-10%,rgba(99,102,241,0.16),transparent_60%),radial-gradient(55rem_28rem_at_95%_0%,rgba(34,211,238,0.10),transparent_60%)]">
      {/* exam header */}
      <header className="z-20 shrink-0 border-b border-border/70 bg-card/80 shadow-[0_14px_40px_-26px_rgba(15,23,42,0.55)] backdrop-blur-xl">
        <div className={cn('mx-auto flex min-h-16 w-full flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-2.5 sm:px-4', fullscreenActive ? 'max-w-none' : 'max-w-7xl')}>
          <div className="flex min-w-0 items-center gap-3">
            <span className="max-w-[180px] truncate font-display text-base font-bold tracking-tight min-[420px]:max-w-[260px] sm:max-w-none">{data.exam.title}</span>
            <Badge variant="outline" className="hidden rounded-full border-amber-400/40 bg-amber-400/10 font-semibold text-amber-700 dark:text-amber-300 md:inline-flex">{data.exam.pattern.name}</Badge>
            {/* autosave status */}
            {saveStatus.state === 'error' ? (
              <button
                type="button"
                onClick={retryFailedSaves}
                className="flex min-h-10 items-center gap-1.5 rounded-full border border-rose-500/50 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-700 dark:text-rose-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                title="Some answers could not be saved — click to retry"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Save failed ({saveStatus.failed}) — retry</span>
                <span className="sm:hidden">{saveStatus.failed}</span>
              </button>
            ) : (
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground" role="status" aria-live="polite">
                {saveStatus.state === 'saving' ? (
                  <><Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" /><span className="hidden sm:inline">Saving…</span></>
                ) : saveStatus.state === 'saved' && saveStatus.lastSavedAt ? (
                  <><Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span className="hidden sm:inline">Saved {new Date(saveStatus.lastSavedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span></>
                ) : (
                  <span className="hidden sm:inline">Autosave on</span>
                )}
              </span>
            )}
            {tabWarnings > 0 && (
              <span className="flex min-h-9 items-center gap-1 rounded-full border border-amber-500/50 bg-amber-500/10 px-2.5 py-1 text-xs font-bold text-amber-700 dark:text-amber-300" title="Tab switches / minimises during this attempt">
                <AlertTriangle className="h-3.5 w-3.5" /> {tabWarnings}
              </span>
            )}
          </div>
          <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
            <div className="flex items-center rounded-full border border-border/80 bg-background/40 p-0.5 backdrop-blur" role="group" aria-label="Question font size">
              <button type="button" className="flex h-9 w-9 items-center justify-center rounded-full text-xs font-bold text-muted-foreground hover:bg-indigo-500/10 hover:text-foreground disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                disabled={fontScaleIdx === 0} aria-label="Decrease font size"
                onClick={() => { const i = Math.max(0, fontScaleIdx - 1); setFontScaleIdx(i); writeLocal('jee-nexus:exam-font-scale', String(FONT_SCALES[i])) }}>
                A−
              </button>
              <button type="button" className="flex h-9 w-9 items-center justify-center rounded-full text-sm font-bold text-muted-foreground hover:bg-indigo-500/10 hover:text-foreground disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                disabled={fontScaleIdx === FONT_SCALES.length - 1} aria-label="Increase font size"
                onClick={() => { const i = Math.min(FONT_SCALES.length - 1, fontScaleIdx + 1); setFontScaleIdx(i); writeLocal('jee-nexus:exam-font-scale', String(FONT_SCALES[i])) }}>
                A+
              </button>
            </div>
            <button type="button" className={cn(headerBtn, calcOpen && 'border-transparent bg-gradient-to-r from-indigo-700 to-cyan-700 text-white shadow-md shadow-indigo-500/25')} onClick={() => setCalcOpen((o) => !o)} aria-label="Toggle calculator" title="Calculator">
              <Calculator className="h-4 w-4" />
            </button>
            <button type="button" className={cn(headerBtn, scratchOpen && 'border-transparent bg-gradient-to-r from-indigo-700 to-cyan-700 text-white shadow-md shadow-indigo-500/25')} onClick={() => setScratchOpen((o) => !o)} aria-label="Toggle rough-work scratchpad" title="Rough work">
              <NotebookPen className="h-4 w-4" />
            </button>
            <button type="button" className={headerBtn} onClick={() => setHelpOpen(true)} aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)">
              <Keyboard className="h-4 w-4" />
            </button>
            <button type="button" onClick={() => void toggleFullscreen()} aria-pressed={fullscreenActive}
              aria-label={fullscreenActive ? 'Exit full screen' : 'Full screen'}
              title={fullscreenActive ? 'Exit full screen (F)' : 'Full screen (F)'}
              className={cn('flex h-10 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-bold backdrop-blur transition-[color,background-color,border-color,box-shadow,transform] duration-200 motion-reduce:transition-none hover:-translate-y-px motion-reduce:hover:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                fullscreenActive ? 'border-transparent bg-gradient-to-r from-indigo-700 to-cyan-700 text-white shadow-md shadow-indigo-500/25' : 'border-border/80 bg-background/40 text-muted-foreground hover:border-indigo-400/50 hover:text-foreground')}>
              {fullscreenActive ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
              <span className="hidden min-[420px]:inline">{fullscreenActive ? 'Exit full screen' : 'Full screen'}</span>
            </button>
            {pausable && (
              <Button variant="outline" size="sm" className="h-10 whitespace-normal rounded-full border-border/80 bg-background/40 backdrop-blur hover:border-indigo-400/50 hover:bg-indigo-500/[0.06] focus-visible:ring-2 focus-visible:ring-cyan-400/70" onClick={() => void pauseExam()} disabled={pauseBusy || paused}
                title="Pause this self-paced test — the server clock freezes (P)">
                {pauseBusy ? <Loader2 className="mr-1.5 h-4 w-4 motion-safe:animate-spin" /> : <Pause className="mr-1.5 h-4 w-4" />} Pause
              </Button>
            )}
            <Button variant="outline" size="sm" className="h-10 whitespace-normal rounded-full border-border/80 bg-background/40 backdrop-blur hover:border-indigo-400/50 hover:bg-indigo-500/[0.06] focus-visible:ring-2 focus-visible:ring-cyan-400/70" onClick={() => setExitOpen(true)}
              title={pausable ? 'Save progress and leave — pause first to freeze the clock' : 'Save progress and leave — the timer keeps running'}>
              <LogOut className="mr-1.5 h-4 w-4" /> Save &amp; Exit
            </Button>
            <div role="timer" aria-label={`Time remaining ${timeLabel}`} className={cn('flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border px-4 py-2 font-mono text-base font-bold tabular-nums shadow-md',
              lowTime ? 'motion-safe:animate-pulse border-rose-500/60 bg-rose-500/15 text-rose-700 shadow-rose-500/15 dark:text-rose-300' : 'border-transparent bg-gradient-to-r from-indigo-700 to-cyan-700 text-white shadow-indigo-500/25')}>
              <Timer className="h-4 w-4" />
              {timeLabel}
            </div>
          </div>
        </div>
      </header>

      <div className={cn('mx-auto flex min-h-0 w-full flex-1 gap-4 overflow-hidden', fullscreenActive ? 'max-w-none p-2 sm:p-3' : 'max-w-7xl p-3 sm:p-4')}>
        {/* question column */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* section tabs */}
          <div className="mb-3 flex flex-wrap gap-1.5 rounded-[1.5rem] border border-border/60 bg-card/50 p-1.5 backdrop-blur sm:rounded-full">
            {sections.map((s, i) => (
              <button
                key={s.key}
                type="button"
                onClick={() => switchSection(i)}
                aria-pressed={sectionIdx === i}
                className={cn('min-h-11 flex-1 whitespace-normal break-words rounded-full border px-4 py-2 text-sm font-bold sm:flex-none transition-[color,background-color,border-color,box-shadow,transform] duration-200 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                  sectionIdx === i ? 'border-indigo-400/60 bg-gradient-to-r from-indigo-500/[0.18] to-cyan-500/[0.12] shadow-md shadow-indigo-500/10' : 'border-transparent text-muted-foreground hover:bg-background/60 hover:text-foreground')}
                style={sectionIdx === i ? { color: SUBJECT_COLORS[s.key], borderColor: SUBJECT_COLORS[s.key] } : undefined}
              >
                {s.label} <span className="ml-1 text-xs opacity-70">({s.ids.length})</span>
              </button>
            ))}
          </div>

          {/* question card */}
          <ScrollArea id="exam-question-scroll" className="min-h-0 flex-1 rounded-[1.75rem] border border-border/70 bg-card/70 bg-gradient-to-br from-indigo-500/[0.07] via-transparent to-cyan-500/[0.05] shadow-[0_20px_55px_-28px_rgba(15,23,42,0.55)] backdrop-blur-xl p-5 sm:p-7">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span className="rounded-full bg-gradient-to-r from-indigo-700 to-cyan-700 px-3 py-1 font-bold text-white shadow-md shadow-indigo-500/20">Question {currentIndex + 1} of {questions.length}</span>
              {/* subject/section + type only — chapter/source stay hidden in exam mode */}
              <span className="flex items-center gap-1.5">{sections[sectionIdx]?.label} · {typeLabel(q.type, marking)} <DifficultyTag difficulty={q.difficulty} /></span>
              <span className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={toggleMark}
                  aria-pressed={currentMarked}
                  className={cn('flex min-h-10 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-bold transition-[color,background-color,border-color,box-shadow,transform] duration-200 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                    currentMarked ? 'border-violet-500/60 bg-violet-500/20 text-violet-700 shadow-md shadow-violet-500/10 dark:border-violet-400/60 dark:text-violet-200' : 'border-border/80 bg-background/40 hover:border-violet-400/60')}
                  title="Mark / unmark for review (M)"
                >
                  <Flag className={cn('h-3.5 w-3.5', currentMarked && 'fill-current')} />
                  {currentMarked ? 'Marked' : 'Mark'}
                </button>
                <button
                  type="button"
                  onClick={toggleBookmark}
                  disabled={bookmarkBusy}
                  aria-pressed={bookmarked}
                  className={cn('flex min-h-10 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-bold transition-[color,background-color,border-color,box-shadow,transform] duration-200 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-50',
                    bookmarked ? 'border-amber-500/60 bg-amber-400/20 text-amber-800 shadow-md shadow-amber-500/10 dark:border-amber-400/60 dark:text-amber-200' : 'border-border/80 bg-background/40 hover:border-amber-400/60')}
                  title="Bookmark this question (B)"
                >
                  {bookmarked ? <BookmarkCheck className="h-3.5 w-3.5" /> : <Bookmark className="h-3.5 w-3.5" />}
                  {bookmarked ? 'Bookmarked' : 'Bookmark'}
                </button>
              </span>
            </div>
            {/* original-paper scans are the authoritative rendering; plain
                diagrams render alongside the text instead */}
            {(() => {
              const hasScan = q.images.some((img) => img.isOriginalExamImage)
              return (
                <>
                  {hasScan && (
                    <div className="mb-3 flex flex-wrap items-center gap-2">
                      <span className="rounded-full border border-amber-400/40 bg-amber-400/10 px-3 py-1 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                        Original paper scan — the exact printed question
                      </span>
                    </div>
                  )}
                  {q.images.filter((img) => !/^option\s*[a-d]$/i.test(img.caption ?? '')).map((img, i) => (
                    <figure key={i}>
                      <img src={img.url} alt={img.altText} className="mx-auto my-3 max-h-[560px] w-auto max-w-full rounded-2xl border border-border/70 bg-background/30 p-2" loading="lazy" />
                      {img.caption && <figcaption className="pb-1 text-center text-[11px] text-muted-foreground">{img.caption}</figcaption>}
                    </figure>
                  ))}
                  {hasScan ? (
                    <details className="mb-2">
                      <summary className="flex min-h-11 cursor-pointer select-none items-center rounded-full px-3 text-xs font-semibold text-muted-foreground hover:bg-indigo-500/[0.07] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-background">
                        View extracted text (for copy / search)
                      </summary>
                      <div className="mt-2 whitespace-pre-wrap break-words leading-relaxed text-muted-foreground" style={{ fontSize: 14 * fontScale }}><MathText text={q.text} /></div>
                    </details>
                  ) : (
                    <div className="min-w-0 break-words leading-relaxed" style={{ fontSize: 15 * fontScale }}><MathText text={q.text} /></div>
                  )}
                </>
              )
            })()}

            {(q.type === 'mcq_single' || q.type === 'mcq_multi') && (
              <div className="mt-6 space-y-3">
                {q.type === 'mcq_multi' && (
                  <p className="text-xs text-muted-foreground">One or more options may be correct — {marking.mcqMulti.partial ? 'partial marking applies' : 'all correct options are required'}{marking.mcqMulti.incorrect === 0 ? ', no negative marking' : `, ${fmtMarks(marking.mcqMulti.incorrect)} if any wrong option is chosen`}.</p>
                )}
                {q.options.map((opt) => {
                  const sel = currentAnswerIncludes(answers, currentId, opt.idx)
                  return (
                    <label key={opt.idx} className={cn('flex min-h-[3.75rem] cursor-pointer items-start gap-3 rounded-[1.25rem] border px-4 py-3.5 transition-[color,background-color,border-color,box-shadow,transform] duration-200 motion-reduce:transition-none focus-within:ring-2 focus-within:ring-cyan-400/80 focus-within:ring-offset-2 focus-within:ring-offset-background',
                      sel ? 'border-indigo-400/70 bg-gradient-to-r from-indigo-500/[0.16] to-cyan-500/[0.08] shadow-lg shadow-indigo-500/10 ring-1 ring-indigo-400/40' : 'border-border/80 bg-background/30 backdrop-blur hover:-translate-y-px hover:border-indigo-400/50 hover:bg-indigo-500/[0.04] motion-reduce:hover:translate-y-0')}
                      style={{ fontSize: 14 * fontScale }}>
                      <input
                        type={q.type === 'mcq_single' ? 'radio' : 'checkbox'}
                        name={`exam-${currentId}`}
                        checked={sel}
                        onChange={() => selectOption(opt.idx)}
                        className="mt-1.5 h-4 w-4 shrink-0 accent-indigo-500"
                      />
                      <span className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-full border font-mono text-sm font-bold', sel ? 'border-transparent bg-gradient-to-r from-indigo-700 to-cyan-700 text-white shadow-md shadow-indigo-500/25' : 'border-border/80 bg-background/60 text-muted-foreground')}>{OPTION_LABELS[opt.idx]}</span>
                      <span className="min-w-0 flex-1 leading-relaxed">{(() => { const img = q.images.find((im) => new RegExp(`^option\\s*${OPTION_LABELS[opt.idx]}$`, 'i').test(im.caption ?? '')); return img ? <img src={img.url} alt={img.altText} loading="lazy" className="h-28 w-full max-w-80 rounded-2xl border border-border/80 bg-white object-contain p-1.5 shadow-sm sm:h-36" /> : <MathText option text={opt.text} /> })()}</span>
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
                  onChange={(e) => {
                    const value = e.target.value
                    setAnswers((a) => ({ ...a, [currentId]: { ...a[currentId], numericalValue: value } }))
                    scheduleNumericalSave(currentId, value)
                  }}
                  onBlur={flushPendingNumerical}
                  className="mt-2 h-14 w-full max-w-[260px] rounded-2xl border-border/80 bg-background/50 px-4 font-mono text-lg font-bold shadow-inner focus-visible:ring-cyan-400/60"
                />
                <p className="mt-1.5 text-xs text-muted-foreground">Saves automatically as you type.</p>
              </div>
            )}
          </ScrollArea>

          {/* action bar (NTA layout) */}
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-[1.5rem] border border-border/70 bg-card/75 p-2 shadow-[0_18px_45px_-26px_rgba(15,23,42,0.55)] backdrop-blur-xl">
            <Button variant="outline" className="h-auto min-h-11 flex-1 whitespace-normal break-words px-3 py-2 leading-tight sm:flex-none rounded-full border-border/80 bg-background/40 backdrop-blur hover:border-indigo-400/50 hover:bg-indigo-500/[0.06] focus-visible:ring-2 focus-visible:ring-cyan-400/70" onClick={() => { const prev = questions[currentIndex - 1]; if (prev) goTo(prev.examQuestionId) }} disabled={currentIndex === 0}>
              <ChevronLeft className="mr-1 h-4 w-4" /> Previous
            </Button>
            <Button variant="outline" className="h-auto min-h-11 flex-1 whitespace-normal break-words px-3 py-2 leading-tight sm:flex-none rounded-full border-border/80 bg-background/40 backdrop-blur hover:border-indigo-400/50 hover:bg-indigo-500/[0.06] focus-visible:ring-2 focus-visible:ring-cyan-400/70" onClick={markAndNext}>
              <Flag className={cn('mr-1 h-4 w-4', currentMarked && 'fill-current')} />
              {currentMarked ? 'Unmark & Next' : 'Mark for Review & Next'}
            </Button>
            <Button variant="outline" className="h-auto min-h-11 flex-1 whitespace-normal break-words px-3 py-2 leading-tight sm:flex-none rounded-full border-border/80 bg-background/40 backdrop-blur hover:border-indigo-400/50 hover:bg-indigo-500/[0.06] focus-visible:ring-2 focus-visible:ring-cyan-400/70" onClick={clearResponse}>
              <Eraser className="mr-1 h-4 w-4" /> Clear Response
            </Button>
            <div role="timer" aria-label={`Time remaining ${timeLabel}`} className={cn('flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-2 font-mono text-sm font-bold tabular-nums', lowTime ? 'border-rose-500/60 bg-rose-500/15 text-rose-700 dark:text-rose-300' : 'border-border/80 bg-background/50')}><Timer className="h-4 w-4" />{timeLabel}</div>
            <Button className="h-auto min-h-11 flex-1 whitespace-normal break-words px-4 py-2 leading-tight sm:flex-none rounded-full border-0 bg-gradient-to-r from-indigo-700 via-indigo-600 to-cyan-700 font-semibold text-white shadow-lg shadow-indigo-500/25 hover:from-indigo-600 hover:to-cyan-700 focus-visible:ring-2 focus-visible:ring-cyan-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-background" onClick={saveAndNext}>
              <Save className="mr-1 h-4 w-4" /> {currentIndex === questions.length - 1 ? 'Save & Review Submit' : 'Save & Next'}
            </Button>
          </div>
        </div>

        {/* palette sidebar (desktop) */}
        <aside className="hidden w-[308px] shrink-0 flex-col overflow-hidden rounded-[1.75rem] border border-border/70 bg-card/70 bg-gradient-to-br from-indigo-500/[0.07] via-transparent to-cyan-500/[0.05] shadow-[0_20px_55px_-28px_rgba(15,23,42,0.55)] backdrop-blur-xl lg:flex" aria-label="Question palette">
          <div className="border-b border-border/70 bg-background/25 px-4 py-3.5">
            <div className="grid grid-cols-2 gap-2 text-[11px] font-medium">
              <Legend color="border border-emerald-600/50 bg-emerald-500/25 dark:border-emerald-400/50" label={`Answered (${counts.answered})`} />
              <Legend color="border border-rose-600/50 bg-rose-500/25 dark:border-rose-400/50" label={`Not answered (${counts.notAnswered})`} />
              <Legend color="border border-violet-600/50 bg-violet-500/25 dark:border-violet-400/50" label={`Marked (${counts.marked})`} />
              <Legend color="border border-violet-600/50 bg-violet-500/25 ring-2 ring-emerald-500 dark:border-violet-400/50 dark:ring-emerald-400" label={`Ans+Marked (${counts.answeredMarked})`} />
              <Legend color="border border-border bg-muted" label={`Not visited (${counts.notVisited})`} />
            </div>
          </div>
          <ScrollArea className="flex-1 p-4">
            <div className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground"><span aria-hidden className="h-1.5 w-6 rounded-full bg-gradient-to-r from-indigo-700 to-cyan-700" />
              {sections[sectionIdx].label}
            </div>
            <div className="grid grid-cols-5 gap-2">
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
                      'relative flex aspect-square min-h-11 w-full items-center justify-center rounded-2xl border text-sm font-bold tabular-nums shadow-sm transition-[color,background-color,border-color,box-shadow,transform] duration-200 motion-reduce:transition-none motion-safe:hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                      a?.markedForReview && has && 'border-violet-500/70 bg-violet-500/30 text-violet-800 ring-2 ring-emerald-500 dark:border-violet-400/70 dark:text-violet-100 dark:ring-emerald-400',
                      a?.markedForReview && !has && 'border-violet-500/70 bg-violet-500/30 text-violet-800 dark:border-violet-400/70 dark:text-violet-100',
                      !a?.markedForReview && has && 'border-emerald-500/70 bg-emerald-500/30 text-emerald-800 dark:border-emerald-400/70 dark:text-emerald-100',
                      !a?.markedForReview && a?.visited && !has && 'border-rose-500/70 bg-rose-500/25 text-rose-800 dark:border-rose-400/70 dark:text-rose-100',
                      !a?.visited && 'border-border/80 bg-muted/70 text-muted-foreground',
                      id === currentId && 'ring-2 ring-cyan-400 ring-offset-2 ring-offset-card'
                    )}
                  >
                    {num}
                  </button>
                )
              })}
            </div>
          </ScrollArea>
          <div className="border-t border-border/70 bg-background/25 p-4">
            <Button className="h-auto min-h-12 w-full whitespace-normal rounded-full font-bold shadow-lg shadow-rose-500/20" variant="destructive" onClick={() => setSubmitOpen(true)}>
              <FileCheck className="mr-2 h-4 w-4" /> Submit exam
            </Button>
          </div>
        </aside>
      </div>

      {/* mobile palette */}
      <div className="mx-3 mb-3 rounded-[1.5rem] border border-border/70 bg-card/80 p-2.5 shadow-[0_18px_45px_-26px_rgba(15,23,42,0.55)] backdrop-blur-xl lg:hidden">
        <details>
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-center rounded-full bg-gradient-to-r from-indigo-500/[0.12] to-cyan-500/[0.08] px-4 text-center text-sm font-bold text-indigo-700 dark:text-cyan-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-background">
            Question palette · {counts.answered + counts.answeredMarked} answered · {counts.marked + counts.answeredMarked} marked
          </summary>
          <div className="mt-3 grid grid-cols-5 gap-2 sm:grid-cols-6">
            {questions.map((x, i) => {
              const a = answers[x.examQuestionId]
              const has = a && (a.selectedOptions.length > 0 || a.numericalValue.trim() !== '')
              return (
                <button key={x.examQuestionId} type="button" onClick={() => goTo(x.examQuestionId)}
                  className={cn('flex min-h-11 items-center justify-center rounded-2xl border text-sm font-bold tabular-nums shadow-sm transition-[color,background-color,border-color,box-shadow,transform] duration-200 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                    a?.markedForReview && has && 'border-violet-500/70 bg-violet-500/30 text-violet-800 ring-2 ring-emerald-500 dark:border-violet-400/70 dark:text-violet-100 dark:ring-emerald-400',
                    a?.markedForReview && !has && 'border-violet-500/70 bg-violet-500/30 text-violet-800 dark:border-violet-400/70 dark:text-violet-100',
                    !a?.markedForReview && has && 'border-emerald-500/70 bg-emerald-500/30 text-emerald-800 dark:border-emerald-400/70 dark:text-emerald-100',
                    !a?.markedForReview && a?.visited && !has && 'border-rose-500/70 bg-rose-500/25 text-rose-800 dark:border-rose-400/70 dark:text-rose-100',
                    !a?.visited && 'border-border/80 bg-muted/70 text-muted-foreground',
                    x.examQuestionId === currentId && 'ring-2 ring-cyan-400 ring-offset-2 ring-offset-background')}>
                  {i + 1}
                </button>
              )
            })}
          </div>
          <Button className="mt-3 h-auto min-h-12 w-full whitespace-normal rounded-full font-bold shadow-lg shadow-rose-500/20" variant="destructive" onClick={() => setSubmitOpen(true)}>
            <FileCheck className="mr-2 h-4 w-4" /> Submit exam
          </Button>
        </details>
      </div>

      {calcOpen && <ExamCalculator onClose={() => setCalcOpen(false)} />}
      {scratchOpen && <ExamScratchpad attemptId={data.attemptId} onClose={() => setScratchOpen(false)} />}

      {/* paused overlay — paper hidden, countdown frozen, server clock frozen */}
      {paused && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center overflow-y-auto bg-background/90 bg-[radial-gradient(50rem_26rem_at_50%_0%,rgba(99,102,241,0.22),transparent_65%)] p-4 backdrop-blur-md" role="dialog" aria-modal="true" aria-label="Test paused">
          <div className="w-full max-w-md rounded-[1.75rem] border border-border/70 bg-card/70 bg-gradient-to-br from-indigo-500/[0.07] via-transparent to-cyan-500/[0.05] shadow-[0_20px_55px_-28px_rgba(15,23,42,0.55)] backdrop-blur-xl p-6 text-center sm:p-8">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-[1.25rem] bg-gradient-to-br from-amber-700 to-orange-700 text-white shadow-lg shadow-amber-500/25">
              <Pause className="h-7 w-7" />
            </div>
            <h2 className="text-xl font-bold">Test paused</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              The server clock is frozen — paused time does not count against you.
              Resume shifts your deadline by the time you were away.
            </p>
            <div className="mx-auto mt-4 flex w-fit max-w-full flex-wrap items-center justify-center gap-2 rounded-full border border-transparent bg-gradient-to-r from-indigo-700 to-cyan-700 px-5 py-2.5 font-mono text-lg font-bold tabular-nums text-white shadow-lg shadow-indigo-500/25">
              <Timer className="h-5 w-5" /> {timeLabel}
              <span className="font-sans text-xs font-medium">remaining</span>
            </div>
            <p className="mt-3 text-xs text-muted-foreground">
              {counts.answered + counts.answeredMarked} of {questions.length} answered · answers autosaved
            </p>
            <Button className="mt-5 h-auto min-h-12 w-full whitespace-normal text-base rounded-full border-0 bg-gradient-to-r from-indigo-700 via-indigo-600 to-cyan-700 font-semibold text-white shadow-lg shadow-indigo-500/25 hover:from-indigo-600 hover:to-cyan-700 focus-visible:ring-2 focus-visible:ring-cyan-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-background" onClick={() => void resumeExam()} disabled={pauseBusy}>
              {pauseBusy ? <Loader2 className="mr-2 h-5 w-5 motion-safe:animate-spin" /> : <Play className="mr-2 h-5 w-5" />}
              {pauseBusy ? 'Resuming…' : 'Resume test'}
            </Button>
            <Button variant="ghost" className="mt-2 h-auto min-h-11 w-full whitespace-normal rounded-full font-semibold" onClick={saveAndExit} disabled={exiting || pauseBusy}>
              <LogOut className="mr-1.5 h-4 w-4" /> {exiting ? 'Saving…' : 'Save & exit (stays paused)'}
            </Button>
          </div>
        </div>
      )}

      {/* submit confirmation (NTA-style) */}
      <Dialog open={submitOpen} onOpenChange={setSubmitOpen}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-[1.75rem] border-border/70 bg-card/95 shadow-2xl backdrop-blur-xl">
          <DialogHeader>
            <DialogTitle>Submit examination?</DialogTitle>
            <DialogDescription>Please review your attempt summary before final submission.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-1 gap-2 text-sm min-[420px]:grid-cols-2">
            <SummaryRow label="Answered" value={counts.answered} className="text-emerald-700 dark:text-emerald-300" />
            <SummaryRow label="Not answered" value={counts.notAnswered} className="text-rose-700 dark:text-rose-300" />
            <SummaryRow label="Marked for review" value={counts.marked} className="text-violet-700 dark:text-violet-300" />
            <SummaryRow label="Answered + marked" value={counts.answeredMarked} className="text-violet-700 dark:text-violet-300" />
            <SummaryRow label="Not visited" value={counts.notVisited} className="text-muted-foreground" />
            <SummaryRow label="Time remaining" value={timeLabel} className="text-primary" />
            {tabWarnings > 0 && <SummaryRow label="Tab-switch warnings" value={tabWarnings} className="text-amber-700 dark:text-amber-300" />}
            {(saveStatus.pending > 0 || saveStatus.failed > 0) && (
              <SummaryRow label="Answers still saving" value={saveStatus.pending + saveStatus.failed} className="text-amber-700 dark:text-amber-300" />
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" className="min-h-11 rounded-full font-semibold" onClick={() => setSubmitOpen(false)}>Continue exam</Button>
            <Button variant="destructive" className="h-auto min-h-11 whitespace-normal rounded-full font-bold shadow-lg shadow-rose-500/20" onClick={doSubmit} disabled={submitting}>
              {submitting ? 'Submitting…' : 'Yes, submit'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* save & exit confirmation — resumable; timer runs unless paused first */}
      <Dialog open={exitOpen} onOpenChange={setExitOpen}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-[1.75rem] border-border/70 bg-card/95 shadow-2xl backdrop-blur-xl">
          <DialogHeader>
            <DialogTitle>Save &amp; exit?</DialogTitle>
            <DialogDescription>
              Your answers are autosaved and this attempt stays resumable from the mock list.
              {pausable
                ? ' Exiting without pausing leaves the timer running — use Pause first if you want the clock frozen while you are away.'
                : ' The exam timer keeps running on the server while you are away — timed mocks cannot be paused, and the paper auto-submits at zero even if you never come back.'}
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-1 gap-2 text-sm min-[420px]:grid-cols-2">
            <SummaryRow label="Answered" value={counts.answered + counts.answeredMarked} className="text-emerald-700 dark:text-emerald-300" />
            <SummaryRow label="Time remaining" value={timeLabel} className="text-primary" />
          </div>
          <DialogFooter>
            <Button variant="ghost" className="min-h-11 rounded-full font-semibold" onClick={() => setExitOpen(false)}>Stay in exam</Button>
            {pausable && (
              <Button variant="outline" className="h-auto min-h-11 whitespace-normal rounded-full border-border/80 bg-background/40 backdrop-blur hover:border-indigo-400/50 hover:bg-indigo-500/[0.06] focus-visible:ring-2 focus-visible:ring-cyan-400/70" disabled={pauseBusy} onClick={() => { setExitOpen(false); void pauseExam() }}>
                <Pause className="mr-1.5 h-4 w-4" /> Pause instead
              </Button>
            )}
            <Button className="h-auto min-h-11 whitespace-normal rounded-full border-0 bg-gradient-to-r from-indigo-700 via-indigo-600 to-cyan-700 font-semibold text-white shadow-lg shadow-indigo-500/25 hover:from-indigo-600 hover:to-cyan-700 focus-visible:ring-2 focus-visible:ring-cyan-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-background" onClick={saveAndExit} disabled={exiting}>
              {exiting ? 'Saving…' : 'Save & Exit'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* keyboard shortcuts help */}
      <Dialog open={helpOpen} onOpenChange={setHelpOpen}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-[1.75rem] border-border/70 bg-card/95 shadow-2xl backdrop-blur-xl">
          <DialogHeader>
            <DialogTitle>Keyboard shortcuts</DialogTitle>
            <DialogDescription>Shortcuts pause while you type in the numerical answer box or rough-work notes.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5 text-sm">
            {[
              ['1 – 4', 'Select / toggle option A–D'],
              ['→', 'Next question (crosses sections)'],
              ['←', 'Previous question'],
              ['S', 'Save & Next'],
              ['M', 'Mark / unmark for review'],
              ['C', 'Clear response'],
              ['B', 'Bookmark question'],
              ...(pausable ? [['P', 'Pause test (clock freezes)']] : []),
              ['F', 'Full screen on / off'],
              ['?', 'This help'],
            ].map(([key, label]) => (
              <div key={key} className="flex items-center justify-between rounded-2xl border border-border/70 bg-background/40 px-3.5 py-2.5 backdrop-blur">
                <span className="text-muted-foreground">{label}</span>
                <kbd className="rounded-lg border border-border/80 bg-muted/80 px-2.5 py-1 font-mono text-xs font-bold shadow-sm">{key}</kbd>
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button className="min-h-11 px-6 rounded-full border-0 bg-gradient-to-r from-indigo-700 via-indigo-600 to-cyan-700 font-semibold text-white shadow-lg shadow-indigo-500/25 hover:from-indigo-600 hover:to-cyan-700 focus-visible:ring-2 focus-visible:ring-cyan-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-background" onClick={() => setHelpOpen(false)}>Done</Button>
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
      <span className={cn('h-4 w-4 shrink-0 rounded-md shadow-sm', color)} />
      <span className="truncate text-muted-foreground">{label}</span>
    </div>
  )
}

function SummaryRow({ label, value, className }: { label: string; value: string | number; className?: string }) {
  return (
    <div className="flex items-center justify-between rounded-2xl border border-border/70 bg-background/40 px-3.5 py-2.5 backdrop-blur">
      <span className="text-muted-foreground">{label}</span>
      <span className={cn('font-bold', className)}>{value}</span>
    </div>
  )
}
