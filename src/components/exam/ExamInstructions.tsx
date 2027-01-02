'use client'

// JEE NEXUS — pre-exam instructions + declaration screen (NTA-style).
// Shown before the question paper opens. NOTE: the attempt (and therefore
// the server timer) is created before this screen mounts, so the live
// countdown is displayed here and the copy says so honestly — reading time
// comes out of the exam clock, exactly like a resumed attempt.
import { useState } from 'react'
import { AlertTriangle, Clock3, FileCheck, Maximize, Timer } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { cn } from '@/lib/utils'

export interface ExamMarking {
  mcqSingle: { correct: number; incorrect: number; unattempted: number }
  mcqMulti: { correct: number; partial: boolean; incorrect: number; unattempted: number }
  numerical: { correct: number; incorrect: number; unattempted: number }
}

export interface ExamInstructionsProps {
  title: string
  patternName: string
  durationMinutes: number
  totalQuestions: number
  sections: { label: string; count: number; maxMarks?: number }[]
  typeCounts: { single: number; multi: number; numerical: number }
  timeLabel: string
  lowTime: boolean
  resumed: boolean
  answeredCount: number
  /** Self-paced/custom tests can pause (clock freezes server-side); timed mocks cannot. */
  pausable?: boolean
  /** Paper warnings from the start payload (incomplete/inflated paper, optional-numerical rule…). */
  warnings?: string[]
  optionalNumerical?: { printedPerSubject: number; attemptAny: number } | null
  /** Exact pattern marking from the start payload — never hard-code +4/-1. */
  marking?: ExamMarking
  /** Exact paper maximum (optional-numerical cap applied), if known. */
  maxMarks?: number
  /** fullscreen=true when the user chose Start in full screen. */
  onStart: (fullscreen?: boolean) => void
}

const DEFAULT_MARKING: ExamMarking = {
  mcqSingle: { correct: 4, incorrect: -1, unattempted: 0 },
  mcqMulti: { correct: 4, partial: true, incorrect: 0, unattempted: 0 },
  numerical: { correct: 4, incorrect: -1, unattempted: 0 },
}
const fmtMarks = (n: number) => (n > 0 ? `+${n}` : `${n}`)

const PALETTE_LEGEND: { swatch: string; label: string; meaning: string }[] = [
  { swatch: 'border-border bg-muted', label: 'Not visited', meaning: 'You have not opened this question yet.' },
  { swatch: 'border-rose-600/50 bg-rose-500/25 dark:border-rose-400/50', label: 'Not answered', meaning: 'You opened it but saved no answer.' },
  { swatch: 'border-emerald-600/50 bg-emerald-500/25 dark:border-emerald-400/50', label: 'Answered', meaning: 'An answer is saved for this question.' },
  { swatch: 'border-violet-600/50 bg-violet-500/25 dark:border-violet-400/50', label: 'Marked for review', meaning: 'Flagged to revisit; no answer saved.' },
  { swatch: 'border-violet-600/50 bg-violet-500/25 ring-2 ring-emerald-500 dark:border-violet-400/50 dark:ring-emerald-400', label: 'Answered + marked', meaning: 'Flagged to revisit, and the saved answer WILL be graded.' },
]

export function ExamInstructions(props: ExamInstructionsProps) {
  const [declared, setDeclared] = useState(false)
  const { sections, typeCounts } = props
  const marking = props.marking ?? DEFAULT_MARKING
  const maxMarks = props.maxMarks ?? props.totalQuestions * marking.mcqSingle.correct

  return (
    <div className="fixed inset-0 z-[60] flex flex-col overflow-hidden bg-background bg-[radial-gradient(70rem_34rem_at_15%_-10%,rgba(99,102,241,0.16),transparent_60%),radial-gradient(55rem_28rem_at_95%_0%,rgba(34,211,238,0.10),transparent_60%)]">
      <header className="z-20 border-b border-border/70 bg-card/80 shadow-[0_14px_40px_-26px_rgba(15,23,42,0.55)] backdrop-blur-xl">
        <div className="mx-auto flex min-h-16 w-full max-w-5xl items-center justify-between gap-3 px-3 py-2.5 sm:px-4">
          <div className="flex min-w-0 items-center gap-3">
            <span className="max-w-[55vw] truncate font-display text-base font-bold tracking-tight sm:max-w-none">{props.title}</span>
            <Badge variant="outline" className="hidden shrink-0 rounded-full border-amber-400/40 bg-amber-400/10 font-semibold text-amber-700 dark:text-amber-300 sm:inline-flex">{props.patternName}</Badge>
          </div>
          <div role="timer" aria-label={`Time remaining ${props.timeLabel}`} className={cn('flex min-h-11 shrink-0 items-center gap-2 rounded-full border px-4 py-2 font-mono text-base font-bold tabular-nums shadow-md',
            props.lowTime ? 'motion-safe:animate-pulse border-rose-500/60 bg-rose-500/15 text-rose-700 shadow-rose-500/15 dark:text-rose-300' : 'border-transparent bg-gradient-to-r from-indigo-700 to-cyan-700 text-white shadow-indigo-500/25')}>
            <Timer className="h-4 w-4" />
            {props.timeLabel}
          </div>
        </div>
      </header>

      <ScrollArea className="flex-1">
        <div className="mx-auto w-full min-w-0 max-w-5xl space-y-5 p-3 pb-10 sm:p-6">
          <div>
            <h1 className="font-display text-3xl font-bold tracking-tight sm:text-4xl">{props.resumed ? 'Resume examination' : 'Instructions'}</h1>
            <p className="mt-1 flex items-start gap-1.5 text-sm text-amber-700 dark:text-amber-300">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                The exam clock is already running on the server{props.resumed ? ' — this attempt is in progress' : ''}.
                Read quickly, tick the declaration and start. The paper auto-submits when the timer reaches zero.
              </span>
            </p>
            {props.resumed && (
              <p className="mt-1 text-sm text-muted-foreground">
                {props.answeredCount} answer{props.answeredCount === 1 ? '' : 's'} already saved — they are restored exactly as you left them.
              </p>
            )}
            {props.warnings && props.warnings.length > 0 && (
              <div className="mt-4 space-y-2 rounded-[1.5rem] border border-amber-400/40 bg-amber-400/10 p-4 text-sm leading-relaxed text-amber-800 backdrop-blur dark:text-amber-200" role="alert">
                {props.warnings.map((w) => (
                  <p key={w} className="flex items-start gap-1.5">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> <span>{w}</span>
                  </p>
                ))}
              </div>
            )}
          </div>

          {/* pattern */}
          <section className="rounded-[1.75rem] border border-border/70 bg-card/70 bg-gradient-to-br from-indigo-500/[0.07] via-transparent to-cyan-500/[0.05] shadow-[0_20px_55px_-28px_rgba(15,23,42,0.55)] backdrop-blur-xl p-5 sm:p-7">
            <h2 className="mb-4 flex items-center gap-2.5 text-sm font-bold uppercase tracking-[0.14em] text-indigo-700 dark:text-cyan-300">
              <Clock3 className="h-8 w-8 rounded-xl bg-gradient-to-br from-indigo-700 to-cyan-700 p-1.5 text-white shadow-md shadow-indigo-500/25" /> Paper pattern
            </h2>
            <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
              <Stat label="Total questions" value={props.totalQuestions} />
              <Stat label="Duration" value={`${props.durationMinutes} min`} />
              <Stat label="Sections" value={sections.length} />
              <Stat label="Max marks" value={maxMarks} />
            </div>
            <div className="mt-3 grid gap-2 text-sm sm:grid-cols-3">
              {sections.map((s) => (
                <div key={s.label} className="flex items-center justify-between rounded-2xl border border-border/70 bg-background/40 px-3.5 py-2.5 backdrop-blur">
                  <span className="font-medium">{s.label}</span>
                  <span className="text-muted-foreground">{s.count} questions · {s.maxMarks ?? s.count * marking.mcqSingle.correct} marks</span>
                </div>
              ))}
            </div>
            <p className="mt-3 text-sm text-muted-foreground">
              Question types in this paper: {typeCounts.single} single-correct MCQ
              {typeCounts.multi > 0 && <>, {typeCounts.multi} multiple-correct MCQ</>}
              {typeCounts.numerical > 0 && <>, {typeCounts.numerical} numerical-value</>}.
              You may move freely between sections and questions at any time.
            </p>
            {props.optionalNumerical && (
              <p className="mt-2 rounded-2xl border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-200">
                Optional numerical rule: attempt any {props.optionalNumerical.attemptAny} of the{' '}
                {props.optionalNumerical.printedPerSubject} numerical questions per subject — only the first{' '}
                {props.optionalNumerical.attemptAny} attempted per subject count toward your score.
              </p>
            )}
          </section>

          {/* marking */}
          <section className="rounded-[1.75rem] border border-border/70 bg-card/70 bg-gradient-to-br from-indigo-500/[0.07] via-transparent to-cyan-500/[0.05] shadow-[0_20px_55px_-28px_rgba(15,23,42,0.55)] backdrop-blur-xl p-5 sm:p-7">
            <h2 className="mb-4 text-sm font-bold uppercase tracking-[0.14em] text-indigo-700 dark:text-cyan-300">Marking scheme</h2>
            <div className="overflow-x-auto rounded-[1.25rem] border border-border/70 bg-background/30 backdrop-blur">
              <table className="w-full min-w-[420px] text-left text-sm">
                <thead>
                  <tr className="border-b border-border/70 bg-muted/40 text-muted-foreground">
                    <th className="px-3 py-3 font-bold">Question type</th>
                    <th className="px-3 py-3 font-bold">Correct</th>
                    <th className="px-3 py-3 font-bold">Incorrect</th>
                    <th className="px-3 py-3 font-bold">Unattempted</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-b border-border/60">
                    <td className="px-3 py-3">Single-correct MCQ</td>
                    <td className="px-3 py-3 font-mono font-bold text-emerald-700 dark:text-emerald-300">{fmtMarks(marking.mcqSingle.correct)}</td>
                    <td className="px-3 py-3 font-mono font-bold text-rose-700 dark:text-rose-300">{fmtMarks(marking.mcqSingle.incorrect)}</td>
                    <td className="px-3 py-3 font-mono">{marking.mcqSingle.unattempted}</td>
                  </tr>
                  {typeCounts.multi > 0 && (
                    <tr className="border-b border-border/60">
                      <td className="px-3 py-3">Multiple-correct MCQ</td>
                      <td className="px-3 py-3 font-mono font-bold text-emerald-700 dark:text-emerald-300">{fmtMarks(marking.mcqMulti.correct)}{marking.mcqMulti.partial ? ' (partial credit per correct option)' : ' (all correct options required)'}</td>
                      <td className="px-3 py-3 font-mono font-bold text-rose-700 dark:text-rose-300">{marking.mcqMulti.incorrect === 0 ? '0 if any wrong option is chosen (no negative)' : fmtMarks(marking.mcqMulti.incorrect)}</td>
                      <td className="px-3 py-3 font-mono">{marking.mcqMulti.unattempted}</td>
                    </tr>
                  )}
                  {typeCounts.numerical > 0 && (
                    <tr>
                      <td className="px-3 py-3">Numerical value</td>
                      <td className="px-3 py-3 font-mono font-bold text-emerald-700 dark:text-emerald-300">{fmtMarks(marking.numerical.correct)}</td>
                      <td className="px-3 py-3 font-mono font-bold text-rose-700 dark:text-rose-300">{fmtMarks(marking.numerical.incorrect)}</td>
                      <td className="px-3 py-3 font-mono">{marking.numerical.unattempted}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* palette legend */}
          <section className="rounded-[1.75rem] border border-border/70 bg-card/70 bg-gradient-to-br from-indigo-500/[0.07] via-transparent to-cyan-500/[0.05] shadow-[0_20px_55px_-28px_rgba(15,23,42,0.55)] backdrop-blur-xl p-5 sm:p-7">
            <h2 className="mb-4 text-sm font-bold uppercase tracking-[0.14em] text-indigo-700 dark:text-cyan-300">Question palette</h2>
            <ul className="space-y-2.5 text-sm">
              {PALETTE_LEGEND.map((item) => (
                <li key={item.label} className="flex items-start gap-3">
                  <span className={cn('mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border text-xs font-bold tabular-nums shadow-sm', item.swatch)}>1</span>
                  <span><span className="font-medium">{item.label}.</span> <span className="text-muted-foreground">{item.meaning}</span></span>
                </li>
              ))}
            </ul>
          </section>

          {/* how it works */}
          <section className="rounded-[1.75rem] border border-border/70 bg-card/70 bg-gradient-to-br from-indigo-500/[0.07] via-transparent to-cyan-500/[0.05] shadow-[0_20px_55px_-28px_rgba(15,23,42,0.55)] backdrop-blur-xl p-5 sm:p-7">
            <h2 className="mb-4 text-sm font-bold uppercase tracking-[0.14em] text-indigo-700 dark:text-cyan-300">How the exam works</h2>
            <ul className="list-disc space-y-2.5 pl-5 text-sm leading-relaxed text-muted-foreground marker:text-indigo-400">
              <li>Selecting an option (or typing a numerical answer) <span className="text-foreground">autosaves immediately</span> — watch the save indicator in the header. <span className="text-foreground">Save &amp; Next</span> moves on, including into the next section.</li>
              <li><span className="text-foreground">Mark for Review</span> flags a question to revisit; marking again unmarks it. An answered + marked question is still graded.</li>
              <li><span className="text-foreground">Clear Response</span> removes the saved answer for the current question.</li>
              <li>An on-screen <span className="text-foreground">scientific calculator</span> and a <span className="text-foreground">rough-work scratchpad</span> are available from the header. Font size and the labelled <span className="text-foreground">Full screen</span> button (or <Kbd>F</Kbd>) are in the header too — or use Start in full screen below.</li>
              <li>Keyboard: <Kbd>1</Kbd>–<Kbd>4</Kbd> select option, <Kbd>←</Kbd>/<Kbd>→</Kbd> navigate, <Kbd>S</Kbd> save &amp; next, <Kbd>M</Kbd> mark/unmark, <Kbd>C</Kbd> clear, <Kbd>?</Kbd> shortcut help.</li>
              <li>Switching tabs or minimising is counted and shown as a warning — the timer keeps running regardless.</li>
              {props.pausable ? (
                <li>This is a self-paced test: <span className="text-foreground">Pause</span> (header, or <Kbd>P</Kbd>) freezes the server clock — paused time does not count, and Resume shifts your deadline. <span className="text-foreground">Save &amp; Exit</span> without pausing leaves the timer running.</li>
              ) : (
                <li><span className="text-foreground">Save &amp; Exit</span> leaves the attempt resumable from the mock list, but the server timer does <span className="text-foreground">not</span> pause. Timed mocks cannot be paused.</li>
              )}
              <li>Submit only when you are done — submission is final. At zero time the paper submits itself.</li>
            </ul>
          </section>

          {/* declaration */}
          <section className="rounded-[1.75rem] border border-border/70 bg-card/70 bg-gradient-to-br from-indigo-500/[0.07] via-transparent to-cyan-500/[0.05] shadow-[0_20px_55px_-28px_rgba(15,23,42,0.55)] backdrop-blur-xl p-5 sm:p-7">
            <label className="flex cursor-pointer items-start gap-3 rounded-[1.25rem] border border-border/60 bg-background/30 p-4 text-sm leading-relaxed transition-[color,background-color,border-color,box-shadow,transform] duration-200 motion-reduce:transition-none focus-within:ring-2 focus-within:ring-cyan-400/70 hover:border-indigo-400/40">
              <input
                type="checkbox"
                checked={declared}
                onChange={(e) => setDeclared(e.target.checked)}
                className="mt-0.5 h-5 w-5 shrink-0 accent-indigo-600"
              />
              <span>
                I have read and understood the instructions. I understand the marking scheme, that the timer
                runs on the server{props.pausable ? ' and only stops while this self-paced test is paused' : ' and cannot be paused'},
                and that tab switches are counted. I am ready to begin.
              </span>
            </label>
            <div className="mt-5 flex flex-wrap gap-2.5">
              <Button className="h-auto min-h-12 w-full whitespace-normal px-6 py-3 text-base sm:w-auto sm:px-10 rounded-full border-0 bg-gradient-to-r from-indigo-700 via-indigo-600 to-cyan-700 font-semibold text-white shadow-lg shadow-indigo-500/25 hover:from-indigo-600 hover:to-cyan-700 focus-visible:ring-2 focus-visible:ring-cyan-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-background" disabled={!declared} onClick={() => props.onStart(false)}>
                <FileCheck className="mr-2 h-5 w-5" /> {props.resumed ? 'Resume exam' : 'Start exam'}
              </Button>
              <Button variant="outline" className="h-auto min-h-12 w-full whitespace-normal px-6 py-3 text-base sm:w-auto rounded-full border-indigo-400/50 bg-background/40 font-semibold backdrop-blur hover:border-indigo-400 hover:bg-indigo-500/[0.08] focus-visible:ring-2 focus-visible:ring-cyan-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-background" disabled={!declared} onClick={() => props.onStart(true)}>
                <Maximize className="mr-2 h-5 w-5" /> {props.resumed ? 'Resume in full screen' : 'Start in full screen'}
              </Button>
            </div>
            {!declared && <p className="mt-2 text-xs text-muted-foreground">Tick the declaration to enable the start button.</p>}
          </section>
        </div>
      </ScrollArea>
    </div>
  )
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-2xl border border-border/70 bg-background/40 px-3.5 py-2.5 backdrop-blur">
      <div className="text-[11px] uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className="text-lg font-bold">{value}</div>
    </div>
  )
}

function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="rounded-lg border border-border/80 bg-muted/80 px-2 py-0.5 font-mono text-[11px] font-bold text-foreground shadow-sm">{children}</kbd>
}
