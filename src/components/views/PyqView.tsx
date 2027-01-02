'use client'

// JEE NEXUS — year-wise PYQ library
import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { Library, Calendar, ChevronRight, ChevronLeft, ArrowLeft, Search, X, FileStack } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { QuestionCard } from '@/components/QuestionCard'
import { DifficultyTag } from '@/components/DifficultyTag'
import { MathText, previewText } from '@/components/MathText'
import { useApi, navigate, SUBJECT_COLORS } from '@/lib/client'
import type { PublicQuestion } from '@/lib/types'
import { toast } from '@/hooks/use-toast'
import { cn } from '@/lib/utils'
import { formatSourceLabel } from '@/lib/questionExperience'



const ALL_YEARS = [2026, 2025, 2024, 2023, 2022, 2021, 2020, 2019]

interface YearData { year: number; total: number; subjects: Record<string, number> }
interface YearBreakdown {
  year: number
  subjects: { key: string; name: string; chapters: { key: string; name: string; unit: string | null; questionCount: number; attempted: number; accuracy: number | null }[] }[]
}
type AttemptStatus = 'correct' | 'incorrect' | 'unattempted'
type ListedQuestion = PublicQuestion & { attemptStatus?: AttemptStatus | null }
interface QuestionList {
  total: number; page: number; pageCount: number; questions: ListedQuestion[]
  statusCounts?: { correct: number; incorrect: number; unattempted: number }
}

const STATUS_META: Record<AttemptStatus, { label: string; className: string }> = {
  correct: { label: '✓ correct', className: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' },
  incorrect: { label: '✗ incorrect', className: 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300' },
  unattempted: { label: 'unattempted', className: 'text-muted-foreground' },
}

export function PyqView({ yearParam, subjectParam, chapterParam, qidParam, searchParam, loggedIn, onRequireAuth }: {
  yearParam?: string; subjectParam?: string; chapterParam?: string
  qidParam?: string; searchParam?: string
  loggedIn: boolean; onRequireAuth: () => void
}) {
  // NaN guard: #/pyq/abc used to yield year=NaN (truthy path, broken
  // /api/pyq?year=NaN fetch, "JEE Main NaN" heading). Invalid -> grid.
  const parsedYear = yearParam ? Number(yearParam) : null
  const year =
    parsedYear !== null && Number.isInteger(parsedYear) && parsedYear >= 2000 && parsedYear <= 2100
      ? parsedYear
      : null
  // full-text search across the whole bank (independent of the year browse flow)
  const [searchInput, setSearchInput] = useState(searchParam ?? '')
  const [searchQuery, setSearchQuery] = useState(searchParam ?? '')
  const [searchPage, setSearchPage] = useState(1)

  const yearsData = useApi<{ years: YearData[] }>(year == null && !searchQuery ? '/api/pyq' : null)
  const searchResults = useApi<QuestionList & { search?: string }>(
    searchQuery && year == null ? `/api/pyq?q=${encodeURIComponent(searchQuery)}&page=${searchPage}` : null,
    [searchQuery, searchPage]
  )
  // fetched for the year view AND the subject list (chapter filter dropdown)
  const breakdown = useApi<YearBreakdown>(year != null ? `/api/pyq?year=${year}` : null)
  // list filters (server-side: the API supports shift / type / chapter)
  const [shiftFilter, setShiftFilter] = useState('all')
  const [typeFilter, setTypeFilter] = useState('all')
  const [difficultyFilter, setDifficultyFilter] = useState('all')
  // correct / incorrect / unattempted by latest graded result (signed-in only;
  // the API 401s guests, so the select is disabled with a hint for them)
  const [statusFilter, setStatusFilter] = useState('all')
  // 2026-12-15 bug-hunt fix: a deep-link ?chapter= param used to be baked into
  // listKey alongside the dropdown value — the server reads only the FIRST
  // ?chapter=, so with a deep link active the chapter dropdown was dead.
  // Initialize the dropdown FROM the param and let the dropdown be the single
  // source of truth.
  const [chapterFilter, setChapterFilter] = useState(chapterParam ?? 'all')
  const [page, setPage] = useState(1)
  const listKey = year != null && subjectParam
    ? `/api/pyq?year=${year}&subject=${subjectParam}` +
      `${shiftFilter !== 'all' ? `&shift=${shiftFilter}` : ''}` +
      `${typeFilter !== 'all' ? `&type=${typeFilter}` : ''}` +
      `${difficultyFilter !== 'all' ? `&difficulty=${difficultyFilter}` : ''}` +
      `${statusFilter !== 'all' && loggedIn ? `&status=${statusFilter}` : ''}` +
      `${chapterFilter !== 'all' ? `&chapter=${encodeURIComponent(chapterFilter)}` : ''}`
    : null
  const list = useApi<QuestionList>(listKey ? `${listKey}&page=${page}` : null, [page])

  // Question state lives in the hash (?qid=PUBLICID) so browser Back,
  // refresh and the sign-in detour all restore the exact question.
  const basePath = year != null
    ? `/pyq/${year}${subjectParam ? `/${subjectParam}` : ''}`
    : '/pyq'
  const openQuestion = (q: PublicQuestion, siblings?: PublicQuestion[]) => {
    if (siblings?.length) {
      try { sessionStorage.setItem('nx.pyqList', JSON.stringify(siblings.map((x) => x.publicId))) } catch { /* noop */ }
    }
    const qs = new URLSearchParams()
    if (searchQuery && year == null) qs.set('search', searchQuery)
    if (chapterFilter !== 'all' && subjectParam) qs.set('chapter', chapterFilter)
    qs.set('qid', q.publicId)
    navigate(`${basePath}?${qs.toString()}`)
  }
  const [qidQuestion, setQidQuestion] = useState<PublicQuestion | null>(null)
  const [qidError, setQidError] = useState<string | null>(null)
  useEffect(() => {
    if (!qidParam) return
    let alive = true
    fetch(`/api/questions/detail?publicId=${encodeURIComponent(qidParam)}`)
      .then(async (r) => {
        const d = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(d.error ?? 'Question not found')
        return d as { question: PublicQuestion }
      })
      .then((d) => { if (alive) setQidQuestion(d.question) })
      .catch((e) => { if (alive) setQidError((e as Error).message) })
    return () => { alive = false }
  }, [qidParam])

  // ---------- single question browse ----------
  if (qidParam) {
    let siblings: string[] = []
    try { siblings = JSON.parse(sessionStorage.getItem('nx.pyqList') ?? '[]') as string[] } catch { siblings = [] }
    const pos = siblings.indexOf(qidParam)
    const goSibling = (delta: number) => {
      const target = siblings[pos + delta]
      if (!target) return
      const qs = new URLSearchParams()
      if (searchQuery && year == null) qs.set('search', searchQuery)
      if (chapterFilter !== 'all' && subjectParam) qs.set('chapter', chapterFilter)
      qs.set('qid', target)
      navigate(`${basePath}?${qs.toString()}`)
    }
    const backQs = new URLSearchParams()
    if (searchQuery && year == null) backQs.set('search', searchQuery)
    if (chapterFilter !== 'all' && subjectParam) backQs.set('chapter', chapterFilter)
    return (
      <div className="mx-auto max-w-3xl">
        <Button variant="ghost" size="sm" onClick={() => navigate(backQs.toString() ? `${basePath}?${backQs.toString()}` : basePath)} className="mb-5 rounded-full border border-border bg-card px-4 text-card-foreground hover:bg-primary/[0.08] hover:text-primary">
          <ArrowLeft className="mr-2 h-4 w-4" /> Back to list
        </Button>
        {qidError && (
          <p className="rounded-[1.5rem] border border-dashed border-border bg-card p-8 text-center text-sm text-muted-foreground">
            {qidError} — it may have been removed from the bank.
          </p>
        )}
        {(!qidQuestion || qidQuestion.publicId !== qidParam) && !qidError && (
          <div className="space-y-3" role="status" aria-label="Loading question">
            <p className="text-sm font-medium text-muted-foreground">Loading question…</p>
            <Skeleton className="h-40" /><Skeleton className="h-28" />
          </div>
        )}
        {qidQuestion && qidQuestion.publicId === qidParam && (
          <QuestionCard
            key={qidQuestion.id}
            question={qidQuestion}
            allowReveal
            loggedIn={loggedIn}
            onRequireAuth={onRequireAuth}
            index={pos >= 0 ? pos : undefined}
            total={pos >= 0 ? siblings.length : undefined}
            onPrev={() => goSibling(-1)}
            onNext={() => goSibling(1)}
            hasPrev={pos > 0}
            hasNext={pos >= 0 && pos < siblings.length - 1}
          />
        )}
      </div>
    )
  }

  // ---------- year overview ----------
  if (year == null) {
    return (
      <div className="mx-auto max-w-4xl">
        <div className="relative overflow-hidden rounded-[2rem] border border-border/70 bg-gradient-to-br from-primary/[0.12] via-card to-subj-physics/[0.08] p-6 shadow-[var(--shadow-pop)] backdrop-blur-xl sm:p-8">
          <div aria-hidden className="pointer-events-none absolute -right-16 -top-20 size-56 rounded-full bg-subj-physics/15 blur-3xl" />
          <div aria-hidden className="pointer-events-none absolute -bottom-24 left-1/3 size-48 rounded-full bg-amber-400/10 blur-3xl" />
          <div className="relative">
            <span className="inline-flex items-center gap-2 rounded-full border border-primary/25 bg-background/50 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-primary backdrop-blur">
              <Library className="size-3.5" /> Previous year questions
            </span>
            <h1 className="mt-4 font-display text-4xl font-bold tracking-tight sm:text-5xl">
              PYQ <span className="text-gradient-nexus">Library</span>
            </h1>
            <p className="mt-3 max-w-xl text-sm leading-relaxed text-muted-foreground sm:text-[15px]">
              Browse previous year questions: year → subject → chapter → shift. Every question carries its original exam metadata.
            </p>
          </div>
          <form
            className="relative mt-6 flex items-center gap-1.5 rounded-full border border-border/80 bg-background/70 p-1.5 shadow-[var(--shadow-card)] backdrop-blur-xl transition focus-within:border-primary/50 focus-within:ring-4 focus-within:ring-primary/15"
            onSubmit={(e) => {
              e.preventDefault()
              const t = searchInput.trim()
              if (t.length < 3) {
                toast({ title: 'Search needs at least 3 characters', description: 'Try a keyword like "projectile" or "adiabatic".' })
                return
              }
              setSearchPage(1)
              setSearchQuery(t)
              navigate(`/pyq?search=${encodeURIComponent(t)}`)
            }}
          >
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-primary" />
              <Input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search questions — e.g. projectile, adiabatic, determinant…"
                className="h-11 border-0 bg-transparent pl-11 text-[15px] shadow-none focus-visible:ring-0"
                aria-label="Search question text"
              />
            </div>
            <Button type="submit" className="h-11 shrink-0 rounded-full px-6 bg-[image:var(--nx-grad)] text-white shadow-[0_12px_30px_-12px] shadow-primary/60 hover:brightness-110">Search</Button>
          </form>
        </div>

        {searchQuery && (
          <div className="mt-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-muted-foreground">
                Results for <span className="font-medium text-foreground">“{searchQuery}”</span>
                {searchResults.data && ` · ${searchResults.data.total} found`}
              </p>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => { setSearchQuery(''); setSearchInput(''); navigate('/pyq') }}
              >
                <X className="mr-1.5 h-3.5 w-3.5" /> Clear
              </Button>
            </div>
            {searchResults.loading && <div className="mt-4 space-y-3.5"><Skeleton className="h-28" /><Skeleton className="h-28" /><Skeleton className="h-28" /></div>}
            {searchResults.error && (
              <p className="mt-4 text-sm text-rose-700 dark:text-rose-300">
                {searchResults.error}{' '}
                {/* re-running the SAME search changes no state and never
                    refetched — a transient 503 left the error up with no
                    retry except editing the term */}
                <button
                  type="button"
                  className="underline underline-offset-2"
                  onClick={() => searchResults.reload()}
                >
                  Retry
                </button>
              </p>
            )}
            {searchResults.data && searchResults.data.questions.length === 0 && (
              <div className="mt-6 rounded-[2rem] border border-dashed border-border bg-card text-card-foreground p-12 text-center text-sm leading-relaxed text-muted-foreground backdrop-blur-xl">
                No question mentions “{searchQuery}” yet. Try a shorter or more common keyword.
              </div>
            )}
            {searchResults.data && searchResults.data.questions.length > 0 && (
              <>
                <p className="mt-2 text-xs text-muted-foreground">page {searchResults.data.page}/{searchResults.data.pageCount}</p>
                <div className="mt-4 space-y-3.5">
                  {searchResults.data.questions.map((q) => (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => openQuestion(q, searchResults.data?.questions)}
                      className="surface surface-hover group relative w-full overflow-hidden rounded-[1.75rem] p-5 text-left backdrop-blur-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 sm:p-6"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                        <span className="flex items-center gap-2">
                          <span className="rounded-full px-2.5 py-1 font-semibold ring-1 ring-inset ring-current/20" style={{ color: SUBJECT_COLORS[q.subject.key], background: `color-mix(in oklab, ${SUBJECT_COLORS[q.subject.key]} 12%, transparent)` }}>
                            {q.sourceYear ?? ''} · {q.subject.name}
                          </span>
                          {q.chapter.name}
                        </span>
                        <span>{formatSourceLabel(q)}</span>
                      </div>
                      <div className="mt-3 line-clamp-3 pb-0.5 text-[15px] leading-[1.75] opacity-95 [&_.katex]:text-[0.95em]">
                        {/* math renders properly — raw-stripped formulas ("frac{V}{I}") read as broken text */}
                        <MathText text={previewText(q.text)} />
                      </div>
                    </button>
                  ))}
                </div>
                {searchResults.data.pageCount > 1 && (
                  <div className="mt-7 flex items-center justify-center gap-3 [&>button]:h-11 [&>button]:rounded-full [&>button]:px-5">
                    <Button variant="outline" size="sm" disabled={searchPage <= 1} onClick={() => setSearchPage(searchPage - 1)}>
                      <ChevronLeft className="h-4 w-4" /> Prev
                    </Button>
                    <span className="rounded-full border border-border/70 bg-card text-card-foreground px-3.5 py-1.5 font-mono text-sm tabular-nums backdrop-blur">{searchPage} / {searchResults.data.pageCount}</span>
                    <Button variant="outline" size="sm" disabled={searchPage >= searchResults.data.pageCount} onClick={() => setSearchPage(searchPage + 1)}>
                      Next <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {!searchQuery && (
          <>
        {yearsData.loading && <div className="mt-6 grid gap-4 sm:grid-cols-2 [&>*]:rounded-[1.75rem]"><Skeleton className="h-28" /><Skeleton className="h-28" /><Skeleton className="h-28" /><Skeleton className="h-28" /></div>}
        {yearsData.error && (
          <p className="text-sm text-rose-700 dark:text-rose-300">
            {yearsData.error}{' '}
            <button type="button" className="underline underline-offset-2" onClick={() => yearsData.reload()}>
              Retry
            </button>
          </p>
        )}
        {yearsData.data && (
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {ALL_YEARS.map((y) => {
              const d = yearsData.data?.years.find((x) => x.year === y)
              const total = d?.total ?? 0
              return (
                <motion.div key={y} whileHover={total > 0 ? { y: -3 } : undefined}>
                  <button
                    type="button"
                    disabled={total === 0}
                    onClick={() => navigate(`/pyq/${y}`)}
                    className={cn(
                      'group relative w-full overflow-hidden rounded-[1.75rem] p-6 text-left backdrop-blur-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60',
                      total > 0 ? 'surface surface-hover' : 'border border-dashed border-border/60 bg-card text-card-foreground opacity-70'
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <span aria-hidden className="flex size-10 items-center justify-center rounded-2xl bg-gradient-to-br from-primary/25 to-subj-physics/15 text-primary ring-1 ring-inset ring-primary/30"><Calendar className="h-5 w-5" /></span>
                      {/* no chevron on disabled cards — they imply interactivity */}
                      {total > 0 && <span aria-hidden className="flex size-8 items-center justify-center rounded-full border border-border/70 bg-background/60 text-muted-foreground transition group-hover:border-primary/40 group-hover:text-primary"><ChevronRight className="h-4 w-4" /></span>}
                    </div>
                    <div className="mt-5 font-display text-4xl font-bold tracking-tight tabular-nums">{y}</div>
                    <div className="mt-1 text-xs font-medium text-muted-foreground">
                      {total > 0 ? `${total.toLocaleString('en-IN')} questions` : 'coming soon'}
                    </div>
                    {d && (
                      <div className="mt-4 flex flex-wrap gap-1.5">
                        {Object.entries(d.subjects).map(([k, v]) => (
                          <span key={k} className="rounded-full px-2.5 py-1 text-[11px] font-semibold tabular-nums ring-1 ring-inset ring-current/20"
                            style={{ color: SUBJECT_COLORS[k], background: `color-mix(in oklab, ${SUBJECT_COLORS[k]} 12%, transparent)` }}>
                            {/* letter label: color-only chips fail WCAG 1.4.1 */}
                            {k === 'physics' ? 'P' : k === 'chemistry' ? 'C' : k === 'mathematics' ? 'M' : k[0].toUpperCase()} {v.toLocaleString('en-IN')}
                          </span>
                        ))}
                      </div>
                    )}
                  </button>
                </motion.div>
              )
            })}
            {/* 8 year cards in a 3-col grid leave a hole — complete the row with
                a non-interactive provenance tile instead of empty space */}
            <div className="relative flex flex-col justify-between overflow-hidden rounded-[1.75rem] border border-dashed border-amber-500/35 bg-gradient-to-br from-amber-500/[0.09] via-card/60 to-primary/[0.07] p-6 backdrop-blur-xl">
              <span aria-hidden className="flex size-10 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-600 ring-1 ring-inset ring-amber-500/35 dark:text-amber-300"><FileStack className="h-5 w-5" /></span>
              <div className="mt-3">
                <div className="font-display text-lg font-semibold tracking-tight">Every paper. Every shift.</div>
                <div className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  Original NTA questions with exam figures — morning and evening shifts for all listed years.
                </div>
              </div>
            </div>
          </div>
        )}
          </>
        )}
      </div>
    )
  }

  // ---------- year -> subject/chapter breakdown ----------
  if (!subjectParam) {
    return (
      <div className="mx-auto max-w-4xl">
        <Button variant="ghost" size="sm" onClick={() => navigate('/pyq')} className="mb-5 rounded-full border border-border/70 bg-card text-card-foreground px-4 backdrop-blur hover:bg-primary/[0.08] hover:text-primary">
          <ArrowLeft className="mr-2 h-4 w-4" /> All years
        </Button>
        <h1 className="font-display text-4xl font-bold tracking-tight sm:text-5xl">JEE Main <span className="text-gradient-nexus">{year}</span></h1>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground sm:text-[15px]">Pick a subject to see its chapter-wise breakdown and analysis.</p>
        {breakdown.loading && <div className="mt-6 space-y-3"><Skeleton className="h-24" /><Skeleton className="h-24" /></div>}
        {breakdown.error && !breakdown.loading && (
          <p className="mt-6 text-sm text-rose-700 dark:text-rose-300">
            {breakdown.error}{' '}
            <button type="button" className="underline underline-offset-2" onClick={() => breakdown.reload()}>
              Retry
            </button>
          </p>
        )}
        {breakdown.data && (
          <div className="mt-6 space-y-5">
            {breakdown.data.subjects.map((s) => {
              const totalQ = s.chapters.reduce((a, c) => a + c.questionCount, 0)
              const attempted = s.chapters.reduce((a, c) => a + c.attempted, 0)
              return (
                <Card key={s.key} className="overflow-hidden rounded-[2rem] border-border/70 bg-card text-card-foreground shadow-[var(--shadow-pop)]">
                  <CardContent className="p-5 sm:p-7">
                    <button type="button" className="group flex w-full items-center justify-between gap-3 rounded-2xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
                      onClick={() => navigate(`/pyq/${year}/${s.key}`)}>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-display text-2xl font-bold tracking-tight" style={{ color: SUBJECT_COLORS[s.key] }}>{s.name}</span>
                          <Badge variant="secondary">{totalQ} questions</Badge>
                          {attempted > 0 && <Badge variant="outline" className="border-primary/30 text-primary">{attempted} attempted</Badge>}
                        </div>
                        <p className="mt-1 text-sm text-muted-foreground">{s.chapters.length} chapters</p>
                      </div>
                      <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full border border-border/70 bg-background/60 text-muted-foreground transition group-hover:border-primary/40 group-hover:text-primary"><ChevronRight className="h-5 w-5" /></span>
                    </button>
                    <div className="mt-5 grid gap-2 sm:grid-cols-2">
                      {s.chapters.map((c) => (
                        <button
                          key={c.key}
                          type="button"
                          onClick={() => navigate(`/pyq/${year}/${s.key}?chapter=${encodeURIComponent(c.key)}`)}
                          className="flex min-h-12 items-center justify-between gap-2 rounded-2xl border border-border/60 bg-background/45 px-4 py-2.5 text-left text-sm backdrop-blur transition motion-safe:hover:-translate-y-px hover:border-primary/45 hover:bg-primary/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
                        >
                          <span className="truncate">{c.name}</span>
                          <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                            {c.accuracy != null && (
                              <span className={cn('font-semibold', c.accuracy >= 70 ? 'text-emerald-700 dark:text-emerald-300' : c.accuracy >= 40 ? 'text-amber-700 dark:text-amber-300' : 'text-rose-700 dark:text-rose-300')}>
                                {c.accuracy}%
                              </span>
                            )}
                            <span className="rounded-full bg-muted px-2 py-0.5 font-medium tabular-nums">{c.questionCount} Q</span>
                          </span>
                        </button>
                      ))}
                    </div>
                  </CardContent>
                </Card>
              )
            })}
          </div>
        )}
      </div>
    )
  }

  // ---------- question list ----------
  return (
    <div className="mx-auto max-w-3xl">
      <Button variant="ghost" size="sm" onClick={() => navigate(`/pyq/${year}`)} className="mb-5 rounded-full border border-border/70 bg-card text-card-foreground px-4 backdrop-blur hover:bg-primary/[0.08] hover:text-primary">
        <ArrowLeft className="mr-2 h-4 w-4" /> {year} breakdown
      </Button>
      <h1 className="font-display text-4xl font-bold tracking-tight capitalize sm:text-[2.6rem]">
        JEE Main {year} · <span style={{ color: SUBJECT_COLORS[subjectParam] }}>{subjectParam}</span>
      </h1>
      {chapterFilter !== 'all' && <p className="mt-1 text-sm text-muted-foreground">Chapter filter: {chapterFilter.split(':')[1]?.replace(/-/g, ' ')}</p>}

      <div className="mt-6 flex flex-wrap items-center gap-2 rounded-[1.75rem] border border-border/70 bg-card text-card-foreground p-3 shadow-[var(--shadow-card)] backdrop-blur-xl [&_[data-slot=select-trigger]]:h-11 [&_[data-slot=select-trigger]]:rounded-full [&_[data-slot=select-trigger]]:border-border/80 [&_[data-slot=select-trigger]]:bg-background/60 [&_[data-slot=select-trigger]]:px-4">
        <Select value={shiftFilter} onValueChange={(v) => { setShiftFilter(v); setPage(1) }}>
          <SelectTrigger className="h-9 w-[150px] text-xs"><SelectValue placeholder="Shift" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All shifts</SelectItem>
            <SelectItem value="Morning">Morning shift</SelectItem>
            <SelectItem value="Evening">Evening shift</SelectItem>
          </SelectContent>
        </Select>
        <Select value={typeFilter} onValueChange={(v) => { setTypeFilter(v); setPage(1) }}>
          <SelectTrigger className="h-9 w-[160px] text-xs"><SelectValue placeholder="Type" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All types</SelectItem>
            <SelectItem value="mcq_single">Single correct</SelectItem>
            <SelectItem value="mcq_multi">Multiple correct</SelectItem>
            <SelectItem value="numerical">Numerical</SelectItem>
          </SelectContent>
        </Select>
        <Select value={difficultyFilter} onValueChange={(v) => { setDifficultyFilter(v); setPage(1) }}>
          <SelectTrigger className="h-9 w-[150px] text-xs" aria-label="Difficulty filter"><SelectValue placeholder="Difficulty" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All difficulties</SelectItem>
            <SelectItem value="easy">Easy</SelectItem>
            <SelectItem value="medium">Medium</SelectItem>
            <SelectItem value="hard">Tough</SelectItem>
          </SelectContent>
        </Select>
        <Select value={statusFilter} onValueChange={(v) => { setStatusFilter(v); setPage(1) }} disabled={!loggedIn}>
          <SelectTrigger
            className="h-9 w-[190px] text-xs"
            aria-label="Attempt status filter"
            title={loggedIn ? 'Filter by your latest result' : 'Sign in to filter by correct / incorrect / unattempted'}
          >
            <SelectValue placeholder="Attempt status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All questions</SelectItem>
            <SelectItem value="correct">
              ✓ Correct{list.data?.statusCounts ? ` (${list.data.statusCounts.correct})` : ''}
            </SelectItem>
            <SelectItem value="incorrect">
              ✗ Incorrect{list.data?.statusCounts ? ` (${list.data.statusCounts.incorrect})` : ''}
            </SelectItem>
            <SelectItem value="unattempted">
              Unattempted{list.data?.statusCounts ? ` (${list.data.statusCounts.unattempted})` : ''}
            </SelectItem>
          </SelectContent>
        </Select>
        <Select value={chapterFilter} onValueChange={(v) => { setChapterFilter(v); setPage(1) }}>
          <SelectTrigger className="h-9 w-[220px] text-xs"><SelectValue placeholder="Chapter" /></SelectTrigger>
          <SelectContent className="max-h-72">
            <SelectItem value="all">All chapters</SelectItem>
            {(breakdown.data?.subjects.find((s) => s.key === subjectParam)?.chapters ?? [])
              .sort((a, b) => b.questionCount - a.questionCount)
              .map((c) => (
                <SelectItem key={c.key} value={c.key}>{c.name} ({c.questionCount})</SelectItem>
              ))}
          </SelectContent>
        </Select>
        {(shiftFilter !== 'all' || typeFilter !== 'all' || chapterFilter !== 'all' || difficultyFilter !== 'all' || statusFilter !== 'all') && (
          <Button
            variant="ghost"
            size="sm"
            className="h-11 rounded-full px-4 text-xs text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-300"
            onClick={() => { setShiftFilter('all'); setTypeFilter('all'); setChapterFilter('all'); setDifficultyFilter('all'); setStatusFilter('all'); setPage(1) }}
          >
            <X className="mr-1 h-3.5 w-3.5" /> Clear
          </Button>
        )}
      </div>
      {!loggedIn && (
        <p className="mt-2 text-xs text-muted-foreground">
          Sign in to filter this list by correct / incorrect / unattempted and see your result on each question.
        </p>
      )}
      {loggedIn && statusFilter !== 'all' && (
        <p className="mt-2 text-xs text-muted-foreground">
          Showing questions whose latest graded result (practice or mock) is {statusFilter}.
        </p>
      )}

      {list.loading && <div className="mt-6 space-y-3"><Skeleton className="h-28" /><Skeleton className="h-28" /></div>}
      {list.error && (
        <p className="mt-6 text-sm text-rose-700 dark:text-rose-300">
          {list.error}{' '}
          <button type="button" className="underline underline-offset-2" onClick={() => list.reload()}>
            Retry
          </button>
        </p>
      )}
      {list.data && list.data.questions.length === 0 && (
        <div className="mt-8 rounded-[2rem] border border-dashed border-border bg-card text-card-foreground p-12 text-center text-sm leading-relaxed text-muted-foreground backdrop-blur-xl">
          {statusFilter === 'incorrect'
            ? 'No incorrect questions here — nice. Try the unattempted filter for fresh ones.'
            : statusFilter === 'correct'
              ? 'Nothing marked correct under these filters yet — attempt a few first.'
              : 'No questions match this filter yet. This library grows as verified questions are imported.'}
        </div>
      )}
      {list.data && list.data.questions.length > 0 && (
        <>
          <p className="mt-2 text-xs text-muted-foreground">{list.data.total} questions · page {list.data.page}/{list.data.pageCount}</p>
          <div className="mt-4 space-y-3.5">
            {list.data.questions.map((q) => (
              <button
                key={q.id}
                type="button"
                onClick={() => openQuestion(q, list.data?.questions)}
                className="surface surface-hover group relative w-full overflow-hidden rounded-[1.75rem] p-5 text-left backdrop-blur-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 sm:p-6"
              >
                <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>{q.publicId} · {q.chapter.name}</span>
                  <span>{formatSourceLabel(q)}</span>
                </div>
                <div className="mt-3 line-clamp-3 pb-0.5 text-[15px] leading-[1.75] opacity-95 [&_.katex]:text-[0.95em]">
                  <MathText text={previewText(q.text)} />
                </div>
                <div className="mt-3.5 flex flex-wrap items-center gap-1.5 [&>*]:rounded-full [&>*]:px-2.5">
                  <Badge variant="outline" className="text-[11px]">{q.type.replace('_', ' ')}</Badge>
                  <DifficultyTag difficulty={q.difficulty} />
                  {q.attemptStatus && (
                    <Badge variant="outline" className={cn('text-[11px]', STATUS_META[q.attemptStatus].className)}>
                      {STATUS_META[q.attemptStatus].label}
                    </Badge>
                  )}
                  {q.bookmarked && <Badge variant="outline" className="text-[11px] text-primary">bookmarked</Badge>}
                </div>
              </button>
            ))}
          </div>
          {list.data.pageCount > 1 && (
            <div className="mt-7 flex items-center justify-center gap-3 [&>button]:h-11 [&>button]:rounded-full [&>button]:px-5">
              <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                <ChevronLeft className="h-4 w-4" /> Prev
              </Button>
              <span className="rounded-full border border-border/70 bg-card text-card-foreground px-3.5 py-1.5 font-mono text-sm tabular-nums backdrop-blur">{page} / {list.data.pageCount}</span>
              <Button variant="outline" size="sm" disabled={page >= list.data.pageCount} onClick={() => setPage(page + 1)}>
                Next <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  )
}
