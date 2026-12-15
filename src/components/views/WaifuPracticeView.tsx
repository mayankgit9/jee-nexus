'use client'

// 9.1 — PRACTICE WITH WAIFUS: a fullscreen coached practice session.
// The chosen waifu stands full-screen (animated idle bob + breath + react
// motions), speaks a coach line per event (praise on correct, punish on
// wrong, teach over the step-by-step solution), and the question card rides
// in a floating panel beside her. Uses the existing /api/questions/random +
// /api/questions/submit pipeline — no new backend.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { X, ChevronRight, Sparkles, Volume2, RefreshCw, Users, ArrowLeft } from 'lucide-react'
import { api, navigate } from '@/lib/client'
import { WAIFUS, COACH_PACKS, type WaifuDef } from '@/lib/waifu'
import { loadCompanionPrefs } from '@/lib/waifu'
import type { PublicQuestion, QuestionSolution, SubjectKey } from '@/lib/types'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { SUBJECT_META } from '@/lib/types'
import { toast } from '@/hooks/use-toast'

interface SubmittedResult {
  isCorrect: boolean | null
  correctOptions?: number[]
  numericalAnswer?: number
  numericalTolerance?: number
  solution: QuestionSolution | null
}

type Phase = 'pick' | 'question' | 'verdict' | 'solution'

interface Props {
  level: number
  loggedIn: boolean
  onRequireAuth: () => void
}

const SUBJECTS: SubjectKey[] = ['physics', 'chemistry', 'mathematics']

/** pick a random line from a pack, not repeating the previous one */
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
  const [pose, setPose] = useState(0) // cycles the stage portrait
  const [score, setScore] = useState({ correct: 0, wrong: 0 })
  const [streak, setStreak] = useState(0)
  const [loading, setLoading] = useState(false)
  const [solutionStep, setSolutionStep] = useState(0)
  const [confirmExit, setConfirmExit] = useState(false)
  const lastLine = useRef<string | null>(null)
  const served = useRef<Set<string>>(new Set())

  const coach = waifu ? (waifu.coach ?? COACH_PACKS[waifu.slug]) : null

  // ---------- waifu picking ----------
  const unlocked = useMemo(() => WAIFUS.filter((w) => w.level <= level), [level])

  const startWith = (w: WaifuDef) => {
    setWaifu(w)
    setPhase('question')
    setLine(w.coach?.intro ? pickLine(w.coach.intro, null) : '')
    setLineMood('neutral')
    lastLine.current = null
  }

  // ---------- question flow ----------
  // initial draw when waifu selected
  const nextQuestion = useCallback(async () => {
    setLoading(true)
    setSelected([])
    setResult(null)
    setSolutionStep(0)
    try {
      const r = await api<{ questions: PublicQuestion[] }>('/api/questions/random', {
        subject, count: 1, excludeQuestionIds: [...served.current].slice(-400), includeAttempted: false,
      })
      if (!r.questions?.length) {
        // fall back: widen the net
        const r2 = await api<{ questions: PublicQuestion[] }>('/api/questions/random', { subject, count: 1, includeAttempted: true })
        if (!r2.questions?.length) {
          toast({ title: 'Pool exhausted', description: 'You have served every question here — switch subjects or exit.' })
          return
        }
        setQuestion(r2.questions[0])
      } else {
        setQuestion(r.questions[0])
      }
      served.current.add(question?.id ?? '')
      setPhase('question')
      if (coach) { setLine(pickLine(coach.teach, lastLine.current)); setLineMood('teach') }
    } catch (e) {
      toast({ title: 'Could not draw a question', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setLoading(false)
    }
  }, [subject, coach, question])

  const submitAnswer = async () => {
    if (!question || !waifu) return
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
      setStreak((st) => (good ? st + 1 : 0))
      if (coach) {
        setLine(pickLine(good ? coach.praise : coach.punish, lastLine.current))
        setLineMood(good ? 'praise' : 'punish')
      }
      setPose((p) => p + 1)
    } catch (e) {
      toast({ title: 'Submission failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setLoading(false)
    }
  }

  const openSolution = () => {
    if (!coach || !result?.solution) return
    setPhase('solution')
    setSolutionStep(0)
    setLine(pickLine(coach.teach, lastLine.current))
    setLineMood('teach')
  }

  // ---------- solution step breakdown ----------
  const steps = useMemo(() => {
    const s = result?.solution
    if (!s) return [] as { title: string; body: string }[]
    const out: { title: string; body: string }[] = []
    if (s.keyConcept) out.push({ title: 'Concept', body: s.keyConcept })
    if (s.formulas?.length) out.push({ title: 'Formulas used', body: s.formulas.join('  ·  ') })
    if (s.body) {
      // split the worked body into paragraphs → steps
      const paras = s.body.split(/\n+|(?:\d+\.\s)/g).map((p) => p.trim()).filter((p) => p.length > 4)
      paras.forEach((p, i) => out.push({ title: `Step`, body: p }))
    }
    if (s.commonMistakes) out.push({ title: 'Common mistake', body: s.commonMistakes })
    if (s.alternativeMethod) out.push({ title: 'Alternative method', body: s.alternativeMethod })
    if (s.verification) out.push({ title: 'Verify', body: s.verification })
    return out
  }, [result])

  // ---------- exit ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setConfirmExit((c) => !c)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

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
            answers, scolding wrong ones, and walking you through every solution step.
          </p>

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
              No waifus unlocked yet — reach level 6 through normal practice and come back.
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

  return (
    <div className="fixed inset-0 z-50 overflow-hidden bg-[#0b0a12]">
      {/* stage: waifu full-screen, animated idle */}
      <AnimatePresence mode="wait">
        <motion.div
          key={waifu.slug + (phase === 'verdict' ? `v${score.correct + score.wrong}` : '')}
          className={cn('absolute inset-0 will-change-transform', moodGlow)}
          initial={{ opacity: 0, scale: 1.04 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 1.02 }}
          transition={{ duration: 0.35 }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={waifu.images[pose % waifu.images.length]}
            alt={waifu.name}
            className={cn(
              'absolute bottom-0 left-1/2 h-full max-h-full w-auto max-w-none -translate-x-1/2 object-contain sm:left-[38%] lg:left-[34%]',
              phase === 'verdict' ? 'opacity-95' : 'opacity-80'
            )}
            style={{ filter: 'saturate(1.08)' }}
          />
          {/* idle bob overlay — continuous body motion */}
          <motion.div
            className="absolute bottom-0 left-1/2 h-full w-full -translate-x-1/2 sm:left-[38%] lg:left-[34%]"
            animate={{ y: [0, -14, 0], rotate: [0, 0.6, 0] }}
            transition={{ duration: 5.5, repeat: Infinity, ease: 'easeInOut' }}
            style={{ pointerEvents: 'none', mixBlendMode: 'overlay', background: 'radial-gradient(ellipse at 50% 70%, rgba(255,255,255,0.06), transparent 55%)' }}
          />
        </motion.div>
      </AnimatePresence>

      {/* vignette + top HUD */}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/50" />
      <div className="absolute top-0 right-0 left-0 z-10 flex items-center justify-between p-4">
        <div className="flex items-center gap-2 rounded-full border border-white/15 bg-black/50 px-3 py-1.5 backdrop-blur">
          <Sparkles className="h-3.5 w-3.5 text-amber-300" />
          <span className="text-xs font-medium text-white/90">
            {waifu.name} · {subject} · <span className="text-emerald-300">{score.correct}✓</span> / <span className="text-rose-300">{score.wrong}✗</span>
            {streak >= 2 && <span className="ml-1 text-amber-300">🔥{streak}</span>}
          </span>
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
              {/* meta */}
              <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                <span className="rounded-full bg-white/10 px-2 py-0.5 uppercase tracking-wider text-white/70">{question.subject.name}</span>
                <span className="rounded-full bg-white/10 px-2 py-0.5 text-white/70">{question.difficulty}</span>
                {question.sourceYear && <span className="rounded-full bg-white/10 px-2 py-0.5 text-white/70">PYQ {question.sourceYear}</span>}
                <span className="ml-auto text-white/40">#{served.current.size}</span>
              </div>

              <p className="mt-2.5 whitespace-pre-wrap text-sm leading-relaxed text-white/90">{question.text}</p>

              {/* options / numerical input */}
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
                        </span>
                        <span className="text-white/90">{o.text}</span>
                      </button>
                    )
                  })}
                </div>
              )}

              {/* verdict banner */}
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

              {/* step-by-step solution */}
              {phase === 'solution' && steps.length > 0 && (
                <div className="mt-3 space-y-2">
                  <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-violet-300">
                    <Volume2 className="h-3 w-3" /> {waifu.name} explains — step {solutionStep + 1}/{steps.length}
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
                    {solutionStep > 0 && <Button variant="outline" size="sm" className="flex-1" onClick={() => setSolutionStep((s) => s - 1)}>Back</Button>}
                    {solutionStep < steps.length - 1
                      ? <Button size="sm" className="flex-1" onClick={() => setSolutionStep((s) => s + 1)}>Next step <ChevronRight className="h-3.5 w-3.5" /></Button>
                      : <Button size="sm" className="flex-1" onClick={() => void nextQuestion()}>Next question <ChevronRight className="h-3.5 w-3.5" /></Button>}
                  </div>
                </div>
              )}

              {/* actions */}
              {phase === 'question' && (
                <Button className="mt-4 w-full" disabled={loading} onClick={() => void submitAnswer()}>
                  {loading ? <RefreshCw className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}
                  Submit to {waifu.name}
                </Button>
              )}
              {phase === 'verdict' && (
                <div className="mt-4 flex gap-2">
                  <Button variant="outline" className="flex-1" onClick={openSolution}>Explain it</Button>
                  <Button className="flex-1" onClick={() => void nextQuestion()}>Next question</Button>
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

      {/* exit confirm */}
      <AnimatePresence>
        {confirmExit && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="absolute inset-0 z-20 flex items-center justify-center bg-black/70 backdrop-blur-sm"
            onClick={() => setConfirmExit(false)}>
            <motion.div initial={{ scale: 0.9 }} animate={{ scale: 1 }} className="w-[min(90vw,22rem)] rounded-2xl border border-white/15 bg-zinc-950 p-5 text-center"
              onClick={(e) => e.stopPropagation()}>
              <p className="text-sm text-white/90">End the session with {waifu.name}?</p>
              <p className="mt-1 text-xs text-white/50">Score {score.correct} correct · {score.wrong} wrong · {served.current.size} served</p>
              <div className="mt-4 flex gap-2">
                <Button variant="outline" className="flex-1" onClick={() => setConfirmExit(false)}>Keep going</Button>
                <Button className="flex-1" onClick={() => navigate('/home')}>End session</Button>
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
