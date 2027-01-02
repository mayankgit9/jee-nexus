'use client'

// JEE NEXUS — question renderer: LaTeX text, diagrams, 3 answer types, result states
import { useEffect, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  CheckCircle2, XCircle, Bookmark, BookmarkCheck, Flag, ChevronRight, ChevronLeft, ZoomIn, ShieldQuestion, Sparkles, Loader2,
  Lightbulb, Share2, NotebookPen, ImageOff, Send, Maximize2, Timer, Users,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { MathText } from '@/components/MathText'
import type { PublicQuestion, QuestionSolution, SubmittedResult } from '@/lib/types'
import { DIFFICULTY_META, TYPE_META, SUBJECT_META } from '@/lib/types'
import { api, apiWithRetry, SUBJECT_COLORS } from '@/lib/client'
import { offlineAttempt, isOffline, newClientKey } from '@/lib/offline'
import { dispatchStatsEvent } from '@/components/nexus/Progress'
import { recordLocalChapterAttempt } from '@/lib/planner'
import { buildQuestionContext, usePublishAiQuestion } from '@/lib/aiContext'
import { cn } from '@/lib/utils'
import { useLanguage } from '@/lib/i18n'
import { formatSourceLabel, structureSolution } from '@/lib/questionExperience'
import { toast } from '@/hooks/use-toast'
import { loadQuestionNote, saveQuestionNote, MAX_QUESTION_NOTE } from '@/lib/questionNotes'

const OPTION_LABELS = ['A', 'B', 'C', 'D', 'E', 'F']

// DIFFICULTY_META ships dark-theme text colors (types.ts is shared server/client);
// these overrides are appended after it so the badge stays readable on light paper.
const DIFFICULTY_TEXT: Record<string, string> = {
  easy: 'text-emerald-700 dark:text-emerald-300',
  medium: 'text-amber-700 dark:text-amber-300',
  hard: 'text-rose-700 dark:text-rose-300',
}

export function SourceBadges({ q }: { q: PublicQuestion }) {
  const { t } = useLanguage()
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs [&>*]:rounded-full [&>*]:bg-card [&>*]:px-2.5 [&>*]:py-0.5 [&>*]:text-card-foreground">
      <Badge variant="outline" className="border-border font-medium">
        {formatSourceLabel(q)}
      </Badge>
      <Badge variant="outline" className={cn('font-normal', DIFFICULTY_META[q.difficulty].className, DIFFICULTY_TEXT[q.difficulty])}>
        {DIFFICULTY_META[q.difficulty].label}
      </Badge>
      <Badge variant="outline" className="border-border font-normal">{q.chapter.name}</Badge>
      {q.subtopic && (
        <Badge variant="outline" className="border-primary/40 font-normal text-primary">{q.subtopic}</Badge>
      )}
      {q.verificationStatus !== 'verified' && (
        <Badge variant="outline" className="border-amber-500/40 bg-amber-500/10 text-amber-800 font-normal dark:text-amber-200">
          <ShieldQuestion className="mr-1 h-3 w-3" />{t('question.pendingVerification')}
        </Badge>
      )}
    </div>
  )
}

function ZoomableImage({ src, alt, caption, attribution, tall }: { src: string; alt: string; caption?: string; attribution?: string; tall?: boolean }) {
  const [zoom, setZoom] = useState(false)
  const [failed, setFailed] = useState(false)
  const [loaded, setLoaded] = useState(false)
  return (
    <figure className="my-3">
      {failed ? (
        // PART B: honest placeholder when an image fails to load — never a silent blank box
        <div className="flex flex-col items-center gap-2 rounded-[1.5rem] border border-dashed border-border bg-muted/30 px-4 py-8 text-center backdrop-blur">
          <ImageOff className="h-6 w-6 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">Diagram unavailable (broken link)</p>
          <p className="text-xs text-muted-foreground/70">You can report it — “Missing diagram”.</p>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setZoom(true)}
          className="group relative mx-auto block w-fit max-w-full overflow-hidden rounded-[1.5rem] border border-border/80 bg-white/95 shadow-[var(--shadow-card)] ring-1 ring-inset ring-black/5 transition motion-safe:hover:shadow-[var(--shadow-pop)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
          aria-label={`Zoom image: ${alt}`}
        >
          {!loaded && <div className="absolute inset-0 animate-pulse bg-muted/40" />}
          {/* aspect ratio preserved via natural sizing (w-auto/h-auto + object-contain) */}
          <img
            src={src} alt={alt}
            className={cn('mx-auto w-auto max-w-full object-contain p-2', tall ? 'max-h-[min(560px,70vh)]' : 'max-h-[420px]')}
            loading="lazy" decoding="async"
            onLoad={() => setLoaded(true)}
            onError={() => setFailed(true)}
          />
          <span className="absolute right-3 top-3 rounded-full border border-border bg-background/90 p-2 text-foreground opacity-0 shadow-lg backdrop-blur transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
            <ZoomIn className="h-4 w-4 text-foreground" />
          </span>
        </button>
      )}
      {caption && <figcaption className="mt-1.5 text-center text-xs text-muted-foreground">{caption}</figcaption>}
      {attribution && (
        <figcaption className="text-center text-[11px] text-muted-foreground/70">
          {attribution.replace(/^Source:\s*/i, '') ? (
            <>Source: {attribution.replace(/^Source:\s*/i, '')}</>
          ) : null}
        </figcaption>
      )}
      <Dialog open={zoom} onOpenChange={setZoom}>
        <DialogContent className="max-w-4xl rounded-[2rem] border-border/70 bg-card text-card-foreground">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Maximize2 className="h-3.5 w-3.5" /> Tap or pinch to zoom in your browser
            </span>
          </div>
          <img src={src} alt={alt} className="mx-auto max-h-[75vh] w-full max-w-full rounded-2xl bg-white object-contain p-2" />
          <DialogDescription>{caption ?? alt}</DialogDescription>
        </DialogContent>
      </Dialog>
    </figure>
  )
}

export function SolutionView({ solution, result, questionId, loggedIn, onRequireAuth, displayMode = 'structured', conceptLabel }: { solution: QuestionSolution; result?: SubmittedResult | null; questionId?: string; loggedIn?: boolean; onRequireAuth?: () => void; displayMode?: 'structured' | 'compact'; conceptLabel?: string }) {
  const { t } = useLanguage()
  const [showAlt, setShowAlt] = useState(false)
  const [current, setCurrent] = useState(solution)
  const [enriching, setEnriching] = useState(false)
  const [enrichFailed, setEnrichFailed] = useState(false)

  useEffect(() => {
    setCurrent(solution)
    setEnrichFailed(false)
  }, [solution])

  const isThin = !(current.keyConcept && (current.formulas?.length ?? 0) > 0 && current.commonMistakes)
  const structured = structureSolution(current)

  const generateDetailed = async () => {
    if (!questionId || enriching) return
    if (!loggedIn) {
      // Shell stores the current hash (incl. ?qid=) and returns here after
      // sign-in — the question context is never lost on this detour.
      onRequireAuth?.()
      return
    }
    setEnriching(true)
    setEnrichFailed(false)
    try {
      const r = await api<{ ok: boolean; skipped?: boolean; solution: QuestionSolution | null }>(
        '/api/solutions/enrich',
        { questionId }
      )
      if (r.solution) setCurrent(r.solution)
      toast({ title: r.skipped ? 'Solution already detailed' : 'Detailed solution generated' })
    } catch (e) {
      setEnrichFailed(true)
      toast({ title: 'Could not generate solution', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setEnriching(false)
    }
  }

  const sectionTitle = 'mb-1.5 text-[11px] font-semibold uppercase tracking-[0.14em]'

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className="relative mt-5 overflow-hidden rounded-[1.75rem] border border-primary/30 bg-card p-5 text-card-foreground shadow-[var(--shadow-card)] sm:p-6"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h4 className="flex items-center gap-2.5 font-display text-base font-semibold tracking-tight">
          <span aria-hidden className="flex size-8 items-center justify-center rounded-xl bg-[image:var(--nx-grad)] text-white shadow-[0_8px_20px_-8px] shadow-primary/70"><Lightbulb className="size-4" /></span>
          Detailed Solution
        </h4>
        <div className="flex flex-wrap items-center gap-2">
          {current.reviewStatus === 'expert_verified' ? (
            <Badge variant="outline" className="border-emerald-500/40 bg-emerald-500/10 text-[11px] text-emerald-800 dark:text-emerald-200">
              Expert verified
            </Badge>
          ) : current.reviewStatus === 'independently_checked' ? (
            <Badge variant="outline" className="border-emerald-500/40 bg-emerald-500/10 text-[11px] text-emerald-800 dark:text-emerald-200">
              Independently checked
            </Badge>
          ) : current.reviewStatus === 'reported_for_correction' ? (
            <Badge variant="outline" className="border-rose-500/40 bg-rose-500/10 text-[11px] text-rose-800 dark:text-rose-200">
              Reported for correction — under review
            </Badge>
          ) : current.isAiGenerated ? (
            <Badge variant="outline" className="border-amber-500/40 bg-amber-500/10 text-[11px] text-amber-800 dark:text-amber-200">
              AI-generated · pending expert verification
            </Badge>
          ) : null}
          {isThin && questionId && (
            <Button
              size="sm"
              variant="outline"
              onClick={generateDetailed}
              disabled={enriching}
              className="h-9 gap-1.5 rounded-full border-primary/50 bg-card px-3.5 text-xs text-primary hover:bg-primary/10"
            >
              {enriching ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Researching & writing…
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5" />
                  {loggedIn ? t('question.generateDetailed') : t('question.generateGuest')}
                </>
              )}
            </Button>
          )}
          {enrichFailed && (
            <span className="text-[11px] text-rose-700 dark:text-rose-300">Generation failed — try again later</span>
          )}
        </div>
      </div>
      {isThin && questionId && (
        <p className="mb-3 text-[11px] text-muted-foreground">{t('question.generateNote')}</p>
      )}

      {result?.isCorrect !== undefined && result.correctOptions && (
        <p className="mb-4 inline-flex items-center gap-2 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-1.5 text-sm">
          <CheckCircle2 className="size-4 text-emerald-700 dark:text-emerald-300" />
          <span className="text-muted-foreground">{t('question.answer')}</span>
          <span className="font-display font-bold text-emerald-800 dark:text-emerald-200">
            {result.correctOptions.map((i) => OPTION_LABELS[i]).join(', ')}
          </span>
        </p>
      )}
      {result?.numericalAnswer !== undefined && (
        <p className="mb-3 text-sm">
          <span className="text-muted-foreground">{t('question.answer')}: </span>
          <span className="font-semibold text-primary">{result.numericalAnswer}</span>
          {result.numericalTolerance != null && result.numericalTolerance > 0 && (
            <span className="text-muted-foreground"> (± {result.numericalTolerance})</span>
          )}
        </p>
      )}

      {displayMode === 'compact' ? (
        <>
          {structured.keyIdea && (
            <div className="mb-4 min-w-0 rounded-2xl border border-border bg-muted/40 p-4">
              <p className={`${sectionTitle} text-muted-foreground`}>{t('question.keyIdea')}</p>
              <div className="text-sm leading-relaxed"><MathText text={structured.keyIdea} /></div>
            </div>
          )}
          {current.body?.trim() && (
            <div className="sol-body text-[15px] leading-[1.72]">
              <MathText text={current.body} />
            </div>
          )}
        </>
      ) : (
        <>
          {/* Key idea → Steps → Answer → why others fail → trap → alternative.
              Sections only appear when the stored solution actually has that
              content — nothing is fabricated for thin solutions. */}
          {structured.keyIdea && (
            <div className="mb-4 min-w-0 rounded-2xl border border-border bg-muted/40 p-4">
              <p className={`${sectionTitle} text-primary`}>{t('question.keyIdea')}</p>
              <div className="text-sm leading-relaxed"><MathText text={structured.keyIdea} /></div>
              {conceptLabel && (
                <p className="mt-2 text-xs text-muted-foreground">
                  {t('question.conceptLink')}: <span className="font-medium text-foreground">{conceptLabel}</span>
                </p>
              )}
            </div>
          )}

          {structured.formulas.length > 0 && (
            <div className="mb-4 rounded-2xl border border-primary/30 bg-primary/[0.06] p-4">
              <p className={`${sectionTitle} text-primary`}>Formulas used</p>
              <ul className="space-y-1.5">
                {structured.formulas.map((f, i) => (
                  <li key={i} className="min-w-0 rounded-xl border-l-[3px] border-primary/60 bg-card py-1.5 pl-3 pr-2 break-words text-sm">
                    <MathText text={f.includes('$') ? f.replace(/\n+/g, ' ') : `$${f}$`} />
                  </li>
                ))}
              </ul>
            </div>
          )}

          {structured.steps.length > 0 && (
            <div className="mb-2">
              <p className={`${sectionTitle} text-muted-foreground`}>{t('question.steps')}</p>
              <ol className="space-y-3">
                {structured.steps.map((step, i) => (
                  <li key={i} className="flex gap-3">
                    <span aria-hidden className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/12 font-display text-[11px] font-bold text-primary ring-1 ring-inset ring-primary/30">
                      {i + 1}
                    </span>
                    <div className="sol-body min-w-0 flex-1 text-[15px] leading-[1.72]">
                      <MathText text={step} />
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          )}

          {structured.answerLine && (
            <div className="mt-4 rounded-2xl border border-emerald-500/40 bg-emerald-500/[0.08] p-4">
              <p className={`${sectionTitle} text-emerald-800 dark:text-emerald-200`}>{t('question.answer')}</p>
              <div className="sol-body text-[15px] leading-relaxed"><MathText text={structured.answerLine} /></div>
            </div>
          )}

          {structured.whyOthersFail && (
            <div className="mt-4 rounded-2xl border border-border bg-muted/40 p-4">
              <p className={`${sectionTitle} text-muted-foreground`}>{t('question.whyOthersFail')}</p>
              <div className="sol-body text-sm leading-relaxed"><MathText text={structured.whyOthersFail} /></div>
            </div>
          )}
        </>
      )}

      {current.solutionImages.map((img, i) => (
        <ZoomableImage key={i} src={img.url} alt={img.altText} caption={img.caption} tall />
      ))}

      {structured.trap && (
        <div className="mt-4 rounded-2xl border border-rose-500/35 bg-rose-500/[0.07] p-4">
          <p className={`${sectionTitle} text-rose-800 dark:text-rose-200`}>{t('question.commonTrap')}</p>
          <div className="text-sm leading-relaxed"><MathText text={structured.trap} /></div>
        </div>
      )}

      {structured.alternative && (
        <div className="mt-3">
          <button
            type="button"
            onClick={() => setShowAlt(!showAlt)}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-primary/40 bg-primary/[0.08] px-3.5 text-sm font-medium text-primary transition hover:bg-primary/[0.14] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
          >
            <ChevronRight className={cn('h-4 w-4 transition-transform', showAlt && 'rotate-90')} />
            {t('question.alternativeMethod')}
          </button>
          <AnimatePresence>
            {showAlt && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                className="overflow-hidden"
              >
                <div className="sol-body mt-2 rounded-2xl border border-border bg-muted/40 p-4 text-sm">
                  <MathText text={structured.alternative} />
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      {structured.verification && (
        <div className="mt-4 rounded-2xl border border-emerald-500/35 bg-emerald-500/[0.07] p-4">
          <p className={`${sectionTitle} text-emerald-800 dark:text-emerald-200`}>Final verification</p>
          <div className="text-sm leading-relaxed"><MathText text={structured.verification} /></div>
        </div>
      )}

      {/* Peer solutions scaffold — honest empty state, never fake content.
          Sharing to chat (header share button) is the live route today. */}
      <div className="mt-4 rounded-2xl border border-dashed border-border bg-muted/30 p-4">
        <p className={`${sectionTitle} flex items-center gap-1.5 text-muted-foreground`}>
          <Users className="h-3.5 w-3.5" /> {t('question.peerSolutions')}
        </p>
        <p className="text-sm leading-relaxed text-muted-foreground">{t('question.peerSolutionsEmpty')}</p>
      </div>

      {(current.sourceReferences ?? []).length > 0 && (
        <p className="mt-4 text-[11px] leading-relaxed text-muted-foreground">
          References: {(current.sourceReferences ?? []).join(' · ')}
        </p>
      )}
    </motion.div>
  )
}

/**
 * Personal note on this question (Marks-style question notes, free here).
 * Stored on-device in the shared bookmark-meta map, so it shows in
 * Bookmarks → Notes whether or not the question is bookmarked, and works
 * for guests too. Keyed by question id at the call site.
 */
function QuestionNoteEditor({ questionId }: { questionId: string }) {
  const { t } = useLanguage()
  const [note, setNote] = useState('')
  const [draft, setDraft] = useState('')
  const [open, setOpen] = useState(false)
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    // defer: localStorage is client-only; load after mount (SSR-safe)
    const t = setTimeout(() => {
      const existing = loadQuestionNote(questionId)
      setNote(existing)
      setDraft(existing)
      setLoaded(true)
    }, 0)
    return () => clearTimeout(t)
  }, [questionId])
  if (!loaded) return null
  const save = () => {
    if (!saveQuestionNote(questionId, draft)) {
      toast({ title: t('question.noteSaveFailed'), variant: 'destructive' })
      return
    }
    setNote(draft.trim())
    setOpen(false)
    toast({ title: t('question.noteSaved'), description: t('question.noteDeviceOnly') })
  }
  return (
    <div className="mt-5 rounded-[1.5rem] border border-border bg-muted/30 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-sm font-semibold">
          <NotebookPen className="h-4 w-4 text-primary" /> {t('question.myNote')}
        </span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-expanded={open}
          className="min-h-10 rounded-full px-4"
          onClick={() => { setDraft(note); setOpen((o) => !o) }}
        >
          {note ? t('question.editNote') : t('question.addNote')}
        </Button>
      </div>
      {!open && note && (
        <p className="mt-2 line-clamp-3 whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">{note}</p>
      )}
      {open && (
        <div className="mt-3">
          <Textarea
            aria-label={t('question.myNote')}
            value={draft}
            maxLength={MAX_QUESTION_NOTE}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={t('question.notePlaceholder')}
            rows={3}
            className="resize-y rounded-2xl bg-background text-sm"
          />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-muted-foreground">
              {draft.length}/{MAX_QUESTION_NOTE} · {t('question.noteDeviceOnly')}
            </span>
            <span className="flex gap-2">
              <Button type="button" size="sm" variant="ghost" className="min-h-10 rounded-full px-4" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="button" size="sm" className="min-h-10 rounded-full px-4" disabled={draft.trim() === note} onClick={save}>
                {t('question.saveNote')}
              </Button>
            </span>
          </div>
        </div>
      )}
    </div>
  )
}

interface QuestionCardProps {
  question: PublicQuestion
  /** result injected when already submitted (e.g. review mode) */
  initialResult?: SubmittedResult | null
  /** hide submit controls (review mode after answering) */
  readOnly?: boolean
  /** show a secondary "{t('question.showSolution')}" button (library/bookmark browsing) */
  allowReveal?: boolean
  /** practice flow mode (0019): practice | revision | notebook_retry — drives
   *  spaced-repetition grading + mistake-notebook bookkeeping on the server */
  mode?: 'practice' | 'revision' | 'notebook_retry'
  /** progressive hints (Part K) shown while unanswered */
  enableHints?: boolean
  onSubmit?: (result: SubmittedResult, timeSpentSeconds: number) => void
  loggedIn: boolean
  onRequireAuth?: () => void
  index?: number
  total?: number
  /** previous/next navigation within the current list/session */
  onPrev?: () => void
  onNext?: () => void
  hasPrev?: boolean
  hasNext?: boolean
}

interface QuestionPrefs {
  textSize: 'normal' | 'large' | 'xlarge'
  solutionDisplay: 'structured' | 'compact'
  retryBeforeReveal: boolean
}
const DEFAULT_PREFS: QuestionPrefs = { textSize: 'normal', solutionDisplay: 'structured', retryBeforeReveal: true }
function loadPrefs(): QuestionPrefs {
  try {
    const raw = localStorage.getItem('nx.qprefs')
    if (raw) return { ...DEFAULT_PREFS, ...(JSON.parse(raw) as Partial<QuestionPrefs>) }
  } catch { /* private mode */ }
  return DEFAULT_PREFS
}
function fmtClock(sec: number): string {
  const m = Math.floor(sec / 60)
  const r = sec % 60
  return `${m}:${String(r).padStart(2, '0')}`
}

export function QuestionCard({
  question, initialResult, readOnly, allowReveal, mode = 'practice', enableHints = true, onSubmit, loggedIn, onRequireAuth, index, total, onPrev, onNext, hasPrev, hasNext,
}: QuestionCardProps) {
  const { t } = useLanguage()
  const [selected, setSelected] = useState<number[]>([])
  const [numerical, setNumerical] = useState('')
  const [result, setResult] = useState<SubmittedResult | null>(initialResult ?? null)
  const [submitting, setSubmitting] = useState(false)
  const [bookmarked, setBookmarked] = useState(!!question.bookmarked)
  const [reportOpen, setReportOpen] = useState(false)
  const [reportReason, setReportReason] = useState('')
  const [reportDetails, setReportDetails] = useState('')
  // progressive hints (Part K)
  const [hintLevel, setHintLevel] = useState(0) // 0 = none, 1..3 revealed
  const [hints, setHints] = useState<{ hint1: string | null; hint2: string | null; hint3: string | null } | null>(null)
  const [hintsAvailable, setHintsAvailable] = useState<boolean | null>(null)
  const [hintLoading, setHintLoading] = useState(false)
  // share-to-chat (Part L)
  const [shareOpen, setShareOpen] = useState(false)
  const [shareText, setShareText] = useState('')
  const [shareSending, setShareSending] = useState(false)
  const [savedOffline, setSavedOffline] = useState(false)
  const startedAt = useRef(Date.now())
  const solutionFetchRef = useRef<string | null>(null)
  const [solutionFetchFailed, setSolutionFetchFailed] = useState(false)
  const hintsUsedRef = useRef(0)
  const [prefs, setPrefs] = useState<QuestionPrefs>(DEFAULT_PREFS)
  const [elapsed, setElapsed] = useState(0)
  const firstAttemptWrongRef = useRef(false)
  useEffect(() => { setPrefs(loadPrefs()) }, [])
  const updatePrefs = (patch: Partial<QuestionPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch }
      try { localStorage.setItem('nx.qprefs', JSON.stringify(next)) } catch { /* noop */ }
      return next
    })
  }
  const inRetry = !!result?.retryAvailable
  const finalResult = result && !result.retryAvailable ? result : null
  // in-question elapsed timer (honest: benchmark only from real peer data)
  useEffect(() => {
    if (readOnly || finalResult) return
    const id = setInterval(() => setElapsed(Math.round((Date.now() - startedAt.current) / 1000)), 1000)
    return () => clearInterval(id)
  }, [readOnly, finalResult, question.id])

  useEffect(() => {
    // reset state when question changes
    setSelected([])
    setNumerical('')
    setResult(initialResult ?? null)
    setBookmarked(!!question.bookmarked)
    startedAt.current = Date.now()
    setHintLevel(0)
    setHints(null)
    setHintsAvailable(null)
    setHintLoading(false)
    hintsUsedRef.current = 0
    setSavedOffline(false)
    solutionFetchRef.current = null
    setSolutionFetchFailed(false)
    setElapsed(0)
    firstAttemptWrongRef.current = false
  }, [question.id, initialResult, question.bookmarked])

  const isMcq = question.type === 'mcq_single' || question.type === 'mcq_multi'
  const answered = isMcq ? selected.length > 0 : numerical.trim() !== ''

  // Gemini assistant context: publish the question on screen (selection
  // live; correct answer/solution only once `result` exists post-submit).
  usePublishAiQuestion(
    `question-card:${question.id}`,
    buildQuestionContext(question, { selected, numerical, result })
  )

  const submit = async () => {
    if (!answered || submitting) return
    setSubmitting(true)
    try {
      const timeSpentSeconds = Math.round((Date.now() - startedAt.current) / 1000)
      const clientKey = newClientKey()
      // OFFLINE (Part H): with no connection the answer is queued locally and
      // graded/synced server-side on reconnect — never lost, never duplicated.
      if (isOffline()) {
        offlineAttempt({
          clientKey,
          questionId: question.id,
          ...(isMcq ? { selectedOptions: selected } : { numericalValue: numerical }),
          timeSpentSeconds,
          hintsUsed: hintsUsedRef.current,
          mode,
        })
        setSavedOffline(true)
        toast({
          title: 'Saved offline',
          description: 'It will sync with your account when you are back online.',
        })
        onSubmit?.({ isCorrect: null, solution: null } as SubmittedResult, timeSpentSeconds)
        return
      }
      // Retry-before-reveal: first wrong answer returns verdict only (no
      // correct option/solution/peer data in payload). The retry submit
      // reveals fully. Exam/mock flows never use this card.
      const deferReveal = prefs.retryBeforeReveal && !inRetry && !readOnly
      const body = isMcq
        ? { questionId: question.id, selectedOptions: selected, timeSpentSeconds, mode, hintsUsed: hintsUsedRef.current, clientKey, deferReveal }
        : { questionId: question.id, numericalValue: numerical, timeSpentSeconds, mode, hintsUsed: hintsUsedRef.current, clientKey, deferReveal }
      // Retry-safe: the SAME body (stable clientKey) is resent, so a 503
      // after the server recorded the attempt returns alreadySynced
      // instead of double-recording; guests write nothing server-side.
      const r = await apiWithRetry<{ result: SubmittedResult }>('/api/questions/submit', body)
      if (r.result.retryAvailable) {
        // Wrong, answer still hidden: keep options editable for one retry.
        firstAttemptWrongRef.current = true
        setResult(r.result)
        return
      }
      const finalRes: SubmittedResult = {
        ...r.result,
        firstAttemptCorrect: firstAttemptWrongRef.current ? false : r.result.isCorrect,
      }
      setResult(finalRes)
      if (finalRes.isCorrect !== null) {
        dispatchStatsEvent({ kind: 'answer', correct: finalRes.firstAttemptCorrect ?? finalRes.isCorrect })
        recordLocalChapterAttempt(question.chapter.key, finalRes.firstAttemptCorrect ?? finalRes.isCorrect)
      }
      onSubmit?.(finalRes, timeSpentSeconds)
    } catch (e) {
      toast({ title: 'Submission failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setSubmitting(false)
    }
  }

  /** Library browsing: fetch the solution WITHOUT grading or recording an
   *  attempt (the submit endpoint treats an answer-less request as a reveal). */
  // Answered result without a solution (guest Daily-10 revisit seeds
  // verdict-only results from local storage; offline queue likewise):
  // fetch the worked solution instead of dead-ending on "not available".
  useEffect(() => {
    if (!result || result.retryAvailable || result.solution || solutionFetchRef.current === question.id) return
    solutionFetchRef.current = question.id
    let cancelled = false
    apiWithRetry<{ result: SubmittedResult }>('/api/questions/submit', { questionId: question.id, revealSolution: true })
      .then((r) => {
        if (cancelled || !r.result.solution) return
        setResult((prev) => prev ? {
          ...prev,
          solution: r.result.solution,
          correctOptions: prev.correctOptions ?? r.result.correctOptions,
          numericalAnswer: prev.numericalAnswer ?? r.result.numericalAnswer,
          numericalTolerance: prev.numericalTolerance ?? r.result.numericalTolerance,
          peerStats: prev.peerStats ?? r.result.peerStats,
        } : prev)
      })
      .catch(() => { if (!cancelled) setSolutionFetchFailed(true) })
    return () => { cancelled = true }
  }, [result, question.id])

  const reveal = async () => {
    if (submitting) return
    setSubmitting(true)
    try {
      // Reveal records no attempt — safe to retry through a transient 503
      // instead of dead-ending on "Could not load solution".
      const r = await apiWithRetry<{ result: SubmittedResult }>('/api/questions/submit', { questionId: question.id, revealSolution: true })
      // preserve an existing verdict when reveal is a solution retry;
      // revealing from the retry state keeps the first-attempt verdict
      setResult((prev) => prev && prev.isCorrect !== null && !prev.retryAvailable
        ? { ...r.result, isCorrect: prev.isCorrect }
        : { ...r.result, isCorrect: prev?.retryAvailable ? false : r.result.isCorrect, firstAttemptCorrect: prev?.retryAvailable ? false : r.result.isCorrect })
    } catch (e) {
      toast({ title: 'Could not load solution', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setSubmitting(false)
    }
  }

  // Keyboard shortcuts (practice flow only — skipped in readOnly/revealed/library
  // modes): 1-4 toggle options · Enter submits. Declared AFTER submit so the
  // ref never touches a TDZ binding.
  const submitRef = useRef(submit)
  submitRef.current = submit
  const revealHintRef = useRef<() => Promise<void>>(async () => {})
  useEffect(() => {
    if (readOnly || finalResult) return
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      // don't hijack typing in inputs (the numerical answer box, report dialog)
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (isMcq && ['1', '2', '3', '4'].includes(e.key)) {
        const idx = Number(e.key) - 1
        const maxIdx = question.options.length - 1
        if (idx > maxIdx) return
        setSelected((prev) => {
          if (question.type === 'mcq_single') return [idx]
          return prev.includes(idx) ? prev.filter((x) => x !== idx) : [...prev, idx].sort()
        })
        e.preventDefault()
      } else if (e.key === 'Enter') {
        submitRef.current()
        e.preventDefault()
      } else if (e.key.toLowerCase() === 'h') {
        void revealHintRef.current()
        e.preventDefault()
      } else if (e.key === '[' && hasPrev) {
        onPrev?.()
        e.preventDefault()
      } else if (e.key === ']' && hasNext) {
        onNext?.()
        e.preventDefault()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [readOnly, finalResult, isMcq, question.type, question.options.length, hasPrev, hasNext, onPrev, onNext])

  const toggleBookmark = async () => {
    if (!loggedIn) {
      onRequireAuth?.()
      return
    }
    try {
      const r = await api<{ bookmarked: boolean }>('/api/bookmarks', { questionId: question.id })
      setBookmarked(r.bookmarked)
      toast({ title: r.bookmarked ? 'Bookmarked' : 'Bookmark removed' })
    } catch (e) {
      toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const sendReport = async () => {
    if (!reportReason) return
    try {
      await api('/api/reports', { questionId: question.id, reason: reportReason, details: reportDetails })
      toast({ title: 'Report submitted', description: 'Our reviewers will look into it. Thank you.' })
      setReportOpen(false)
      setReportReason('')
      setReportDetails('')
    } catch (e) {
      toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' })
    }
  }

  // ---- progressive hints (Part K): each level fetched on demand so hints
  // never ship to the client before the student asks for them ----
  const revealHint = async () => {
    if (hintLoading) return
    const next = hintLevel + 1
    if (next > 3) return
    if (next === 1 || !hints) {
      setHintLoading(true)
      try {
        const r = await api<{ available: boolean; hints: { hint1: string | null; hint2: string | null; hint3: string | null } }>(
          `/api/hints?questionId=${encodeURIComponent(question.id)}&level=${next}`
        )
        setHints(r.hints)
        setHintsAvailable(r.available)
        if (!r.available) return
      } catch {
        setHintsAvailable(false)
        return
      } finally {
        setHintLoading(false)
      }
    }
    setHintLevel(next)
    hintsUsedRef.current = next
  }
  revealHintRef.current = revealHint

  // ---- share-to-chat (Part L) ----
  const [shareTargets, setShareTargets] = useState<{ id: string; name: string; type: string }[]>([])
  const openShare = async () => {
    if (!loggedIn) {
      onRequireAuth?.()
      return
    }
    setShareOpen(true)
    try {
      const r = await api<{ conversations: { id: string; name: string | null; type: string; members: { name: string | null }[] }[] }>(
        '/api/chat/conversations'
      )
      setShareTargets(
        r.conversations.map((c) => ({
          id: c.id,
          name: c.type === 'dm' ? c.members[0]?.name ?? 'Direct chat' : c.name ?? 'Group',
          type: c.type,
        }))
      )
    } catch {
      setShareTargets([])
    }
  }
  const shareTo = async (conversationId: string) => {
    if (shareSending) return
    setShareSending(true)
    try {
      await api('/api/chat/messages', {
        conversationId,
        body: shareText.trim() || `Check out this question — ${question.publicId}`,
        attachment: { type: 'question', publicId: question.publicId },
      })
      toast({ title: 'Shared to chat' })
      setShareOpen(false)
      setShareText('')
    } catch (e) {
      toast({ title: 'Share failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setShareSending(false)
    }
  }

  // ---- add to Mistake Notebook (Part C: manual add) ----
  const addToNotebook = async () => {
    if (!loggedIn) {
      onRequireAuth?.()
      return
    }
    try {
      await api('/api/mistakes', { questionId: question.id })
      toast({ title: 'Saved to Mistake Notebook', description: 'Find it under the Notebook tab with your notes.' })
    } catch (e) {
      toast({ title: 'Failed', description: (e as Error).message, variant: 'destructive' })
    }
  }

  return (
    <div data-question-card className={cn("surface relative overflow-hidden rounded-[2rem] text-card-foreground", prefs.textSize === 'large' && 'nx-q-text-large', prefs.textSize === 'xlarge' && 'nx-q-text-xlarge')}>
      {/* header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-5 py-3.5 sm:px-7">
        <div className="flex items-center gap-3">
          {index != null && (
            <span className="rounded-full border border-border/70 bg-background/60 px-2.5 py-1 font-mono text-[11px] font-semibold tabular-nums text-muted-foreground backdrop-blur">Q{index + 1}{total != null ? ` / ${total}` : ''}</span>
          )}
          <span
            className="inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset ring-current/20"
            style={{ color: SUBJECT_COLORS[question.subject.key], background: `color-mix(in oklab, ${SUBJECT_COLORS[question.subject.key]} 12%, transparent)` }}
          >
            {SUBJECT_META[question.subject.key].name}
          </span>
          <Badge variant="outline" className="border-border font-normal">{TYPE_META[question.type].label}</Badge>
          {!readOnly && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1 font-mono text-[11px] font-semibold tabular-nums text-muted-foreground" aria-label={t('question.yourTime', { time: fmtClock(elapsed) })}>
              <Timer className="h-3.5 w-3.5" /> {fmtClock(elapsed)}
              {finalResult?.peerStats?.avgTimeSeconds != null && (
                <span className="font-sans font-normal">· {t('question.avgTime', { time: fmtClock(finalResult.peerStats.avgTimeSeconds) })}</span>
              )}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon" onClick={toggleBookmark} aria-label="Bookmark question"
            className="size-10 rounded-full text-muted-foreground transition hover:bg-primary/10 hover:text-primary">
            {bookmarked ? <BookmarkCheck className="h-4 w-4 text-primary" /> : <Bookmark className="h-4 w-4" />}
          </Button>
          <Button variant="ghost" size="icon" onClick={addToNotebook} aria-label="Add to mistake notebook"
            title="Add to Mistake Notebook" className="size-10 rounded-full text-muted-foreground transition hover:bg-primary/10 hover:text-primary">
            <NotebookPen className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="icon" onClick={openShare} aria-label="Share to chat"
            title="Share to a chat" className="size-10 rounded-full text-muted-foreground transition hover:bg-primary/10 hover:text-primary">
            <Share2 className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="icon" onClick={() => (loggedIn ? setReportOpen(true) : onRequireAuth?.())}
            aria-label="Report question" className="size-10 rounded-full text-muted-foreground transition hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400">
            <Flag className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {/* display preferences: text size, retry-before-reveal, solution style */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-5 py-2.5 text-xs text-muted-foreground sm:px-7">
        <span className="inline-flex items-center gap-1.5">
          {t('question.textSize')}
          {(['normal', 'large', 'xlarge'] as const).map((sz, i) => (
            <button key={sz} type="button" aria-pressed={prefs.textSize === sz}
              onClick={() => updatePrefs({ textSize: sz })}
              className={cn('min-h-8 rounded-full border px-2.5 font-semibold transition', prefs.textSize === sz ? 'border-primary/60 bg-primary/10 text-primary' : 'border-border bg-card hover:border-primary/40')}>
              {'A' + '+'.repeat(i)}
            </button>
          ))}
        </span>
        {!readOnly && (
          <button type="button" aria-pressed={prefs.retryBeforeReveal}
            onClick={() => updatePrefs({ retryBeforeReveal: !prefs.retryBeforeReveal })}
            className={cn('inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 font-medium transition', prefs.retryBeforeReveal ? 'border-primary/60 bg-primary/10 text-primary' : 'border-border bg-card')}>
            {t('question.retryPref')}: {prefs.retryBeforeReveal ? 'On' : 'Off'}
          </button>
        )}
        <span className="inline-flex items-center gap-1.5">
          {t('question.solutionDisplay')}
          {(['structured', 'compact'] as const).map((m) => (
            <button key={m} type="button" aria-pressed={prefs.solutionDisplay === m}
              onClick={() => updatePrefs({ solutionDisplay: m })}
              className={cn('min-h-8 rounded-full border px-2.5 font-medium transition', prefs.solutionDisplay === m ? 'border-primary/60 bg-primary/10 text-primary' : 'border-border bg-card hover:border-primary/40')}>
              {t(m === 'structured' ? 'question.structured' : 'question.compact')}
            </button>
          ))}
        </span>
      </div>

      {/* body */}
      <div className="min-w-0 px-5 py-6 sm:px-7 sm:py-7">
        <SourceBadges q={question} />
        {/* original-paper scan first — the authoritative rendering */}
        {question.images.filter((img) => !/^option\s*[a-d]$/i.test(img.caption ?? '')).map((img, i) => (
          <ZoomableImage key={i} src={img.url} alt={img.altText} caption={img.caption} attribution={img.attribution} tall={img.isOriginalExamImage} />
        ))}
        {question.images.some((img) => img.isOriginalExamImage) ? (
          <details className="mt-2 rounded-2xl border border-dashed border-border/70 bg-background/40 px-4 py-2 backdrop-blur">
            <summary className="cursor-pointer select-none py-1.5 text-xs font-medium text-muted-foreground transition hover:text-primary">
              View extracted text (for copy / search)
            </summary>
            <div className="mt-2 whitespace-pre-wrap break-words text-[14px] leading-relaxed text-muted-foreground">
              <MathText text={question.text} />
            </div>
          </details>
        ) : (
          <div className="mt-4 break-words text-base leading-[1.72] sm:text-[1.05rem]">
            <MathText text={question.text} />
          </div>
        )}

        {/* progressive hints (Part K) — before answering, never revealing the answer */}
        {enableHints && !finalResult && !readOnly && (
          <div className="mt-4">
            {hintsAvailable === false ? (
              // honest absence: no hints until the solution is enriched
              <p className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-border px-3.5 py-2 text-xs text-muted-foreground">
                <Lightbulb className="h-3.5 w-3.5" /> {t('question.noHints')}
              </p>
            ) : hintLevel === 0 ? (
              <button
                type="button"
                onClick={revealHint}
                disabled={hintLoading}
                aria-busy={hintLoading}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-amber-500/35 disabled:cursor-not-allowed disabled:opacity-60 bg-gradient-to-r from-amber-500/[0.12] to-amber-400/[0.06] px-4 text-xs font-semibold text-amber-700 shadow-[0_10px_24px_-16px] shadow-amber-500/80 transition motion-safe:hover:-translate-y-px hover:bg-amber-500/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/60 dark:text-amber-200"
              >
                <Lightbulb className="h-3.5 w-3.5" />
                {hintLoading ? t('question.hintLoading') : t('question.needHint')}
              </button>
            ) : (
              <div className="rounded-[1.5rem] border border-amber-500/40 bg-amber-500/[0.08] p-4 sm:p-5">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                    <Lightbulb className="h-3.5 w-3.5" /> {t('question.hintOf', { n: hintLevel })}
                  </span>
                  {hintLevel < 3 && (
                    <button
                      type="button"
                      onClick={revealHint}
                      disabled={hintLoading}
                      aria-busy={hintLoading}
                      className="inline-flex min-h-9 items-center rounded-full border border-amber-500/35 disabled:cursor-not-allowed disabled:opacity-60 bg-background/50 px-3 text-xs font-semibold text-amber-700 transition hover:bg-amber-500/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/60 dark:text-amber-200"
                    >
                      {hintLoading ? t('question.hintLoading') : t('question.anotherHint')}
                    </button>
                  )}
                </div>
                <div className="space-y-2 text-sm leading-relaxed">
                  {hintLevel >= 1 && hints?.hint1 && (
                    <p className="rounded-2xl border border-amber-500/15 bg-card p-3.5 text-card-foreground"><MathText text={hints.hint1} /></p>
                  )}
                  {hintLevel >= 2 && hints?.hint2 && (
                    <p className="rounded-2xl border border-amber-500/15 bg-card p-3.5 text-card-foreground"><MathText text={hints.hint2} /></p>
                  )}
                  {hintLevel >= 3 && hints?.hint3 && (
                    <p className="rounded-2xl border border-amber-500/15 bg-card p-3.5 text-card-foreground"><MathText text={hints.hint3} /></p>
                  )}
                </div>
                {hintLevel >= 3 && (
                  <p className="mt-2 text-[11px] text-muted-foreground">{t('question.hintsDone')}</p>
                )}
              </div>
            )}
          </div>
        )}

        {/* answer area */}
        {question.type === 'mcq_single' && (
          <RadioGroup
            value={selected[0] !== undefined ? String(selected[0]) : ''}
            onValueChange={(v) => !finalResult && setSelected([Number(v)])}
            className="mt-6 space-y-3"
            disabled={!!finalResult}
          >
            {question.options.map((opt) => {
              const isSelected = selected.includes(opt.idx)
              const isCorrectOpt = finalResult?.correctOptions ? finalResult.correctOptions.includes(opt.idx) : !!(finalResult?.isCorrect && isSelected)
              return (
                <label
                  key={opt.idx}
                  className={cn(
                    'group flex cursor-pointer items-start gap-3 rounded-[1.35rem] border border-border/80 bg-card px-4 py-3.5 text-card-foreground text-sm shadow-sm backdrop-blur transition-all duration-200 focus-within:ring-2 focus-within:ring-primary/50',
                    !finalResult && 'motion-safe:hover:-translate-y-px hover:border-primary/50 hover:bg-primary/[0.05] hover:shadow-[var(--shadow-card)]',
                    finalResult && isCorrectOpt && 'border-emerald-500/60 bg-emerald-500/[0.09] shadow-[0_14px_34px_-20px] shadow-emerald-500/70',
                    finalResult && isSelected && !isCorrectOpt && finalResult.isCorrect === false && 'border-rose-500/60 bg-rose-500/[0.09] shadow-[0_14px_34px_-20px] shadow-rose-500/70',
                    !finalResult && isSelected && 'border-primary/70 bg-gradient-to-r from-primary/[0.14] to-subj-physics/[0.09] shadow-[0_16px_36px_-20px] shadow-primary/80',
                    finalResult && !isSelected && !isCorrectOpt && 'text-muted-foreground'
                  )}
                >
                  <RadioGroupItem value={String(opt.idx)} id={`${question.id}-opt-${opt.idx}`}
                    className={cn('mt-0.5', finalResult && isCorrectOpt && 'border-emerald-500 text-emerald-600 dark:text-emerald-400')} />
                  <span aria-hidden className={cn('flex size-7 shrink-0 items-center justify-center rounded-full border font-display text-xs font-bold transition-colors', isSelected && !finalResult ? 'border-transparent bg-[image:var(--nx-grad)] text-white' : 'border-border bg-background/70 text-muted-foreground group-hover:border-primary/40 group-hover:text-primary', finalResult && isCorrectOpt && 'border-emerald-600 bg-emerald-600 text-white', finalResult && isSelected && !isCorrectOpt && finalResult.isCorrect === false && 'border-rose-600 bg-rose-600 text-white')}>{OPTION_LABELS[opt.idx]}</span>
                  <span className="min-w-0 flex-1 leading-relaxed">
                    {/see diagram/i.test(opt.text)
                      ? (() => { const img = question.images.find((im) => new RegExp(`^option\\s*${OPTION_LABELS[opt.idx]}$`, 'i').test(im.caption ?? '')); return img ? <img src={img.url} alt={img.altText} loading="lazy" className="h-28 w-full max-w-80 rounded-2xl border border-border/80 bg-white object-contain p-1.5 shadow-sm sm:h-36" /> : <MathText option text={opt.text} /> })()
                      : <MathText option text={opt.text} />}
                  </span>
                  {finalResult && isCorrectOpt && <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />}
                  {finalResult && isSelected && !isCorrectOpt && finalResult.isCorrect === false && <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />}
                </label>
              )
            })}
          </RadioGroup>
        )}

        {question.type === 'mcq_multi' && (
          <div className="mt-6 space-y-3">
            <p className="inline-flex rounded-full border border-amber-500/30 bg-amber-500/[0.08] px-3 py-1 text-xs font-medium text-amber-700 dark:text-amber-200">{TYPE_META.mcq_multi.hint} — select all that apply</p>
            {question.options.map((opt) => {
              const isSelected = selected.includes(opt.idx)
              const isCorrectOpt = finalResult?.correctOptions ? finalResult.correctOptions.includes(opt.idx) : !!(finalResult?.isCorrect && isSelected)
              return (
                <label
                  key={opt.idx}
                  className={cn(
                    'group flex cursor-pointer items-start gap-3 rounded-[1.35rem] border border-border/80 bg-card px-4 py-3.5 text-card-foreground text-sm shadow-sm backdrop-blur transition-all duration-200 focus-within:ring-2 focus-within:ring-primary/50',
                    !finalResult && 'motion-safe:hover:-translate-y-px hover:border-primary/50 hover:bg-primary/[0.05] hover:shadow-[var(--shadow-card)]',
                    finalResult && isCorrectOpt && 'border-emerald-500/60 bg-emerald-500/[0.09] shadow-[0_14px_34px_-20px] shadow-emerald-500/70',
                    finalResult && isSelected && !isCorrectOpt && finalResult.isCorrect === false && 'border-rose-500/60 bg-rose-500/[0.09] shadow-[0_14px_34px_-20px] shadow-rose-500/70',
                    !finalResult && isSelected && 'border-primary/70 bg-gradient-to-r from-primary/[0.14] to-subj-physics/[0.09] shadow-[0_16px_36px_-20px] shadow-primary/80',
                    finalResult && !isSelected && !isCorrectOpt && 'text-muted-foreground'
                  )}
                >
                  <Checkbox
                    checked={isSelected}
                    onCheckedChange={(c) => !finalResult && setSelected((s) => (c ? [...s, opt.idx].sort((a, b) => a - b) : s.filter((i) => i !== opt.idx)))}
                    id={`${question.id}-opt-${opt.idx}`}
                    className="mt-0.5"
                    disabled={!!finalResult}
                  />
                  <span aria-hidden className={cn('flex size-7 shrink-0 items-center justify-center rounded-full border font-display text-xs font-bold transition-colors', isSelected && !finalResult ? 'border-transparent bg-[image:var(--nx-grad)] text-white' : 'border-border bg-background/70 text-muted-foreground group-hover:border-primary/40 group-hover:text-primary', finalResult && isCorrectOpt && 'border-emerald-600 bg-emerald-600 text-white', finalResult && isSelected && !isCorrectOpt && finalResult.isCorrect === false && 'border-rose-600 bg-rose-600 text-white')}>{OPTION_LABELS[opt.idx]}</span>
                  <span className="min-w-0 flex-1 leading-relaxed">
                    {/see diagram/i.test(opt.text)
                      ? (() => { const img = question.images.find((im) => new RegExp(`^option\\s*${OPTION_LABELS[opt.idx]}$`, 'i').test(im.caption ?? '')); return img ? <img src={img.url} alt={img.altText} loading="lazy" className="h-28 w-full max-w-80 rounded-2xl border border-border/80 bg-white object-contain p-1.5 shadow-sm sm:h-36" /> : <MathText option text={opt.text} /> })()
                      : <MathText option text={opt.text} />}
                  </span>
                  {finalResult && isCorrectOpt && <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />}
                  {finalResult && isSelected && !isCorrectOpt && finalResult.isCorrect === false && <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />}
                </label>
              )
            })}
          </div>
        )}

        {question.type === 'numerical' && (
          <div className="mt-5">
            <Label htmlFor={`${question.id}-num`} className="text-sm text-muted-foreground">Your answer (numerical value)</Label>
            <div className="mt-2 flex items-center gap-3">
              <Input
                id={`${question.id}-num`}
                type="text"
                inputMode="decimal"
                placeholder="e.g. 12.5"
                value={numerical}
                onChange={(e) => setNumerical(e.target.value)}
                disabled={!!finalResult}
                className="h-12 max-w-[240px] rounded-2xl border-border/80 bg-background/60 px-4 font-mono text-lg tabular-nums backdrop-blur"
                onKeyDown={(e) => e.key === 'Enter' && submit()}
              />
              {finalResult && (
                <span className={cn('flex items-center gap-1.5 text-sm font-semibold', finalResult.isCorrect ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400')}>
                  {finalResult.isCorrect ? <CheckCircle2 className="h-4 w-4" /> : <XCircle className="h-4 w-4" />}
                  {finalResult.isCorrect ? 'Correct' : 'Incorrect'}
                </span>
              )}
            </div>
            {finalResult && !finalResult.isCorrect && finalResult.numericalAnswer !== undefined && (
              <p className="mt-2 text-sm">
                <span className="text-muted-foreground">Correct answer: </span>
                <span className="font-semibold text-primary">{finalResult.numericalAnswer}</span>
              </p>
            )}
          </div>
        )}

        {/* submit */}
        {!readOnly && !finalResult && (
          <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-border/50 pt-5">
            <Button onClick={submit} disabled={!answered || submitting} aria-describedby={!answered && !submitting ? 'submit-hint' : undefined} className={cn("h-12 min-w-[180px] rounded-full px-7 text-[15px]", !answered && !submitting ? "bg-muted text-muted-foreground shadow-none" : "bg-[image:var(--nx-grad)] text-white shadow-[0_12px_30px_-12px] shadow-primary/60 hover:brightness-110")}>
              {submitting ? t('question.checking') : inRetry ? t('question.checkAgain') : t('question.submit')}
            </Button>
            {!answered && !submitting && <span id="submit-hint" className="text-xs text-muted-foreground">{t('question.selectFirst')}</span>}
            {(allowReveal || inRetry) && (
              <Button variant="ghost" onClick={reveal} disabled={submitting} className="h-12 rounded-full px-5 text-muted-foreground hover:bg-primary/[0.07] hover:text-primary">
                {inRetry ? t('question.showCorrect') : t('question.showSolution')}
              </Button>
            )}
            {savedOffline && (
              <Badge variant="outline" className="border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300">
                Saved offline — syncs on reconnect
              </Badge>
            )}
            <span className="hidden text-[11px] text-muted-foreground sm:inline">{t('question.shortcuts')}</span>
          </div>
        )}

        {/* retry-before-reveal: wrong, answer still hidden */}
        {inRetry && (
          <div className="mt-6 flex flex-wrap items-center gap-3 rounded-[1.35rem] border border-rose-500/50 bg-rose-500/[0.09] px-5 py-4" role="status">
            <XCircle className="size-5 shrink-0 text-rose-700 dark:text-rose-300" />
            <p className="min-w-0 flex-1 font-display text-base font-semibold text-rose-800 dark:text-rose-200">
              {t('question.wrongRetry')}
            </p>
            <Button size="sm" variant="outline" onClick={reveal} disabled={submitting} className="rounded-full border-rose-500/50 bg-card text-rose-800 hover:bg-rose-500/10 dark:text-rose-200">
              {t('question.showCorrect')}
            </Button>
          </div>
        )}

        {/* finalResult banner for MCQ */}
        {finalResult && isMcq && (
          <div className={cn(
            'mt-6 flex items-center gap-2.5 rounded-[1.35rem] border px-5 py-4 font-display text-base font-semibold backdrop-blur',
            finalResult.isCorrect ? 'border-emerald-500/50 bg-gradient-to-r from-emerald-500/[0.14] to-emerald-400/[0.05] text-emerald-700 shadow-[0_18px_40px_-24px] shadow-emerald-500/80 dark:text-emerald-200'
              : finalResult.isCorrect === false ? 'border-rose-500/50 bg-gradient-to-r from-rose-500/[0.14] to-rose-400/[0.05] text-rose-700 shadow-[0_18px_40px_-24px] shadow-rose-500/80 dark:text-rose-200'
                : 'border-border bg-muted/70 text-muted-foreground'
          )}>
            {finalResult.isCorrect === true && <><CheckCircle2 className="size-5" /> Correct!</>}
            {finalResult.isCorrect === false && <><XCircle className="size-5" /> Incorrect</>}
            {finalResult.isCorrect === null && <>{finalResult.solution ? 'Solution revealed' : 'Skipped'}</>}
          </div>
        )}

        {finalResult && !finalResult.solution && (
          <p className="mt-5 flex flex-wrap items-center gap-3 rounded-[1.5rem] border border-dashed border-border bg-background/40 p-5 text-sm leading-relaxed text-muted-foreground backdrop-blur">
            {solutionFetchFailed ? (
              <>
                <span>Could not load the worked solution{finalResult.correctOptions ? <> — correct answer: <span className="font-semibold text-foreground">{finalResult.correctOptions.map((i) => OPTION_LABELS[i]).join(', ')}</span></> : finalResult.numericalAnswer !== undefined ? <> — correct answer: <span className="font-semibold text-foreground">{finalResult.numericalAnswer}</span></> : ''}.</span>
                <Button size="sm" variant="outline" className="rounded-full" onClick={() => { solutionFetchRef.current = null; setSolutionFetchFailed(false); reveal() }}>
                  Retry solution
                </Button>
              </>
            ) : (
              <span className="inline-flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Loading worked solution…</span>
            )}
          </p>
        )}
        {/* solution */}
        {/* peer distribution — only after reveal/correct, real attempts only */}
        {finalResult?.peerStats && (
          <div className="mt-5 rounded-[1.5rem] border border-border bg-muted/40 p-5">
            <p className="mb-3 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              <Users className="h-3.5 w-3.5" /> {t('question.peerDistribution')}
            </p>
            {finalResult.peerStats.enoughData && finalResult.peerStats.optionPercents ? (
              <>
                <div className="space-y-2">
                  {question.options.map((opt) => {
                    const pct = finalResult.peerStats!.optionPercents![opt.idx] ?? 0
                    const isCorrectOpt = finalResult.correctOptions?.includes(opt.idx)
                    return (
                      <div key={opt.idx} className="flex items-center gap-3 text-sm">
                        <span className="w-5 font-display font-bold">{OPTION_LABELS[opt.idx]}</span>
                        <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`Option ${OPTION_LABELS[opt.idx]} ${pct}%`}>
                          <div className={cn('h-full rounded-full', isCorrectOpt ? 'bg-emerald-500' : 'bg-primary/50')} style={{ width: `${pct}%` }} />
                        </div>
                        <span className="w-12 text-right font-mono text-xs tabular-nums text-muted-foreground">{pct}%</span>
                      </div>
                    )
                  })}
                </div>
                <p className="mt-3 text-xs text-muted-foreground">
                  {t('question.peerCorrect', { pct: finalResult.peerStats.correctPercent ?? 0, n: finalResult.peerStats.totalAttempts })}
                  {finalResult.peerStats.avgTimeSeconds != null && <> · {t('question.avgTime', { time: fmtClock(finalResult.peerStats.avgTimeSeconds) })}</>}
                </p>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">
                {t('question.peerNotEnough', { n: finalResult.peerStats.totalAttempts })}
              </p>
            )}
          </div>
        )}
        {finalResult?.solution && (
          <SolutionView
            solution={finalResult.solution}
            result={finalResult}
            questionId={question.id}
            loggedIn={loggedIn}
            onRequireAuth={onRequireAuth}
            displayMode={prefs.solutionDisplay}
            conceptLabel={question.subtopic ?? question.chapter.name}
          />
        )}
        <QuestionNoteEditor key={question.id} questionId={question.id} />
        {(onPrev || onNext) && (
          <div className="mt-6 flex items-center justify-between gap-3 border-t border-border pt-5">
            <Button variant="outline" onClick={onPrev} disabled={!hasPrev} className="h-11 rounded-full px-5">
              <ChevronLeft className="mr-1 h-4 w-4" /> {t('question.prevQuestion')}
            </Button>
            <Button variant="outline" onClick={onNext} disabled={!hasNext} className="h-11 rounded-full px-5">
              {t('question.nextQuestion')} <ChevronRight className="ml-1 h-4 w-4" />
            </Button>
          </div>
        )}
      </div>

      {/* report dialog */}
      <Dialog open={reportOpen} onOpenChange={setReportOpen}>
        <DialogContent className="rounded-[2rem] border-border/70 bg-card text-card-foreground">
          <DialogHeader>
            <DialogTitle className="font-display text-xl tracking-tight">Report this question</DialogTitle>
            <DialogDescription>
              Help us keep the bank accurate. What&apos;s wrong with question {question.publicId}?
            </DialogDescription>
          </DialogHeader>
          <Select value={reportReason} onValueChange={setReportReason}>
            <SelectTrigger><SelectValue placeholder="Select a reason" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="incorrect_answer">Incorrect answer / options</SelectItem>
              <SelectItem value="incorrect_solution">Incorrect or incomplete solution</SelectItem>
              <SelectItem value="missing_diagram">Missing diagram</SelectItem>
              <SelectItem value="typo">Typo or formatting</SelectItem>
              <SelectItem value="copyright">Copyright concern</SelectItem>
              <SelectItem value="other">Other</SelectItem>
            </SelectContent>
          </Select>
          <Textarea
            placeholder="Optional details (what exactly is wrong?)"
            value={reportDetails}
            onChange={(e) => setReportDetails(e.target.value)}
            rows={3}
          />
          <DialogFooter>
            <Button variant="ghost" onClick={() => setReportOpen(false)}>Cancel</Button>
            <Button onClick={sendReport} disabled={!reportReason}>Submit report</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* share-to-chat dialog (Part L) */}
      <Dialog open={shareOpen} onOpenChange={setShareOpen}>
        <DialogContent className="rounded-[2rem] border-border/70 bg-card text-card-foreground">
          <DialogHeader>
            <DialogTitle className="font-display text-xl tracking-tight">Share this question</DialogTitle>
            <DialogDescription>
              {question.publicId} — sends a rich card with a link into any of your chats.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            placeholder="Add a message (optional)"
            value={shareText}
            onChange={(e) => setShareText(e.target.value)}
            rows={2}
          />
          <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
            {shareTargets.length === 0 && (
              <p className="rounded-2xl border border-dashed border-border p-5 text-center text-sm text-muted-foreground">
                No conversations yet — open Community to start one.
              </p>
            )}
            {shareTargets.map((c) => (
              <button
                key={c.id}
                type="button"
                disabled={shareSending}
                onClick={() => shareTo(c.id)}
                className="flex min-h-12 w-full items-center justify-between gap-2 rounded-2xl border border-border/80 bg-background/50 px-4 py-3 text-left text-sm backdrop-blur transition hover:border-primary/50 hover:bg-primary/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 disabled:opacity-50"
              >
                <span className="min-w-0 truncate">{c.type === 'dm' ? 'DM' : c.type === 'group' ? 'Group' : 'Lobby'} · {c.name}</span>
                <Send className="h-3.5 w-3.5 shrink-0 text-primary" />
              </button>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
