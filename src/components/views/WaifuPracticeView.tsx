'use client'

// 9.1 — PRACTICE WITH WAIFUS: a fullscreen coached practice session.
// The chosen waifu stands full-screen (VLM-verified web art, animated idle bob
// + breath + pose crossfade + reaction FX), speaks a coach line per event
// (praise on correct, punish on wrong, teach over the step-by-step solution),
// and the question card rides in a floating panel beside her. Uses the
// existing /api/questions/random + /api/questions/submit pipeline.
//
// 9.2 upgrades: stage images with pose crossfade, hearts/anger reaction FX,
// keyboard shortcuts (1-4 pick, Enter submit, N next, S solution, Esc exit),
// in-session subject switcher, session summary, XP via companion events.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { X, ChevronRight, ChevronLeft, Sparkles, RefreshCw, Users, Heart, Flame, BookOpen, GraduationCap } from 'lucide-react'
import { api, navigate } from '@/lib/client'
import { WAIFUS, COACH_PACKS, type WaifuDef } from '@/lib/waifu'
import type { PublicQuestion, QuestionSolution, SubjectKey } from '@/lib/types'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { SUBJECT_META } from '@/lib/types'
import { toast } from '@/hooks/use-toast'
import { dispatchCompanionEvent } from '@/components/nexus/Companion'

interface SubmittedResult {
  isCorrect: boolean | null
  correctOptions?: number[]
  numericalAnswer?: number
  numericalTolerance?: number
  solution: QuestionSolution | null
}

type Phase = 'pick' | 'question' | 'verdict' | 'solution' | 'summary'

interface Props {
  level: number
  loggedIn: boolean
  onRequireAuth: () => void
}

const SUBJECTS: SubjectKey[] = ['physics', 'chemistry', 'mathematics']

/** stage art: VLM-verified full-body web images installed by the pipeline;
 *  falls back to the waifu's static portraits when absent. */
function stageImages(w: WaifuDef): string[] {
  const stage = (w as WaifuDef & { stage?: string[] }).stage
  return stage?.length ? stage : w.images
}

function pickLine(pack: string[], last: string | null): string {
  if (!pack.length) return ''
  const options = pack.length > 1 && last ? pack.filter((l) => l !== last) : pack
  return options[Math.floor(Math.random() * options.length)]
}

export function WaifuPracticeView({ level, loggedIn, onRequireAuth }: Props) {
  const [waifu, setWaifu] = useState<WaifuDef | null>(null)
  const [subject, setSubject] = useState<SubjectKey>('physics')
  const [phase, setPhase] = useState<Phase>('pick')
  const [question, setQuestion] = useState<PublicQuestion | null>(null)
  const [selected, setSelected] = useState<number[]>([])
  const [numerical, setNumerical] = useState('')
  const [result, setResult] = useState<SubmittedResult | null>(null)
  const [line, setLine] = useState('')
  const [lineMood, setLineMood] = useState<'neutral' | 'praise' | 'punish' | 'teach'>('neutral')
  const [pose, setPose] = useState(0)
  const [score, setScore] = useState({ correct: 0, wrong: 0 })
  const [streak, setStreak] = useState(0)
  const [bestStreak, setBestStreak] = useState(0)
  const [loading, setLoading] = useState(false)
  const [solutionStep, setSolutionStep] = useState(0)
  const [confirmExit, setConfirmExit] = useState(false)
  const [fx, setFx] = useState<{ kind: 'hearts' | 'anger'; id: number } | null>(null)
  const [askedIds, setAskedIds] = useState<string[]>([]) // ordered log for the summary
  const lastLine = useRef<string | null>(null)
  const served = useRef<Set<string>>(new Set())

  const coach = waifu ? (waifu.coach ?? COACH_PACKS[waifu.slug]) : null
  const stages = waifu ? stageImages(waifu) : []

  const unlocked = useMemo(() => WAIFUS.filter((w) => w.level <= level), [level])

  const startWith = (w: WaifuDef) => {
    setWaifu(w)
    setPhase('question')
    setLine(w.coach?.intro ? pickLine(w.coach.intro, null) : '')
    setLineMood('neutral')
    lastLine.current = null
  }

  // ---------- question flow ----------
  const nextQuestion = useCallback(async () => {
    setLoading(true)
    setSelected([])
    setResult(null)
    setSolutionStep(0)
    setNumerical('')
    try {
      const r = await api<{ questions: PublicQuestion[] }>('/api/questions/random', {
        subject, count: 1, excludeQuestionIds: [...served.current].slice(-400), includeAttempted: false,
      })
      let q = r.questions?.[0]
      if (!q) {
        const r2 = await api<{ questions: PublicQuestion[] }>('/api/questions/random', { subject, count: 1, includeAttempted: true })
        q = r2.questions?.[0]
      }
      if (!q) {
        toast({ title: 'Pool exhausted', description: 'Every question in this subject has been served — switch subject or end the session.' })
        return
      }
      served.current.add(q.id)
      setAskedIds((a) => [...a, q.id])
      setQuestion(q)
      setPose((p) => p + 1)
      setPhase('question')
      if (coach) { setLine(pickLine(coach.teach, lastLine.current)); setLineMood('teach') }
    } catch (e) {
      toast({ title: 'Could not draw a question', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setLoading(false)
    }
  }, [subject, coach])

  const submitAnswer = useCallback(async () => {
    if (!question || loading || phase !== 'question') return
    const isMcq = question.type !== 'numerical'
    if (isMcq && selected.length === 0) { toast({ title: 'Pick an option first' }); return }
    if (!isMcq && numerical.trim() === '') { toast({ title: 'Enter your answer first' }); return }
    setLoading(true)
    try {
      const body = isMcq
        ? { questionId: question.id, selectedOptions: selected, mode: 'practice' }
        : { questionId: question.id, numericalValue: numerical, mode: 'practice' }
      const r = await api<{ result: SubmittedResult }>('/api/questions/submit', body)
      setResult(r.result)
      setPhase('verdict')
      const good = r.result.isCorrect === true
      setScore((s) => ({ correct: s.correct + (good ? 1 : 0), wrong: s.wrong + (good ? 0 : 1) }))
      setStreak((st) => {
        const next = good ? st + 1 : 0
        setBestStreak((b) => Math.max(b, next))
        return next
      })
      setFx({ kind: good ? 'hearts' : 'anger', id: Date.now() })
      if (coach) {
        setLine(pickLine(good ? coach.praise : coach.punish, lastLine.current))
        setLineMood(good ? 'praise' : 'punish')
      }
      // XP: companion dock + stats pipeline, same event normal practice fires
      dispatchCompanionEvent({ kind: 'answer', correct: good })
    } catch (e) {
      toast({ title: 'Submission failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setLoading(false)
    }
  }, [question, selected, numerical, loading, phase, coach])

  const openSolution = useCallback(() => {
    // guests get graded verdicts but no answer key / worked solution
    // (answer-bank leak fix, bug-hunt 30) — gate the walkthrough instead.
    if (!result) return
    if (!loggedIn && !result.solution) {
      setLine(`${waifu?.name ?? 'Your sensei'} will explain every step — but full walkthroughs are for signed-in aspirants. Sign in and she will teach you properly.`)
      setLineMood('teach')
      return
    }
    if (!result.solution) return
    setPhase('solution')
    setSolutionStep(0)
    if (coach) { setLine(pickLine(coach.teach, lastLine.current)); setLineMood('teach') }
  }, [result, loggedIn, waifu, coach])

  // ---------- solution step breakdown ----------
  const steps = useMemo(() => {
    const s = result?.solution
    if (!s) return [] as { title: string; body: string }[]
    const out: { title: string; body: string }[] = []
    if (s.keyConcept) out.push({ title: 'Concept', body: s.keyConcept })
    if (s.formulas?.length) out.push({ title: 'Formulas used', body: s.formulas.join('  ·  ') })
    if (s.body) {
      const paras = s.body.split(/\n+/).map((p) => p.trim()).filter((p) => p.length > 4)
      paras.forEach((p) => out.push({ title: 'Step', body: p }))
    }
    if (s.commonMistakes) out.push({ title: 'Common mistake', body: s.commonMistakes })
    if (s.alternativeMethod) out.push({ title: 'Alternative method', body: s.alternativeMethod })
    if (s.verification) out.push({ title: 'Verify', body: s.verification })
    return out
  }, [result])

  const advance = useCallback(() => {
    if (phase === 'question') void submitAnswer()
    else if (phase === 'verdict') void nextQuestion()
    else if (phase === 'solution') {
      if (solutionStep < steps.length - 1) setSolutionStep((s) => s + 1)
      else void nextQuestion()
    }
  }, [phase, solutionStep, steps.length, submitAnswer, nextQuestion])

  // ---------- keyboard shortcuts ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!waifu) return
      if (e.key === 'Escape') { setConfirmExit((c) => !c); return }
      if (phase === 'question') {
        if (/^[1-4]$/.test(e.key) && question && question.type !== 'numerical') {
          const idx = Number(e.key) - 1
          if (idx < question.options.length) {
            setSelected((sel) =>
              question.type === 'mcq_multi'
                ? (sel.includes(idx) ? sel.filter((x) => x !== idx) : [...sel, idx])
                : [idx])
          }
        } else if (e.key === 'Enter') { e.preventDefault(); void submitAnswer() }
      } else if (phase === 'verdict') {
        if (e.key === 's' || e.key === 'S') openSolution()
        else if (e.key === 'Enter') void nextQuestion()
      } else if (phase === 'solution') {
        if (e.key === 'ArrowRight' && solutionStep < steps.length - 1) setSolutionStep((s) => s + 1)
        else if (e.key === 'ArrowLeft' && solutionStep > 0) setSolutionStep((s) => s - 1)
        else if (e.key === 'Enter') advance()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [waifu, phase, question, selected, numerical, solutionStep, steps.length, submitAnswer, nextQuestion, openSolution, advance])

  const endSession = () => {
    setPhase('summary')
    setConfirmExit(false)
  }

  // ================= PICK SCREEN =================
  if (!waifu) {
    return (
      <div className="min-h-[calc(100vh-4rem)] relative overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-b from-primary/5 via-transparent to-background" />
        <div className="relative mx-auto max-w-4xl px-4 py-10">
          <h1 className="flex items-center gap-2.5 text-2xl font-bold tracking-tight">
            <Users className="h-7 w-7 text-primary" /> Practice with Waifus
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
            Choose your sensei. She stands full-screen beside your question — praising correct
            answers, scolding wrong ones, and walking you through every solution step by step.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className="rounded-full border border-border px-2 py-1">Keys 1-4 pick option</span>
            <span className="rounded-full border border-border px-2 py-1">Enter submit / next</span>
            <span className="rounded-full border border-border px-2 py-1">S solution · Esc exit</span>
          </div>

          <div className="mt-5 flex flex-wrap gap-2">
            {SUBJECTS.map((s) => (
              <Button
                key={s}
                size="sm"
                variant={subject === s ? 'default' : 'outline'}
                onClick={() => setSubject(s)}
              >
                {SUBJECT_META[s].name}
              </Button>
            ))}
          </div>

          <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
            {unlocked.map((w) => (
              <button
                key={w.slug}
                onClick={() => startWith(w)}
                className="group relative overflow-hidden rounded-2xl border border-border text-left transition-all hover:border-primary/60 hover:shadow-lg hover:shadow-primary/10"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={w.images[0]}
                  alt={w.name}
                  className="aspect-[3/4] w-full object-cover transition-transform duration-300 group-hover:scale-105"
                />
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 to-transparent p-2.5 pt-8">
                  <p className="text-sm font-semibold text-white">{w.name}</p>
                  <p className="text-[10px] uppercase tracking-wider text-white/70">
                    Lv {w.level} · {w.rarity}
                  </p>
                </div>
              </button>
            ))}
          </div>
          {unlocked.length === 0 && (
            <p className="mt-8 rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
              Level up through practice to unlock more senseis — Rem, the free starter sensei, should already be unlocked.
            </p>
          )}
        </div>
      </div>
    )
  }

  // ================= FULLSCREEN SESSION =================
  const moodGlow =
    lineMood === 'praise' ? 'shadow-[0_0_120px_30px_rgba(34,197,94,0.35)]'
      : lineMood === 'punish' ? 'shadow-[0_0_120px_30px_rgba(239,68,68,0.35)]'
        : 'shadow-[0_0_120px_30px_rgba(168,85,247,0.25)]'

  const accuracy = score.correct + score.wrong > 0
    ? Math.round((100 * score.correct) / (score.correct + score.wrong))
    : 0

  return (
    <div className="fixed inset-0 z-50 overflow-hidden bg-[#0b0a12]">
      {/* stage: waifu full-screen, pose crossfade */}
      <AnimatePresence mode="popLayout">
        <motion.div
          key={`${waifu.slug}-${pose}`}
          className={cn('absolute inset-0 will-change-transform', moodGlow)}
          initial={{ opacity: 0, scale: 1.05, x: 24 }}
          animate={{ opacity: phase === 'verdict' ? 1 : 0.92, scale: 1, x: 0 }}
          exit={{ opacity: 0, scale: 1.03, x: -16 }}
          transition={{ duration: 0.5, ease: 'easeOut' }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={stages[pose % stages.length]}
            alt={waifu.name}
            className={cn(
              'absolute bottom-0 left-1/2 h-full max-h-full w-auto max-w-none -translate-x-1/2 object-contain sm:left-[38%] lg:left-[34%]',
            )}
            style={{ filter: 'saturate(1.08)' }}
          />
        </motion.div>
      </AnimatePresence>

      {/* idle breath overlay */}
      <motion.div
        className="pointer-events-none absolute bottom-0 left-1/2 h-full w-full -translate-x-1/2 sm:left-[38%] lg:left-[34%]"
        animate={{ y: [0, -12, 0] }}
        transition={{ duration: 5.5, repeat: Infinity, ease: 'easeInOut' }}
        style={{ mixBlendMode: 'overlay', background: 'radial-gradient(ellipse at 50% 70%, rgba(255,255,255,0.05), transparent 55%)' }}
      />

      {/* reaction FX: hearts on correct, anger shake on wrong */}
      <AnimatePresence>
        {fx && phase === 'verdict' && (
          <motion.div key={fx.id} className="pointer-events-none absolute inset-0 z-20" exit={{ opacity: 0 }}>
            {fx.kind === 'hearts' ? (
              <>
                {[0, 1, 2, 3, 4].map((i) => (
                  <motion.div
                    key={i}
                    className="absolute"
                    style={{ left: `${38 + i * 7}%`, bottom: '55%' }}
                    initial={{ y: 0, opacity: 0, scale: 0.6 }}
                    animate={{ y: -180 - i * 30, opacity: [0, 1, 1, 0], scale: 1 + (i % 3) * 0.4, rotate: (i - 2) * 14 }}
                    transition={{ duration: 1.6, delay: i * 0.12 }}
                  >
                    <Heart className="h-8 w-8 fill-pink-400 text-pink-300" />
                  </motion.div>
                ))}
              </>
            ) : (
              <motion.div
                className="absolute inset-0"
                initial={{ x: 0 }}
                animate={{ x: [0, -18, 16, -10, 6, 0] }}
                transition={{ duration: 0.55 }}
                style={{ boxShadow: 'inset 0 0 160px 40px rgba(239,68,68,0.45)' }}
              />
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* vignette + top HUD */}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/50" />
      <div className="absolute top-0 right-0 left-0 z-10 flex items-center justify-between gap-2 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 rounded-full border border-white/15 bg-black/50 px-3 py-1.5 backdrop-blur">
            <Sparkles className="h-3.5 w-3.5 text-amber-300" />
            <span className="text-xs font-medium text-white/90">
              {waifu.name} · <span className="text-emerald-300">{score.correct}✓</span> / <span className="text-rose-300">{score.wrong}✗</span> · {accuracy}%
              {streak >= 2 && <span className="ml-1 inline-flex items-center gap-0.5 text-amber-300"><Flame className="h-3 w-3" />{streak}</span>}
            </span>
          </div>
          {/* in-session subject switcher */}
          <div className="flex items-center gap-1 rounded-full border border-white/15 bg-black/50 px-2 py-1 backdrop-blur">
            {SUBJECTS.map((s) => (
              <button
                key={s}
                className={cn('rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider transition-colors',
                  subject === s ? 'bg-violet-500/80 text-white' : 'text-white/60 hover:text-white')}
                onClick={() => setSubject(s)}
              >{s.slice(0, 4)}</button>
            ))}
          </div>
        </div>
        <Button variant="ghost" size="sm" className="text-white/70 hover:bg-white/10 hover:text-white" onClick={() => setConfirmExit(true)}>
          <X className="h-4 w-4" /> Exit
        </Button>
      </div>

      {/* coach speech bubble */}
      {line && (
        <motion.div
          key={line}
          initial={{ opacity: 0, y: 16, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          className={cn(
            'absolute top-16 left-1/2 z-10 w-[min(92vw,26rem)] -translate-x-1/2 rounded-2xl border p-4 backdrop-blur-md sm:left-[38%] lg:left-[34%]',
            lineMood === 'praise' && 'border-emerald-400/40 bg-emerald-950/70',
            lineMood === 'punish' && 'border-rose-400/40 bg-rose-950/70',
            (lineMood === 'teach' || lineMood === 'neutral') && 'border-violet-400/40 bg-violet-950/60'
          )}
        >
          <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-white/50">
            {lineMood === 'praise' ? 'Praise' : lineMood === 'punish' ? 'Scolding' : 'Sensei'} · {waifu.name}
          </p>
          <p className="mt-1 text-sm leading-relaxed text-white/95">{line}</p>
        </motion.div>
      )}

      {/* question card — floating right panel */}
      <div className="absolute right-0 bottom-0 left-0 z-10 p-3 sm:left-auto sm:top-20 sm:w-[26rem] sm:p-4">
        <AnimatePresence mode="wait">
          {question && (phase === 'question' || phase === 'verdict' || phase === 'solution') && (
            <motion.div
              key={question.id + phase}
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
              className="max-h-[62vh] overflow-y-auto rounded-2xl border border-white/15 bg-black/70 p-4 backdrop-blur-xl sm:max-h-[80vh]"
            >
              <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                <span className="rounded-full bg-white/10 px-2 py-0.5 uppercase tracking-wider text-white/70">{question.subject.name}</span>
                <span className="rounded-full bg-white/10 px-2 py-0.5 text-white/70">{question.difficulty}</span>
                {question.sourceYear && <span className="rounded-full bg-white/10 px-2 py-0.5 text-white/70">PYQ {question.sourceYear}</span>}
                {question.type === 'numerical' && <span className="rounded-full bg-white/10 px-2 py-0.5 text-white/70">numerical</span>}
                <span className="ml-auto text-white/40">#{askedIds.length}</span>
              </div>

              <p className="mt-2.5 whitespace-pre-wrap text-sm leading-relaxed text-white/90">{question.text}</p>

              {question.type === 'numerical' ? (
                phase === 'question' ? (
                  <input
                    value={numerical}
                    onChange={(e) => setNumerical(e.target.value)}
                    inputMode="decimal"
                    placeholder="Your answer"
                    className="mt-4 w-full rounded-xl border border-white/20 bg-white/5 px-4 py-2.5 text-lg font-mono text-white outline-none focus:border-violet-400/60"
                  />
                ) : (
                  <div className="mt-3 space-y-1 text-sm">
                    <p className="text-white/70">You: <span className="font-mono text-white">{numerical || '—'}</span></p>
                    {result?.numericalAnswer !== undefined && <p className="text-white/70">Answer: <span className="font-mono text-emerald-300">{result.numericalAnswer}</span></p>}
                  </div>
                )
              ) : (
                <div className="mt-3 space-y-1.5">
                  {question.options.map((o) => {
                    const revealed = phase !== 'question'
                    const isRight = revealed && result?.correctOptions?.includes(o.idx)
                    const isPicked = selected.includes(o.idx)
                    return (
                      <button
                        key={o.idx}
                        disabled={phase !== 'question'}
                        onClick={() => setSelected((sel) =>
                          question.type === 'mcq_multi'
                            ? (sel.includes(o.idx) ? sel.filter((x) => x !== o.idx) : [...sel, o.idx])
                            : [o.idx]
                        )}
                        className={cn(
                          'flex w-full items-start gap-2.5 rounded-xl border p-2.5 text-left text-sm transition-colors',
                          phase === 'question' && 'border-white/15 hover:border-violet-400/50 hover:bg-white/5',
                          phase !== 'question' && isRight && 'border-emerald-400/60 bg-emerald-500/15',
                          phase !== 'question' && isPicked && !isRight && 'border-rose-400/60 bg-rose-500/15',
                          phase !== 'question' && !isRight && !isPicked && 'border-white/10 opacity-60',
                          phase === 'question' && isPicked && 'border-violet-400/70 bg-violet-500/20'
                        )}
                      >
                        <span className={cn('mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px] font-bold',
                          isRight ? 'border-emerald-400 text-emerald-300' : isPicked ? 'border-violet-400 text-violet-200' : 'border-white/30 text-white/60')}>
                          {String.fromCharCode(65 + o.idx)}
                          <span className="sr-only">shortcut {o.idx + 1}</span>
                        </span>
                        <span className="text-white/90">{o.text}</span>
                      </button>
                    )
                  })}
                </div>
              )}

              {phase === 'verdict' && (
                <motion.div initial={{ scale: 0.9 }} animate={{ scale: 1 }} className={cn('mt-3 rounded-xl border p-3 text-center',
                  result?.isCorrect === true ? 'border-emerald-400/50 bg-emerald-500/15' : 'border-rose-400/50 bg-rose-500/15')}>
                  <p className={cn('text-lg font-bold', result?.isCorrect === true ? 'text-emerald-300' : 'text-rose-300')}>
                    {result?.isCorrect === true ? 'CORRECT' : 'WRONG'}
                  </p>
                  <p className="text-xs text-white/60">
                    {result?.isCorrect === true
                      ? `${waifu.name} is proud.`
                      : `Let ${waifu.name} walk you through it.`}
                  </p>
                </motion.div>
              )}

              {phase === 'solution' && steps.length > 0 && (
                <div className="mt-3 space-y-2">
                  <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-violet-300">
                    <BookOpen className="h-3 w-3" /> {waifu.name} explains — step {solutionStep + 1}/{steps.length}
                  </p>
                  <motion.div key={solutionStep} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }}
                    className="rounded-xl border border-violet-400/30 bg-violet-500/10 p-3">
                    <p className="text-[10px] uppercase tracking-wider text-violet-300/80">{steps[solutionStep].title}</p>
                    <p className="mt-1 text-sm leading-relaxed text-white/90">{steps[solutionStep].body}</p>
                  </motion.div>
                  {result?.solution?.solutionImages?.slice(0, 2).map((im) => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img key={im.url} src={im.url} alt={im.altText} className="mt-1 w-full rounded-xl border border-white/10 object-contain" />
                  ))}
                  <div className="flex gap-2">
                    {solutionStep > 0 && <Button variant="outline" size="sm" className="flex-1" onClick={() => setSolutionStep((s) => s - 1)}><ChevronLeft className="h-3.5 w-3.5" />Back</Button>}
                    {solutionStep < steps.length - 1
                      ? <Button size="sm" className="flex-1" onClick={() => setSolutionStep((s) => s + 1)}>Next step<ChevronRight className="h-3.5 w-3.5" /></Button>
                      : <Button size="sm" className="flex-1" onClick={() => void nextQuestion()}>Next question<ChevronRight className="h-3.5 w-3.5" /></Button>}
                  </div>
                </div>
              )}

              {phase === 'question' && (
                <Button className="mt-4 w-full" disabled={loading} onClick={() => void submitAnswer()}>
                  {loading ? <RefreshCw className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}
                  Submit to {waifu.name}
                </Button>
              )}
              {phase === 'verdict' && (
                <div className="mt-4 flex gap-2">
                  {!loggedIn && !result?.solution ? (
                    <Button className="flex-1" onClick={onRequireAuth}>
                      <GraduationCap className="mr-1.5 h-4 w-4" />
                      Sign in for {waifu.name}'s walkthrough
                    </Button>
                  ) : (
                    <Button variant="outline" className="flex-1" onClick={openSolution}>Explain it</Button>
                  )}
                  <Button variant={(!loggedIn && !result?.solution) ? 'outline' : 'default'} className="flex-1" onClick={() => void nextQuestion()}>Next question</Button>
                </div>
              )}
              {!loggedIn && (
                <p className="mt-3 text-center text-[11px] text-white/50">
                  Answers are graded but not recorded —{' '}
                  <button className="underline" onClick={onRequireAuth}>sign in</button> to save progress.
                </p>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* session summary */}
      <AnimatePresence>
        {phase === 'summary' && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="absolute inset-0 z-30 flex items-center justify-center bg-black/80 backdrop-blur-md p-4">
            <motion.div initial={{ scale: 0.9, y: 20 }} animate={{ scale: 1, y: 0 }}
              className="w-[min(92vw,28rem)] rounded-3xl border border-white/15 bg-zinc-950 p-6 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-violet-500/20">
                <GraduationCap className="h-7 w-7 text-violet-300" />
              </div>
              <h2 className="mt-3 text-xl font-bold text-white">Session with {waifu.name}</h2>
              <p className="mt-1 text-sm text-white/60">{askedIds.length} {askedIds.length === 1 ? 'question' : 'questions'} · {SUBJECT_META[subject].name}</p>
              <div className="mt-5 grid grid-cols-4 gap-2 text-center">
                <div className="rounded-xl border border-white/10 bg-white/5 p-3">
                  <p className="text-2xl font-bold text-emerald-300">{score.correct}</p>
                  <p className="text-[10px] uppercase tracking-wider text-white/50">Correct</p>
                </div>
                <div className="rounded-xl border border-white/10 bg-white/5 p-3">
                  <p className="text-2xl font-bold text-rose-300">{score.wrong}</p>
                  <p className="text-[10px] uppercase tracking-wider text-white/50">Wrong</p>
                </div>
                <div className="rounded-xl border border-white/10 bg-white/5 p-3">
                  <p className="text-2xl font-bold text-amber-300">{accuracy}%</p>
                  <p className="text-[10px] uppercase tracking-wider text-white/50">Accuracy</p>
                </div>
                <div className="rounded-xl border border-white/10 bg-white/5 p-3">
                  <p className="text-2xl font-bold text-violet-300">{bestStreak}</p>
                  <p className="text-[10px] uppercase tracking-wider text-white/50">Best run</p>
                </div>
              </div>
              <p className="mt-4 text-xs text-white/50">{waifu.name} has logged this session. XP and streak events were counted like normal practice.</p>
              <div className="mt-5 flex gap-2">
                <Button variant="outline" className="flex-1" onClick={() => setPhase('question')}>Keep going</Button>
                <Button className="flex-1" onClick={() => navigate('/home')}>Back to home</Button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* exit confirm */}
      <AnimatePresence>
        {confirmExit && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="absolute inset-0 z-20 flex items-center justify-center bg-black/70 backdrop-blur-sm"
            onClick={() => setConfirmExit(false)}>
            <motion.div initial={{ scale: 0.9 }} animate={{ scale: 1 }} className="w-[min(90vw,22rem)] rounded-2xl border border-white/15 bg-zinc-950 p-5 text-center"
              onClick={(e) => e.stopPropagation()}>
              <p className="text-sm text-white/90">End the session with {waifu.name}?</p>
              <p className="mt-1 text-xs text-white/50">Score {score.correct} correct · {score.wrong} wrong · {askedIds.length} served</p>
              <div className="mt-4 flex gap-2">
                <Button variant="outline" className="flex-1" onClick={() => setConfirmExit(false)}>Keep going</Button>
                <Button className="flex-1" onClick={endSession}>End session</Button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {question === null && !loading && (
        <div className="absolute inset-0 flex items-center justify-center">
          <Button size="lg" onClick={() => void nextQuestion()}><RefreshCw className="mr-2 h-4 w-4" /> Draw a question</Button>
        </div>
      )}
    </div>
  )
}
