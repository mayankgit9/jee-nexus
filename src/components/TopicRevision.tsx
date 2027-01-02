'use client'
import { useEffect, useState } from 'react'
import { Network } from 'lucide-react'
import { navigate } from '@/lib/client'
import type { ChapterNotes, NoteBranch } from '@/lib/shortNotes'
import { MathText } from '@/components/MathText'

/** Exact-topic mind-map branch shown after a wrong answer.
 *  Mind-map data is lazy-loaded so practice/mock bundles stay lean. */
export function TopicRevisionCard({ chapterKey, subtopic }: { chapterKey?: string | null; subtopic?: string | null }) {
  const [hit, setHit] = useState<{ chapter: ChapterNotes; branch: NoteBranch } | null>(null)
  const [url, setUrl] = useState('')
  useEffect(() => {
    let live = true
    import('@/lib/mindmaps').then((m) => {
      if (!live) return
      const h = m.topicBranchFor(chapterKey, subtopic)
      setHit(h)
      if (h) setUrl(m.mindmapUrl(h.chapter.chapterKey, subtopic ?? h.branch.title))
    }).catch(() => {})
    return () => { live = false }
  }, [chapterKey, subtopic])
  if (!hit) return null
  const { chapter, branch } = hit
  return (
    <div className="mt-4 rounded-[1.5rem] border border-violet-400/40 bg-violet-500/[0.07] p-4 text-card-foreground sm:p-5">
      <p className="flex flex-wrap items-center gap-2 text-xs font-bold uppercase tracking-wider text-violet-700 dark:text-violet-300">
        <Network className="h-4 w-4" /> Revise this exact topic — mind map
      </p>
      <p className="mt-1.5 font-display text-base font-bold">{branch.title} <span className="text-sm font-medium text-muted-foreground">· {chapter.title}</span></p>
      <ul className="mt-2 space-y-1.5 text-sm leading-relaxed">
        {branch.points.map((p) => <li key={p} className="flex gap-2"><span aria-hidden className="text-violet-500">▸</span><span className="min-w-0 break-words"><MathText text={p} /></span></li>)}
      </ul>
      {chapter.traps[0] && <p className="mt-2.5 text-xs text-rose-700 dark:text-rose-300">⚠ Trap: {chapter.traps[0]}</p>}
      <button type="button" onClick={() => navigate(url)}
        className="mt-3 inline-flex min-h-10 items-center gap-1.5 rounded-full border border-violet-400/50 bg-card px-4 text-sm font-semibold text-violet-700 transition hover:bg-violet-500/10 dark:text-violet-300">
        <Network className="h-4 w-4" /> Open full chapter mind map
      </button>
    </div>
  )
}
