// JEE NEXUS — Revision Planner core logic (Task C).
//
// Pure, dependency-free helpers behind the Planner hub (#/planner):
//   1. weak-chapter scoring from attempts + mistake-notebook counts
//   2. SM-2-lite spaced repetition for chapters and formula flashcards
//   3. PYQ chapter weightage (share of the canonical question bank)
//   4. JEE countdown → deterministic daily study plan
//
// No DB schema: signed-in data comes from the existing /api/stats,
// /api/mistakes, /api/taxonomy and /api/formulas payloads; SRS state,
// countdown settings, plan check-offs and guest chapter attempts live in
// localStorage on this device (same pattern as Bookmarks folders).

export type SrsRating = 'again' | 'hard' | 'good' | 'easy'

export interface SrsState {
  intervalDays: number
  ease: number
  /** ISO date key (YYYY-MM-DD) the item is next due */
  dueAt: string
  reps: number
  lapses: number
  lastRating: SrsRating
  updatedAt: string
}

export interface ChapterSignal {
  key: string
  name: string
  subject: string
  subjectName: string
  unit: string | null
  /** canonical PYQ count for the chapter (taxonomy payload) */
  pyqCount: number
  attempted: number
  correct: number
  /** mistake-notebook entries in this chapter (signed-in only) */
  mistakes: number
}

export interface WeakChapter extends ChapterSignal {
  accuracy: number | null
  /** 0–100, higher = revise sooner */
  weakScore: number
  /** share of its subject's PYQs, 0–1 */
  subjectShare: number
  srs: SrsState | null
  due: boolean
}

// ---------- date keys (local calendar days, noon-pinned parsing) ----------

export function dateKey(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function parseDateKey(key: string): Date {
  return new Date(`${key}T12:00:00`)
}

export function addDaysKey(key: string, days: number): string {
  const d = parseDateKey(key)
  d.setDate(d.getDate() + days)
  return dateKey(d)
}

/** whole days from `fromKey` to `toKey` (negative when toKey is past) */
export function daysBetween(fromKey: string, toKey: string): number {
  return Math.round((parseDateKey(toKey).getTime() - parseDateKey(fromKey).getTime()) / 86_400_000)
}

export function formatDateKey(key: string): string {
  return parseDateKey(key).toLocaleDateString('en-IN', {
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
  })
}

// ---------- spaced repetition (SM-2 lite) ----------

const clampEase = (e: number) => Math.min(2.8, Math.max(1.3, Math.round(e * 100) / 100))

/**
 * Next SRS state after a self-rating. New items (prev = null) start on a
 * short ladder; "again" always resets to tomorrow and counts a lapse.
 */
export function nextSrs(prev: SrsState | null, rating: SrsRating, todayKey: string): SrsState {
  const ease = prev?.ease ?? 2.5
  const interval = prev?.intervalDays ?? 0
  let nextInterval: number
  let nextEase = ease
  let lapses = prev?.lapses ?? 0
  switch (rating) {
    case 'again':
      nextInterval = 1
      nextEase = clampEase(ease - 0.2)
      lapses += 1
      break
    case 'hard':
      nextInterval = interval === 0 ? 2 : Math.max(2, Math.round(interval * 1.2))
      nextEase = clampEase(ease - 0.15)
      break
    case 'good':
      nextInterval = interval === 0 ? 3 : Math.max(3, Math.round(interval * ease))
      break
    case 'easy':
      nextInterval = interval === 0 ? 7 : Math.max(7, Math.round(interval * ease * 1.3))
      nextEase = clampEase(ease + 0.15)
      break
  }
  return {
    intervalDays: nextInterval,
    ease: nextEase,
    dueAt: addDaysKey(todayKey, nextInterval),
    reps: (prev?.reps ?? 0) + 1,
    lapses,
    lastRating: rating,
    updatedAt: new Date().toISOString(),
  }
}

export const isDue = (srs: SrsState | null, todayKey: string): boolean =>
  !!srs && srs.dueAt <= todayKey

/** human label for a due date relative to today */
export function dueLabel(srs: SrsState | null, todayKey: string): string {
  if (!srs) return 'Not scheduled'
  const diff = daysBetween(todayKey, srs.dueAt)
  if (diff < 0) return `Overdue by ${-diff}d`
  if (diff === 0) return 'Due today'
  if (diff === 1) return 'Due tomorrow'
  return `Due in ${diff}d`
}

// ---------- weak-chapter scoring ----------

/**
 * Rank chapters that need revision. Only chapters with evidence (attempts
 * or notebook mistakes) can be "weak" — untouched chapters are surfaced
 * separately by weightage so a fresh account is not told everything is weak.
 *
 * Score = accuracy deficit (≤55) + mistake load (≤25) + PYQ weight (≤20),
 * so a high-weightage chapter you keep missing outranks a rare one.
 */
export function rankWeakChapters(
  chapters: ChapterSignal[],
  srsByChapter: Record<string, SrsState>,
  todayKey: string,
): WeakChapter[] {
  const subjectTotals = new Map<string, number>()
  const maxPyq = Math.max(1, ...chapters.map((c) => c.pyqCount))
  for (const c of chapters) subjectTotals.set(c.subject, (subjectTotals.get(c.subject) ?? 0) + c.pyqCount)

  return chapters
    .filter((c) => c.attempted > 0 || c.mistakes > 0)
    .map((c) => {
      const accuracy = c.attempted > 0 ? c.correct / c.attempted : null
      // small samples are noisy: shrink the deficit toward 50% until ~8 attempts
      const shrunk = accuracy === null ? 0.35 : (c.correct + 2) / (c.attempted + 4)
      const deficit = (1 - shrunk) * 55
      const mistakeLoad = (Math.min(c.mistakes, 10) / 10) * 25
      const weight = (c.pyqCount / maxPyq) * 20
      const srs = srsByChapter[c.key] ?? null
      return {
        ...c,
        accuracy,
        weakScore: Math.round(Math.min(100, deficit + mistakeLoad + weight)),
        subjectShare: c.pyqCount / Math.max(1, subjectTotals.get(c.subject) ?? 1),
        srs,
        due: isDue(srs, todayKey),
      }
    })
    .sort((a, b) =>
      Number(b.due) - Number(a.due) ||
      b.weakScore - a.weakScore ||
      b.pyqCount - a.pyqCount,
    )
}

/** untouched chapters worth starting, heaviest PYQ weightage first */
export function untouchedByWeight(chapters: ChapterSignal[], limit = 6): ChapterSignal[] {
  return chapters
    .filter((c) => c.attempted === 0 && c.mistakes === 0 && c.pyqCount > 0)
    .sort((a, b) => b.pyqCount - a.pyqCount)
    .slice(0, limit)
}

// ---------- PYQ weightage heatmap ----------

export interface WeightageCell extends ChapterSignal {
  subjectShare: number
  bankShare: number
  /** estimated marks per paper if PYQ share held (100 marks / subject) */
  estMarks: number
  /** 0–1 heat vs the heaviest chapter in the same subject */
  heat: number
}

export function weightageCells(chapters: ChapterSignal[]): WeightageCell[] {
  const subjectTotals = new Map<string, number>()
  const subjectMax = new Map<string, number>()
  let bankTotal = 0
  for (const c of chapters) {
    subjectTotals.set(c.subject, (subjectTotals.get(c.subject) ?? 0) + c.pyqCount)
    subjectMax.set(c.subject, Math.max(subjectMax.get(c.subject) ?? 0, c.pyqCount))
    bankTotal += c.pyqCount
  }
  return chapters.map((c) => {
    const subjectShare = c.pyqCount / Math.max(1, subjectTotals.get(c.subject) ?? 1)
    return {
      ...c,
      subjectShare,
      bankShare: c.pyqCount / Math.max(1, bankTotal),
      estMarks: Math.round(subjectShare * 1000) / 10,
      heat: c.pyqCount / Math.max(1, subjectMax.get(c.subject) ?? 1),
    }
  })
}

// ---------- JEE countdown study plan ----------

export interface CountdownSettings {
  examDate: string
  hoursPerDay: number
}

export type PlanPhase = 'foundation' | 'consolidation' | 'revision' | 'final-week' | 'exam-day' | 'past'

export function planPhase(daysLeft: number): PlanPhase {
  if (daysLeft < 0) return 'past'
  if (daysLeft === 0) return 'exam-day'
  if (daysLeft <= 7) return 'final-week'
  if (daysLeft <= 30) return 'revision'
  if (daysLeft <= 90) return 'consolidation'
  return 'foundation'
}

export const PHASE_META: Record<PlanPhase, { label: string; blurb: string }> = {
  foundation: { label: 'Foundation', blurb: 'Build concepts chapter by chapter, heaviest PYQ weightage first. One mock a week to stay honest.' },
  consolidation: { label: 'Consolidation', blurb: 'Weak chapters + mixed PYQ sets. Mocks every few days, mistakes reviewed the same evening.' },
  revision: { label: 'Revision sprint', blurb: 'Spaced repetition, formula flashcards and previous-year papers. No brand-new heavy chapters.' },
  'final-week': { label: 'Final week', blurb: 'Light revision only — flashcards, mistake notebook, one calm mock. Sleep is part of the plan.' },
  'exam-day': { label: 'Exam day', blurb: 'Trust the work. Glance at formulas, eat properly, reach the centre early.' },
  past: { label: 'Date passed', blurb: 'That date is behind you — set the next attempt date to rebuild the plan.' },
}

export interface PlanTask {
  id: string
  kind: 'chapter' | 'weak' | 'flashcards' | 'mistakes' | 'mock' | 'pyq' | 'rest'
  label: string
  detail: string
  minutes: number
  href?: string
  chapterKey?: string
}

export interface PlanDay {
  dateKey: string
  daysLeft: number
  phase: PlanPhase
  tasks: PlanTask[]
  totalMinutes: number
}

/**
 * Deterministic daily plan: the same inputs always produce the same days,
 * so check-offs (stored by date + task id) stay meaningful across reloads.
 * Chapter blocks rotate through a priority queue (weak + heavy first,
 * then untouched-by-weight), interleaved across subjects.
 */
export function buildDailyPlan(opts: {
  todayKey: string
  settings: CountdownSettings
  priorityChapters: ChapterSignal[]
  weakCount: number
  horizonDays?: number
}): PlanDay[] {
  const { todayKey, settings, priorityChapters, weakCount } = opts
  const horizon = Math.min(opts.horizonDays ?? 7, 14)
  const totalDaysLeft = daysBetween(todayKey, settings.examDate)
  const budget = Math.max(60, Math.round(settings.hoursPerDay * 60))
  const days: PlanDay[] = []
  const queue = interleaveBySubject(priorityChapters)

  for (let offset = 0; offset < horizon; offset++) {
    const dateKeyForDay = addDaysKey(todayKey, offset)
    const daysLeft = totalDaysLeft - offset
    const phase = planPhase(daysLeft)
    if (phase === 'past') break
    const tasks: PlanTask[] = []
    const push = (t: PlanTask) => tasks.push(t)

    if (phase === 'exam-day') {
      push({ id: 'exam', kind: 'rest', label: 'Exam day — go well', detail: 'Formula glance only. No new questions.', minutes: 20, href: '/planner?tab=flashcards' })
    } else if (phase === 'final-week') {
      push({ id: 'cards', kind: 'flashcards', label: 'Formula flashcards', detail: 'Due cards only, keep it light.', minutes: 25, href: '/planner?tab=flashcards' })
      push({ id: 'mistakes', kind: 'mistakes', label: 'Mistake notebook sweep', detail: 'Re-read your repeated errors, not new theory.', minutes: 40, href: '/notebook' })
      if (daysLeft === 3) push({ id: 'mock', kind: 'mock', label: 'One calm full mock', detail: 'Same time slot as the real exam, then stop.', minutes: 180, href: '/mock' })
      else push({ id: 'pyq', kind: 'pyq', label: 'One previous-year paper section', detail: 'Timed, single subject, then review.', minutes: 60, href: '/practice?mode=timed' })
    } else {
      const chapterBlocks = budget >= 360 ? 3 : budget >= 240 ? 2 : 1
      const blockMinutes = Math.max(45, Math.floor((budget * 0.55) / chapterBlocks))
      for (let b = 0; b < chapterBlocks && queue.length > 0; b++) {
        const chapter = queue[(offset * chapterBlocks + b) % queue.length]
        const isWeak = b === 0 && weakCount > 0
        push({
          id: `chapter-${chapter.key}`,
          kind: isWeak ? 'weak' : 'chapter',
          label: `${chapter.name}`,
          detail: isWeak
            ? `${chapter.subjectName} · weak chapter — concepts, then 15 PYQs`
            : `${chapter.subjectName} · theory + worked examples + PYQs`,
          minutes: blockMinutes,
          href: `/practice?chapters=${encodeURIComponent(chapter.key)}`,
          chapterKey: chapter.key,
        })
      }
      push({ id: 'cards', kind: 'flashcards', label: 'Formula flashcards', detail: 'Clear the due deck before new cards.', minutes: 20, href: '/planner?tab=flashcards' })
      push({
        id: 'mistakes', kind: 'mistakes',
        label: weakCount > 0 ? 'Weak-chapter revision queue' : 'Mistake notebook review',
        detail: 'Rate each chapter honestly — the schedule adapts.',
        minutes: 30, href: '/planner?tab=weak',
      })
      const mockEvery = phase === 'foundation' ? 7 : phase === 'consolidation' ? 4 : 3
      // anchor mocks to days-left so the cadence survives reloads
      if (daysLeft % mockEvery === 0) {
        push({ id: 'mock', kind: 'mock', label: 'Full-length mock (CBT)', detail: '3 hours, NTA pattern. Analyse every mistake after.', minutes: 180, href: '/mock' })
      } else {
        push({ id: 'pyq', kind: 'pyq', label: 'Timed PYQ set', detail: '25 questions, mixed chapters, exam pace.', minutes: Math.max(40, budget - blockMinutes * chapterBlocks - 50), href: '/practice?mode=timed' })
      }
    }

    days.push({
      dateKey: dateKeyForDay,
      daysLeft,
      phase,
      tasks,
      totalMinutes: tasks.reduce((a, t) => a + t.minutes, 0),
    })
  }
  return days
}

function interleaveBySubject(chapters: ChapterSignal[]): ChapterSignal[] {
  const bySubject = new Map<string, ChapterSignal[]>()
  for (const c of chapters) {
    const list = bySubject.get(c.subject) ?? []
    list.push(c)
    bySubject.set(c.subject, list)
  }
  const lists = [...bySubject.values()]
  const out: ChapterSignal[] = []
  for (let i = 0; out.length < chapters.length; i++) {
    for (const list of lists) if (list[i]) out.push(list[i])
  }
  return out
}

// ---------- localStorage (guest fallback + planner state) ----------

export const PLANNER_KEYS = {
  chapterSrs: 'jee-nexus:planner-chapter-srs:v1',
  cardSrs: 'jee-nexus:planner-card-srs:v1',
  countdown: 'jee-nexus:planner-countdown:v1',
  planDone: 'jee-nexus:planner-plan-done:v1',
  /** per-chapter guest attempts recorded by QuestionCard on submit */
  localAttempts: 'jee-nexus:planner-local-attempts:v1',
} as const

export interface LocalChapterAttempts {
  attempted: number
  correct: number
  lastAt: string
}

export function loadLocal<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

export function saveLocal(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
  } catch { /* private mode — planner still works for the session */ }
}

/** Called by QuestionCard after every graded submit (guests included). */
export function recordLocalChapterAttempt(chapterKey: string, isCorrect: boolean): void {
  if (!chapterKey) return
  const map = loadLocal<Record<string, LocalChapterAttempts>>(PLANNER_KEYS.localAttempts, {})
  const prev = map[chapterKey] ?? { attempted: 0, correct: 0, lastAt: '' }
  map[chapterKey] = {
    attempted: prev.attempted + 1,
    correct: prev.correct + (isCorrect ? 1 : 0),
    lastAt: new Date().toISOString(),
  }
  saveLocal(PLANNER_KEYS.localAttempts, map)
}
