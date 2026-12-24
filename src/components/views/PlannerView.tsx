'use client'

// JEE NEXUS — Revision Planner hub (#/planner, Task C)
// Four tools, one Midnight Atelier surface, zero new DB tables:
//   weak       weak-chapter planner + spaced repetition (attempts/mistakes;
//              guests fall back to on-device chapter attempts)
//   weightage  chapter weightage heatmap from canonical PYQ counts
//   flashcards formula flashcards with SRS ratings (existing formula cards)
//   countdown  JEE date setting + deterministic daily study plan
import { useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AlertTriangle, ArrowRight, CalendarClock, Check, ChevronRight, Compass, Flame,
  GraduationCap, Layers, Loader2, NotebookPen, Play, RotateCcw, Shuffle, Sigma,
  Sparkles, Target, Timer, Trash2, Trophy,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { MathText } from '@/components/MathText'
import { PageHeader } from '@/components/nexus/PageHeader'
import { SUBJECT_META, type SubjectKey } from '@/lib/types'
import { api, navigate, SUBJECT_COLORS, useApi } from '@/lib/client'
import { cn } from '@/lib/utils'
import { toast } from '@/hooks/use-toast'
import {
  buildDailyPlan, dateKey, daysBetween, dueLabel, formatDateKey, isDue, loadLocal,
  nextSrs, PHASE_META, planPhase, PLANNER_KEYS, rankWeakChapters, saveLocal,
  untouchedByWeight, weightageCells,
  type ChapterSignal, type CountdownSettings, type LocalChapterAttempts,
  type SrsRating, type SrsState, type WeakChapter,
} from '@/lib/planner'

export type PlannerTab = 'weak' | 'weightage' | 'flashcards' | 'countdown'

interface TaxonomySubject {
  key: SubjectKey
  name: string
  questionCount: number
  chapters: { key: string; name: string; unit: string | null; questionCount: number }[]
}
interface StatsPayload {
  stats: {
    chapters: { key: string; name: string; subject: string; attempted: number; correct: number; accuracy: number }[]
  }
}
interface MistakesPayload {
  total: number
  chapterWise: Record<string, { name: string; subject: string; count: number }>
}
interface FormulaCardData {
  id: string
  subject: SubjectKey
  chapterKey: string
  topic?: string
  title: string
  formula: string
  explanation?: string
  conditions?: string
  units?: string
  tags: string[]
  favorite: boolean
  learned: boolean
  quizSeen: number
  quizCorrect: number
}

const SUBJECT_KEYS: SubjectKey[] = ['physics', 'chemistry', 'mathematics']
const TABS: { key: PlannerTab; label: string; icon: typeof Compass; blurb: string }[] = [
  { key: 'weak', label: 'Weak Chapters', icon: AlertTriangle, blurb: 'Spaced repetition from your attempts & mistakes' },
  { key: 'weightage', label: 'Weightage Heatmap', icon: Flame, blurb: 'Where the PYQ marks actually live' },
  { key: 'flashcards', label: 'Formula Flashcards', icon: Layers, blurb: 'Recall, flip, rate — the deck reschedules itself' },
  { key: 'countdown', label: 'JEE Countdown', icon: CalendarClock, blurb: 'Your exam date, turned into a daily plan' },
]
const RATINGS: { key: SrsRating; label: string; hint: string; className: string }[] = [
  { key: 'again', label: 'Again', hint: 'tomorrow', className: 'border-rose-400/40 bg-rose-500/10 text-rose-600 hover:bg-rose-500/20 dark:text-rose-300' },
  { key: 'hard', label: 'Hard', hint: 'soon', className: 'border-amber-400/40 bg-amber-500/10 text-amber-700 hover:bg-amber-500/20 dark:text-amber-300' },
  { key: 'good', label: 'Good', hint: 'later', className: 'border-emerald-400/40 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300' },
  { key: 'easy', label: 'Easy', hint: 'much later', className: 'border-violet-400/40 bg-violet-500/10 text-violet-700 hover:bg-violet-500/20 dark:text-violet-300' },
]

const today = () => dateKey(new Date())
const pct = (v: number) => `${Math.round(v * 100)}%`

function SubjectDot({ subject }: { subject: string }) {
  return (
    <span
      aria-hidden
      className="h-2 w-2 shrink-0 rounded-full"
      style={{ background: SUBJECT_COLORS[subject] ?? 'var(--primary)', boxShadow: `0 0 8px ${SUBJECT_COLORS[subject] ?? 'var(--primary)'}` }}
    />
  )
}

function RatingRow({ onRate, disabled }: { onRate: (r: SrsRating) => void; disabled?: boolean }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Rate your recall">
      {RATINGS.map((r) => (
        <button
          key={r.key}
          type="button"
          disabled={disabled}
          onClick={() => onRate(r.key)}
          className={cn(
            'min-h-9 rounded-full border px-3 py-1 text-xs font-semibold transition-all duration-200',
            'hover:-translate-y-px active:translate-y-0 disabled:opacity-50 motion-reduce:transition-none motion-reduce:hover:translate-y-0',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            r.className,
          )}
        >
          {r.label} <span className="font-normal opacity-70">· {r.hint}</span>
        </button>
      ))}
    </div>
  )
}

export function PlannerView({
  taxonomy,
  loggedIn,
  initialTab,
  onRequireAuth,
}: {
  taxonomy: TaxonomySubject[] | null
  loggedIn: boolean
  initialTab?: string
  onRequireAuth: () => void
}) {
  const [tab, setTab] = useState<PlannerTab>(
    TABS.some((t) => t.key === initialTab) ? (initialTab as PlannerTab) : 'weak',
  )
  const taxonomyApi = useApi<{ subjects: TaxonomySubject[] }>(taxonomy ? null : '/api/taxonomy')
  const subjects = taxonomy ?? taxonomyApi.data?.subjects ?? null
  const statsApi = useApi<StatsPayload>(loggedIn ? '/api/stats' : null)
  const mistakesApi = useApi<MistakesPayload>(loggedIn ? '/api/mistakes' : null)
  const formulasApi = useApi<{ cards: FormulaCardData[] }>('/api/formulas')

  // planner state (this device) — loaded after mount, persisted on change
  const [chapterSrs, setChapterSrs] = useState<Record<string, SrsState>>({})
  const [cardSrs, setCardSrs] = useState<Record<string, SrsState>>({})
  const [countdown, setCountdown] = useState<CountdownSettings | null>(null)
  const [planDone, setPlanDone] = useState<Record<string, boolean>>({})
  const [localAttempts, setLocalAttempts] = useState<Record<string, LocalChapterAttempts>>({})
  const [hydrated, setHydrated] = useState(false)
  useEffect(() => {
    // defer: localStorage is client-only; load after mount (Bookmarks pattern)
    const t = setTimeout(() => {
      setChapterSrs(loadLocal(PLANNER_KEYS.chapterSrs, {}))
      setCardSrs(loadLocal(PLANNER_KEYS.cardSrs, {}))
      setCountdown(loadLocal<CountdownSettings | null>(PLANNER_KEYS.countdown, null))
      setPlanDone(loadLocal(PLANNER_KEYS.planDone, {}))
      setLocalAttempts(loadLocal(PLANNER_KEYS.localAttempts, {}))
      setHydrated(true)
    }, 0)
    return () => clearTimeout(t)
  }, [])

  const todayKey = today()
  const usingLocalAttempts = !loggedIn || !statsApi.data

  const chapters = useMemo<ChapterSignal[]>(() => {
    if (!subjects) return []
    const statByKey = new Map((statsApi.data?.stats.chapters ?? []).map((c) => [c.key, c]))
    return subjects.flatMap((s) =>
      s.chapters.map((c) => {
        const stat = statByKey.get(c.key)
        const local = localAttempts[c.key]
        return {
          key: c.key,
          name: c.name,
          subject: s.key,
          subjectName: s.name,
          unit: c.unit,
          pyqCount: c.questionCount,
          attempted: usingLocalAttempts ? (local?.attempted ?? 0) : (stat?.attempted ?? 0),
          correct: usingLocalAttempts ? (local?.correct ?? 0) : (stat?.correct ?? 0),
          mistakes: mistakesApi.data?.chapterWise[c.key]?.count ?? 0,
        }
      }),
    )
  }, [subjects, statsApi.data, mistakesApi.data, localAttempts, usingLocalAttempts])

  const weak = useMemo(() => rankWeakChapters(chapters, chapterSrs, todayKey), [chapters, chapterSrs, todayKey])
  const untouched = useMemo(() => untouchedByWeight(chapters), [chapters])
  const dueChapters = weak.filter((w) => w.due).length
  const cards = formulasApi.data?.cards ?? []
  const dueCards = cards.filter((c) => isDue(cardSrs[c.id] ?? null, todayKey)).length
  const daysLeft = countdown ? daysBetween(todayKey, countdown.examDate) : null

  const rateChapter = (chapter: WeakChapter, rating: SrsRating) => {
    const next = { ...chapterSrs, [chapter.key]: nextSrs(chapterSrs[chapter.key] ?? null, rating, todayKey) }
    setChapterSrs(next)
    saveLocal(PLANNER_KEYS.chapterSrs, next)
    toast({
      title: `${chapter.name} scheduled`,
      description: `Next revision ${formatDateKey(next[chapter.key].dueAt)} (${next[chapter.key].intervalDays}d interval).`,
    })
  }

  const switchTab = (next: PlannerTab) => {
    setTab(next)
    // keep the hash shareable without remounting the whole view
    window.history.replaceState(null, '', `#/planner?tab=${next}`)
  }

  return (
    <div className="mx-auto w-full min-w-0 max-w-5xl overflow-x-clip">
      <PageHeader
        hud="Revision Planner"
        title={<>Study what <span className="bg-gradient-to-r from-primary to-violet-700 bg-clip-text text-transparent dark:to-chart-2">actually moves</span> your rank</>}
        sub="Weak chapters from your own attempts, PYQ weightage, formula flashcards and a countdown plan — one calm surface, no guesswork."
      />

      {/* summary strip */}
      <div className="nx-rise grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: 'Chapters due', value: hydrated ? String(dueChapters) : '—', hint: weak.length ? `${weak.length} tracked weak` : 'answer questions to begin', tab: 'weak' as PlannerTab, icon: AlertTriangle },
          { label: 'Weakest chapter', value: weak[0]?.name ?? '—', hint: weak[0] ? `${weak[0].subjectName} · score ${weak[0].weakScore}/100` : 'no weak data yet', tab: 'weak' as PlannerTab, icon: Target },
          { label: 'Flashcards due', value: formulasApi.loading ? '—' : String(dueCards), hint: cards.length ? `${cards.length} formula cards in deck` : 'loading deck…', tab: 'flashcards' as PlannerTab, icon: Layers },
          { label: 'Days to JEE', value: daysLeft === null ? 'Set date' : daysLeft < 0 ? 'Passed' : String(daysLeft), hint: countdown ? formatDateKey(countdown.examDate) : 'build your daily plan', tab: 'countdown' as PlannerTab, icon: CalendarClock },
        ].map((s) => (
          <button
            key={s.label}
            type="button"
            onClick={() => switchTab(s.tab)}
            className="surface surface-hover group min-w-0 rounded-[1.3rem] p-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <s.icon className="h-4 w-4 text-primary" />
            <div className="mt-2 truncate font-display text-xl font-bold tabular-nums">{s.value}</div>
            <div className="text-xs font-medium text-muted-foreground">{s.label}</div>
            <div className="mt-0.5 truncate text-[11px] text-muted-foreground/80">{s.hint}</div>
          </button>
        ))}
      </div>

      {!loggedIn && (
        <div className="nx-hero-panel mt-4 flex flex-wrap items-center gap-3 overflow-hidden rounded-[1.3rem] border border-white/10 px-4 py-3 text-sm shadow-[0_24px_60px_-28px_rgb(0_0_0/0.65)]">
          <Sparkles className="h-4 w-4 shrink-0 text-indigo-200" />
          <p className="min-w-0 flex-1 leading-relaxed text-white/85">
            Guest mode: attempts on this device power the planner. Sign in to sync attempts, mistakes and progress everywhere.
          </p>
          <Button size="sm" className="rounded-full" onClick={onRequireAuth}>Sign in free</Button>
        </div>
      )}

      {/* tab bar */}
      <div className="mt-6 flex gap-1.5 overflow-x-auto rounded-full border border-border/70 bg-card p-1.5 shadow-[var(--shadow-card)] [scrollbar-width:none]" role="tablist" aria-label="Planner tools">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => switchTab(t.key)}
            className={cn(
              'flex min-h-11 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-full px-3 text-[13px] font-semibold transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              tab === t.key
                ? 'bg-gradient-to-r from-indigo-700 to-cyan-700 text-white shadow-[0_10px_28px_-12px_var(--primary)]'
                : 'text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground',
            )}
          >
            <t.icon className="h-4 w-4 shrink-0" />
            <span className="hidden sm:inline">{t.label}</span>
            <span className="sm:hidden">{t.label.split(' ')[0]}</span>
          </button>
        ))}
      </div>
      <p className="mt-2.5 text-center text-xs text-muted-foreground">{TABS.find((t) => t.key === tab)?.blurb}</p>

      <AnimatePresence mode="wait">
        <motion.div
          key={tab}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.25, ease: [0.2, 0.8, 0.2, 1] }}
          className="mt-5"
        >
          {tab === 'weak' && (
            <WeakTab
              weak={weak}
              untouched={untouched}
              loading={!subjects || (loggedIn && statsApi.loading && !statsApi.data)}
              usingLocalAttempts={usingLocalAttempts}
              loggedIn={loggedIn}
              todayKey={todayKey}
              onRate={rateChapter}
              onRequireAuth={onRequireAuth}
            />
          )}
          {tab === 'weightage' && <WeightageTab chapters={chapters} loading={!subjects} />}
          {tab === 'flashcards' && (
            <FlashcardsTab
              cards={cards}
              loading={formulasApi.loading}
              error={formulasApi.error}
              onRetry={() => formulasApi.reload()}
              cardSrs={cardSrs}
              todayKey={todayKey}
              loggedIn={loggedIn}
              chapterNames={new Map(chapters.map((c) => [c.key, c.name]))}
              onRate={(card, rating) => {
                const next = { ...cardSrs, [card.id]: nextSrs(cardSrs[card.id] ?? null, rating, todayKey) }
                setCardSrs(next)
                saveLocal(PLANNER_KEYS.cardSrs, next)
                if (loggedIn) {
                  // reuse the existing formula-progress endpoint (quiz stats)
                  void api('/api/formulas', { cardId: card.id, action: 'quiz', correct: rating === 'good' || rating === 'easy' }).catch(() => {})
                }
              }}
            />
          )}
          {tab === 'countdown' && (
            <CountdownTab
              key={countdown ? `${countdown.examDate}-${countdown.hoursPerDay}` : 'no-countdown'}
              settings={countdown}
              todayKey={todayKey}
              weak={weak}
              untouched={untouched}
              planDone={planDone}
              onSave={(settings) => {
                setCountdown(settings)
                saveLocal(PLANNER_KEYS.countdown, settings)
                toast({ title: 'Countdown set', description: `Daily plan built to ${formatDateKey(settings.examDate)}.` })
              }}
              onClear={() => {
                setCountdown(null)
                saveLocal(PLANNER_KEYS.countdown, null)
              }}
              onToggleDone={(key) => {
                const next = { ...planDone, [key]: !planDone[key] }
                setPlanDone(next)
                saveLocal(PLANNER_KEYS.planDone, next)
              }}
            />
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  )
}

// ---------- weak chapters + spaced repetition ----------

function WeakTab({
  weak, untouched, loading, usingLocalAttempts, loggedIn, todayKey, onRate, onRequireAuth,
}: {
  weak: WeakChapter[]
  untouched: ChapterSignal[]
  loading: boolean
  usingLocalAttempts: boolean
  loggedIn: boolean
  todayKey: string
  onRate: (chapter: WeakChapter, rating: SrsRating) => void
  onRequireAuth: () => void
}) {
  const [subject, setSubject] = useState<'all' | SubjectKey>('all')
  const [showAll, setShowAll] = useState(false)
  const filtered = weak.filter((w) => subject === 'all' || w.subject === subject)
  const visible = showAll ? filtered : filtered.slice(0, 10)

  if (loading) {
    return (
      <div className="space-y-3">
        {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-28 rounded-[1.3rem]" />)}
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        {(['all', ...SUBJECT_KEYS] as const).map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setSubject(s)}
            aria-pressed={subject === s}
            className={cn(
              'min-h-9 rounded-full border px-3.5 text-xs font-semibold transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              subject === s
                ? 'border-primary/40 bg-primary/15 text-foreground'
                : 'border-border/70 text-muted-foreground hover:border-primary/30 hover:text-foreground',
            )}
          >
            {s === 'all' ? 'All subjects' : SUBJECT_META[s].name}
          </button>
        ))}
        <span className="ml-auto text-[11px] text-muted-foreground">
          {usingLocalAttempts
            ? 'Source: attempts on this device'
            : 'Source: your attempts + mistake notebook'}
        </span>
      </div>

      {filtered.length === 0 ? (
        <div className="surface rounded-[1.6rem] border-dashed p-10 text-center">
          <Target className="mx-auto h-10 w-10 text-primary" />
          <h2 className="mt-4 font-display text-xl font-bold">No weak chapters yet — good problem to have</h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
            Answer practice questions{loggedIn ? '' : ' (guests count too, on this device)'} and the chapters you
            miss will line up here with a revision schedule. Start with a heavyweight chapter below.
          </p>
          <Button className="mt-5 rounded-full" onClick={() => navigate('/practice')}>
            <Play className="h-4 w-4" /> Start practicing
          </Button>
          {!loggedIn && (
            <Button variant="outline" className="ml-2 mt-5 rounded-full" onClick={onRequireAuth}>
              Sign in to sync
            </Button>
          )}
        </div>
      ) : (
        <ol className="space-y-3">
          {visible.map((w, i) => (
            <li key={w.key} className="surface surface-hover rounded-[1.3rem] p-4 sm:p-5">
              <div className="flex flex-wrap items-start gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-primary/20 to-chart-2/10 font-display text-sm font-bold ring-1 ring-inset ring-primary/25">
                  {i + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <SubjectDot subject={w.subject} />
                    <h3 className="font-display text-[15px] font-bold leading-tight">{w.name}</h3>
                    {w.due && (
                      <Badge className="border-rose-400/40 bg-rose-500/15 text-rose-600 dark:text-rose-300" variant="outline">
                        {dueLabel(w.srs, todayKey)}
                      </Badge>
                    )}
                    {!w.due && w.srs && (
                      <Badge variant="outline" className="border-border/70 font-normal text-muted-foreground">
                        {dueLabel(w.srs, todayKey)} · every {w.srs.intervalDays}d
                      </Badge>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {w.subjectName}
                    {w.unit ? ` · ${w.unit}` : ''} · {w.pyqCount.toLocaleString('en-IN')} PYQs ({pct(w.subjectShare)} of subject)
                    {w.attempted > 0 && <> · {w.correct}/{w.attempted} correct{w.accuracy !== null ? ` (${pct(w.accuracy)})` : ''}</>}
                    {w.mistakes > 0 && <> · {w.mistakes} notebook mistake{w.mistakes === 1 ? '' : 's'}</>}
                  </p>
                  {/* weak-score bar */}
                  <div className="mt-2.5 flex items-center gap-2.5" aria-label={`Weak score ${w.weakScore} of 100`}>
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-foreground/[0.07]">
                      <motion.div
                        initial={{ width: 0 }}
                        animate={{ width: `${w.weakScore}%` }}
                        transition={{ duration: 0.6, ease: [0.2, 0.8, 0.2, 1] }}
                        className="h-full rounded-full"
                        style={{ background: `linear-gradient(90deg, var(--chart-2), ${SUBJECT_COLORS[w.subject] ?? 'var(--primary)'})` }}
                      />
                    </div>
                    <span className="font-mono text-xs font-bold tabular-nums">{w.weakScore}</span>
                  </div>
                </div>
              </div>
              <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-border/50 pt-3.5">
                <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">Revise &amp; rate</span>
                <RatingRow onRate={(r) => onRate(w, r)} />
                <span className="ml-auto flex gap-1.5">
                  <Button size="sm" variant="outline" className="min-h-9 rounded-full" onClick={() => navigate(`/practice?chapters=${encodeURIComponent(w.key)}`)}>
                    Practice <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                  <Button size="sm" variant="ghost" className="min-h-9 rounded-full" onClick={() => navigate('/revision')}>
                    <NotebookPen className="h-3.5 w-3.5" /> Queue
                  </Button>
                </span>
              </div>
            </li>
          ))}
        </ol>
      )}

      {filtered.length > 10 && (
        <div className="text-center">
          <Button variant="outline" className="rounded-full" onClick={() => setShowAll((v) => !v)}>
            {showAll ? 'Show top 10' : `Show all ${filtered.length} weak chapters`}
          </Button>
        </div>
      )}

      {untouched.length > 0 && (
        <section aria-label="Untouched high-weightage chapters" className="surface rounded-[1.3rem] p-4 sm:p-5">
          <h3 className="flex items-center gap-2 font-display text-[15px] font-bold">
            <Flame className="h-4 w-4 text-amber-500" /> Untouched, but heavy
          </h3>
          <p className="mt-1 text-xs text-muted-foreground">
            No attempts yet in these high-PYQ chapters — the cheapest marks still on the table.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {untouched.map((c) => (
              <button
                key={c.key}
                type="button"
                onClick={() => navigate(`/practice?chapters=${encodeURIComponent(c.key)}`)}
                className="group flex min-h-10 items-center gap-2 rounded-full border border-border/70 px-3.5 text-xs font-medium transition-all duration-200 hover:-translate-y-px hover:border-primary/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:hover:translate-y-0"
              >
                <SubjectDot subject={c.subject} />
                {c.name}
                <span className="text-muted-foreground">{c.pyqCount.toLocaleString('en-IN')} PYQs</span>
                <ChevronRight className="h-3.5 w-3.5 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

// ---------- chapter weightage heatmap ----------

function WeightageTab({ chapters, loading }: { chapters: ChapterSignal[]; loading: boolean }) {
  const [subject, setSubject] = useState<SubjectKey>('physics')
  const cells = useMemo(() => weightageCells(chapters), [chapters])
  const subjectCells = cells
    .filter((c) => c.subject === subject)
    .sort((a, b) => b.pyqCount - a.pyqCount)
  const subjectTotal = subjectCells.reduce((a, c) => a + c.pyqCount, 0)
  const top5 = subjectCells.slice(0, 5)
  const top5Share = top5.reduce((a, c) => a + c.subjectShare, 0)

  if (loading) {
    return (
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {Array.from({ length: 12 }).map((_, i) => <Skeleton key={i} className="h-24 rounded-[1.2rem]" />)}
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Subject">
        {SUBJECT_KEYS.map((s) => (
          <button
            key={s}
            type="button"
            role="tab"
            aria-selected={subject === s}
            onClick={() => setSubject(s)}
            className={cn(
              'flex min-h-10 items-center gap-2 rounded-full border px-4 text-[13px] font-semibold transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              subject === s
                ? 'border-primary/40 bg-primary/15 text-foreground'
                : 'border-border/70 text-muted-foreground hover:border-primary/30 hover:text-foreground',
            )}
          >
            <SubjectDot subject={s} /> {SUBJECT_META[s].name}
          </button>
        ))}
        <span className="ml-auto text-[11px] text-muted-foreground">
          {subjectTotal.toLocaleString('en-IN')} canonical PYQs · tap a tile to practice it
        </span>
      </div>

      {top5.length > 0 && (
        <div className="surface rounded-[1.3rem] p-4 sm:p-5">
          <p className="text-sm">
            <Flame className="mr-1.5 inline h-4 w-4 text-amber-500" />
            The top 5 {SUBJECT_META[subject].name} chapters carry{' '}
            <strong className="font-display">{pct(top5Share)}</strong> of the subject&apos;s PYQs
            {' '}(≈{Math.round(top5Share * 100)} of 100 marks if the pattern holds):{' '}
            <span className="text-muted-foreground">{top5.map((c) => c.name).join(' · ')}</span>
          </p>
        </div>
      )}

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4" role="list" aria-label={`${SUBJECT_META[subject].name} chapter weightage`}>
        {subjectCells.map((c, i) => (
          <motion.button
            key={c.key}
            type="button"
            role="listitem"
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ delay: Math.min(i * 0.02, 0.4), duration: 0.3 }}
            onClick={() => navigate(`/practice?chapters=${encodeURIComponent(c.key)}`)}
            title={`${c.name} — ${c.pyqCount} PYQs, ${pct(c.subjectShare)} of ${SUBJECT_META[subject].name}, ≈${c.estMarks} marks/paper. Tap to practice.`}
            className="group relative min-h-[6.5rem] overflow-hidden rounded-[1.2rem] border p-3.5 text-left transition-all duration-200 hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none motion-reduce:hover:translate-y-0"
            style={{
              background: `linear-gradient(150deg, color-mix(in oklab, ${SUBJECT_COLORS[subject]} ${Math.round(6 + c.heat * 52)}%, transparent), color-mix(in oklab, ${SUBJECT_COLORS[subject]} ${Math.round(3 + c.heat * 26)}%, transparent))`,
              borderColor: `color-mix(in oklab, ${SUBJECT_COLORS[subject]} ${Math.round(18 + c.heat * 45)}%, transparent)`,
            }}
          >
            <span className="flex items-start justify-between gap-2">
              <span className="text-[13px] font-bold leading-snug">{c.name}</span>
              {i < 3 && <Flame className="h-3.5 w-3.5 shrink-0 text-amber-500" aria-label="Top weightage" />}
            </span>
            <span className="mt-2 block font-display text-lg font-bold tabular-nums leading-none">
              {pct(c.subjectShare)}
            </span>
            <span className="mt-1 block text-[11px] text-muted-foreground">
              {c.pyqCount.toLocaleString('en-IN')} PYQs · ≈{c.estMarks} marks
            </span>
            {c.attempted > 0 && (
              <span className="mt-1.5 inline-block rounded-full bg-background/50 px-2 py-0.5 text-[10px] font-medium backdrop-blur">
                you: {pct(c.correct / c.attempted)} of {c.attempted}
              </span>
            )}
          </motion.button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
        <span>Cooler</span>
        {[0.1, 0.35, 0.6, 0.85, 1].map((h) => (
          <span
            key={h}
            aria-hidden
            className="h-3.5 w-7 rounded-md border"
            style={{
              background: `color-mix(in oklab, ${SUBJECT_COLORS[subject]} ${Math.round(6 + h * 52)}%, transparent)`,
              borderColor: `color-mix(in oklab, ${SUBJECT_COLORS[subject]} 40%, transparent)`,
            }}
          />
        ))}
        <span>Hotter = more PYQs</span>
        <span className="ml-auto">Weightage = chapter share of canonical PYQs (2019–2026). Marks are an estimate, not a promise.</span>
      </div>
    </div>
  )
}

// ---------- formula flashcards ----------

function shuffle<T>(items: T[]): T[] {
  const arr = [...items]
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}

function FlashcardsTab({
  cards, loading, error, onRetry, cardSrs, todayKey, loggedIn, chapterNames, onRate,
}: {
  cards: FormulaCardData[]
  loading: boolean
  error: string | null
  onRetry: () => void
  cardSrs: Record<string, SrsState>
  todayKey: string
  loggedIn: boolean
  chapterNames: Map<string, string>
  onRate: (card: FormulaCardData, rating: SrsRating) => void
}) {
  const [subject, setSubject] = useState<'all' | SubjectKey>('all')
  const [deckSeed, setDeckSeed] = useState(0)
  const pool = useMemo(
    () => cards.filter((c) => subject === 'all' || c.subject === subject),
    [cards, subject],
  )

  if (loading) return <Skeleton className="mx-auto h-80 max-w-2xl rounded-[1.6rem]" />
  if (error) {
    return (
      <div className="surface mx-auto max-w-lg rounded-[1.6rem] border-dashed p-10 text-center">
        <Layers className="mx-auto h-10 w-10 text-muted-foreground" />
        <h2 className="mt-4 font-display text-xl font-bold">Could not load the formula deck</h2>
        <p className="mt-2 text-sm text-muted-foreground">{error}</p>
        <Button className="mt-5 rounded-full" variant="outline" onClick={onRetry}>Retry</Button>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {(['all', ...SUBJECT_KEYS] as const).map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setSubject(s)}
            aria-pressed={subject === s}
            className={cn(
              'min-h-9 rounded-full border px-3.5 text-xs font-semibold transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              subject === s
                ? 'border-primary/40 bg-primary/15 text-foreground'
                : 'border-border/70 text-muted-foreground hover:border-primary/30 hover:text-foreground',
            )}
          >
            {s === 'all' ? 'All subjects' : SUBJECT_META[s].name}
          </button>
        ))}
        <Button size="sm" variant="ghost" className="ml-auto min-h-9 rounded-full" onClick={() => setDeckSeed((v) => v + 1)}>
          <Shuffle className="h-3.5 w-3.5" /> Reshuffle
        </Button>
      </div>

      {pool.length === 0 ? (
        <div className="surface rounded-[1.6rem] border-dashed p-10 text-center">
          <Sigma className="mx-auto h-10 w-10 text-muted-foreground" />
          <h2 className="mt-4 font-display text-xl font-bold">No formula cards here yet</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Published formula cards appear here automatically. Browse the library meanwhile.
          </p>
          <Button className="mt-5 rounded-full" onClick={() => navigate('/formulas')}>Open Formula Cards</Button>
        </div>
      ) : (
        <FlashcardDeck
          key={`${subject}-${deckSeed}-${pool.length}`}
          pool={pool}
          cardSrs={cardSrs}
          todayKey={todayKey}
          loggedIn={loggedIn}
          chapterNames={chapterNames}
          onRate={onRate}
          onRestart={() => setDeckSeed((v) => v + 1)}
        />
      )}
      <p className="text-center text-[11px] text-muted-foreground">
        Due cards come first, then new ones. Ratings reschedule each card on this device
        {loggedIn ? ' and sync quiz stats to your account.' : '.'}
      </p>
    </div>
  )
}

function FlashcardDeck({
  pool, cardSrs, todayKey, loggedIn, chapterNames, onRate, onRestart,
}: {
  pool: FormulaCardData[]
  cardSrs: Record<string, SrsState>
  todayKey: string
  loggedIn: boolean
  chapterNames: Map<string, string>
  onRate: (card: FormulaCardData, rating: SrsRating) => void
  onRestart: () => void
}) {
  // due first (most overdue first), then unseen, then the rest — shuffled within tiers
  const [queue, setQueue] = useState<string[]>(() => {
    const due = pool.filter((c) => isDue(cardSrs[c.id] ?? null, todayKey))
      .sort((a, b) => (cardSrs[a.id]?.dueAt ?? '').localeCompare(cardSrs[b.id]?.dueAt ?? ''))
    const unseen = shuffle(pool.filter((c) => !cardSrs[c.id]))
    const rest = shuffle(pool.filter((c) => cardSrs[c.id] && !isDue(cardSrs[c.id], todayKey)))
    return [...due, ...unseen, ...rest].slice(0, 30).map((c) => c.id)
  })
  const [index, setIndex] = useState(0)
  const [flipped, setFlipped] = useState(false)
  const [rated, setRated] = useState(0)
  const [againCount, setAgainCount] = useState(0)

  const byId = useMemo(() => new Map(pool.map((c) => [c.id, c])), [pool])
  const card = index < queue.length ? byId.get(queue[index]) : undefined

  function rate(rating: SrsRating) {
    if (!card) return
    onRate(card, rating)
    setRated((v) => v + 1)
    if (rating === 'again') {
      setAgainCount((v) => v + 1)
      // see it once more this session, at the back of the queue
      setQueue((q) => [...q, card.id])
    }
    setFlipped(false)
    setIndex((i) => i + 1)
  }

  // keyboard: space flips, 1–4 rate (when flipped)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      if (!card) return
      if (e.key === ' ') {
        e.preventDefault()
        setFlipped((v) => !v)
      } else if (flipped && ['1', '2', '3', '4'].includes(e.key)) {
        rate(RATINGS[Number(e.key) - 1].key)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [card, flipped, index, queue])

  if (!card) {
    return (
      <div className="surface rounded-[1.6rem] p-10 text-center">
        <Trophy className="mx-auto h-10 w-10 text-primary" />
        <h2 className="mt-4 font-display text-2xl font-bold">Deck cleared</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          {rated} card{rated === 1 ? '' : 's'} rated{againCount > 0 ? ` · ${againCount} sent back for tomorrow` : ' · nothing sent back'}.
          Come back when the next batch falls due.
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <Button className="rounded-full" onClick={onRestart}><RotateCcw className="h-4 w-4" /> New deck</Button>
          <Button variant="outline" className="rounded-full" onClick={() => navigate('/formulas')}>Formula library</Button>
        </div>
      </div>
    )
  }

  const srs = cardSrs[card.id] ?? null
  return (
    <div>
      <div className="mb-3 flex items-center gap-3 text-xs text-muted-foreground">
        <span className="font-mono tabular-nums">Card {Math.min(index + 1, queue.length)} / {queue.length}</span>
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-foreground/[0.07]" aria-hidden>
          <div
            className="h-full rounded-full bg-[image:var(--nx-grad)] transition-all duration-300"
            style={{ width: `${queue.length ? (index / queue.length) * 100 : 0}%` }}
          />
        </div>
        <span>{srs ? dueLabel(srs, todayKey) : 'New card'}</span>
      </div>

      <div className="[perspective:1400px]">
        <motion.button
          type="button"
          onClick={() => setFlipped((v) => !v)}
          aria-label={flipped ? 'Hide formula' : `Reveal formula for ${card.title}`}
          animate={{ rotateY: flipped ? 180 : 0 }}
          transition={{ duration: 0.55, ease: [0.2, 0.8, 0.2, 1] }}
          className="relative block min-h-[22rem] w-full rounded-[1.6rem] text-left [transform-style:preserve-3d] sm:min-h-[19rem] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {/* front */}
          <span aria-hidden={flipped} className={cn('absolute inset-0 flex flex-col overflow-hidden rounded-[1.6rem] border border-border bg-card p-5 text-card-foreground shadow-[var(--shadow-card)] [backface-visibility:hidden] [-webkit-backface-visibility:hidden] [transform:translateZ(1px)] [transition:visibility_0s_linear_0.28s] sm:p-8', flipped && 'invisible')}>
            <span className="flex flex-wrap items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              <SubjectDot subject={card.subject} />
              {SUBJECT_META[card.subject]?.name ?? card.subject}
              {chapterNames.get(card.chapterKey) && <span className="normal-case tracking-normal">· {chapterNames.get(card.chapterKey)}</span>}
              {card.favorite && <Badge variant="outline" className="border-amber-400/40 bg-amber-500/10 text-amber-700 dark:text-amber-300">Favourite</Badge>}
              {card.learned && <Badge variant="outline" className="border-emerald-400/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">Learned</Badge>}
            </span>
            <span className="mt-6 block break-words font-display text-[1.35rem] font-bold leading-tight sm:text-3xl">{card.title}</span>
            {card.topic && <span className="mt-2 block text-sm text-muted-foreground">{card.topic}</span>}
            <span className="mt-auto flex items-center gap-2 pt-8 text-sm font-medium text-primary">
              <RotateCcw className="h-4 w-4" /> Recall it in your head, then tap to flip
              <kbd className="ml-auto hidden rounded-md border border-border/70 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground sm:inline">Space</kbd>
            </span>
          </span>
          {/* back */}
          <span aria-hidden={!flipped} className={cn('absolute inset-0 flex flex-col overflow-y-auto rounded-[1.6rem] border border-border bg-card p-5 text-card-foreground shadow-[var(--shadow-card)] [backface-visibility:hidden] [-webkit-backface-visibility:hidden] [transform:rotateY(180deg)_translateZ(1px)] [transition:visibility_0s_linear_0.28s] sm:p-8', !flipped && 'invisible')}>
            <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{card.title}</span>
            <span className="mt-4 block max-w-full overflow-x-auto rounded-2xl border border-primary/20 bg-primary/[0.05] px-3 py-5 text-center text-base sm:px-4 sm:text-lg">
              <MathText text={card.formula} />
            </span>
            {card.explanation && <span className="mt-4 block text-sm leading-relaxed text-muted-foreground"><MathText text={card.explanation} /></span>}
            {(card.conditions || card.units) && (
              <span className="mt-3 flex flex-wrap gap-2 text-[11px]">
                {card.conditions && <span className="rounded-full border border-border/70 px-2.5 py-1">When: {card.conditions}</span>}
                {card.units && <span className="rounded-full border border-border/70 px-2.5 py-1">Units: {card.units}</span>}
              </span>
            )}
            <span className="mt-auto pt-6 text-xs text-muted-foreground">
              {loggedIn && card.quizSeen > 0
                ? `Your record: ${card.quizCorrect}/${card.quizSeen} recalled`
                : 'Rate honestly below — “Again” brings it back tomorrow.'}
            </span>
          </span>
        </motion.button>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
        {flipped ? (
          <>
            <RatingRow onRate={rate} />
            <span className="hidden text-[11px] text-muted-foreground sm:inline">keys 1–4</span>
          </>
        ) : (
          <Button className="min-h-11 rounded-full px-6" onClick={() => setFlipped(true)}>
            Reveal formula
          </Button>
        )}
        <Button
          variant="ghost"
          className="min-h-11 rounded-full text-muted-foreground"
          onClick={() => { setFlipped(false); setIndex((i) => i + 1) }}
        >
          Skip
        </Button>
      </div>
    </div>
  )
}

// ---------- JEE countdown + daily plan ----------

function CountdownTab({
  settings, todayKey, weak, untouched, planDone, onSave, onClear, onToggleDone,
}: {
  settings: CountdownSettings | null
  todayKey: string
  weak: WeakChapter[]
  untouched: ChapterSignal[]
  planDone: Record<string, boolean>
  onSave: (settings: CountdownSettings) => void
  onClear: () => void
  onToggleDone: (key: string) => void
}) {
  const [date, setDate] = useState(settings?.examDate ?? '')
  const [hours, setHours] = useState(settings?.hoursPerDay ?? 6)
  // keyed by settings in the parent, so initial state always matches props
  const [editing, setEditing] = useState(!settings)

  const daysLeft = settings ? daysBetween(todayKey, settings.examDate) : null
  const phase = daysLeft !== null ? planPhase(daysLeft) : null
  const plan = useMemo(() => {
    if (!settings) return []
    const priority = [...weak.slice(0, 12), ...untouched]
    const seen = new Set<string>()
    const chapters = priority.filter((c) => (seen.has(c.key) ? false : (seen.add(c.key), true)))
    return buildDailyPlan({
      todayKey,
      settings,
      priorityChapters: chapters,
      weakCount: weak.length,
      horizonDays: 7,
    })
  }, [settings, todayKey, weak, untouched])

  const todayPlan = plan[0]
  const todayDone = todayPlan
    ? todayPlan.tasks.filter((t) => planDone[`${todayPlan.dateKey}:${t.id}`]).length
    : 0

  const save = () => {
    if (!date) {
      toast({ title: 'Pick your exam date first', variant: 'destructive' })
      return
    }
    onSave({ examDate: date, hoursPerDay: Math.min(14, Math.max(1, hours || 6)) })
  }

  return (
    <div className="space-y-5">
      <section className="surface relative overflow-hidden rounded-[1.6rem] p-5 sm:p-7" aria-label="JEE countdown">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(30rem_16rem_at_12%_-20%,color-mix(in_oklab,var(--primary)_20%,transparent),transparent_65%),radial-gradient(26rem_14rem_at_95%_0%,color-mix(in_oklab,var(--chart-2)_14%,transparent),transparent_65%)]"
        />
        <div className="relative flex flex-wrap items-center gap-6">
          <div className="min-w-[10rem]">
            <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
              <GraduationCap className="h-4 w-4 text-primary" /> JEE Main countdown
            </div>
            {settings && daysLeft !== null && phase ? (
              <>
                <div className="mt-2 font-display text-6xl font-extrabold leading-none tabular-nums">
                  {daysLeft < 0 ? '—' : daysLeft}
                  <span className="ml-2 text-lg font-semibold text-muted-foreground">
                    {daysLeft === 1 ? 'day left' : daysLeft === 0 ? 'today!' : 'days left'}
                  </span>
                </div>
                <p className="mt-2 text-sm text-muted-foreground">
                  {formatDateKey(settings.examDate)} · {settings.hoursPerDay}h/day ·{' '}
                  <span className="font-semibold text-foreground">{PHASE_META[phase].label}</span>
                </p>
                <p className="mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">{PHASE_META[phase].blurb}</p>
              </>
            ) : (
              <>
                <div className="mt-2 font-display text-3xl font-bold leading-tight">Set your exam date</div>
                <p className="mt-1.5 max-w-md text-sm text-muted-foreground">
                  We&apos;ll turn the days left into a daily plan — weak chapters first, flashcards and mocks woven in.
                </p>
              </>
            )}
          </div>

          <div className="w-full min-w-0 max-w-sm lg:ml-auto">
            {editing || !settings ? (
              <form
                className="min-w-0 space-y-3 overflow-hidden rounded-[1.3rem] border border-border/70 bg-background/50 p-4 backdrop-blur"
                onSubmit={(e) => { e.preventDefault(); save() }}
              >
                <label className="block text-xs font-semibold" htmlFor="planner-exam-date">Exam date</label>
                <div className="relative w-full min-w-0 max-w-full overflow-hidden rounded-xl border border-input bg-background shadow-sm focus-within:ring-2 focus-within:ring-ring">
                  <div aria-hidden="true" className="pointer-events-none flex min-h-11 w-full min-w-0 items-center gap-2.5 px-3.5 text-sm">
                    <CalendarClock className="h-4 w-4 shrink-0 text-primary" />
                    <span className={date ? 'truncate font-semibold text-foreground' : 'truncate text-muted-foreground'}>
                      {date ? formatDateKey(date) : 'Pick your exam date'}
                    </span>
                    <span className="ml-auto shrink-0 rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-bold text-primary">Pick date</span>
                  </div>
                  <input
                    id="planner-exam-date"
                    type="date"
                    value={date}
                    min={todayKey}
                    onChange={(e) => setDate(e.target.value)}
                    className="absolute inset-0 h-full w-full min-w-0 max-w-full cursor-pointer opacity-0 [color-scheme:light] dark:[color-scheme:dark]"
                    required
                    aria-label="Exam date"
                    aria-describedby="planner-exam-date-hint"
                  />
                </div>
                <p id="planner-exam-date-hint" className="text-[11px] text-muted-foreground">
                  {date ? formatDateKey(date) : 'Tap the field to pick your JEE Main date'}
                </p>
                <label className="block text-xs font-semibold" htmlFor="planner-hours">
                  Study hours per day: <span className="font-display text-sm">{hours}h</span>
                </label>
                <input
                  id="planner-hours"
                  type="range"
                  min={2}
                  max={12}
                  step={1}
                  value={hours}
                  onChange={(e) => setHours(Number(e.target.value))}
                  className="w-full accent-[var(--primary)]"
                />
                <div className="flex gap-2">
                  <Button type="submit" className="min-h-11 flex-1 rounded-full">
                    <CalendarClock className="h-4 w-4" /> {settings ? 'Update plan' : 'Build my plan'}
                  </Button>
                  {settings && (
                    <Button type="button" variant="outline" className="min-h-11 rounded-full" onClick={() => setEditing(false)}>
                      Cancel
                    </Button>
                  )}
                </div>
              </form>
            ) : (
              <div className="flex flex-wrap gap-2 lg:justify-end">
                <Button variant="outline" className="min-h-11 rounded-full" onClick={() => setEditing(true)}>
                  <Timer className="h-4 w-4" /> Change date / hours
                </Button>
                <Button
                  variant="ghost"
                  className="min-h-11 rounded-full text-muted-foreground hover:text-destructive"
                  onClick={onClear}
                >
                  <Trash2 className="h-4 w-4" /> Clear
                </Button>
              </div>
            )}
          </div>
        </div>
      </section>

      {!settings ? (
        <div className="surface rounded-[1.6rem] border-dashed p-8 text-center text-sm text-muted-foreground">
          <Loader2 className="mx-auto mb-3 h-5 w-5 animate-spin text-primary" />
          Your next 7 days will appear here the moment the date is set — chapter blocks rotate
          through your weakest and heaviest chapters, so no two days look the same.
        </div>
      ) : plan.length === 0 ? (
        <div className="surface rounded-[1.6rem] border-dashed p-8 text-center">
          <h3 className="font-display text-lg font-bold">That date has passed</h3>
          <p className="mt-1 text-sm text-muted-foreground">Set the next attempt date above and the plan rebuilds itself.</p>
        </div>
      ) : (
        <>
          {todayPlan && (
            <p className="text-sm text-muted-foreground" aria-live="polite">
              Today: <strong className="text-foreground">{todayDone}/{todayPlan.tasks.length} blocks done</strong>
              {' '}· {Math.floor(todayPlan.totalMinutes / 60)}h {todayPlan.totalMinutes % 60 ? `${todayPlan.totalMinutes % 60}m ` : ''}planned
              {todayDone === todayPlan.tasks.length && todayPlan.tasks.length > 0 ? ' — day complete, well earned.' : ''}
            </p>
          )}
          <ol className="space-y-3">
            {plan.map((day, dayIndex) => {
              const doneCount = day.tasks.filter((t) => planDone[`${day.dateKey}:${t.id}`]).length
              const isToday = dayIndex === 0
              return (
                <li
                  key={day.dateKey}
                  className={cn(
                    'surface rounded-[1.3rem] p-4 sm:p-5',
                    isToday && 'ring-1 ring-inset ring-primary/35',
                  )}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-display text-[15px] font-bold">
                      {isToday ? 'Today' : dayIndex === 1 ? 'Tomorrow' : formatDateKey(day.dateKey)}
                    </h3>
                    {isToday && <span className="text-xs text-muted-foreground">{formatDateKey(day.dateKey)}</span>}
                    <Badge variant="outline" className="border-primary/30 bg-primary/[0.08] font-normal text-primary">
                      {PHASE_META[day.phase].label}
                    </Badge>
                    <span className="ml-auto text-xs tabular-nums text-muted-foreground">
                      {doneCount}/{day.tasks.length} done · {Math.floor(day.totalMinutes / 60)}h
                      {day.totalMinutes % 60 ? ` ${day.totalMinutes % 60}m` : ''}
                      {day.daysLeft > 0 ? ` · T-${day.daysLeft}` : ''}
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-foreground/[0.07]" aria-hidden>
                    <div
                      className="h-full rounded-full bg-[image:var(--nx-grad)] transition-all duration-300"
                      style={{ width: `${day.tasks.length ? (doneCount / day.tasks.length) * 100 : 0}%` }}
                    />
                  </div>
                  <ul className="mt-3 space-y-1.5">
                    {day.tasks.map((task) => {
                      const key = `${day.dateKey}:${task.id}`
                      const done = !!planDone[key]
                      return (
                        <li key={task.id} className="flex items-center gap-3 rounded-2xl px-2 py-1.5 transition-colors hover:bg-foreground/[0.03]">
                          <button
                            type="button"
                            role="checkbox"
                            aria-checked={done}
                            aria-label={`Mark “${task.label}” ${done ? 'not done' : 'done'}`}
                            onClick={() => onToggleDone(key)}
                            className={cn(
                              'flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                              done
                                ? 'border-transparent bg-gradient-to-br from-indigo-700 to-cyan-700 text-white'
                                : 'border-border text-transparent hover:border-primary/50',
                            )}
                          >
                            <Check className="h-3.5 w-3.5" />
                          </button>
                          <span className="min-w-0 flex-1">
                            <span className={cn('block truncate text-sm font-medium', done && 'text-muted-foreground line-through')}>
                              {task.label}
                            </span>
                            <span className="block truncate text-xs text-muted-foreground">{task.detail}</span>
                          </span>
                          <span className="shrink-0 rounded-full border border-border/70 px-2 py-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                            {task.minutes >= 60 ? `${Math.floor(task.minutes / 60)}h${task.minutes % 60 ? ` ${task.minutes % 60}m` : ''}` : `${task.minutes}m`}
                          </span>
                          {task.href && (
                            <Button
                              size="sm"
                              variant={isToday && !done ? 'default' : 'ghost'}
                              className="min-h-9 shrink-0 rounded-full"
                              onClick={() => navigate(task.href!)}
                            >
                              Start <ArrowRight className="h-3.5 w-3.5" />
                            </Button>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                </li>
              )
            })}
          </ol>
          <p className="text-center text-[11px] text-muted-foreground">
            Plan regenerates from your weak chapters + PYQ weightage — check-offs are saved on this device.
            Mocks land on a fixed cadence as the exam approaches.
          </p>
        </>
      )}
    </div>
  )
}
