'use client'

// JEE NEXUS — mock test hub: exam list, custom test builder (Part F), attempt history
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { motion } from 'framer-motion'
import { ClipboardList, AlertTriangle, Plus, History, RotateCcw, Save, Trash2, Upload, Library, Loader2, Target } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Checkbox } from '@/components/ui/checkbox'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ExamRunner, type StartResponse } from '@/components/exam/ExamRunner'
import { ResultScreen, type ResultView } from '@/components/exam/ResultScreen'
import { api, useApi, formatDuration } from '@/lib/client'
import type { SubjectKey } from '@/lib/types'
import { toast } from '@/hooks/use-toast'
import { cn } from '@/lib/utils'

interface ExamListItem {
  id: string; title: string; description: string | null; kind: string
  durationMinutes: number; questionCount: number; attemptCount: number
}
interface AttemptListItem {
  id: string; examTitle: string; kind: string; status: string
  totalMarks: number | null; maxMarks: number | null; timeSpentSeconds: number | null
  startedAt: string; submittedAt: string | null
}
interface TaxonomySubject {
  key: SubjectKey
  name: string
  chapters: {
    key: string
    name: string
    unit: string | null
    questionCount: number
    subtopics?: { name: string; questionCount: number }[]
  }[]
}

/** One original paper available as a mock test (GET /api/exam/pyq-papers). */
interface PyqPaper {
  year: number
  date: string
  shift: string
  total: number
  subjects: Record<string, number>
}

/** Human label for a paper: '12 Jan 2026 · Morning'. */
function paperLabel(p: PyqPaper): string {
  const d = p.date && /^\d{4}-\d{2}-\d{2}$/.test(p.date) ? new Date(p.date + 'T00:00:00') : null
  const dateLabel = d && !isNaN(d.getTime())
    ? d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
    : String(p.year)
  return `${dateLabel} · ${p.shift}`
}

// ---------- Custom Test Builder (Part F) ----------
type AttemptStateFilter = 'all' | 'unattempted' | 'incorrect' | 'bookmarked'

/** The `filters` object POSTed to /api/exam/list (and stored in saved configs). */
interface BuilderFilters {
  subjectKeys?: SubjectKey[]
  chapterKeys?: string[]
  topics?: string[]
  difficulties?: string[]
  types?: string[]
  year?: number
  shift?: string
  attemptState?: AttemptStateFilter
}

/** A saved builder preset row (GET /api/exam/configs). */
interface SavedConfig {
  id: string
  name: string
  config: BuilderFilters & {
    totalQuestions?: number
    durationMinutes?: number
    subjectCounts?: Partial<Record<SubjectKey, number>>
  }
  createdAt: string
  updatedAt: string
  lastUsedAt: string | null
}

const SUBJECT_CHIPS: { key: SubjectKey; label: string }[] = [
  { key: 'physics', label: 'Physics' },
  { key: 'chemistry', label: 'Chemistry' },
  { key: 'mathematics', label: 'Mathematics' },
]
const DIFFICULTY_CHIPS = [
  { key: 'easy', label: 'Easy' },
  { key: 'medium', label: 'Medium' },
  { key: 'hard', label: 'Hard' },
]
const TYPE_CHIPS = [
  { key: 'mcq_single', label: 'Single MCQ' },
  { key: 'mcq_multi', label: 'Multi MCQ' },
  { key: 'numerical', label: 'Numerical' },
]
const ATTEMPT_STATE_CHIPS: { key: AttemptStateFilter; label: string }[] = [
  { key: 'all', label: 'All questions' },
  { key: 'unattempted', label: 'Unattempted only' },
  { key: 'incorrect', label: 'Incorrect only' },
  { key: 'bookmarked', label: 'Bookmarked only' },
]

/** Shift values that actually exist in the bank (exact-match filter). */
const SHIFT_CHIPS: { key: string; label: string }[] = [
  { key: 'Morning', label: 'Morning' },
  { key: 'Evening', label: 'Evening' },
]

/** Multi-select chip in the builder form (same visual language as the practice filters). */
function BuilderChip({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'rounded-lg border px-3 py-2 text-sm transition-colors',
        active ? 'border-primary bg-primary/15 font-semibold text-primary' : 'border-border text-muted-foreground hover:border-primary/40'
      )}
    >
      {children}
    </button>
  )
}

// ---------- Previous Year Papers as mock tests (user request) ----------
const SUBJECT_SPLIT: { key: SubjectKey; label: string }[] = [
  { key: 'physics', label: 'P' },
  { key: 'chemistry', label: 'C' },
  { key: 'mathematics', label: 'M' },
]

/** Card for one original paper: subject split + the two start formats. */
function PaperCard({ paper, busyKey, onTake }: { paper: PyqPaper; busyKey: string | null; onTake: (mode: 'simulated' | 'full') => void }) {
  const busy = `${paper.year}-${paper.date}-${paper.shift}`
  return (
    <Card className="transition-colors hover:border-primary/40">
      <CardContent className="flex flex-col gap-3 p-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h4 className="font-semibold leading-tight">{paperLabel(paper)}</h4>
            <p className="mt-0.5 text-xs text-muted-foreground">JEE Main {paper.year} · real paper</p>
          </div>
          <Badge variant="outline" className="shrink-0 border-primary/30 text-primary">PYQ</Badge>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">{paper.total} questions</span>
          <span aria-hidden>·</span>
          {SUBJECT_SPLIT.map((s) => (
            <span key={s.key}>{s.label} {paper.subjects[s.key] ?? 0}</span>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Button size="sm" onClick={() => onTake('simulated')} disabled={busyKey !== null && busyKey.startsWith(busy)}>
            {busyKey === `${busy}::sim`
              ? <><Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> Preparing…</>
              : 'Timed Mock · 180 min'}
          </Button>
          <Button size="sm" variant="outline" onClick={() => onTake('full')} disabled={busyKey !== null && busyKey.startsWith(busy)}>
            {busyKey === `${busy}::full`
              ? <><Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> Preparing…</>
              : 'Self-paced'}
          </Button>
        </div>
        <p className="text-[11px] leading-snug text-muted-foreground">
          The complete original paper — {paper.total} authentic questions in original order. Timed: 180 min · +4/−1.
        </p>
      </CardContent>
    </Card>
  )
}

/** Section listing every original year+session paper as a startable mock test. */
function PyqPapersSection({ loggedIn, onTakePaper, startingKey }: {
  loggedIn: boolean
  onTakePaper: (paper: PyqPaper, mode: 'simulated' | 'full') => void
  startingKey: string | null
}) {
  const papersApi = useApi<{ papers: PyqPaper[] }>('/api/exam/pyq-papers')
  const [year, setYear] = useState<number | null>(null)

  const papers = papersApi.data?.papers ?? []
  const years = useMemo(() => [...new Set(papers.map((p) => p.year))].sort((a, b) => b - a), [papers])
  // derived default: newest year until the user picks one (no effect needed)
  const activeYear = year ?? years[0] ?? null
  const visible = papers.filter((p) => p.year === activeYear)

  return (
    <section aria-labelledby="pyq-papers-title" className="rounded-xl border border-border bg-card/60 p-4 sm:p-5">
      <div className="mb-1 flex items-center gap-2">
        <Library className="h-5 w-5 text-primary" />
        <h2 id="pyq-papers-title" className="text-lg font-semibold">Previous Year Papers</h2>
        <Badge variant="secondary" className="ml-1">as mock tests</Badge>
      </div>
      <p className="mb-4 text-sm text-muted-foreground">
        Sit the REAL original JEE Main papers — every dated shift from 2019 to 2026, its actual questions in original order, as a timed mock (180 min, +4/−1) or self-paced.
      </p>

      {papersApi.loading && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"><Skeleton className="h-36" /><Skeleton className="h-36" /><Skeleton className="h-36" /></div>}
      {papersApi.error && <p className="text-sm text-rose-600 dark:text-rose-400">{papersApi.error}</p>}

      {papers.length > 0 && (
        <>
          <div className="mb-4 flex flex-wrap gap-1.5" role="tablist" aria-label="Paper year">
            {years.map((y) => (
              <button
                key={y}
                type="button"
                role="tab"
                aria-selected={y === activeYear}
                onClick={() => setYear(y)}
                className={cn(
                  'rounded-full border px-3 py-1.5 text-sm font-semibold transition-colors',
                  y === activeYear
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border text-muted-foreground hover:border-primary/40 hover:text-foreground'
                )}
              >
                {y}
              </button>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {visible.map((p) => (
              <PaperCard
                key={`${p.year}-${p.date}-${p.shift}`}
                paper={p}
                busyKey={startingKey}
                onTake={(mode) => onTakePaper(p, mode)}
              />
            ))}
          </div>
          {!loggedIn && <p className="mt-3 text-xs text-muted-foreground">Sign in to start a paper — attempts are saved to your account.</p>}
        </>
      )}
      {papersApi.data && papers.length === 0 && (
        <p className="text-sm text-muted-foreground">No papers available yet.</p>
      )}
    </section>
  )
}

export function MockView({ loggedIn, onRequireAuth }: { loggedIn: boolean; onRequireAuth: () => void }) {
  const [activeAttempt, setActiveAttempt] = useState<StartResponse | null>(null)
  const [viewingResult, setViewingResult] = useState<ResultView | null>(null)
  const list = useApi<{ exams: ExamListItem[] }>('/api/exam/list')
  const history = useApi<{ attempts: AttemptListItem[] }>(loggedIn ? '/api/exam/result' : null)

  const [lastAttemptId, setLastAttemptId] = useState<string | null>(null)

  const startExam = async (examId: string) => {
    if (!loggedIn) { onRequireAuth(); return }
    try {
      const r = await api<StartResponse>('/api/exam/start', { examId })
      setActiveAttempt(r)
    } catch (e) {
      toast({ title: 'Could not start exam', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const openResult = async (attemptId: string) => {
    try {
      const r = await api<ResultView>(`/api/exam/result?attemptId=${attemptId}`)
      setViewingResult(r)
    } catch (e) {
      toast({ title: 'Could not load result', description: (e as Error).message, variant: 'destructive' })
    }
  }

  if (activeAttempt) {
    return (
      <ExamRunner
        data={activeAttempt}
        onFinish={async (attemptId?: string) => {
          setActiveAttempt(null)
          list.reload()
          history.reload()
          if (attemptId) {
            setLastAttemptId(attemptId)
            await openResult(attemptId)
          }
        }}
      />
    )
  }

  if (viewingResult) {
    // fresh=true only when this result screen follows a JUST-finished attempt
    // (lastAttemptId still matches) — otherwise it's a history re-view and
    // must not re-award companion bond/sparks (2026-12-15 bug-hunt fix).
    return (
      <ResultScreen
        data={viewingResult}
        onBack={() => { setViewingResult(null); setLastAttemptId(null) }}
        fresh={!!lastAttemptId && viewingResult.attempt.id === lastAttemptId}
      />
    )
  }

  return (
    <ExamListView
      list={list}
      history={history}
      loggedIn={loggedIn}
      onStart={startExam}
      onOpenResult={openResult}
      onRequireAuth={onRequireAuth}
    />
  )
}

function ExamListView({ list, history, loggedIn, onStart, onOpenResult, onRequireAuth }: {
  list: { data: { exams: ExamListItem[] } | null; loading: boolean; error: string | null; reload: () => void }
  history: { data: { attempts: AttemptListItem[] } | null; loading: boolean }
  loggedIn: boolean
  onStart: (examId: string) => void
  onOpenResult: (attemptId: string) => void
  onRequireAuth: () => void
}) {
  const [createOpen, setCreateOpen] = useState(false)
  const [ctTitle, setCtTitle] = useState('My custom test')
  const [ctSubjects, setCtSubjects] = useState<SubjectKey[]>([])
  const [ctChapters, setCtChapters] = useState<string[]>([])
  const [ctDifficulties, setCtDifficulties] = useState<string[]>([])
  const [ctTypes, setCtTypes] = useState<string[]>([])
  const [ctYear, setCtYear] = useState<number | null>(null)
  const [ctShift, setCtShift] = useState('')
  const [ctTopics, setCtTopics] = useState<string[]>([])
  const [topicSearch, setTopicSearch] = useState('')
  const [ctAttemptState, setCtAttemptState] = useState<AttemptStateFilter>('all')
  const [ctCount, setCtCount] = useState(10)
  const [ctMinutes, setCtMinutes] = useState(30)
  const [ctPerSubject, setCtPerSubject] = useState<Partial<Record<SubjectKey, number>>>({})
  const [chapterSearch, setChapterSearch] = useState('')
  const [pickingWeak, setPickingWeak] = useState(false)
  const [creating, setCreating] = useState(false)
  const [warnings, setWarnings] = useState<string[]>([])
  const [generatingFull, setGeneratingFull] = useState(false)

  // previous-year-paper state: which paper is being materialised right now
  const [startingPaperKey, setStartingPaperKey] = useState<string | null>(null)

  // saved-configuration actions
  const [saveName, setSaveName] = useState('')
  const [showSaveInput, setShowSaveInput] = useState(false)
  const [savingConfig, setSavingConfig] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  // builder reference data — loaded only while the dialog is open
  const taxonomyApi = useApi<{ subjects: TaxonomySubject[] }>(createOpen ? '/api/taxonomy' : null)
  const yearsApi = useApi<{ years: { year: number; total: number }[] }>(createOpen ? '/api/pyq' : null)
  const configsApi = useApi<{ configs: SavedConfig[] }>(createOpen && loggedIn ? '/api/exam/configs' : null)

  const taxonomy = taxonomyApi.data?.subjects ?? null
  const years = useMemo(
    () => [...(yearsApi.data?.years ?? [])].sort((a, b) => b.year - a.year).map((y) => y.year),
    [yearsApi.data]
  )
  const configs = configsApi.data?.configs ?? []

  // chapters visible in the picker — filtered by the chosen subjects
  const availableChapters = useMemo(() => {
    if (!taxonomy) return []
    const subs = ctSubjects.length ? taxonomy.filter((s) => ctSubjects.includes(s.key)) : taxonomy
    return subs.flatMap((s) => s.chapters.filter((c) => c.questionCount > 0))
  }, [taxonomy, ctSubjects])

  // keep selected chapters inside the visible set when subjects change
  useEffect(() => {
    if (!taxonomy) return
    const valid = new Set(availableChapters.map((c) => c.key))
    setCtChapters((cs) => (cs.every((c) => valid.has(c)) ? cs : cs.filter((c) => valid.has(c))))
  }, [taxonomy, availableChapters])

  // topics visible in the picker — from selected chapters, or all chapters
  const availableTopics = useMemo(() => {
    const chapters = ctChapters.length
      ? availableChapters.filter((c) => ctChapters.includes(c.key))
      : availableChapters
    const map = new Map<string, number>()
    for (const c of chapters)
      for (const t of c.subtopics ?? [])
        map.set(t.name, (map.get(t.name) ?? 0) + t.questionCount)
    return [...map.entries()]
      .map(([name, questionCount]) => ({ name, questionCount }))
      .sort((a, b) => b.questionCount - a.questionCount || a.name.localeCompare(b.name))
  }, [availableChapters, ctChapters])

  // keep selected topics inside the visible set when chapters change
  useEffect(() => {
    const valid = new Set(availableTopics.map((t) => t.name))
    setCtTopics((ts) => (ts.every((t) => valid.has(t)) ? ts : ts.filter((t) => valid.has(t))))
  }, [availableTopics])

  const exams = list.data?.exams ?? []
  const hasDefault = exams.some((e) => e.kind === 'full_length')
  const allSubjects = ctSubjects.length === 0 || ctSubjects.length === SUBJECT_CHIPS.length

  // 8.0 — the NTA Test Series: 15 seeded mocks with a rising difficulty
  // ladder (mock 1 easy … mock 15 brutal). Detected by title prefix so the
  // seeded exam rows stay the single source of truth.
  const seriesExams = exams
    .filter((e) => e.title.startsWith('NTA Test Series · Mock '))
    .sort((a, b) => {
      const n = (x: string) => Number(x.match(/Mock (\d+)/)?.[1] ?? 0)
      return n(a.title) - n(b.title)
    })
  const seriesTier = (title: string): { label: string; chip: string } => {
    const n = Number(title.match(/Mock (\d+)/)?.[1] ?? 0)
    if (n <= 2) return { label: 'Easy', chip: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300' }
    if (n <= 5) return { label: 'Medium', chip: 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300' }
    if (n <= 9) return { label: 'Tough', chip: 'border-orange-500/40 bg-orange-500/10 text-orange-600 dark:text-orange-300' }
    if (n <= 12) return { label: 'Harder', chip: 'border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-300' }
    return { label: 'Brutal', chip: 'border-[var(--subj-chemistry)]/50 bg-[var(--subj-chemistry)]/15 text-[var(--subj-chemistry)]' }
  }
  const otherExams = exams.filter((e) => !e.title.startsWith('NTA Test Series · Mock '))

  /** Materialise an original paper as an Exam, then start it through the normal flow. */
  const takePaper = async (paper: PyqPaper, mode: 'simulated' | 'full') => {
    if (!loggedIn) { onRequireAuth(); return }
    const key = `${paper.year}-${paper.date}-${paper.shift}::${mode}`
    setStartingPaperKey(key)
    try {
      const r = await api<{ examId: string; questionCount: number; mode: string }>('/api/exam/pyq-paper', {
        year: paper.year,
        date: paper.date,
        shift: paper.shift,
        mode,
      })
      toast({
        title: `${paperLabel(paper)} ready`,
        description: mode === 'simulated'
          ? `The real ${r.questionCount}-question paper · 180 minutes · +4/−1 marking.`
          : `The real ${r.questionCount}-question paper · self-paced (240-minute ceiling).`,
      })
      onStart(r.examId)
    } catch (e) {
      toast({ title: 'Could not open paper', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setStartingPaperKey(null)
    }
  }

  const toggleSubject = (k: SubjectKey) =>
    setCtSubjects((ss) => (ss.includes(k) ? ss.filter((x) => x !== k) : [...ss, k]))
  const toggleIn = (arr: string[], set: (v: string[]) => void, v: string) =>
    set(arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v])

  /** The filters object sent to /api/exam/list (and persisted in saved configs). */
  const buildFilters = (): BuilderFilters => ({
    ...(ctSubjects.length > 0 && ctSubjects.length < SUBJECT_CHIPS.length ? { subjectKeys: ctSubjects } : {}),
    ...(ctChapters.length ? { chapterKeys: ctChapters } : {}),
    ...(ctTopics.length ? { topics: ctTopics } : {}),
    ...(ctDifficulties.length ? { difficulties: ctDifficulties } : {}),
    ...(ctTypes.length ? { types: ctTypes } : {}),
    ...(ctYear ? { year: ctYear } : {}),
    ...(ctShift.trim() ? { shift: ctShift.trim() } : {}),
    ...(ctAttemptState !== 'all' ? { attemptState: ctAttemptState } : {}),
  })

  const generateFullLength = async () => {
    if (!loggedIn) { onRequireAuth(); return }
    setGeneratingFull(true)
    try {
      const r = await api<{ examId: string; warnings: string[] }>('/api/exam/list', {
        title: 'JEE Main Full-Length Mock',
        kind: 'full_length',
      })
      list.reload()
      toast({
        title: 'Full-length mock created',
        description: r.warnings.length ? r.warnings.join(' ') : '75 questions · 180 minutes, straight from the PYQ bank.',
      })
    } catch (e) {
      toast({ title: 'Could not create mock', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setGeneratingFull(false)
    }
  }

  const createCustom = async () => {
    setCreating(true)
    setWarnings([])
    try {
      const r = await api<{ examId: string; warnings: string[] }>('/api/exam/list', {
        title: ctTitle,
        kind: 'custom',
        durationMinutes: ctMinutes,
        totalQuestions: ctCount,
        ...(Object.keys(ctPerSubject).length ? { subjectCounts: ctPerSubject } : {}),
        filters: buildFilters(),
      })
      setCreateOpen(false)
      if (r.warnings.length) {
        setWarnings(r.warnings)
        toast({ title: 'Test generated with warnings', description: r.warnings.join(' ') })
      }
      list.reload()
      onStart(r.examId)
    } catch (e) {
      toast({ title: 'Generation failed', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setCreating(false)
    }
  }

  const saveConfig = async () => {
    const name = saveName.trim()
    if (!name) return
    setSavingConfig(true)
    try {
      await api('/api/exam/configs', {
        name,
        config: { ...buildFilters(), totalQuestions: ctCount, durationMinutes: ctMinutes, subjectCounts: ctPerSubject },
      })
      toast({ title: 'Configuration saved', description: `Load "${name}" any time from the saved list.` })
      setSaveName('')
      setShowSaveInput(false)
      configsApi.reload()
    } catch (e) {
      toast({ title: 'Could not save configuration', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setSavingConfig(false)
    }
  }

  const loadConfig = (c: SavedConfig) => {
    const cfg = c.config ?? {}
    setCtSubjects((cfg.subjectKeys ?? []).filter((s) => SUBJECT_CHIPS.some((x) => x.key === s)))
    setCtChapters(cfg.chapterKeys ?? [])
    setCtTopics(cfg.topics ?? [])
    setCtDifficulties((cfg.difficulties ?? []).filter((d) => DIFFICULTY_CHIPS.some((x) => x.key === d)))
    setCtTypes((cfg.types ?? []).filter((t) => TYPE_CHIPS.some((x) => x.key === t)))
    setCtYear(typeof cfg.year === 'number' ? cfg.year : null)
    setCtShift(cfg.shift ?? '')
    setCtAttemptState(ATTEMPT_STATE_CHIPS.some((s) => s.key === cfg.attemptState) ? (cfg.attemptState as AttemptStateFilter) : 'all')
    setCtCount(Math.min(Math.max(cfg.totalQuestions ?? 10, 1), 90))
    setCtPerSubject((cfg.subjectCounts ?? {}) as Partial<Record<SubjectKey, number>>)
    setCtMinutes(Math.min(Math.max(cfg.durationMinutes ?? 30, 5), 240))
    toast({ title: `Loaded "${c.name}"`, description: 'Tweak anything, then generate & start.' })
    // bump the preset's last-used timestamp (fire and forget)
    api('/api/exam/configs', { id: c.id, config: cfg }, 'PATCH')
      .then(() => configsApi.reload())
      .catch(() => {})
  }

  const deleteConfig = async (c: SavedConfig) => {
    setDeletingId(c.id)
    try {
      await api(`/api/exam/configs?id=${encodeURIComponent(c.id)}`, undefined, 'DELETE')
      configsApi.reload()
    } catch (e) {
      toast({ title: 'Could not delete configuration', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <div className="mx-auto max-w-4xl">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2.5 text-2xl font-bold tracking-tight">
            <ClipboardList className="h-6 w-6 text-primary" /> Mock Tests
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            NTA-style computer based tests — question palette, mark for review, server-authoritative timer with auto-submit.
          </p>
        </div>
        <Button onClick={() => (loggedIn ? setCreateOpen(true) : onRequireAuth())}>
          <Plus className="mr-2 h-4 w-4" /> Create custom test
        </Button>
      </div>

      {warnings.length > 0 && (
        <div className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-300">
          {warnings.map((w, i) => <p key={i}><AlertTriangle className="mr-1.5 inline h-3.5 w-3.5" />{w}</p>)}
        </div>
      )}

      {/* Previous Year Papers — original papers as mock tests (user request) */}
      <div className="mb-8">
        <PyqPapersSection loggedIn={loggedIn} onTakePaper={takePaper} startingKey={startingPaperKey} />
      </div>

      {list.loading && <div className="space-y-3"><Skeleton className="h-28" /><Skeleton className="h-28" /></div>}
      {list.error && <p className="text-sm text-rose-600 dark:text-rose-400">{list.error}</p>}

      {list.data && (
        <div className="space-y-3">
          {/* 8.0 — NTA Test Series: the 15-mock difficulty ladder */}
          {seriesExams.length > 0 && (
            <div className="relative overflow-hidden rounded-2xl border border-border/70 bg-card/60 p-5 backdrop-blur">
              <div className="nexus-orb nexus-orb-2" aria-hidden />
              <div className="relative z-10">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="flex items-center gap-2 font-display text-xl font-bold">
                      <ClipboardList className="h-5 w-5 text-primary" /> NTA Test Series
                    </h2>
                    <p className="mt-1 max-w-xl text-xs leading-relaxed text-muted-foreground">
                      Fifteen full-length mocks · 75 questions · 180 minutes · +4/−1 — with full
                      solutions after every attempt. The paper level climbs every step: warm-up
                      to rank-decider.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider">
                    <span className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 text-emerald-600 dark:text-emerald-300">1–2 Easy</span>
                    <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-amber-600 dark:text-amber-300">3–5 Medium</span>
                    <span className="rounded-full border border-orange-500/40 bg-orange-500/10 px-2 py-1 text-orange-600 dark:text-orange-300">6–9 Tough</span>
                    <span className="rounded-full border border-rose-500/40 bg-rose-500/10 px-2 py-1 text-rose-600 dark:text-rose-300">10–12 Harder</span>
                    <span className="rounded-full border border-[var(--subj-chemistry)]/50 bg-[var(--subj-chemistry)]/15 px-2 py-1 text-[var(--subj-chemistry)]">13–15 Brutal</span>
                  </div>
                </div>
                <div className="mt-4 grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                  {seriesExams.map((e, i) => {
                    const tier = seriesTier(e.title)
                    const name = e.title.split('— ')[1] ?? e.title
                    return (
                      <motion.div
                        key={e.id}
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: Math.min(i * 0.03, 0.35), duration: 0.3, ease: [0.2, 0.8, 0.2, 1] }}
                        className="waifu-shine group relative flex flex-col justify-between rounded-xl border border-border/60 bg-card p-3.5 transition-colors hover:border-primary/45"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs font-bold text-muted-foreground">MOCK {String(i + 1).padStart(2, '0')}</span>
                          <span className={`rounded-full border px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider ${tier.chip}`}>{tier.label}</span>
                        </div>
                        <div className="mt-1.5 font-display text-base font-semibold leading-tight">{name}</div>
                        <div className="mt-1 text-[11px] text-muted-foreground">75 Q · 180 min · solutions included</div>
                        <Button size="sm" className="mt-2.5 w-full gap-1.5" onClick={() => onStart(e.id)}>
                          <RotateCcw className="h-3.5 w-3.5" /> {e.attemptCount > 0 ? 'Re-attempt' : 'Start mock'}
                        </Button>
                      </motion.div>
                    )
                  })}
                </div>
              </div>
            </div>
          )}

          {!hasDefault && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-border p-4">
              <p className="min-w-0 flex-1 text-sm text-muted-foreground">
                No full-length mock yet — generate one from the live PYQ bank (fresh question mix every time you create a new one).
              </p>
              <Button variant="outline" onClick={generateFullLength} disabled={generatingFull}>
                {generatingFull ? 'Generating…' : 'Generate full-length mock'}
              </Button>
            </div>
          )}
          {otherExams.map((e) => (
            <Card key={e.id} className="transition-colors hover:border-primary/40">
              <CardContent className="flex flex-wrap items-center justify-between gap-4 p-5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-semibold">{e.title}</h3>
                    <Badge variant="outline" className="capitalize">{e.kind.replace('_', ' ')}</Badge>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {e.questionCount} questions · {e.durationMinutes} minutes · +4/−1 marking
                  </p>
                  {e.description && <p className="mt-1 line-clamp-1 text-xs text-muted-foreground/70">{e.description}</p>}
                </div>
                <Button onClick={() => onStart(e.id)}>
                  <RotateCcw className="mr-2 h-4 w-4" /> {e.attemptCount > 0 ? 'Re-attempt' : 'Start test'}
                </Button>
              </CardContent>
            </Card>
          ))}
          {exams.length === 0 && (
            <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
              No exams yet — create your first custom test.
            </p>
          )}
        </div>
      )}

      {loggedIn && (
        <div className="mt-8">
          <h2 className="flex items-center gap-2 text-lg font-semibold"><History className="h-5 w-5 text-primary" /> Attempt history</h2>
          {history.loading && <div className="mt-3 space-y-2"><Skeleton className="h-14" /><Skeleton className="h-14" /></div>}
          {history.data && history.data.attempts.length === 0 && (
            <p className="mt-3 text-sm text-muted-foreground">No exam attempts yet.</p>
          )}
          {history.data && history.data.attempts.length > 0 && (
            <div className="mt-3 space-y-2">
              {history.data.attempts.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => a.status !== 'in_progress' && onOpenResult(a.id)}
                  className="flex w-full flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 text-left text-sm transition-colors hover:border-primary/40"
                >
                  <div className="min-w-0">
                    <div className="font-medium">{a.examTitle}</div>
                    <div className="text-xs text-muted-foreground">
                      {new Date(a.startedAt).toLocaleString()} · {a.status === 'in_progress' ? 'in progress' : formatDuration(a.timeSpentSeconds ?? 0)}
                    </div>
                  </div>
                  {a.status !== 'in_progress' ? (
                    <div className="text-right">
                      <div className="font-mono font-bold tabular-nums">{a.totalMarks ?? 0} / {a.maxMarks ?? 0}</div>
                      <div className="text-[11px] text-muted-foreground">view result →</div>
                    </div>
                  ) : (
                    <Badge variant="outline" className={cn('text-amber-700 dark:text-amber-400')}>resume from list below</Badge>
                  )}
                </button>
              ))}
            </div>
          )}
          {history.data && history.data.attempts.some((a) => a.status === 'in_progress') && (
            <p className="mt-3 text-xs text-muted-foreground">
              To resume an in-progress test, press its exam&apos;s Start button — saved answers are restored automatically.
            </p>
          )}
        </div>
      )}

      {/* custom test builder dialog (Part F) */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Create a custom test</DialogTitle>
            <DialogDescription>
              Generated instantly from the verified question bank — mix subjects, chapters, years, difficulty and more.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="ct-title">Title</Label>
              <Input id="ct-title" value={ctTitle} onChange={(e) => setCtTitle(e.target.value)} />
            </div>

            <div>
              <Label className="mb-2 block">Subjects</Label>
              <div className="flex flex-wrap gap-2">
                <BuilderChip active={allSubjects} onClick={() => setCtSubjects([])}>All subjects</BuilderChip>
                {SUBJECT_CHIPS.map((s) => (
                  <BuilderChip key={s.key} active={ctSubjects.includes(s.key)} onClick={() => toggleSubject(s.key)}>
                    {s.label}
                  </BuilderChip>
                ))}
              </div>
              <p className="mt-1.5 text-xs text-muted-foreground">
                {allSubjects
                  ? 'Mixed test across all three subjects.'
                  : `Mixed test across ${ctSubjects.length} subject${ctSubjects.length > 1 ? 's' : ''}.`}
              </p>
            </div>

            <div>
              <div className="flex items-center justify-between">
                <Label className="mb-2 block">
                  Chapters{' '}
                  {ctChapters.length > 0 && (
                    <span className="font-semibold text-primary">
                      ({ctChapters.length} selected)
                    </span>
                  )}
                  <span className="font-normal text-muted-foreground"> (optional — leave empty for all)</span>
                </Label>
                {ctChapters.length > 0 && (
                  <Button variant="ghost" size="sm" className="h-7" onClick={() => setCtChapters([])}>Clear</Button>
                )}
              </div>
              {taxonomy && availableChapters.length > 0 && (
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <Input
                    aria-label="Search chapters"
                    placeholder="Search chapters…"
                    value={chapterSearch}
                    onChange={(e) => setChapterSearch(e.target.value)}
                    className="h-8 max-w-[220px]"
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8"
                    disabled={!loggedIn || pickingWeak}
                    onClick={async () => {
                      setPickingWeak(true)
                      try {
                        const s = await api<{ chapters: { key: string; attempted: number; accuracy: number }[] }>('/api/stats')
                        const weak = new Set(
                          (s.chapters ?? [])
                            .filter((c) => c.attempted >= 3)
                            .sort((a, b) => a.accuracy - b.accuracy)
                            .slice(0, 5)
                            .map((c) => c.key)
                        )
                        const pick = availableChapters.filter((c) => weak.has(c.key)).map((c) => c.key)
                        if (pick.length) {
                          setCtChapters(pick)
                          toast({ title: `Selected your ${pick.length} weakest chapters`, description: 'Based on your practice and mock accuracy.' })
                        } else {
                          toast({ title: 'Not enough history yet', description: 'Attempt a few questions first, then this builds a drill from your weakest chapters.' })
                        }
                      } catch (e) {
                        toast({ title: 'Could not load your weak chapters', description: (e as Error).message, variant: 'destructive' })
                      } finally {
                        setPickingWeak(false)
                      }
                    }}
                  >
                    {pickingWeak ? <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" /> : <Target className="mr-2 h-3.5 w-3.5" />}
                    Weakest chapters
                  </Button>
                </div>
              )}
              {taxonomyApi.loading && <Skeleton className="h-24 w-full" />}
              {taxonomyApi.error && <p className="text-sm text-rose-600 dark:text-rose-400">{taxonomyApi.error}</p>}
              {taxonomy && availableChapters.length === 0 && (
                <p className="text-sm text-muted-foreground">No chapters with questions for the selected subjects.</p>
              )}
              {taxonomy && availableChapters.length > 0 && (() => {
                const q = chapterSearch.trim().toLowerCase()
                const shown = q
                  ? availableChapters.filter((c) => c.name.toLowerCase().includes(q))
                  : availableChapters
                const groups = (taxonomy.length > 0
                  ? taxonomy.filter((s) => availableChapters.some((c) => c.key.startsWith(s.key + ':')))
                  : []
                ).map((s) => ({
                  subject: s,
                  chapters: shown.filter((c) => c.key.startsWith(s.key + ':')),
                }))
                // native overflow — Radix ScrollArea resolves viewport height:100%
                // against a max-height-only root (auto height), so its viewport
                // grows to content height and bled over the whole dialog
                return (
                  <div className="max-h-56 overflow-y-auto rounded-lg border border-border p-3">
                    {groups.map(({ subject, chapters }) => chapters.length > 0 && (
                      <div key={subject.key} className="mb-3 last:mb-0">
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                            {subject.name}
                          </span>
                          <span className="text-[11px] text-muted-foreground">
                            {chapters.filter((c) => ctChapters.includes(c.key)).length}/{chapters.length}
                          </span>
                        </div>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {chapters.map((c) => (
                            <label key={c.key} className="flex cursor-pointer items-start gap-2 text-sm">
                              <Checkbox
                                checked={ctChapters.includes(c.key)}
                                onCheckedChange={(v) =>
                                  setCtChapters((cs) => (v ? [...cs, c.key] : cs.filter((k) => k !== c.key)))
                                }
                                className="mt-0.5"
                              />
                              <span className="leading-tight">
                                {c.name}
                                <span className="ml-1 text-xs text-muted-foreground">({c.questionCount})</span>
                              </span>
                            </label>
                          ))}
                        </div>
                      </div>
                    ))}
                    {shown.length === 0 && (
                      <p className="text-sm text-muted-foreground">No chapters match “{chapterSearch}”.</p>
                    )}
                  </div>
                )
              })()}
            </div>

            {availableTopics.length > 0 && (
              <div>
                <div className="flex items-center justify-between">
                  <Label className="mb-2 block">
                    Topics{' '}
                    {ctTopics.length > 0 && (
                      <span className="font-semibold text-primary">({ctTopics.length} selected)</span>
                    )}
                    <span className="font-normal text-muted-foreground"> (optional — drill specific concepts)</span>
                  </Label>
                  {ctTopics.length > 0 && (
                    <Button variant="ghost" size="sm" className="h-7" onClick={() => setCtTopics([])}>Clear</Button>
                  )}
                </div>
                <div className="mb-2 flex items-center gap-2">
                  <Input
                    aria-label="Search topics"
                    placeholder="Search topics…"
                    value={topicSearch}
                    onChange={(e) => setTopicSearch(e.target.value)}
                    className="h-8 max-w-[220px]"
                  />
                  {ctChapters.length === 0 && (
                    <p className="text-xs text-muted-foreground">From all chapters — pick chapters above to narrow the list.</p>
                  )}
                </div>
                <div className="max-h-40 overflow-y-auto rounded-lg border border-border p-3">
                  <div className="flex flex-wrap gap-2">
                    {(() => {
                      const q = topicSearch.trim().toLowerCase()
                      const shown = (q ? availableTopics.filter((t) => t.name.toLowerCase().includes(q)) : availableTopics).slice(0, 120)
                      return shown.map((t) => (
                        <BuilderChip
                          key={t.name}
                          active={ctTopics.includes(t.name)}
                          onClick={() => toggleIn(ctTopics, setCtTopics, t.name)}
                        >
                          {t.name} <span className="ml-1 text-[11px] opacity-60">{t.questionCount}</span>
                        </BuilderChip>
                      ))
                    })()}
                    {availableTopics.length > 120 && !topicSearch.trim() && (
                      <p className="w-full pt-1 text-xs text-muted-foreground">
                        Showing top 120 by question count — search to see the rest.
                      </p>
                    )}
                  </div>
                </div>
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label className="mb-2 block">Difficulty <span className="font-normal text-muted-foreground">(optional)</span></Label>
                <div className="flex flex-wrap gap-2">
                  {DIFFICULTY_CHIPS.map((d) => (
                    <BuilderChip key={d.key} active={ctDifficulties.includes(d.key)} onClick={() => toggleIn(ctDifficulties, setCtDifficulties, d.key)}>
                      {d.label}
                    </BuilderChip>
                  ))}
                </div>
              </div>
              <div>
                <Label className="mb-2 block">Question type <span className="font-normal text-muted-foreground">(optional)</span></Label>
                <div className="flex flex-wrap gap-2">
                  {TYPE_CHIPS.map((t) => (
                    <BuilderChip key={t.key} active={ctTypes.includes(t.key)} onClick={() => toggleIn(ctTypes, setCtTypes, t.key)}>
                      {t.label}
                    </BuilderChip>
                  ))}
                </div>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label className="mb-2 block">Year</Label>
                <div className="flex flex-wrap gap-2">
                  <BuilderChip active={ctYear === null} onClick={() => setCtYear(null)}>Any</BuilderChip>
                  {years.map((y) => (
                    <BuilderChip key={y} active={ctYear === y} onClick={() => setCtYear(ctYear === y ? null : y)}>
                      {y}
                    </BuilderChip>
                  ))}
                  {yearsApi.loading && years.length === 0 && (
                    <span className="text-sm text-muted-foreground">Loading years…</span>
                  )}
                </div>
              </div>
              <div>
                <Label className="mb-2 block">Shift <span className="font-normal text-muted-foreground">(optional)</span></Label>
                <div className="flex flex-wrap gap-2">
                  <BuilderChip active={!ctShift} onClick={() => setCtShift('')}>Any</BuilderChip>
                  {SHIFT_CHIPS.map((s) => (
                    <BuilderChip key={s.key} active={ctShift === s.key} onClick={() => setCtShift(ctShift === s.key ? '' : s.key)}>
                      {s.label}
                    </BuilderChip>
                  ))}
                </div>
                <p className="mt-1.5 text-xs text-muted-foreground">
                  {ctShift ? `Only ${ctShift.toLowerCase()} shift papers.` : 'Questions from both shifts.'}
                </p>
              </div>
            </div>

            <div>
              <Label className="mb-2 block">Question pool</Label>
              <div className="flex flex-wrap gap-2">
                {ATTEMPT_STATE_CHIPS.map((s) => (
                  <BuilderChip key={s.key} active={ctAttemptState === s.key} onClick={() => setCtAttemptState(s.key)}>
                    {s.label}
                  </BuilderChip>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="ct-count">Total questions (1–90)</Label>
                <Input id="ct-count" type="number" min={1} max={90} value={ctCount} onChange={(e) => setCtCount(Number(e.target.value))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ct-min">Duration (5–240 min)</Label>
                <Input id="ct-min" type="number" min={5} max={240} value={ctMinutes} onChange={(e) => setCtMinutes(Number(e.target.value))} />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>Questions per subject (optional — overrides the even split)</Label>
              <div className="grid grid-cols-3 gap-2">
                {SUBJECT_CHIPS.map((s) => {
                  const active = ctSubjects.length === 0 || ctSubjects.includes(s.key)
                  return (
                    <div key={s.key} className={active ? '' : 'opacity-40'}>
                      <Input
                        aria-label={`${s.label} question count`}
                        type="number"
                        min={0}
                        max={90}
                        placeholder={s.label.slice(0, 3) + '.'}
                        disabled={!active}
                        value={ctPerSubject[s.key] ?? ''}
                        onChange={(e) => {
                          const v = e.target.value === '' ? undefined : Math.min(Math.max(Number(e.target.value), 0), 90)
                          setCtPerSubject((m) => {
                            const next = { ...m }
                            if (v == null || v === 0) delete next[s.key]
                            else next[s.key] = v
                            return next
                          })
                        }}
                      />
                    </div>
                  )
                })}
              </div>
              <p className="text-xs text-muted-foreground">Leave empty for an even split of the total across selected subjects.</p>
            </div>

            <Separator />

            {!showSaveInput ? (
              <Button variant="outline" size="sm" onClick={() => (loggedIn ? setShowSaveInput(true) : onRequireAuth())}>
                <Save className="mr-2 h-4 w-4" /> Save this configuration
              </Button>
            ) : (
              <div className="space-y-2">
                <Label htmlFor="ct-save-name">Configuration name</Label>
                <div className="flex flex-wrap gap-2">
                  <Input
                    id="ct-save-name"
                    placeholder="e.g. Weak chapters drill"
                    value={saveName}
                    onChange={(e) => setSaveName(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && saveConfig()}
                  />
                  <Button size="sm" onClick={saveConfig} disabled={savingConfig || !saveName.trim()}>
                    {savingConfig ? 'Saving…' : 'Save'}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => { setShowSaveInput(false); setSaveName('') }}>
                    Cancel
                  </Button>
                </div>
              </div>
            )}

            {loggedIn && (
              <div>
                <Label className="mb-2 block">Saved configurations</Label>
                {configsApi.loading && <Skeleton className="h-16 w-full" />}
                {configsApi.error && <p className="text-sm text-rose-600 dark:text-rose-400">{configsApi.error}</p>}
                {!configsApi.loading && !configsApi.error && configs.length === 0 && (
                  <p className="text-sm text-muted-foreground">
                    No saved configurations yet — save one to rebuild the same test any time.
                  </p>
                )}
                {configs.length > 0 && (
                  <div className="space-y-2">
                    {configs.map((c) => (
                      <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2">
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium">{c.name}</div>
                          <div className="text-xs text-muted-foreground">
                            {c.config.totalQuestions ?? '—'} questions · {c.config.durationMinutes ?? '—'} min · updated {new Date(c.updatedAt).toLocaleDateString()}
                          </div>
                        </div>
                        <div className="flex shrink-0 gap-1.5">
                          <Button variant="outline" size="sm" className="h-8" onClick={() => loadConfig(c)}>
                            <Upload className="mr-1.5 h-3.5 w-3.5" /> Load
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-8 text-rose-600 hover:text-rose-700 dark:text-rose-400 dark:hover:text-rose-300"
                            onClick={() => deleteConfig(c)}
                            disabled={deletingId === c.id}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button
              onClick={createCustom}
              disabled={creating || ctCount < 1 || ctCount > 90 || ctMinutes < 5 || ctMinutes > 240}
            >
              {creating ? 'Generating…' : 'Generate & start'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
