'use client'

// JEE NEXUS — year-wise PYQ library
import { useState } from 'react'
import { motion } from 'framer-motion'
import { Library, Calendar, ChevronRight, ChevronLeft, ArrowLeft, Search, X, FileStack } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { QuestionCard } from '@/components/QuestionCard'
import { MathText, previewText } from '@/components/MathText'
import { useApi, navigate, SUBJECT_COLORS } from '@/lib/client'
import type { PublicQuestion } from '@/lib/types'
import { toast } from '@/hooks/use-toast'
import { cn } from '@/lib/utils'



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

export function PyqView({ yearParam, subjectParam, chapterParam, loggedIn, onRequireAuth }: {
  yearParam?: string; subjectParam?: string; chapterParam?: string
  loggedIn: boolean; onRequireAuth: () => void
}) {
  const year = yearParam ? Number(yearParam) : null
  const [openedQuestion, setOpenedQuestion] = useState<PublicQuestion | null>(null)
  // full-text search across the whole bank (independent of the year browse flow)
  const [searchInput, setSearchInput] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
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

  const openQuestion = async (q: PublicQuestion) => {
    // Attempt-first: open the card fresh so the student can try it before
    // seeing the answer. "Just show solution" (allowReveal) covers readers
    // who only want the reference-book experience — it fetches the solution
    // without grading and without recording an attempt.
    setOpenedQuestion(q)
  }

  // ---------- single question browse ----------
  if (openedQuestion) {
    return (
      <div className="mx-auto max-w-3xl">
        <Button variant="ghost" size="sm" onClick={() => setOpenedQuestion(null)} className="mb-4">
          <ArrowLeft className="mr-2 h-4 w-4" /> Back to list
        </Button>
        <QuestionCard
          question={openedQuestion}
          allowReveal
          loggedIn={loggedIn}
          onRequireAuth={onRequireAuth}
        />
      </div>
    )
  }

  // ---------- year overview ----------
  if (year == null) {
    return (
      <div className="mx-auto max-w-4xl">
        <div className="mb-6">
          <h1 className="flex items-center gap-2.5 text-2xl font-bold tracking-tight">
            <Library className="h-6 w-6 text-primary" /> PYQ Library
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Browse previous year questions: year → subject → chapter → shift. Every question carries its original exam metadata.
          </p>
          <form
            className="mt-4 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              const t = searchInput.trim()
              if (t.length < 3) {
                toast({ title: 'Search needs at least 3 characters', description: 'Try a keyword like "projectile" or "adiabatic".' })
                return
              }
              setSearchPage(1)
              setSearchQuery(t)
            }}
          >
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search questions — e.g. projectile, adiabatic, determinant…"
                className="pl-9"
                aria-label="Search question text"
              />
            </div>
            <Button type="submit" variant="secondary">Search</Button>
          </form>
        </div>

        {searchQuery && (
          <div className="mt-2">
            <div className="flex items-center justify-between">
              <p className="text-sm text-muted-foreground">
                Results for <span className="font-medium text-foreground">“{searchQuery}”</span>
                {searchResults.data && ` · ${searchResults.data.total} found`}
              </p>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => { setSearchQuery(''); setSearchInput('') }}
              >
                <X className="mr-1.5 h-3.5 w-3.5" /> Clear
              </Button>
            </div>
            {searchResults.loading && <div className="mt-4 space-y-3"><Skeleton className="h-28" /><Skeleton className="h-28" /><Skeleton className="h-28" /></div>}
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
              <div className="mt-6 rounded-xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
                No question mentions “{searchQuery}” yet. Try a shorter or more common keyword.
              </div>
            )}
            {searchResults.data && searchResults.data.questions.length > 0 && (
              <>
                <p className="mt-2 text-xs text-muted-foreground">page {searchResults.data.page}/{searchResults.data.pageCount}</p>
                <div className="mt-4 space-y-3">
                  {searchResults.data.questions.map((q) => (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => setOpenedQuestion(q)}
                      className="surface surface-hover w-full rounded-xl p-4 text-left"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                        <span className="flex items-center gap-2">
                          <span className="rounded-md px-1.5 py-0.5 font-medium" style={{ color: SUBJECT_COLORS[q.subject.key], background: `color-mix(in oklab, ${SUBJECT_COLORS[q.subject.key]} 12%, transparent)` }}>
                            {q.sourceYear ?? ''} · {q.subject.name}
                          </span>
                          {q.chapter.name}
                        </span>
                        <span>{q.sourceShift ?? ''} {q.sourceQuestionNumber != null ? `· Q${q.sourceQuestionNumber}` : ''}</span>
                      </div>
                      <div className="mt-2 line-clamp-3 pb-0.5 text-sm leading-relaxed opacity-90 [&_.katex]:text-[0.95em]">
                        {/* math renders properly — raw-stripped formulas ("frac{V}{I}") read as broken text */}
                        <MathText text={previewText(q.text)} />
                      </div>
                    </button>
                  ))}
                </div>
                {searchResults.data.pageCount > 1 && (
                  <div className="mt-6 flex items-center justify-center gap-3">
                    <Button variant="outline" size="sm" disabled={searchPage <= 1} onClick={() => setSearchPage(searchPage - 1)}>
                      <ChevronLeft className="h-4 w-4" /> Prev
                    </Button>
                    <span className="text-sm text-muted-foreground">{searchPage} / {searchResults.data.pageCount}</span>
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
        {yearsData.loading && <div className="grid gap-4 sm:grid-cols-2"><Skeleton className="h-28" /><Skeleton className="h-28" /><Skeleton className="h-28" /><Skeleton className="h-28" /></div>}
        {yearsData.error && (
          <p className="text-sm text-rose-700 dark:text-rose-300">
            {yearsData.error}{' '}
            <button type="button" className="underline underline-offset-2" onClick={() => yearsData.reload()}>
              Retry
            </button>
          </p>
        )}
        {yearsData.data && (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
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
                      'w-full rounded-2xl p-5 text-left transition-colors',
                      total > 0 ? 'surface surface-hover' : 'border border-dashed border-border/60 opacity-70'
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <Calendar className="h-5 w-5 text-primary" />
                      {/* no chevron on disabled cards — they imply interactivity */}
                      {total > 0 && <ChevronRight className="h-4 w-4 text-muted-foreground" />}
                    </div>
                    <div className="mt-3 font-mono text-xl font-bold">{y}</div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      {total > 0 ? `${total.toLocaleString('en-IN')} questions` : 'coming soon'}
                    </div>
                    {d && (
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {Object.entries(d.subjects).map(([k, v]) => (
                          <span key={k} className="rounded-md px-1.5 py-0.5 text-[11px] font-medium"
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
            <div className="flex flex-col justify-between rounded-2xl border border-dashed border-border/60 p-5 opacity-80">
              <FileStack className="h-5 w-5 text-muted-foreground" />
              <div className="mt-3">
                <div className="text-sm font-semibold">Every paper. Every shift.</div>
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
        <Button variant="ghost" size="sm" onClick={() => navigate('/pyq')} className="mb-4">
          <ArrowLeft className="mr-2 h-4 w-4" /> All years
        </Button>
        <h1 className="text-2xl font-bold tracking-tight">JEE Main {year}</h1>
        <p className="mt-1 text-sm text-muted-foreground">Pick a subject to see its chapter-wise breakdown and analysis.</p>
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
                <Card key={s.key}>
                  <CardContent className="p-5">
                    <button type="button" className="flex w-full items-center justify-between text-left"
                      onClick={() => navigate(`/pyq/${year}/${s.key}`)}>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-lg font-bold" style={{ color: SUBJECT_COLORS[s.key] }}>{s.name}</span>
                          <Badge variant="secondary">{totalQ} questions</Badge>
                          {attempted > 0 && <Badge variant="outline" className="border-primary/30 text-primary">{attempted} attempted</Badge>}
                        </div>
                        <p className="mt-1 text-sm text-muted-foreground">{s.chapters.length} chapters</p>
                      </div>
                      <ChevronRight className="h-5 w-5 text-muted-foreground" />
                    </button>
                    <div className="mt-4 grid gap-1.5 sm:grid-cols-2">
                      {s.chapters.map((c) => (
                        <button
                          key={c.key}
                          type="button"
                          onClick={() => navigate(`/pyq/${year}/${s.key}?chapter=${encodeURIComponent(c.key)}`)}
                          className="flex items-center justify-between gap-2 rounded-lg border border-border/60 px-3 py-2 text-left text-sm transition-colors hover:border-primary/40 hover:bg-primary/[0.04]"
                        >
                          <span className="truncate">{c.name}</span>
                          <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                            {c.accuracy != null && (
                              <span className={cn('font-semibold', c.accuracy >= 70 ? 'text-emerald-700 dark:text-emerald-300' : c.accuracy >= 40 ? 'text-amber-700 dark:text-amber-300' : 'text-rose-700 dark:text-rose-300')}>
                                {c.accuracy}%
                              </span>
                            )}
                            <span>{c.questionCount} Q</span>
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
      <Button variant="ghost" size="sm" onClick={() => navigate(`/pyq/${year}`)} className="mb-4">
        <ArrowLeft className="mr-2 h-4 w-4" /> {year} breakdown
      </Button>
      <h1 className="text-2xl font-bold tracking-tight capitalize">
        JEE Main {year} · <span style={{ color: SUBJECT_COLORS[subjectParam] }}>{subjectParam}</span>
      </h1>
      {chapterFilter !== 'all' && <p className="mt-1 text-sm text-muted-foreground">Chapter filter: {chapterFilter.split(':')[1]?.replace(/-/g, ' ')}</p>}

      <div className="mt-4 flex flex-wrap items-center gap-2">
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
            <SelectItem value="hard">Hard</SelectItem>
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
            className="h-9 text-xs"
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
        <div className="mt-8 rounded-xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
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
          <div className="mt-4 space-y-3">
            {list.data.questions.map((q) => (
              <button
                key={q.id}
                type="button"
                onClick={() => openQuestion(q)}
                className="surface surface-hover w-full rounded-xl p-4 text-left"
              >
                <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>{q.publicId} · {q.chapter.name}</span>
                  <span>{q.sourceShift ?? ''} {q.sourceQuestionNumber != null ? `· Q${q.sourceQuestionNumber}` : ''}</span>
                </div>
                <div className="mt-2 line-clamp-3 pb-0.5 text-sm leading-relaxed opacity-90 [&_.katex]:text-[0.95em]">
                  <MathText text={previewText(q.text)} />
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <Badge variant="outline" className="text-[11px]">{q.type.replace('_', ' ')}</Badge>
                  <Badge variant="outline" className="text-[11px] capitalize">{q.difficulty}</Badge>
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
            <div className="mt-6 flex items-center justify-center gap-3">
              <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                <ChevronLeft className="h-4 w-4" /> Prev
              </Button>
              <span className="text-sm text-muted-foreground">{page} / {list.data.pageCount}</span>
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
