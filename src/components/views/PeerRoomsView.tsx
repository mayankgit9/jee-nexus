'use client'

// JEE NEXUS — Live Peer Mock Rooms.
//
// Host picks one original PYQ paper → 6-char room code → friends join
// (guest-friendly, no account needed) → host starts → everyone sits the
// SAME paper against ONE server deadline. A polling leaderboard (4s)
// shows live answered counts; scores appear only on submit, so nothing
// about correctness leaks mid-test. Answers live on the client until
// submit (guest-mock model) and are graded server-side in one shot.
//
// The live runner is a fixed z-[60] overlay carrying data-jee-in-test, so
// the Gemini assistant hides itself and the server 403s AI calls for
// signed-in seats (assertNotInTest checks the peer seat too).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Check, ChevronLeft, ChevronRight, ClipboardCopy, Crown, Flag, Loader2,
  LogOut, Play, Timer, Trophy, Users, X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { MathText } from '@/components/MathText'
import { DifficultyTag } from '@/components/DifficultyTag'
import { PageHeader } from '@/components/nexus/PageHeader'
import { useApi } from '@/lib/client'
import type { SessionUser } from '@/lib/types'
import { cn } from '@/lib/utils'
import { toast } from '@/hooks/use-toast'
import { useLanguage } from '@/lib/i18n'

interface PyqPaper {
  year: number
  date: string
  shift: string
  total: number
  completeness?: string
  warnings?: string[]
}

interface LeaderboardEntry {
  participantId: string
  displayName: string
  isHost: boolean
  status: string
  answeredCount: number
  visitedCount: number
  totalMarks: number | null
  maxMarks: number | null
  correctCount: number | null
  attemptedCount: number | null
  submittedAt: string | null
  lastSeenAt: string
  isMe: boolean
}

interface RoomState {
  code: string
  examId: string
  paperTitle: string
  status: 'lobby' | 'live' | 'finished'
  durationMinutes: number
  startsAt: string | null
  endsAt: string | null
  serverNow: string
  questionCount: number | null
  participantCount: number
  maxParticipants: number
  me: {
    participantId: string
    displayName: string
    isHost: boolean
    status: string
    totalMarks: number | null
    maxMarks: number | null
  } | null
  leaderboard: LeaderboardEntry[]
  participantToken?: string
  warnings?: string[]
}

interface RoomQuestion {
  examQuestionId: string
  order: number
  section: string
  question: {
    id: string
    publicId: string
    type: string
    text: string
    options: { idx: number; text: string }[]
    images: { url: string; altText: string; caption?: string }[]
    difficulty: string
    chapterName: string
    sourceYear: number | null
    sourceShift: string | null
  }
}

interface SubmitResult {
  totalMarks: number
  maxMarks: number
  correctCount: number
  attemptedCount: number
  late: boolean
  warnings: string[]
  sections: { key: string; marks: number; max: number; correct: number; wrong: number; unattempted: number }[]
  questions: {
    examQuestionId: string
    section: string
    type: string
    attempted: boolean
    isCorrect: boolean | null
    marks: number | null
    maxMarks: number
    selectedOptions: number[] | null
    numericalValue: string | null
    correctOptions: number[] | null
    numericalAnswer: number | null
  }[]
}

type AnswerState = { selectedOptions: number[]; numericalValue: string; visited: boolean; marked: boolean }

const SEAT_KEY = 'jee_peer_room_v1'
const OPTION_LABELS = ['A', 'B', 'C', 'D', 'E', 'F']
const DURATIONS = [30, 60, 120, 180]

function paperLabel(p: PyqPaper): string {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(p.date) ? new Date(p.date + 'T00:00:00') : null
  const label = d && !isNaN(d.getTime())
    ? d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
    : String(p.year)
  return `${label} · ${p.shift} · ${p.total} questions`
}

async function roomApi<T>(path: string, token: string | null, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: body !== undefined ? 'POST' : 'GET',
    cache: 'no-store',
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { 'x-peer-token': token } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const data = (await res.json().catch(() => ({}))) as { error?: string }
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`)
  return data as T
}

function loadSeat(): { code: string; token: string } | null {
  try {
    const raw = localStorage.getItem(SEAT_KEY)
    if (!raw) return null
    const v = JSON.parse(raw) as { code?: string; token?: string }
    return v.code && v.token ? { code: v.code, token: v.token } : null
  } catch {
    return null
  }
}

export function PeerRoomsView({ user, initialCode }: { user: SessionUser | null; initialCode?: string }) {
  const { t } = useLanguage()
  const papersApi = useApi<{ papers: PyqPaper[] }>('/api/exam/pyq-papers')
  const papers = useMemo(() => papersApi.data?.papers ?? [], [papersApi.data])
  const years = useMemo(() => [...new Set(papers.map((p) => p.year))].sort((a, b) => b - a), [papers])

  const [name, setName] = useState('')
  const [year, setYear] = useState<number | null>(null)
  const [paperKey, setPaperKey] = useState('')
  const [duration, setDuration] = useState(180)
  const [joinCode, setJoinCode] = useState((initialCode ?? '').toUpperCase())
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [seat, setSeat] = useState<{ code: string; token: string } | null>(null)
  const [room, setRoom] = useState<RoomState | null>(null)
  const [questions, setQuestions] = useState<RoomQuestion[] | null>(null)
  const [answers, setAnswers] = useState<Record<string, AnswerState>>({})
  const [currentIdx, setCurrentIdx] = useState(0)
  const [result, setResult] = useState<SubmitResult | null>(null)
  const [showBoard, setShowBoard] = useState(false)
  const [confirmSubmit, setConfirmSubmit] = useState(false)
  const [nowMs, setNowMs] = useState(Date.now())
  const skewRef = useRef(0)
  const submittedRef = useRef(false)
  const answersRef = useRef(answers)
  answersRef.current = answers

  useEffect(() => {
    if (user && !name) setName(user.name || user.username || '')
     
  }, [user])

  useEffect(() => {
    if (year === null && years.length > 0) setYear(years[0])
  }, [years, year])

  const yearPapers = useMemo(() => papers.filter((p) => p.year === year), [papers, year])
  const selectedPaper = useMemo(
    () => yearPapers.find((p) => `${p.date}|${p.shift}` === paperKey) ?? yearPapers[0] ?? null,
    [yearPapers, paperKey]
  )

  // ---- seat restore (refresh / reopening the share link) ----
  useEffect(() => {
    const saved = loadSeat()
    if (saved && (!initialCode || saved.code === initialCode.toUpperCase())) setSeat(saved)
     
  }, [])

  const adoptRoom = useCallback((state: RoomState, token?: string) => {
    skewRef.current = Date.now() - new Date(state.serverNow).getTime()
    setRoom(state)
    if (token) {
      const next = { code: state.code, token }
      setSeat(next)
      try { localStorage.setItem(SEAT_KEY, JSON.stringify(next)) } catch { /* private mode */ }
    }
    if (state.me?.status === 'submitted') submittedRef.current = true
  }, [])

  const poll = useCallback(async () => {
    if (!seat) return
    try {
      const state = await roomApi<RoomState>(`/api/peer-rooms/${seat.code}`, seat.token)
      adoptRoom(state)
    } catch (e) {
      const msg = (e as Error).message
      if (/not found|expired|not valid/i.test(msg)) {
        setSeat(null)
        setRoom(null)
        try { localStorage.removeItem(SEAT_KEY) } catch { /* noop */ }
        setError('That room is no longer available — create or join another.')
      }
    }
  }, [seat, adoptRoom])

  useEffect(() => {
    if (!seat) return
    void poll()
    const t = setInterval(() => void poll(), room?.status === 'lobby' ? 3000 : 4000)
    return () => clearInterval(t)
  }, [seat, poll, room?.status])

  // ---- load paper once live ----
  useEffect(() => {
    if (!seat || !room || room.status === 'lobby' || questions) return
    let alive = true
    roomApi<{ questions: RoomQuestion[] }>(`/api/peer-rooms/${seat.code}/paper`, seat.token)
      .then((data) => {
        if (!alive) return
        setQuestions(data.questions)
        // restore in-progress answers after a refresh
        try {
          const raw = localStorage.getItem(`jee_peer_answers_${seat.code}`)
          if (raw) setAnswers(JSON.parse(raw) as Record<string, AnswerState>)
        } catch { /* noop */ }
        try {
          const raw = localStorage.getItem(`jee_peer_result_${seat.code}`)
          if (raw) setResult(JSON.parse(raw) as SubmitResult)
        } catch { /* noop */ }
      })
      .catch((e) => alive && setError((e as Error).message))
    return () => { alive = false }
  }, [seat, room, questions])

  // persist answers locally (never sent until submit)
  useEffect(() => {
    if (!seat || !questions || submittedRef.current) return
    try { localStorage.setItem(`jee_peer_answers_${seat.code}`, JSON.stringify(answers)) } catch { /* noop */ }
  }, [answers, seat, questions])

  const answeredCount = useMemo(
    () => Object.values(answers).filter((a) => a.selectedOptions.length > 0 || a.numericalValue.trim() !== '').length,
    [answers]
  )
  const visitedCount = useMemo(() => Object.values(answers).filter((a) => a.visited).length, [answers])

  // ---- progress heartbeat ----
  const sendProgress = useCallback(async () => {
    if (!seat || !room || room.status !== 'live' || submittedRef.current) return
    const current = questions?.[currentIdx]
    await roomApi(`/api/peer-rooms/${seat.code}/progress`, seat.token, {
      answeredCount,
      visitedCount,
      currentOrder: current?.order ?? null,
    }).catch(() => {})
  }, [seat, room, answeredCount, visitedCount, questions, currentIdx])

  useEffect(() => {
    const t = setTimeout(() => void sendProgress(), 1500)
    return () => clearTimeout(t)
  }, [sendProgress])

  useEffect(() => {
    const t = setInterval(() => void sendProgress(), 15_000)
    return () => clearInterval(t)
  }, [sendProgress])

  // ---- countdown ----
  useEffect(() => {
    if (!room || room.status !== 'live') return
    const t = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(t)
  }, [room])

  const endsAtMs = room?.endsAt ? new Date(room.endsAt).getTime() : null
  const remainingMs = endsAtMs !== null ? endsAtMs - (nowMs - skewRef.current) : null

  const submit = useCallback(async (auto = false) => {
    if (!seat || submittedRef.current) return
    submittedRef.current = true
    setBusy('submit')
    setError(null)
    try {
      const payload = Object.entries(answersRef.current).map(([examQuestionId, a]) => ({
        examQuestionId,
        selectedOptions: a.selectedOptions,
        numericalValue: a.numericalValue.trim() || null,
      }))
      const res = await roomApi<SubmitResult>(`/api/peer-rooms/${seat.code}/submit`, seat.token, { answers: payload })
      setResult(res)
      try {
        localStorage.setItem(`jee_peer_result_${seat.code}`, JSON.stringify(res))
        localStorage.removeItem(`jee_peer_answers_${seat.code}`)
      } catch { /* noop */ }
      toast({ title: auto ? 'Time up — submitted' : 'Submitted', description: `You scored ${res.totalMarks} / ${res.maxMarks}.` })
      void poll()
    } catch (e) {
      submittedRef.current = false
      setError((e as Error).message)
    } finally {
      setBusy(null)
      setConfirmSubmit(false)
    }
  }, [seat, poll])

  // auto-submit at the shared deadline
  useEffect(() => {
    if (room?.status === 'live' && remainingMs !== null && remainingMs <= 0 && questions && !result) {
      void submit(true)
    }
  }, [room?.status, remainingMs, questions, result, submit])

  // ------------------------------------------------------------ actions

  async function createRoom(allowInflated = false) {
    if (!selectedPaper) return
    setBusy('create')
    setError(null)
    try {
      const state = await roomApi<RoomState>('/api/peer-rooms', null, {
        name: name.trim() || undefined,
        year: selectedPaper.year,
        date: selectedPaper.date,
        shift: selectedPaper.shift,
        durationMinutes: duration,
        allowInflated,
      })
      adoptRoom(state, state.participantToken)
      if (state.warnings?.length) toast({ title: 'Paper note', description: state.warnings[0] })
    } catch (e) {
      const msg = (e as Error).message
      if (!allowInflated && msg.includes('more than any real JEE Main paper') && window.confirm(`${msg}\n\nCreate the room with all questions included?`)) {
        await createRoom(true)
        return
      }
      setError(msg)
    } finally {
      setBusy(null)
    }
  }

  async function joinRoom() {
    const code = joinCode.toUpperCase().replace(/[^A-Z0-9]/g, '')
    if (code.length !== 6) {
      setError('Enter the 6-character room code your host shared.')
      return
    }
    setBusy('join')
    setError(null)
    try {
      const state = await roomApi<RoomState>('/api/peer-rooms/join', null, {
        code,
        name: name.trim() || undefined,
      })
      adoptRoom(state, state.participantToken)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  async function startRoom() {
    if (!seat) return
    setBusy('start')
    setError(null)
    try {
      const state = await roomApi<RoomState>(`/api/peer-rooms/${seat.code}/start`, seat.token, {})
      adoptRoom(state)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  function leaveRoom() {
    if (seat) {
      try {
        localStorage.removeItem(SEAT_KEY)
        localStorage.removeItem(`jee_peer_answers_${seat.code}`)
        localStorage.removeItem(`jee_peer_result_${seat.code}`)
      } catch { /* noop */ }
    }
    setSeat(null)
    setRoom(null)
    setQuestions(null)
    setAnswers({})
    setResult(null)
    submittedRef.current = false
  }

  async function copyInvite() {
    if (!room) return
    const link = `${window.location.origin}${window.location.pathname}#/peer-rooms?code=${room.code}`
    try {
      await navigator.clipboard.writeText(`Join my JEE Nexus peer mock room — code ${room.code}\n${link}`)
      toast({ title: 'Invite copied', description: `Room code ${room.code} — share it with your friends.` })
    } catch {
      toast({ title: `Room code: ${room.code}`, description: link })
    }
  }

  // ------------------------------------------------------------ render helpers

  const board = (compact = false) => (
    <div className="space-y-1.5">
      {(room?.leaderboard ?? []).map((entry, i) => (
        <div
          key={entry.participantId}
          className={cn(
            'flex items-center gap-2.5 rounded-xl border px-3 py-2 text-sm',
            entry.isMe ? 'border-primary/50 bg-primary/[0.08]' : 'border-border/60 bg-background/40'
          )}
        >
          <span className={cn('w-6 shrink-0 text-center font-display font-bold', i === 0 && entry.status === 'submitted' ? 'text-amber-500' : 'text-muted-foreground')}>
            {i + 1}
          </span>
          <span className="min-w-0 flex-1 truncate font-medium">
            {entry.displayName}
            {entry.isHost && <Crown className="ml-1.5 inline h-3.5 w-3.5 text-amber-500" aria-label="Host" />}
            {entry.isMe && <span className="ml-1.5 text-xs text-primary">(you)</span>}
          </span>
          {entry.status === 'submitted' ? (
            <span className="shrink-0 text-right">
              <span className="font-display font-bold">{entry.totalMarks}</span>
              <span className="text-muted-foreground">/{entry.maxMarks}</span>
              {!compact && entry.correctCount !== null && (
                <span className="block text-[11px] text-muted-foreground">{entry.correctCount} correct · {entry.attemptedCount} attempted</span>
              )}
            </span>
          ) : room?.status === 'lobby' ? (
            <span className="shrink-0 text-xs text-muted-foreground">in lobby</span>
          ) : (
            <span className="shrink-0 text-xs text-muted-foreground">
              {entry.answeredCount}{room?.questionCount ? `/${room.questionCount}` : ''} answered
            </span>
          )}
        </div>
      ))}
      {room && room.leaderboard.length === 0 && (
        <p className="text-sm text-muted-foreground">Waiting for players…</p>
      )}
    </div>
  )

  // ------------------------------------------------------------ live runner

  const inTest = !!room && room.status === 'live' && !!questions && questions.length > 0 && !result && room.me?.status !== 'submitted'
  if (inTest && room && questions) {
    const current = questions[currentIdx] ?? questions[0]
    const currentAnswer: AnswerState = answers[current.examQuestionId] ?? {
      selectedOptions: [], numericalValue: '', visited: true, marked: false,
    }
    const sections = [...new Set(questions.map((q) => q.section))]
    const setAnswer = (patch: Partial<AnswerState>) =>
      setAnswers((prev) => ({
        ...prev,
        [current.examQuestionId]: { ...currentAnswer, visited: true, ...patch },
      }))
    const goTo = (idx: number) => {
      const next = Math.min(Math.max(idx, 0), questions.length - 1)
      setCurrentIdx(next)
      const q = questions[next]
      setAnswers((prev) => ({
        ...prev,
        [q.examQuestionId]: prev[q.examQuestionId]
          ? { ...prev[q.examQuestionId], visited: true }
          : { selectedOptions: [], numericalValue: '', marked: false, visited: true },
      }))
    }
    const toggleOption = (idx: number) => {
      if (current.question.type === 'mcq_multi') {
        const has = currentAnswer.selectedOptions.includes(idx)
        setAnswer({
          selectedOptions: has
            ? currentAnswer.selectedOptions.filter((o) => o !== idx)
            : [...currentAnswer.selectedOptions, idx].sort((a, b) => a - b),
        })
      } else {
        setAnswer({ selectedOptions: currentAnswer.selectedOptions[0] === idx ? [] : [idx] })
      }
    }
    const remainSec = Math.max(0, Math.floor((remainingMs ?? 0) / 1000))
    const timerLabel = `${Math.floor(remainSec / 3600)}:${String(Math.floor((remainSec % 3600) / 60)).padStart(2, '0')}:${String(remainSec % 60).padStart(2, '0')}`

    return (
      <div data-jee-in-test className="fixed inset-0 z-[60] flex flex-col bg-background">
        <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border/70 bg-card/80 px-4 py-3 backdrop-blur">
          <div className="min-w-0 flex-1">
            <p className="truncate font-display text-sm font-bold sm:text-base">{room.paperTitle}</p>
            <p className="truncate text-xs text-muted-foreground">
              Room {room.code} · {answeredCount}/{questions.length} answered
              <span className="hidden min-[520px]:inline"> · AI assistant off during the test</span>
            </p>
          </div>
          <span className={cn(
            'flex items-center gap-1.5 rounded-full border px-3 py-1.5 font-mono text-sm font-bold tabular-nums',
            remainSec < 600 ? 'border-destructive/40 bg-destructive/10 text-destructive' : 'border-border bg-background/60'
          )}>
            <Timer className="h-4 w-4" /> {timerLabel}
          </span>
          <Button variant="outline" size="sm" className="rounded-full" onClick={() => setShowBoard((v) => !v)}>
            <Trophy className="mr-1.5 h-4 w-4" /> <span className="hidden sm:inline">Leaderboard</span>
          </Button>
          <Button size="sm" className="rounded-full" disabled={busy === 'submit'} onClick={() => setConfirmSubmit(true)}>
            {busy === 'submit' ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Submit'}
          </Button>
        </header>

        {error && (
          <div className="border-b border-destructive/30 bg-destructive/[0.06] px-4 py-2 text-sm text-destructive">{error}</div>
        )}

        <div className="flex min-h-0 flex-1">
          <main className="min-w-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6">
            <div className="mx-auto max-w-3xl">
              <div className="mb-4 flex flex-wrap gap-1.5">
                {sections.map((section) => {
                  const firstIdx = questions.findIndex((q) => q.section === section)
                  const count = questions.filter((q) => q.section === section).length
                  const done = questions.filter(
                    (q) => q.section === section &&
                      ((answers[q.examQuestionId]?.selectedOptions.length ?? 0) > 0 ||
                        (answers[q.examQuestionId]?.numericalValue.trim() ?? '') !== '')
                  ).length
                  return (
                    <button
                      key={section}
                      type="button"
                      onClick={() => goTo(firstIdx)}
                      className={cn(
                        'rounded-full border px-3.5 py-1.5 text-sm font-semibold capitalize outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        current.section === section
                          ? 'border-primary bg-primary/10 text-primary'
                          : 'border-border text-muted-foreground hover:border-primary/40'
                      )}
                    >
                      {section} · {done}/{count}
                    </button>
                  )
                })}
              </div>

              <p className="flex flex-wrap items-center gap-1.5 text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">
                Question {currentIdx + 1} of {questions.length} · {current.section} · {current.question.chapterName}
                {current.question.type === 'mcq_multi' && ' · multiple correct'}
                {current.question.type === 'numerical' && ' · numerical'}
                <DifficultyTag difficulty={current.question.difficulty} />
              </p>
              <div className="mt-3 rounded-[1.5rem] border border-border/70 bg-card/70 p-5 text-[15px] leading-[1.72]">
                <MathText text={current.question.text} />
                {current.question.images.filter((img)=>!/^option\s*[a-d]$/i.test(img.caption??'')).map((img) => (
                   
                  <img key={img.url} src={img.url} alt={img.altText} loading="lazy" decoding="async" className="mt-4 max-h-72 w-auto max-w-full rounded-xl border border-border/60 bg-white object-contain" />
                ))}
              </div>

              {current.question.type === 'numerical' ? (
                <div className="mt-4">
                  <label htmlFor="peer-numerical" className="text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">
                    Your answer
                  </label>
                  <input
                    id="peer-numerical"
                    inputMode="decimal"
                    value={currentAnswer.numericalValue}
                    onChange={(e) => setAnswer({ numericalValue: e.target.value.slice(0, 32) })}
                    placeholder="e.g. 2.50"
                    className="mt-1.5 w-full max-w-xs rounded-xl border border-border bg-background/60 px-4 py-3 font-mono text-base outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                </div>
              ) : (
                <div className="mt-4 space-y-2">
                  {current.question.options.map((option) => {
                    const selected = currentAnswer.selectedOptions.includes(option.idx)
                    return (
                      <button
                        key={option.idx}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => toggleOption(option.idx)}
                        className={cn(
                          'flex w-full items-start gap-3 rounded-2xl border px-4 py-3 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
                          selected ? 'border-primary bg-primary/[0.08]' : 'border-border/70 bg-card/50 hover:border-primary/40'
                        )}
                      >
                        <span className={cn(
                          'flex h-7 w-7 shrink-0 items-center justify-center rounded-full border font-display text-sm font-bold',
                          selected ? 'border-primary bg-primary text-white' : 'border-border text-muted-foreground'
                        )}>
                          {selected ? <Check className="h-4 w-4" /> : OPTION_LABELS[option.idx] ?? option.idx}
                        </span>
                        {(()=>{const img=current.question.images.find((im)=>new RegExp(`^option\\s*${OPTION_LABELS[option.idx]}$`,'i').test(im.caption??''));return img?<img src={img.url} alt={img.altText} loading="lazy" className="h-28 w-full max-w-80 rounded-2xl border bg-white object-contain p-1.5 align-middle sm:h-36"/>:<MathText text={option.text} className="min-w-0 flex-1 [&>*:first-child]:mt-0 [&>*:last-child]:mb-0"/>})()}
                      </button>
                    )
                  })}
                </div>
              )}

              <div className="mt-5 flex flex-wrap items-center gap-2">
                <Button variant="outline" className="rounded-full" disabled={currentIdx === 0} onClick={() => goTo(currentIdx - 1)}>
                  <ChevronLeft className="mr-1 h-4 w-4" /> Previous
                </Button>
                <Button
                  variant="outline"
                  className={cn('rounded-full', currentAnswer.marked && 'border-amber-400/60 bg-amber-500/10 text-amber-600 dark:text-amber-400')}
                  onClick={() => setAnswer({ marked: !currentAnswer.marked })}
                >
                  <Flag className="mr-1 h-4 w-4" /> {currentAnswer.marked ? 'Marked' : 'Mark for review'}
                </Button>
                <Button
                  variant="outline"
                  className="rounded-full"
                  onClick={() => setAnswer({ selectedOptions: [], numericalValue: '' })}
                >
                  Clear
                </Button>
                <Button className="ml-auto rounded-full" disabled={currentIdx >= questions.length - 1} onClick={() => goTo(currentIdx + 1)}>
                  Save &amp; next <ChevronRight className="ml-1 h-4 w-4" />
                </Button>
              </div>

              {/* palette */}
              <div className="mt-6 rounded-[1.5rem] border border-border/70 bg-card/50 p-4">
                <p className="mb-2.5 text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">Question palette</p>
                <div className="flex flex-wrap gap-1.5">
                  {questions.map((q, i) => {
                    const a = answers[q.examQuestionId]
                    const answered = (a?.selectedOptions.length ?? 0) > 0 || (a?.numericalValue.trim() ?? '') !== ''
                    return (
                      <button
                        key={q.examQuestionId}
                        type="button"
                        onClick={() => goTo(i)}
                        aria-label={`Question ${i + 1}${answered ? ', answered' : ''}${a?.marked ? ', marked for review' : ''}`}
                        className={cn(
                          'relative h-9 w-9 rounded-lg border text-xs font-bold outline-none focus-visible:ring-2 focus-visible:ring-ring',
                          i === currentIdx && 'ring-2 ring-primary ring-offset-1 ring-offset-background',
                          answered
                            ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                            : a?.visited
                              ? 'border-destructive/40 bg-destructive/[0.08] text-destructive'
                              : 'border-border text-muted-foreground'
                        )}
                      >
                        {i + 1}
                        {a?.marked && <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-amber-500" />}
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          </main>

          {showBoard && (
            <aside className="w-72 shrink-0 overflow-y-auto border-l border-border/70 bg-card/60 p-4 max-md:fixed max-md:inset-y-0 max-md:right-0 max-md:z-10 max-md:bg-background max-md:shadow-2xl">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="flex items-center gap-1.5 font-display text-sm font-bold">
                  <Trophy className="h-4 w-4 text-amber-500" /> Live leaderboard
                </h2>
                <button type="button" aria-label="Close leaderboard" onClick={() => setShowBoard(false)} className="rounded-full p-1 outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="mb-3 text-xs leading-relaxed text-muted-foreground">
                Answered counts update live. Scores appear when each player submits.
              </p>
              {board(true)}
            </aside>
          )}
        </div>

        {confirmSubmit && (
          <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label="Confirm submission">
            <div className="w-full max-w-sm rounded-[1.5rem] border border-border bg-background p-6">
              <h2 className="font-display text-lg font-bold">Submit your test?</h2>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                You answered {answeredCount} of {questions.length} questions.
                {answeredCount < questions.length && ` ${questions.length - answeredCount} are still blank.`}
                {' '}Your score goes on the room leaderboard immediately and cannot be changed.
              </p>
              <div className="mt-5 flex gap-2">
                <Button variant="outline" className="flex-1 rounded-full" onClick={() => setConfirmSubmit(false)}>
                  Keep solving
                </Button>
                <Button className="flex-1 rounded-full" disabled={busy === 'submit'} onClick={() => void submit()}>
                  {busy === 'submit' ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Submit'}
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    )
  }

  // ------------------------------------------------------------ lobby / results / landing

  return (
    <div className="mx-auto w-full max-w-4xl">
      <PageHeader
        hud="Peer Mock Rooms"
        title={<>Race your friends on a real paper</>}
        sub="Create a room, share the code, and sit the same previous-year JEE Main paper together — one shared clock, live leaderboard, no account needed."
      />
      {error && (
        <div className="mb-5 rounded-[1.25rem] border border-destructive/30 bg-destructive/[0.06] px-5 py-4 text-sm text-destructive">
          {error}
        </div>
      )}

      {!room ? (
        <div className="grid gap-5 lg:grid-cols-2">
          {/* create */}
          <section className="rounded-[1.75rem] border border-border/70 bg-card p-5 text-card-foreground shadow-[var(--shadow-card)] sm:p-6">
            <h2 className="flex items-center gap-2 font-display text-lg font-bold">
              <Users className="h-5 w-5 text-primary" /> Create a room
            </h2>
            <label className="mt-4 block text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground" htmlFor="peer-name">
              Your name
            </label>
            <input
              id="peer-name"
              value={name}
              onChange={(e) => setName(e.target.value.slice(0, 32))}
              placeholder="e.g. Mayank"
              className="mt-1.5 w-full rounded-xl border border-border bg-background/60 px-3.5 py-2.5 text-base outline-none sm:text-sm focus-visible:ring-2 focus-visible:ring-ring"
            />
            <div className="mt-4 grid grid-cols-[110px_minmax(0,1fr)] gap-2">
              <div>
                <label className="block text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground" htmlFor="peer-year">Year</label>
                <select
                  id="peer-year"
                  value={year ?? ''}
                  onChange={(e) => { setYear(Number(e.target.value)); setPaperKey('') }}
                  className="mt-1.5 w-full rounded-xl border border-border bg-background/60 px-3 py-2.5 text-base outline-none sm:text-sm focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {years.map((y) => <option key={y} value={y}>{y}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground" htmlFor="peer-paper">Paper</label>
                <select
                  id="peer-paper"
                  value={selectedPaper ? `${selectedPaper.date}|${selectedPaper.shift}` : ''}
                  onChange={(e) => setPaperKey(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-border bg-background/60 px-3 py-2.5 text-base outline-none sm:text-sm focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {yearPapers.map((p) => (
                    <option key={`${p.date}|${p.shift}`} value={`${p.date}|${p.shift}`}>{paperLabel(p)}</option>
                  ))}
                </select>
              </div>
            </div>
            {papersApi.loading && <p className="mt-2 text-xs text-muted-foreground" role="status">{t('common.loadingPapers')}</p>}
            <p className="mt-4 text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">Duration</p>
            <div className="mt-1.5 grid grid-cols-4 gap-2" role="group" aria-label="Test duration">
              {DURATIONS.map((d) => (
                <button
                  key={d}
                  type="button"
                  aria-pressed={duration === d}
                  onClick={() => setDuration(d)}
                  className={cn(
                    'rounded-xl border px-2 py-2.5 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    duration === d ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:border-primary/40'
                  )}
                >
                  {d === 180 ? '3 hrs' : `${d} min`}
                </button>
              ))}
            </div>
            <Button
              onClick={() => void createRoom()}
              disabled={busy !== null || !selectedPaper}
              className="mt-5 h-11 w-full rounded-full bg-gradient-to-r from-indigo-700 to-cyan-700 font-semibold text-white shadow-lg shadow-indigo-500/25 disabled:opacity-50"
            >
              {busy === 'create' ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Create room & get code'}
            </Button>
            <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
              Everyone gets the same paper and the same deadline. The clock starts when you press Start in the lobby.
            </p>
          </section>

          {/* join */}
          <section className="rounded-[1.75rem] border border-border/70 bg-card p-5 text-card-foreground shadow-[var(--shadow-card)] sm:p-6">
            <h2 className="flex items-center gap-2 font-display text-lg font-bold">
              <Trophy className="h-5 w-5 text-amber-500" /> Join with a code
            </h2>
            <label className="mt-4 block text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground" htmlFor="peer-code">
              Room code
            </label>
            <input
              id="peer-code"
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))}
              placeholder="ABC234"
              autoCapitalize="characters"
              className="mt-1.5 w-full rounded-xl border border-border bg-background/60 px-3.5 py-3 text-center font-mono text-xl font-bold tracking-[0.35em] outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            <label className="mt-4 block text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground" htmlFor="peer-join-name">
              Your name
            </label>
            <input
              id="peer-join-name"
              value={name}
              onChange={(e) => setName(e.target.value.slice(0, 32))}
              placeholder="e.g. Aarav"
              className="mt-1.5 w-full rounded-xl border border-border bg-background/60 px-3.5 py-2.5 text-base outline-none sm:text-sm focus-visible:ring-2 focus-visible:ring-ring"
            />
            <Button
              onClick={() => void joinRoom()}
              disabled={busy !== null || joinCode.length !== 6}
              className="mt-5 h-11 w-full rounded-full font-semibold disabled:opacity-50"
            >
              {busy === 'join' ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Join room'}
            </Button>
            <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
              No account needed — just a name for the leaderboard. You can even join after the test has
              started; the shared deadline still applies.
            </p>
          </section>
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
          <section className="rounded-[1.75rem] border border-border/70 bg-card p-5 text-card-foreground shadow-[var(--shadow-card)] sm:p-6">
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">
              {room.status === 'lobby' ? 'Lobby' : room.status === 'live' ? 'Test live' : 'Finished'} · {room.durationMinutes} minutes
              {room.questionCount ? ` · ${room.questionCount} questions` : ''}
            </p>
            <h2 className="mt-1.5 font-display text-xl font-bold leading-snug">{room.paperTitle}</h2>

            {room.status === 'lobby' && (
              <>
                <div className="mt-5 rounded-[1.25rem] border border-dashed border-primary/40 bg-primary/[0.05] p-5 text-center">
                  <p className="text-xs font-bold uppercase tracking-[0.2em] text-muted-foreground">Room code</p>
                  <p className="mt-1 font-mono text-4xl font-bold tracking-[0.3em]">{room.code}</p>
                  <Button variant="outline" size="sm" className="mt-3 rounded-full" onClick={() => void copyInvite()}>
                    <ClipboardCopy className="mr-1.5 h-4 w-4" /> Copy invite link
                  </Button>
                </div>
                <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
                  {room.participantCount} {room.participantCount === 1 ? 'player' : 'players'} in the lobby
                  (max {room.maxParticipants}).{' '}
                  {room.me?.isHost
                    ? 'Press Start when everyone is in — the shared clock begins for all seats at once.'
                    : 'Waiting for the host to start the test…'}
                </p>
                {room.me?.isHost && (
                  <Button
                    onClick={() => void startRoom()}
                    disabled={busy !== null}
                    className="mt-4 h-11 w-full rounded-full bg-gradient-to-r from-indigo-700 to-cyan-700 font-semibold text-white shadow-lg shadow-indigo-500/25 disabled:opacity-50"
                  >
                    {busy === 'start' ? <Loader2 className="h-4 w-4 animate-spin" /> : <><Play className="mr-2 h-4 w-4" /> Start test for everyone</>}
                  </Button>
                )}
              </>
            )}

            {room.status !== 'lobby' && !result && room.me?.status !== 'submitted' && (
              <div className="mt-5 flex items-center gap-2.5 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                {questions ? t('common.loadingPaper') : t('common.liveLoadingPaper')}
              </div>
            )}

            {(result || room.me?.status === 'submitted') && (
              <div className="mt-5">
                <p className="text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">Your score</p>
                <p className="mt-1 font-display text-4xl font-bold">
                  {result?.totalMarks ?? room.me?.totalMarks ?? '—'}
                  <span className="text-lg text-muted-foreground"> / {result?.maxMarks ?? room.me?.maxMarks ?? '—'}</span>
                </p>
                {result && (
                  <>
                    <p className="mt-1.5 text-sm text-muted-foreground">
                      {result.correctCount} correct · {result.attemptedCount} attempted
                      {result.late ? ' · submitted after the deadline (grace window)' : ''}
                    </p>
                    <div className="mt-4 grid grid-cols-3 gap-2">
                      {result.sections.map((s) => (
                        <div key={s.key} className="rounded-xl border border-border/60 bg-background/40 px-3 py-2.5 text-center">
                          <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{s.key}</p>
                          <p className="font-display font-bold">{s.marks}<span className="text-muted-foreground">/{s.max}</span></p>
                          <p className="text-[11px] text-muted-foreground">{s.correct}✓ {s.wrong}✗ {s.unattempted}–</p>
                        </div>
                      ))}
                    </div>
                    {result.warnings.map((w) => (
                      <p key={w} className="mt-3 text-xs leading-relaxed text-muted-foreground">{w}</p>
                    ))}
                  </>
                )}
                <p className="mt-4 text-sm text-muted-foreground">
                  {room.status === 'live'
                    ? 'Others are still solving — the leaderboard updates live as they submit.'
                    : 'The room has finished. Final standings are on the leaderboard.'}
                </p>
              </div>
            )}

            <button
              type="button"
              onClick={leaveRoom}
              className="mt-6 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground outline-none hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring"
            >
              <LogOut className="h-3.5 w-3.5" /> Leave room
            </button>
          </section>

          <section className="rounded-[1.75rem] border border-border/70 bg-card p-5 text-card-foreground shadow-[var(--shadow-card)] sm:p-6">
            <h2 className="mb-3 flex items-center gap-2 font-display text-base font-bold">
              <Trophy className="h-5 w-5 text-amber-500" /> {room.status === 'lobby' ? 'Players' : 'Leaderboard'}
              <span className="ml-auto text-xs font-medium text-muted-foreground">{room.participantCount}/{room.maxParticipants}</span>
            </h2>
            {board()}
            {room.status === 'live' && (
              <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
                Answered counts are live; scores appear as each player submits.
              </p>
            )}
          </section>

          {/* per-question review after submit */}
          {result && questions && (
            <section className="rounded-[1.75rem] border border-border/70 bg-card p-5 text-card-foreground shadow-[var(--shadow-card)] sm:p-6 lg:col-span-2">
              <h2 className="font-display text-base font-bold">Your answers</h2>
              <div className="mt-3 space-y-2">
                {result.questions.map((g, i) => {
                  const q = questions.find((x) => x.examQuestionId === g.examQuestionId)
                  if (!q) return null
                  const yours = g.type === 'numerical'
                    ? (g.numericalValue ?? '—')
                    : (g.selectedOptions?.length ? g.selectedOptions.map((o) => OPTION_LABELS[o] ?? o).join(', ') : '—')
                  const correct = g.type === 'numerical'
                    ? String(g.numericalAnswer ?? '—')
                    : (g.correctOptions?.length ? g.correctOptions.map((o) => OPTION_LABELS[o] ?? o).join(', ') : '—')
                  return (
                    <details key={g.examQuestionId} className="rounded-xl border border-border/60 bg-background/40 px-4 py-3">
                      <summary className="flex cursor-pointer flex-wrap items-center gap-x-2.5 gap-y-1 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
                        <span className={cn(
                          'flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold',
                          !g.attempted
                            ? 'bg-foreground/[0.06] text-muted-foreground'
                            : g.isCorrect === null
                              ? 'bg-foreground/[0.06] text-muted-foreground'
                              : g.isCorrect
                                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                : 'bg-destructive/10 text-destructive'
                        )}>
                          {i + 1}
                        </span>
                        <span className="min-w-0 flex-1 truncate capitalize text-muted-foreground">
                          {g.section} · {q.question.chapterName}
                        </span>
                        <span className="shrink-0 text-xs text-muted-foreground">You: {yours} · Key: {correct}</span>
                        <span className={cn('shrink-0 font-display font-bold', (g.marks ?? 0) > 0 ? 'text-emerald-600 dark:text-emerald-400' : (g.marks ?? 0) < 0 ? 'text-destructive' : 'text-muted-foreground')}>
                          {g.marks === null ? '—' : g.marks > 0 ? `+${g.marks}` : g.marks}
                        </span>
                      </summary>
                      <div className="mt-3 border-t border-border/50 pt-3">
                        <MathText text={q.question.text} />
                        {q.question.options.length > 0 && (
                          <div className="mt-2 space-y-1 text-sm">
                            {q.question.options.map((o) => (
                              <p key={o.idx} className={cn(g.correctOptions?.includes(o.idx) && 'font-semibold text-emerald-600 dark:text-emerald-400')}>
                                ({OPTION_LABELS[o.idx] ?? o.idx}) <MathText text={o.text} className="inline [&>*]:inline" />
                              </p>
                            ))}
                          </div>
                        )}
                      </div>
                    </details>
                  )
                })}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  )
}
