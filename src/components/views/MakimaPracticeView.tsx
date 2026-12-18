'use client'

// Practice with Makima — a fullscreen coached practice session with the
// single companion, Makima. No level/unlock required. Full-body 2D canvas
// animation (see WaifuStage/waifuAnimation), distinct movements per
// response, immediate grading anticipation, guest hints, MathText rendering.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { X, ChevronRight, ChevronLeft, Sparkles, RefreshCw, Flame, BookOpen, GraduationCap } from 'lucide-react'
import { api, navigate } from '@/lib/client'
import { MAKIMA, MAKIMA_COACH, MAKIMA_STAGE_IMAGES } from '@/lib/makima'
import { MathText } from '@/components/MathText'
import type { PublicQuestion, QuestionSolution, SubjectKey } from '@/lib/types'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { SUBJECT_META } from '@/lib/types'
import { toast } from '@/hooks/use-toast'
import { dispatchCompanionEvent } from '@/components/nexus/Companion'
import { WaifuStage } from '@/components/nexus/WaifuStage'

interface SubmittedResult {
  isCorrect: boolean | null
  correctOptions?: number[]
  numericalAnswer?: number
  numericalTolerance?: number
  solution: QuestionSolution | null
}

type Phase = 'question' | 'verdict' | 'solution' | 'summary'

interface Props {
  loggedIn: boolean
  onRequireAuth: () => void
}

const SUBJECTS: SubjectKey[] = ['physics', 'chemistry', 'mathematics']

function pickLine(pack: string[], last: string | null): string {
  if (!pack.length) return ''
  const options = pack.length > 1 && last ? pack.filter((l) => l !== last) : pack
  return options[Math.floor(Math.random() * options.length)]
}

export function MakimaPracticeView({ loggedIn, onRequireAuth }: Props) {
  const waifu = MAKIMA
  const coach = MAKIMA_COACH
  const [subject, setSubject] = useState<SubjectKey>('physics')
  const [phase, setPhase] = useState<Phase>('question')
  const [question, setQuestion] = useState<PublicQuestion | null>(null)
  const [selected, setSelected] = useState<number[]>([])
  const [numerical, setNumerical] = useState('')
  const [result, setResult] = useState<SubmittedResult | null>(null)
  const [line, setLine] = useState(MAKIMA_COACH.intro[0])
  const [lineMood, setLineMood] = useState<'neutral' | 'praise' | 'punish' | 'teach'>('neutral')
  const [pose, setPose] = useState(0)
  const [score, setScore] = useState({ correct: 0, wrong: 0 })
  const [streak, setStreak] = useState(0)
  const [bestStreak, setBestStreak] = useState(0)
  const [loading, setLoading] = useState(false)
  const [solutionStep, setSolutionStep] = useState(0)
  const [confirmExit, setConfirmExit] = useState(false)
  const [fx, setFx] = useState<{ kind: 'hearts' | 'anger' | 'grading'; id: number } | null>(null)
  const [askedIds, setAskedIds] = useState<string[]>([]) // ordered log for the summary
  const [grading, setGrading] = useState(false)
  const [hint, setHint] = useState<string | null>(null)
  const [answered, setAnswered] = useState(0)
  const [sessionSubjects, setSessionSubjects] = useState<Set<SubjectKey>>(new Set())
  const lastLine = useRef<string | null>(null)
  const served = useRef<Set<string>>(new Set())

  const stages = MAKIMA_STAGE_IMAGES

  // ---------- question flow ----------
  const nextQuestion = useCallback(async (subjectOverride?: SubjectKey) => {
    const drawSubject = subjectOverride ?? subject
    setLoading(true)
    // Do NOT clear result/selected yet: phase stays 'verdict' during the
    // draw and a null result rendered as red WRONG. Clear atomically
    // with the new question below; on fetch failure verdict stays intact.
    try {
      const r = await api<{ questions: PublicQuestion[] }>('/api/questions/random', {
        subject: drawSubject, count: 1, excludeQuestionIds: [...served.current].slice(-400), includeAttempted: false,
      })
      let q = r.questions?.[0]
      if (!q) {
        const r2 = await api<{ questions: PublicQuestion[] }>('/api/questions/random', { subject: drawSubject, count: 1, includeAttempted: true })
        q = r2.questions?.[0]
      }
      if (!q) {
        toast({ title: 'Pool exhausted', description: 'Every question in this subject has been served — switch subject or end the session.' })
        return
      }
      setHint(null)
      setSelected([])
      setResult(null)
      setSolutionStep(0)
      setNumerical('')
      served.current.add(q.id)
      setSessionSubjects((prev) => new Set(prev).add(drawSubject))
      setAskedIds((a) => [...a, q.id])
      setQuestion(q)
      setPose((p) => p + 1)
      setPhase('question')
      setLine(pickLine(coach.teach, lastLine.current)); setLineMood('teach')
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
    setGrading(true)
    setFx({ kind: 'grading', id: Date.now() })
    setLine(pickLine(coach.grading, lastLine.current)); setLineMood('teach')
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
      setAnswered((a) => a + 1)
      const nextStreak = good ? streak + 1 : 0
      setLine(pickLine(
        good ? (nextStreak >= 3 ? coach.praiseStreak : score.correct === 0 ? coach.praiseFirst : coach.praise) : coach.punish,
        lastLine.current))
      setLineMood(good ? 'praise' : 'punish')
      // XP: companion dock + stats pipeline, same event normal practice fires
      dispatchCompanionEvent({ kind: 'answer', correct: good })
    } catch (e) {
      toast({ title: 'Submission failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setLoading(false)
      setGrading(false)
    }
  }, [question, selected, numerical, loading, phase, coach, streak, score.correct])

  const showHint = useCallback(() => {
    if (phase !== 'question' || !question) return
    setHint(pickLine(coach.hint, lastLine.current))
    setLine(pickLine(coach.teach, lastLine.current)); setLineMood('teach')
    setFx({ kind: 'grading', id: Date.now() })
  }, [phase, question, coach])

  const skipQuestion = useCallback(() => {
    if (phase !== 'question' || loading) return
    setLine('Skipped. Makima allows it — once. Next.')
    setLineMood('teach')
    void nextQuestion()
  }, [phase, loading, nextQuestion])

  const poke = useCallback(() => {
    setLine(pickLine(coach.poke, lastLine.current)); setLineMood('neutral')
  }, [coach])

  const openSolution = useCallback(() => {
    // guests get graded verdicts but no answer key / worked solution
    // (answer-bank leak fix, bug-hunt 30) — gate the walkthrough instead.
    if (!result) return
    if (!loggedIn && !result.solution) {
      setLine('Makima will explain every step — but full walkthroughs are for signed-in aspirants. Sign in and she will teach you properly.')
      setLineMood('teach')
      return
    }
    if (!result.solution) return
    setPhase('solution')
    setSolutionStep(0)
    setLine(pickLine(coach.teach, lastLine.current)); setLineMood('teach')
  }, [result, loggedIn, coach])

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
        else if (e.key === 's' || e.key === 'S') showHint()
        else if (e.key === 'n' || e.key === 'N') skipQuestion()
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
  }, [phase, question, selected, numerical, solutionStep, steps.length, submitAnswer, nextQuestion, openSolution, advance, showHint, skipQuestion])

  // Subject tabs stay enabled: switching mid-question discards the current
  // question and draws a fresh one in the new subject (never leaves the
  // answered question resubmittable). With no question up, just retarget.
  const switchSubject = useCallback((s: SubjectKey) => {
    if (s === subject || loading) return
    setSubject(s)
    if (question && phase !== 'summary') {
      setLine(pickLine(coach.teach, lastLine.current)); setLineMood('teach')
      void nextQuestion(s)
    }
  }, [subject, loading, question, phase, coach, nextQuestion])

  // "Keep going" from the summary must start a fresh question — flipping
  // phase back to 'question' alone resurrected the already-answered
  // question with Submit re-enabled and the summary line still up.
  const keepGoing = useCallback(() => {
    if (loading) return
    setLine('Very well. Makima allows more — a fresh question, then.')
    setLineMood('teach')
    void nextQuestion()
  }, [loading, nextQuestion])

  const endSession = () => {
    setLine((score.correct + score.wrong > 0 && score.correct / (score.correct + score.wrong) >= 0.7) ? 'Session complete. Makima dances for good work.' : 'Session complete. Makima will see you improve next time.')
    setLineMood('praise')
    setPhase('summary')
    setConfirmExit(false)
  }

  // ================= FULLSCREEN SESSION =================
  const accuracy = score.correct + score.wrong > 0
    ? Math.round((100 * score.correct) / (score.correct + score.wrong))
    : 0

  return (
    <div className="fixed inset-0 z-50 overflow-hidden bg-[#0b0a12]">
      {/* stage: real 2D animated waifu (canvas mesh-warp, spring reactions,
          parallax, particles, streak aura) — see WaifuStage */}
      <WaifuStage
        src={stages[pose % stages.length]}
        name={waifu.name}
        mood={lineMood}
        streak={streak}
        reaction={fx}
        phase={phase}
        onPoke={poke}
      />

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
                  subject === s ? 'bg-violet-500/80 text-white' : 'text-white/60 hover:text-white disabled:opacity-40')}
                disabled={loading}
                title={question && phase !== 'summary' ? 'Switch subject — draws a fresh question' : undefined}
                onClick={() => switchSubject(s)}
              >{s.slice(0, 4)}</button>
            ))}
          </div>
        </div>
        <AnimatePresence>
          {streak >= 3 && phase !== 'summary' && (
            <motion.div
              key={`combo-${streak}`}
              initial={{ scale: 0.6, rotate: -6, opacity: 0 }}
              animate={{ scale: 1, rotate: 0, opacity: 1 }}
              exit={{ scale: 0.7, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 420, damping: 16 }}
              className="absolute top-16 right-3 z-20 flex items-center gap-1 rounded-full border border-amber-300/50 bg-amber-500/25 px-3 py-1.5 text-xs font-black tracking-wider text-amber-200 shadow-[0_0_28px_rgba(245,158,11,0.55)] backdrop-blur sm:right-[27.5rem]"
              aria-label={`${streak} answer combo`}
            >
              <Flame className="h-3.5 w-3.5" /> x{streak} COMBO
            </motion.div>
          )}
        </AnimatePresence>
        <Button variant="ghost" size="sm" className="text-white/70 hover:bg-white/10 hover:text-white" onClick={() => setConfirmExit(true)}>
          <X className="h-4 w-4" /> Exit
        </Button>
      </div>

      {/* coach speech bubble */}
      {line && phase !== 'summary' && (
        <motion.div
          key={`${lineMood}-${line}`}
          initial={{ opacity: 0, y: 22, scale: 0.88, rotate: -1.2 }}
          animate={{ opacity: 1, y: 0, scale: 1, rotate: 0 }}
          transition={{ type: 'spring', stiffness: 340, damping: 19 }}
          className={cn(
            'absolute top-[6.5rem] left-3 z-10 w-[min(48vw,17rem)] rounded-2xl border p-3 backdrop-blur-md sm:top-20 sm:left-4 sm:w-64 sm:p-4',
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
      <div className="absolute inset-x-0 bottom-0 z-10 max-w-full p-3 sm:inset-x-auto sm:right-0 sm:top-20 sm:w-[min(26rem,calc(100vw-1rem))] sm:p-4">
        <AnimatePresence mode="wait">
          {question && (phase === 'question' || phase === 'verdict' || phase === 'solution') && (
            <motion.div
              key={question.id}
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
              className="flex h-[64dvh] w-full min-w-0 flex-col overflow-hidden rounded-2xl border border-white/15 bg-black/70 p-3 backdrop-blur-xl sm:h-full sm:p-4"
            >
              <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                <span className="rounded-full bg-white/10 px-2 py-0.5 uppercase tracking-wider text-white/70">{question.subject.name}</span>
                <span className="rounded-full bg-white/10 px-2 py-0.5 text-white/70">{question.difficulty}</span>
                {question.sourceYear && <span className="rounded-full bg-white/10 px-2 py-0.5 text-white/70">PYQ {question.sourceYear}</span>}
                {question.type === 'numerical' && <span className="rounded-full bg-white/10 px-2 py-0.5 text-white/70">numerical</span>}
                <span className="ml-auto text-white/40">#{askedIds.length}</span>
              </div>

              <div className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto pr-1">
              <MathText text={question.text} className="mt-2.5 text-sm leading-relaxed text-white/90" />
              {question.images?.map((im) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={im.url} src={im.url} alt={im.altText} className="mt-2 w-full rounded-xl border border-white/10 bg-white object-contain" />
              ))}
              {hint && phase === 'question' && (
                <div className="mt-2 rounded-xl border border-violet-400/30 bg-violet-500/10 p-2.5 text-xs text-violet-100">{hint}</div>
              )}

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
                    const isRight = revealed && (result?.correctOptions?.includes(o.idx) || (result?.isCorrect === true && selected.includes(o.idx)))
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
                          'flex w-full min-w-0 items-start gap-2.5 rounded-xl border p-2 text-left text-sm transition-colors sm:p-2.5',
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
                        <MathText option text={o.text} className="min-w-0 flex-1 text-white/90 [overflow-wrap:anywhere]" />
                      </button>
                    )
                  })}
                </div>
              )}

              </div>
              {phase === 'verdict' && result && (
                <motion.div initial={{ scale: 0.9 }} animate={{ scale: 1 }} className={cn('mt-2.5 flex min-w-0 items-baseline justify-center gap-2 rounded-xl border px-3 py-2 text-center',
                  result?.isCorrect === true ? 'border-emerald-400/50 bg-emerald-500/15' : 'border-rose-400/50 bg-rose-500/15')}>
                  <p className={cn('shrink-0 text-base font-bold', result?.isCorrect === true ? 'text-emerald-300' : 'text-rose-300')}>
                    {result.isCorrect === true ? 'CORRECT' : result.isCorrect === false ? 'WRONG' : 'REVEALED'}
                  </p>
                  <p className="min-w-0 truncate text-xs text-white/60">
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
                    <MathText text={steps[solutionStep].body} className="mt-1 text-sm leading-relaxed text-white/90" />
                  </motion.div>
                  {result?.solution?.solutionImages?.slice(0, 2).map((im) => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img key={im.url} src={im.url} alt={im.altText} className="mt-1 w-full rounded-xl border border-white/10 object-contain" />
                  ))}
                  <div className="flex min-w-0 gap-2">
                    <Button variant="ghost" size="sm" className="min-w-0 whitespace-normal" onClick={() => setPhase('verdict')}>Back to verdict</Button>
                    {solutionStep > 0 && <Button variant="outline" size="sm" className="min-w-0 flex-1 whitespace-normal" onClick={() => setSolutionStep((s) => s - 1)}><ChevronLeft className="h-3.5 w-3.5" />Back</Button>}
                    {solutionStep < steps.length - 1
                      ? <Button size="sm" className="min-w-0 flex-1 whitespace-normal" onClick={() => setSolutionStep((s) => s + 1)}>Next step<ChevronRight className="h-3.5 w-3.5" /></Button>
                      : <Button size="sm" className="min-w-0 flex-1 whitespace-normal" onClick={() => void nextQuestion()}>Next question<ChevronRight className="h-3.5 w-3.5" /></Button>}
                  </div>
                </div>
              )}

              {phase === 'question' && (
                <div className="mt-3 flex min-w-0 gap-2">
                  <Button variant="outline" className="shrink-0" disabled={loading} onClick={showHint}>Hint</Button>
                  <Button variant="ghost" className="shrink-0 text-white/70" disabled={loading} onClick={skipQuestion}>Skip</Button>
                  <Button className="h-auto min-h-9 min-w-0 flex-1 whitespace-normal leading-tight" disabled={loading} onClick={() => void submitAnswer()}>
                    {grading ? <RefreshCw className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}
                    {grading ? 'Makima is grading…' : `Submit to ${waifu.name}`}
                  </Button>
                </div>
              )}
              {phase === 'verdict' && result && (
                <div className="mt-3 flex min-w-0 gap-2">
                  {!loggedIn && !result?.solution ? (
                    <Button className="h-auto min-h-9 min-w-0 flex-1 whitespace-normal leading-tight" onClick={onRequireAuth}>
                      <GraduationCap className="mr-1.5 h-4 w-4 shrink-0" />
                      Sign in for walkthrough
                    </Button>
                  ) : (
                    <Button variant="outline" className="h-auto min-h-9 min-w-0 flex-1 whitespace-normal leading-tight" onClick={openSolution}>Explain it</Button>
                  )}
                  <Button variant={(!loggedIn && !result?.solution) ? 'outline' : 'default'} className="h-auto min-h-9 min-w-0 flex-1 whitespace-normal leading-tight" disabled={loading} onClick={() => void nextQuestion()}>Next question</Button>
                </div>
              )}
              {!loggedIn && (
                <p className="mt-2 text-center text-[11px] text-white/50">
                  Answers are graded but not recorded —{' '}
                  <button className="underline" onClick={onRequireAuth}>sign in</button> to save progress.
                </p>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* session summary — Makima finale dance plays on stage behind */}
      <AnimatePresence>
        {phase === 'summary' && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="absolute inset-0 z-30 flex items-end justify-center p-3 sm:items-center sm:justify-end sm:p-8">
            {/* manga backdrop accent */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={MAKIMA.manga} alt="" aria-hidden className="pointer-events-none absolute inset-y-0 right-0 h-full w-auto object-cover opacity-[0.13] [mask-image:linear-gradient(to_left,black,transparent)]" />
            <motion.div initial={{ scale: 0.92, y: 24 }} animate={{ scale: 1, y: 0 }} transition={{ type: 'spring', stiffness: 260, damping: 22 }}
              className="relative max-h-[68dvh] w-[min(94vw,27rem)] overflow-y-auto rounded-3xl border border-white/15 bg-zinc-950/85 text-center shadow-[0_0_60px_rgba(168,85,247,0.35)] backdrop-blur-xl sm:max-h-[88vh]">
              {/* eyes banner */}
              <div className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={MAKIMA.eyesBanner} alt="Makima watching you" className="h-36 w-full object-cover sm:h-44" />
                <div className="absolute inset-0 bg-gradient-to-t from-zinc-950 via-transparent to-transparent" />
                {/* animated dance PNG (APNG) — plays even if canvas is reduced-motion.
                    Sized to the banner height with its native 9:16 aspect kept
                    (object-contain) so she reads as a figure, not a squeezed sliver. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={MAKIMA.dancePng} alt="Makima dancing" className="pointer-events-none absolute right-3 bottom-0 aspect-[9/16] h-36 w-auto max-w-[6rem] object-contain drop-shadow-[0_0_18px_rgba(236,72,153,0.65)] sm:h-44 sm:max-w-[7.5rem]" />
              </div>
              <div className="p-5 pt-2 sm:p-6 sm:pt-2">
              <h2 className="text-xl font-bold text-white">Session with {waifu.name} complete</h2>
              <p className="mt-1 text-sm text-pink-200/90">{line}</p>
              <p className="mt-1 text-sm text-white/60">{answered} answered · {[...sessionSubjects].map((k) => SUBJECT_META[k].name).join(', ') || SUBJECT_META[subject].name}</p>
              <div className="mt-4 grid grid-cols-4 gap-2 text-center">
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
              <p className="mt-4 text-xs text-white/50">{loggedIn
                  ? 'Makima has logged this session. XP and streak events were counted like normal practice.'
                  : 'Guest session — answers were graded but not recorded. Sign in to save XP and progress.'}</p>
              <div className="mt-5 flex min-w-0 gap-2">
                <Button variant="outline" className="min-w-0 flex-1 whitespace-normal" disabled={loading} onClick={keepGoing}>
                  {loading ? 'Drawing a question…' : 'Keep going'}
                </Button>
                <Button className="min-w-0 flex-1 whitespace-normal" onClick={() => navigate('/home')}>Back to home</Button>
              </div>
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
              <p className="mt-1 text-xs text-white/50">Score {score.correct} correct · {score.wrong} wrong · {answered} answered</p>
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
