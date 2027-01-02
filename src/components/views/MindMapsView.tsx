'use client'
import { useMemo, useState } from 'react'
import { Network, Search } from 'lucide-react'
import { ALL_MINDMAPS, mindmapForChapter } from '@/lib/mindmaps'
import { MindMap } from '@/components/MindMap'
import { navigate } from '@/lib/client'
import { cn } from '@/lib/utils'

const SUBJECTS = [
  { key: 'physics', label: 'Physics' }, { key: 'chemistry', label: 'Chemistry' }, { key: 'mathematics', label: 'Mathematics' },
]
export function MindMapsView({ chapterParam, topicParam }: { chapterParam?: string; topicParam?: string }) {
  const selected = mindmapForChapter(chapterParam)
  const selectedSubject = selected?.chapterKey.split(':')[0]
  const [browsedSubject, setSubject] = useState(selectedSubject ?? 'chemistry')
  const [q, setQ] = useState('')
  // The open chapter's subject always wins, so the highlighted tab can
  // never disagree with the chapter shown (URL/back/deep-link changes).
  const subject = selectedSubject ?? browsedSubject
  const chooseSubject = (key: string) => {
    if (key === subject) return
    setSubject(key)
    setQ('')
    // Switching subject must not leave the previous subject's chapter open
    // below the new subject's chips: open the new subject's first chapter.
    if (selected && selectedSubject !== key) {
      const first = ALL_MINDMAPS.find((c) => c.chapterKey.startsWith(key + ':'))
      if (first) navigate(`/mindmaps?chapter=${encodeURIComponent(first.chapterKey)}`)
    }
  }
  const list = useMemo(() => ALL_MINDMAPS.filter((c) =>
    c.chapterKey.startsWith(subject + ':') &&
    (!q || (c.title + ' ' + c.branches.map((b) => b.title).join(' ')).toLowerCase().includes(q.toLowerCase()))),
  [subject, q])
  return (
    <div className="mx-auto max-w-5xl">
      <h1 className="flex items-center gap-2.5 font-display text-3xl font-bold tracking-tight">
        <span className="flex size-10 items-center justify-center rounded-2xl bg-[image:var(--nx-grad)] text-white"><Network className="size-5" /></span>
        Mind Maps & Short Notes
      </h1>
      <p className="mt-2 text-sm text-muted-foreground">Every JEE Main chapter, topic-wise and detailed — {ALL_MINDMAPS.length} chapters, {ALL_MINDMAPS.reduce((a, c) => a + c.branches.reduce((x, b) => x + b.points.length, 0), 0).toLocaleString('en-IN')} note points. Tap a branch on the web to open its notes.</p>
      <div className="mt-5 flex flex-wrap items-center gap-2">
        {SUBJECTS.map((s) => (
          <button key={s.key} type="button" onClick={() => chooseSubject(s.key)} aria-pressed={subject === s.key}
            className={cn('min-h-10 rounded-full border px-4 text-sm font-semibold transition',
              subject === s.key ? 'border-transparent bg-[image:var(--nx-grad)] text-white' : 'border-border bg-card hover:border-primary/40')}>
            {s.label} ({ALL_MINDMAPS.filter((c) => c.chapterKey.startsWith(s.key + ':')).length})
          </button>
        ))}
        <label className="relative w-full sm:ml-auto sm:w-auto">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search chapter or topic…"
            className="h-10 w-full sm:w-56 rounded-full border border-border bg-card pl-9 pr-3 text-sm outline-none focus:border-primary/50" />
        </label>
      </div>
      <div className="mt-4 flex flex-wrap gap-1.5">
        {list.map((c) => (
          <button key={c.chapterKey} type="button"
            onClick={() => navigate(`/mindmaps?chapter=${encodeURIComponent(c.chapterKey)}`)}
            className={cn('min-h-9 rounded-full border px-3 text-xs font-medium transition',
              selected?.chapterKey === c.chapterKey ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground')}>
            {c.title}
          </button>
        ))}
        {list.length === 0 && <p className="text-sm text-muted-foreground">No chapter matches “{q}”.</p>}
      </div>
      {selected ? (
        <div className="mt-6">
          <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{selected.unit}</p>
          <MindMap key={selected.chapterKey + (topicParam ?? '')} chapter={selected} focusTopic={topicParam} />
          <button type="button" onClick={() => navigate(`/practice?chapters=${encodeURIComponent(selected.chapterKey)}`)}
            className="mt-5 inline-flex min-h-11 items-center rounded-full bg-[image:var(--nx-grad)] px-5 text-sm font-bold text-white">
            Practice this chapter →
          </button>
        </div>
      ) : (
        <div className="mt-8 rounded-[1.5rem] border border-dashed border-border bg-card p-8 text-center text-sm text-muted-foreground">
          Pick a chapter above to open its spider-web mind map.
        </div>
      )}
    </div>
  )
}
