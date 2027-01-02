'use client'

// JEE NEXUS — bookmarks view: folders/tags/notes organisation + practice sets
//
// Bookmarks themselves are server-side (account required). Organisation
// metadata — folder, tags and the personal note per question — lives in
// localStorage on this device (no schema change): keyed by question id, so
// it survives un-bookmark/re-bookmark and never blocks guests elsewhere.
import { useEffect, useMemo, useState } from 'react'
import {
  ArrowLeft, ArrowRight, BookMarked, Check, FolderPlus, NotebookPen, Play,
  Search, Shuffle, Tag, Trash2, Trophy, X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { QuestionCard } from '@/components/QuestionCard'
import { MathText, previewText } from '@/components/MathText'
import type { PublicQuestion, SubmittedResult } from '@/lib/types'
import { useApi, navigate } from '@/lib/client'
import { cn } from '@/lib/utils'
import { useLanguage } from '@/lib/i18n'
import {
  BOOKMARK_META_KEY, MAX_QUESTION_NOTE, QUESTION_NOTE_EVENT,
  notedQuestionIds, type QuestionMeta, type QuestionMetaMap,
} from '@/lib/questionNotes'

interface BookmarksData {
  bookmarks: { id: string; createdAt: string; question: PublicQuestion }[]
}

type BookmarkMeta = QuestionMeta
type MetaMap = QuestionMetaMap

const META_KEY = BOOKMARK_META_KEY
const FOLDERS_KEY = 'jee-nexus:bookmark-folders:v1'
const MAX_NOTE = MAX_QUESTION_NOTE
const MAX_TAGS = 8

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

const parseTags = (s: string): string[] =>
  [...new Set(s.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, MAX_TAGS)

type BookmarkRow = BookmarksData['bookmarks'][number] & { notedOnly?: boolean }

export function BookmarksView({ loggedIn, onRequireAuth }: { loggedIn: boolean; onRequireAuth: () => void }) {
  const { t } = useLanguage()
  const { data, loading, error, reload } = useApi<BookmarksData>(loggedIn ? '/api/bookmarks' : null)
  // Real distinct incorrect-question count for the smart notebook chip
  // (same definition as the wizard's Incorrect source).
  const statsApi = useApi<{ stats?: { incorrectQuestions?: number } }>(loggedIn ? '/api/stats' : null)
  const incorrectCount = statsApi.data?.stats?.incorrectQuestions
  const [opened, setOpened] = useState<PublicQuestion | null>(null)

  // ---- local organisation metadata (folders / tags / notes) ----
  const [meta, setMeta] = useState<MetaMap>({})
  const [folders, setFolders] = useState<string[]>([])
  const [metaLoaded, setMetaLoaded] = useState(false)
  useEffect(() => {
    // defer: localStorage is client-only; load after mount, then persist
    const t = setTimeout(() => {
      setMeta(loadJson<MetaMap>(META_KEY, {}))
      setFolders(loadJson<string[]>(FOLDERS_KEY, []))
      setMetaLoaded(true)
    }, 0)
    return () => clearTimeout(t)
  }, [])
  useEffect(() => {
    if (!metaLoaded) return
    try {
      window.localStorage.setItem(META_KEY, JSON.stringify(meta))
      window.localStorage.setItem(FOLDERS_KEY, JSON.stringify(folders))
    } catch {
      // storage full/blocked — organisation just won't persist this session
    }
  }, [meta, folders, metaLoaded])

  const patchMeta = (qid: string, patch: Partial<BookmarkMeta>) =>
    setMeta((m) => {
      const next = { ...m[qid], ...patch }
      if (!next.folder) delete next.folder
      if (!next.tags?.length) delete next.tags
      if (!next.note?.trim()) { delete next.note; delete next.noteUpdatedAt }
      else if (patch.note !== undefined && patch.note.trim() !== (m[qid]?.note ?? '')) {
        next.noteUpdatedAt = new Date().toISOString()
      }
      const copy = { ...m }
      if (Object.keys(next).length === 0) delete copy[qid]
      else copy[qid] = next
      return copy
    })

  useEffect(() => {
    const onNote = (e: Event) => {
      const detail = (e as CustomEvent<{ questionId: string; note: string }>).detail
      if (detail?.questionId) patchMeta(detail.questionId, { note: detail.note })
    }
    window.addEventListener(QUESTION_NOTE_EVENT, onNote)
    return () => window.removeEventListener(QUESTION_NOTE_EVENT, onNote)
  }, [])

  // ---- filters ----
  const [search, setSearch] = useState('')
  const [smart, setSmart] = useState<'all' | 'noted'>('all') // smart notebook
  const [folderFilter, setFolderFilter] = useState('all') // all | unfiled | <folder>
  const [tagFilter, setTagFilter] = useState<string | null>(null)
  const [subjectFilter, setSubjectFilter] = useState('all')
  const [sort, setSort] = useState<'newest' | 'oldest' | 'chapter'>('newest')
  const [newFolder, setNewFolder] = useState('')
  const [shuffle, setShuffle] = useState(true)

  const bookmarks = useMemo(() => data?.bookmarks ?? [], [data])
  const notedIds = useMemo(() => notedQuestionIds(meta), [meta])
  // Guests have no server bookmarks — their Notes notebook is the view.
  const effectiveSmart: 'all' | 'noted' = !loggedIn && notedIds.length > 0 ? 'noted' : smart
  // Noted-but-not-bookmarked questions are fetched by id in one batch;
  // bookmarked ones already carry their question data.
  const missingNotedIds = useMemo(() => {
    const bookmarked = new Set(bookmarks.map((b) => b.question.id))
    return notedIds.filter((id) => !bookmarked.has(id)).slice(0, 100)
  }, [bookmarks, notedIds])
  const notedApi = useApi<{ questions: PublicQuestion[] }>(
    metaLoaded && !(loggedIn && loading) && missingNotedIds.length > 0
      ? `/api/questions/detail?ids=${missingNotedIds.map(encodeURIComponent).join(',')}`
      : null
  )
  const notedQuestions = notedApi.data?.questions ?? []
  const notedLoading = notedApi.loading && missingNotedIds.length > 0
  const notedError = !!notedApi.error

  const notedRows = useMemo<BookmarkRow[]>(() => {
    const byId = new Map<string, BookmarkRow>()
    for (const b of bookmarks) byId.set(b.question.id, b)
    for (const q of notedQuestions) {
      if (!byId.has(q.id)) byId.set(q.id, { id: `note-${q.id}`, createdAt: '', question: q, notedOnly: true })
    }
    return notedIds.flatMap((id) => byId.get(id) ?? [])
  }, [bookmarks, notedQuestions, notedIds])
  const allTags = useMemo(() => {
    const counts = new Map<string, number>()
    for (const v of Object.values(meta)) for (const t of v.tags ?? []) counts.set(t, (counts.get(t) ?? 0) + 1)
    return [...counts.entries()].sort((a, b) => b[1] - a[1])
  }, [meta])
  const folderCounts = useMemo(() => {
    const counts = new Map<string, number>()
    let unfiled = 0
    for (const b of bookmarks) {
      const f = meta[b.question.id]?.folder
      if (f) counts.set(f, (counts.get(f) ?? 0) + 1)
      else unfiled++
    }
    return { counts, unfiled }
  }, [bookmarks, meta])
  // folders referenced by meta but missing from the list (e.g. restored meta)
  const knownFolders = useMemo(
    () => [...new Set([...folders, ...folderCounts.counts.keys()])].sort((a, b) => a.localeCompare(b)),
    [folders, folderCounts]
  )

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    const base = effectiveSmart === 'noted' ? notedRows : bookmarks
    const rows = base.filter((b) => {
      const m = meta[b.question.id]
      if (folderFilter === 'unfiled' && m?.folder) return false
      if (folderFilter !== 'all' && folderFilter !== 'unfiled' && m?.folder !== folderFilter) return false
      if (tagFilter && !(m?.tags ?? []).includes(tagFilter)) return false
      if (subjectFilter !== 'all' && b.question.subject.key !== subjectFilter) return false
      if (q) {
        const hay = [
          b.question.text, b.question.publicId, b.question.subject.name,
          b.question.chapter.name, m?.note ?? '', (m?.tags ?? []).join(' '), m?.folder ?? '',
        ].join(' ').toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
    if (sort === 'chapter') rows.sort((a, b) => a.question.chapter.name.localeCompare(b.question.chapter.name))
    else if (effectiveSmart === 'noted') {
      // notedRows arrive most-recently-noted first; oldest flips that order
      const at = (r: BookmarkRow) => meta[r.question.id]?.noteUpdatedAt ?? ''
      rows.sort((a, b) => (sort === 'oldest' ? at(a).localeCompare(at(b)) : at(b).localeCompare(at(a))))
    }
    else if (sort === 'oldest') rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    else rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    return rows
  }, [bookmarks, notedRows, effectiveSmart, meta, search, folderFilter, tagFilter, subjectFilter, sort])

  // ---- one-tap practice set from the current filter ----
  const [session, setSession] = useState<PublicQuestion[] | null>(null)
  const [qIndex, setQIndex] = useState(0)
  const [results, setResults] = useState<SubmittedResult[]>([])
  const startPractice = () => {
    const qs = filtered.map((b) => b.question)
    if (shuffle) {
      for (let i = qs.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[qs[i], qs[j]] = [qs[j], qs[i]]
      }
    }
    setSession(qs)
    setQIndex(0)
    setResults([])
  }

  const addFolder = () => {
    const name = newFolder.trim().slice(0, 40)
    if (!name) return
    if (!knownFolders.some((f) => f.toLowerCase() === name.toLowerCase())) {
      setFolders((f) => [...f, name])
    }
    setFolderFilter(name)
    setNewFolder('')
  }
  const deleteFolder = (name: string) => {
    setFolders((f) => f.filter((x) => x !== name))
    setMeta((m) => {
      const copy: MetaMap = {}
      for (const [qid, v] of Object.entries(m)) copy[qid] = v.folder === name ? { ...v, folder: undefined } : v
      return copy
    })
    if (folderFilter === name) setFolderFilter('all')
  }

  if (!loggedIn && metaLoaded && notedIds.length === 0 && !session && !opened) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-dashed border-border p-10 text-center">
        <BookMarked className="mx-auto h-10 w-10 text-muted-foreground" />
        <h2 className="mt-4 text-lg font-semibold">Bookmarks need an account</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Sign in free to save questions and organise them into folders with tags —
          or just add a note on any question, no account needed, and it will
          appear here under Notes.
        </p>
        <Button className="mt-5" onClick={onRequireAuth}>Sign in / Create account</Button>
      </div>
    )
  }

  // ---------- practice-set session ----------
  if (session) {
    if (qIndex >= session.length) {
      const correct = results.filter((r) => r.isCorrect === true).length
      const wrong = results.filter((r) => r.isCorrect === false).length
      const points = correct * 12 + wrong * 3
      return (
        <div className="mx-auto max-w-2xl rounded-2xl border border-border bg-card p-8 text-center">
          <Trophy className="mx-auto h-10 w-10 text-primary" />
          <h2 className="mt-3 text-2xl font-bold">Bookmark set complete</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {correct} correct · {wrong} wrong · {results.length} answered of {session.length}
            {results.length > 0 && <> · {Math.round((correct / results.length) * 100)}% accuracy</>}
          </p>
          <p className="mt-1 text-sm font-semibold text-primary">+{points} points</p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Button variant="outline" onClick={() => { setSession(null); reload() }}>
              <ArrowLeft className="mr-2 h-4 w-4" /> Back to bookmarks
            </Button>
            <Button onClick={startPractice}>Practice again</Button>
          </div>
        </div>
      )
    }
    const q = session[qIndex]
    return (
      <div className="mx-auto max-w-3xl">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <BookMarked className="h-4 w-4 text-primary" />
            <span>Bookmark practice · {qIndex + 1} / {session.length} · {results.length} answered</span>
          </div>
          <Button variant="ghost" size="sm" onClick={() => setQIndex(session.length)}>End set</Button>
        </div>
        <div className="mb-4 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
          <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${(qIndex / session.length) * 100}%` }} />
        </div>
        <QuestionCard
          key={q.id}
          question={q}
          index={qIndex}
          allowReveal
          loggedIn={loggedIn}
          onRequireAuth={onRequireAuth}
          onSubmit={(r) => setResults((rs) => [...rs, r])}
        />
        <div className="mt-5 flex justify-end">
          <Button size="lg" className="min-w-[180px]" onClick={() => setQIndex(qIndex + 1)}>
            {qIndex + 1 >= session.length ? 'Finish set' : 'Next question'}
            <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        </div>
      </div>
    )
  }

  // ---------- single opened question ----------
  if (opened) {
    return (
      <div className="mx-auto max-w-3xl">
        <Button variant="ghost" size="sm" onClick={() => { setOpened(null); reload() }} className="mb-4">
          <ArrowLeft className="mr-2 h-4 w-4" /> Back to bookmarks
        </Button>
        <QuestionCard question={opened} allowReveal loggedIn={loggedIn} onRequireAuth={onRequireAuth} />
      </div>
    )
  }

  const chip = (active: boolean) =>
    cn(
      'rounded-full border px-3 py-1 text-xs transition-colors',
      active ? 'border-primary bg-primary/15 font-semibold text-primary' : 'border-border text-muted-foreground hover:border-primary/40'
    )

  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="flex items-center gap-2.5 text-2xl font-bold tracking-tight">
        <BookMarked className="h-6 w-6 text-primary" /> Bookmarks
      </h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Organise saved questions into folders, tag them, add a personal note to each —
        then turn any selection into a practice set. Folders, tags and notes are stored on this device.
      </p>

      {(!metaLoaded || loading) && <div className="mt-6 space-y-3"><Skeleton className="h-20" /><Skeleton className="h-20" /><Skeleton className="h-20" /></div>}
      {error && (
        <p className="mt-6 text-sm text-rose-600 dark:text-rose-400">
          {error}{' '}
          <button type="button" className="underline underline-offset-2" onClick={() => reload()}>Retry</button>
        </p>
      )}
      {!loggedIn && notedIds.length > 0 && (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-border p-4">
          <p className="text-sm text-muted-foreground">
            Your notes live on this device. Sign in free to also bookmark questions into folders.
          </p>
          <Button variant="outline" onClick={onRequireAuth}>Sign in / Create account</Button>
        </div>
      )}
      {loggedIn && data && bookmarks.length === 0 && notedIds.length === 0 && effectiveSmart === 'all' && (
        <div className="mt-8 rounded-xl border border-dashed border-border p-10 text-center">
          <p className="text-sm text-muted-foreground">No bookmarks yet.</p>
          <Button variant="outline" className="mt-4" onClick={() => navigate('/practice')}>Find questions to save</Button>
        </div>
      )}

      {((loggedIn && data) || effectiveSmart === 'noted') && (
        <>
          {/* search + practice-set launcher */}
          <div className="mt-5 flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search bookmarks, notes, tags, chapters…"
                className="pl-9"
                aria-label="Search bookmarks"
              />
            </div>
            <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={shuffle}
                onChange={(e) => setShuffle(e.target.checked)}
                className="h-3.5 w-3.5 accent-[var(--primary)]"
              />
              <Shuffle className="h-3.5 w-3.5" /> Shuffle
            </label>
            <Button onClick={startPractice} disabled={filtered.length === 0}>
              <Play className="mr-1.5 h-4 w-4" /> Practice these {filtered.length}
            </Button>
          </div>

          {/* smart notebooks: auto collections, no manual filing */}
          <div className="mt-4 flex flex-wrap items-center gap-1.5" aria-label={t('bookmarks.smartNotebooks')}>
            <span className="text-xs font-semibold text-muted-foreground">{t('bookmarks.smartNotebooks')}</span>
            {loggedIn && (
              <button type="button" className={chip(effectiveSmart === 'all')} onClick={() => setSmart('all')}>
                All ({bookmarks.length})
              </button>
            )}
            <button
              type="button"
              className={chip(effectiveSmart === 'noted')}
              onClick={() => { setSmart('noted'); setFolderFilter('all') }}
            >
              <NotebookPen className="mr-1 inline h-3.5 w-3.5" />
              {t('bookmarks.notesNotebook')} ({notedIds.length})
            </button>
            {loggedIn && (
              <>
                <button
                  type="button"
                  className={chip(false)}
                  disabled={incorrectCount === 0}
                  title={incorrectCount === 0 ? 'No incorrect questions yet' : undefined}
                  onClick={() => navigate('mock?source=incorrect')}
                >
                  {t('bookmarks.incorrectDrill')}{incorrectCount != null ? ` (${incorrectCount})` : ''}
                </button>
                <button type="button" className={chip(false)} onClick={() => navigate('mock?source=unattempted')}>
                  {t('bookmarks.unattemptedDrill')}
                </button>
              </>
            )}
          </div>
          {effectiveSmart === 'noted' && notedLoading && (
            <p role="status" className="mt-3 text-sm text-muted-foreground">{t('bookmarks.notesLoading')}</p>
          )}
          {effectiveSmart === 'noted' && notedError && (
            <p className="mt-3 text-sm text-rose-600 dark:text-rose-400">{t('bookmarks.notesLoadFailed')}</p>
          )}
          {effectiveSmart === 'noted' && metaLoaded && notedIds.length === 0 && (
            <div className="mt-4 rounded-xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
              {t('bookmarks.notesEmpty')}
            </div>
          )}

          {/* folder chips + new folder */}
          {loggedIn && effectiveSmart === 'all' && (
          <div className="mt-4 flex flex-wrap items-center gap-1.5" aria-label="Folder filter">
            <button type="button" className={chip(folderFilter === 'all')} onClick={() => setFolderFilter('all')}>
              All ({bookmarks.length})
            </button>
            <button type="button" className={chip(folderFilter === 'unfiled')} onClick={() => setFolderFilter('unfiled')}>
              Unfiled ({folderCounts.unfiled})
            </button>
            {knownFolders.map((f) => (
              <span key={f} className="inline-flex items-center">
                <button type="button" className={chip(folderFilter === f)} onClick={() => setFolderFilter(f)}>
                  {f} ({folderCounts.counts.get(f) ?? 0})
                </button>
                {folderFilter === f && (
                  <button
                    type="button"
                    aria-label={`Delete folder ${f}`}
                    title="Delete folder (questions stay bookmarked)"
                    className="ml-0.5 rounded-full p-1 text-muted-foreground hover:text-rose-500"
                    onClick={() => deleteFolder(f)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </span>
            ))}
            <span className="inline-flex items-center gap-1">
              <Input
                value={newFolder}
                onChange={(e) => setNewFolder(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && addFolder()}
                placeholder="New folder…"
                className="h-7 w-32 text-xs"
                aria-label="New folder name"
                maxLength={40}
              />
              <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={addFolder} disabled={!newFolder.trim()}>
                <FolderPlus className="mr-1 h-3.5 w-3.5" /> Add
              </Button>
            </span>
          </div>

          )}
          {/* subject + tag + sort row */}
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {['all', 'physics', 'chemistry', 'mathematics'].map((s) => (
              <button key={s} type="button" className={chip(subjectFilter === s)} onClick={() => setSubjectFilter(s)}>
                {s === 'all' ? 'All subjects' : s === 'mathematics' ? 'Maths' : s[0].toUpperCase() + s.slice(1)}
              </button>
            ))}
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as typeof sort)}
              aria-label="Sort bookmarks"
              className="ml-auto h-7 rounded-full border border-border bg-background px-2 text-xs text-muted-foreground"
            >
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
              <option value="chapter">By chapter</option>
            </select>
          </div>
          {allTags.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5" aria-label="Tag filter">
              <Tag className="h-3.5 w-3.5 text-muted-foreground" />
              {allTags.map(([t, n]) => (
                <button
                  key={t}
                  type="button"
                  className={chip(tagFilter === t)}
                  onClick={() => setTagFilter(tagFilter === t ? null : t)}
                >
                  #{t} ({n})
                </button>
              ))}
              {tagFilter && (
                <button type="button" className="text-xs text-muted-foreground underline underline-offset-2" onClick={() => setTagFilter(null)}>
                  clear tag
                </button>
              )}
            </div>
          )}

          <p className="mt-4 text-xs text-muted-foreground">
            {effectiveSmart === 'noted'
              ? `${filtered.length} of ${notedIds.length} noted question${notedIds.length === 1 ? '' : 's'} shown`
              : `${filtered.length} of ${bookmarks.length} bookmark${bookmarks.length === 1 ? '' : 's'} shown`}
          </p>

          {filtered.length === 0 && (
            <div className="mt-4 rounded-xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
              Nothing matches this search/filter.
              <button
                type="button"
                className="ml-1 underline underline-offset-2"
                onClick={() => { setSearch(''); setFolderFilter('all'); setTagFilter(null); setSubjectFilter('all'); if (loggedIn) setSmart('all') }}
              >
                Clear all
              </button>
            </div>
          )}

          <div className="mt-3 space-y-3">
            {filtered.map((b) => (
              <BookmarkCard
                key={b.id}
                bookmark={b}
                meta={meta[b.question.id] ?? {}}
                folders={knownFolders}
                onOpen={() => setOpened(b.question)}
                onPatch={(patch) => patchMeta(b.question.id, patch)}
                onTagClick={(t) => setTagFilter(t)}
              />
            ))}
          </div>
        </>
      )}
    </div>
  )
}

function NoteEditor({ note, onSave }: { note: string; onSave: (note: string) => void }) {
  // callers key this by question id, so draft initialises per question
  const [draft, setDraft] = useState(note)
  const [saved, setSaved] = useState(false)
  return (
    <div className="mt-4 rounded-xl border border-border bg-card p-4">
      <label htmlFor="bookmark-note" className="flex items-center gap-1.5 text-sm font-medium">
        <NotebookPen className="h-4 w-4 text-primary" /> My note
        <span className="text-xs font-normal text-muted-foreground">(only on this device)</span>
      </label>
      <textarea
        id="bookmark-note"
        value={draft}
        maxLength={MAX_NOTE}
        onChange={(e) => { setDraft(e.target.value); setSaved(false) }}
        placeholder="Formula to remember, the trap in this question, why you saved it…"
        rows={3}
        className="mt-2 w-full resize-y rounded-lg border border-border bg-background p-3 text-sm outline-none focus:border-primary/60"
      />
      <div className="mt-2 flex items-center justify-between">
        <span className="text-[11px] text-muted-foreground">{draft.length}/{MAX_NOTE}</span>
        <Button
          size="sm"
          variant={saved ? 'outline' : 'default'}
          disabled={draft === note}
          onClick={() => { onSave(draft.trim()); setSaved(true) }}
        >
          {saved ? <><Check className="mr-1 h-3.5 w-3.5" /> Saved</> : 'Save note'}
        </Button>
      </div>
    </div>
  )
}

function BookmarkCard({
  bookmark, meta, folders, onOpen, onPatch, onTagClick,
}: {
  bookmark: BookmarkRow
  meta: BookmarkMeta
  folders: string[]
  onOpen: () => void
  onPatch: (patch: Partial<BookmarkMeta>) => void
  onTagClick: (tag: string) => void
}) {
  const { t } = useLanguage()
  const q = bookmark.question
  const [showNote, setShowNote] = useState(false)
  const tagsJoined = (meta.tags ?? []).join(', ')
  const [tagDraft, setTagDraft] = useState(tagsJoined)
  // re-sync when stored tags arrive/change externally (async localStorage
  // load) without clobbering an in-progress edit of the same value
  const [prevTagsJoined, setPrevTagsJoined] = useState(tagsJoined)
  if (tagsJoined !== prevTagsJoined) {
    setPrevTagsJoined(tagsJoined)
    if (parseTags(tagDraft).join(', ') !== tagsJoined) setTagDraft(tagsJoined)
  }

  return (
    <div className="rounded-xl border border-border bg-card p-4 shadow-sm transition-colors hover:border-primary/50">
      <button type="button" onClick={onOpen} className="w-full text-left">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>{q.publicId} · {q.subject.name} · {q.chapter.name}{q.sourceYear ? ` · ${q.sourceYear}` : ''}</span>
          <span>{bookmark.notedOnly
            ? t('bookmarks.notBookmarked')
            : `saved ${new Date(bookmark.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}`}</span>
        </div>
        <div className="mt-2 line-clamp-2 pb-0.5 text-sm leading-relaxed [&_.katex]:text-[0.95em]">
          <MathText text={previewText(q.text)} />
        </div>
      </button>

      {(meta.tags?.length || meta.note) ? (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {(meta.tags ?? []).map((t) => (
            <button key={t} type="button" onClick={() => onTagClick(t)}>
              <Badge variant="outline" className="text-[11px] text-primary hover:bg-primary/10">#{t}</Badge>
            </button>
          ))}
          {meta.note && (
            <span className="line-clamp-1 max-w-full text-xs italic text-muted-foreground" title={meta.note}>
              “{meta.note}”
            </span>
          )}
        </div>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border/60 pt-3">
        <select
          value={meta.folder ?? ''}
          onChange={(e) => onPatch({ folder: e.target.value || undefined })}
          aria-label={`Folder for ${q.publicId}`}
          className="h-8 max-w-[180px] rounded-lg border border-border bg-background px-2 text-xs"
        >
          <option value="">No folder</option>
          {folders.map((f) => <option key={f} value={f}>{f}</option>)}
        </select>
        <Input
          value={tagDraft}
          onChange={(e) => setTagDraft(e.target.value)}
          onBlur={() => onPatch({ tags: parseTags(tagDraft) })}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          placeholder="tags, comma, separated"
          aria-label={`Tags for ${q.publicId}`}
          className="h-8 w-44 text-xs"
        />
        <Button variant="ghost" size="sm" className="h-8 text-xs" onClick={() => setShowNote((s) => !s)}>
          <NotebookPen className="mr-1 h-3.5 w-3.5" />
          {meta.note ? 'Edit note' : 'Add note'}
        </Button>
        <Button variant="ghost" size="sm" className="ml-auto h-8 text-xs" onClick={onOpen}>
          Open <ArrowRight className="ml-1 h-3.5 w-3.5" />
        </Button>
      </div>
      {showNote && (
        <div className="mt-1">
          <NoteEditor key={q.id} note={meta.note ?? ''} onSave={(note) => onPatch({ note })} />
          <button
            type="button"
            className="mt-1 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            onClick={() => setShowNote(false)}
          >
            <X className="h-3 w-3" /> Close note
          </button>
        </div>
      )}
    </div>
  )
}
