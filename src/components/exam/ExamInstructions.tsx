'use client'

// JEE NEXUS — pre-exam instructions + declaration screen (NTA-style).
// Shown before the question paper opens. NOTE: the attempt (and therefore
// the server timer) is created before this screen mounts, so the live
// countdown is displayed here and the copy says so honestly — reading time
// comes out of the exam clock, exactly like a resumed attempt.
import { useState } from 'react'
import { AlertTriangle, Clock3, FileCheck, Timer } from 'lucide-react'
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
  onStart: () => void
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
    <div className="fixed inset-0 z-[60] flex flex-col bg-background">
      <header className="border-b border-border bg-card shadow-sm">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-3 px-4">
          <div className="flex min-w-0 items-center gap-3">
            <span className="truncate text-sm font-semibold">{props.title}</span>
            <Badge variant="outline" className="hidden sm:inline-flex">{props.patternName}</Badge>
          </div>
          <div className={cn('flex items-center gap-2 rounded-lg border px-3 py-1.5 font-mono text-sm font-bold',
            props.lowTime ? 'animate-pulse border-rose-500/50 bg-rose-500/10 text-rose-700 dark:text-rose-300' : 'border-primary/30 bg-primary/10 text-primary')}>
            <Timer className="h-4 w-4" />
            {props.timeLabel}
          </div>
        </div>
      </header>

      <ScrollArea className="flex-1">
        <div className="mx-auto max-w-5xl space-y-5 p-4 pb-10 sm:p-6">
          <div>
            <h1 className="text-xl font-bold sm:text-2xl">{props.resumed ? 'Resume examination' : 'Instructions'}</h1>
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
              <div className="mt-3 space-y-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-200" role="alert">
                {props.warnings.map((w) => (
                  <p key={w} className="flex items-start gap-1.5">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> <span>{w}</span>
                  </p>
                ))}
              </div>
            )}
          </div>

          {/* pattern */}
          <section className="surface rounded-2xl p-5">
            <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-muted-foreground">
              <Clock3 className="h-4 w-4" /> Paper pattern
            </h2>
            <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
              <Stat label="Total questions" value={props.totalQuestions} />
              <Stat label="Duration" value={`${props.durationMinutes} min`} />
              <Stat label="Sections" value={sections.length} />
              <Stat label="Max marks" value={maxMarks} />
            </div>
            <div className="mt-3 grid gap-2 text-sm sm:grid-cols-3">
              {sections.map((s) => (
                <div key={s.label} className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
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
              <p className="mt-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-200">
                Optional numerical rule: attempt any {props.optionalNumerical.attemptAny} of the{' '}
                {props.optionalNumerical.printedPerSubject} numerical questions per subject — only the first{' '}
                {props.optionalNumerical.attemptAny} attempted per subject count toward your score.
              </p>
            )}
          </section>

          {/* marking */}
          <section className="surface rounded-2xl p-5">
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-muted-foreground">Marking scheme</h2>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[420px] text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Question type</th>
                    <th className="py-2 pr-3 font-medium">Correct</th>
                    <th className="py-2 pr-3 font-medium">Incorrect</th>
                    <th className="py-2 font-medium">Unattempted</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-b border-border/60">
                    <td className="py-2 pr-3">Single-correct MCQ</td>
                    <td className="py-2 pr-3 font-semibold text-emerald-700 dark:text-emerald-300">{fmtMarks(marking.mcqSingle.correct)}</td>
                    <td className="py-2 pr-3 font-semibold text-rose-700 dark:text-rose-300">{fmtMarks(marking.mcqSingle.incorrect)}</td>
                    <td className="py-2">{marking.mcqSingle.unattempted}</td>
                  </tr>
                  {typeCounts.multi > 0 && (
                    <tr className="border-b border-border/60">
                      <td className="py-2 pr-3">Multiple-correct MCQ</td>
                      <td className="py-2 pr-3 font-semibold text-emerald-700 dark:text-emerald-300">{fmtMarks(marking.mcqMulti.correct)}{marking.mcqMulti.partial ? ' (partial credit per correct option)' : ' (all correct options required)'}</td>
                      <td className="py-2 pr-3 font-semibold text-rose-700 dark:text-rose-300">{marking.mcqMulti.incorrect === 0 ? '0 if any wrong option is chosen (no negative)' : fmtMarks(marking.mcqMulti.incorrect)}</td>
                      <td className="py-2">{marking.mcqMulti.unattempted}</td>
                    </tr>
                  )}
                  {typeCounts.numerical > 0 && (
                    <tr>
                      <td className="py-2 pr-3">Numerical value</td>
                      <td className="py-2 pr-3 font-semibold text-emerald-700 dark:text-emerald-300">{fmtMarks(marking.numerical.correct)}</td>
                      <td className="py-2 pr-3 font-semibold text-rose-700 dark:text-rose-300">{fmtMarks(marking.numerical.incorrect)}</td>
                      <td className="py-2">{marking.numerical.unattempted}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* palette legend */}
          <section className="surface rounded-2xl p-5">
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-muted-foreground">Question palette</h2>
            <ul className="space-y-2.5 text-sm">
              {PALETTE_LEGEND.map((item) => (
                <li key={item.label} className="flex items-start gap-3">
                  <span className={cn('mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border text-[11px] font-semibold', item.swatch)}>1</span>
                  <span><span className="font-medium">{item.label}.</span> <span className="text-muted-foreground">{item.meaning}</span></span>
                </li>
              ))}
            </ul>
          </section>

          {/* how it works */}
          <section className="surface rounded-2xl p-5">
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-muted-foreground">How the exam works</h2>
            <ul className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-muted-foreground">
              <li>Selecting an option (or typing a numerical answer) <span className="text-foreground">autosaves immediately</span> — watch the save indicator in the header. <span className="text-foreground">Save &amp; Next</span> moves on, including into the next section.</li>
              <li><span className="text-foreground">Mark for Review</span> flags a question to revisit; marking again unmarks it. An answered + marked question is still graded.</li>
              <li><span className="text-foreground">Clear Response</span> removes the saved answer for the current question.</li>
              <li>An on-screen <span className="text-foreground">scientific calculator</span> and a <span className="text-foreground">rough-work scratchpad</span> are available from the header. Font size and fullscreen can be adjusted there too.</li>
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
          <section className="surface rounded-2xl p-5">
            <label className="flex cursor-pointer items-start gap-3 text-sm leading-relaxed">
              <input
                type="checkbox"
                checked={declared}
                onChange={(e) => setDeclared(e.target.checked)}
                className="mt-1 h-4 w-4 shrink-0 accent-[var(--primary)]"
              />
              <span>
                I have read and understood the instructions. I understand the marking scheme, that the timer
                runs on the server{props.pausable ? ' and only stops while this self-paced test is paused' : ' and cannot be paused'},
                and that tab switches are counted. I am ready to begin.
              </span>
            </label>
            <Button className="mt-4 h-12 w-full text-base sm:w-auto sm:px-10" disabled={!declared} onClick={props.onStart}>
              <FileCheck className="mr-2 h-5 w-5" /> {props.resumed ? 'Resume exam' : 'Start exam'}
            </Button>
            {!declared && <p className="mt-2 text-xs text-muted-foreground">Tick the declaration to enable the start button.</p>}
          </section>
        </div>
      </ScrollArea>
    </div>
  )
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-lg border border-border px-3 py-2">
      <div className="text-[11px] uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className="text-lg font-bold">{value}</div>
    </div>
  )
}

function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground">{children}</kbd>
}
