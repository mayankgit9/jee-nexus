'use client'
import { useEffect, useState } from 'react'
import { Network, ChevronDown } from 'lucide-react'
import { navigate } from '@/lib/client'
import type { ChapterNotes } from '@/lib/shortNotes'
import type { TopicHit } from '@/lib/mindmaps/match'
import { MathText } from '@/components/MathText'

const mindmapUrl = (chapterKey: string, topic?: string | null) =>
  `/mindmaps?chapter=${encodeURIComponent(chapterKey)}${topic ? `&topic=${encodeURIComponent(topic)}` : ''}`

/** Load only this subject's notes (the full bank is ~1 MB of detailed
 *  notes; a wrong Physics answer must not download Chemistry+Maths). */
async function loadSubjectChapters(chapterKey: string): Promise<ChapterNotes[]> {
  if (chapterKey.startsWith('physics:')) return (await import('@/lib/mindmaps/physics')).PHYSICS_MINDMAPS
  if (chapterKey.startsWith('chemistry:')) return (await import('@/lib/mindmaps/chemistry')).CHEMISTRY_MINDMAPS
  if (chapterKey.startsWith('mathematics:')) return (await import('@/lib/mindmaps/mathematics')).MATHEMATICS_MINDMAPS
  return []
}

/** Exact-topic mind-map branch shown after a wrong answer. Matching uses
 *  the registered subtopic AND the question stem; when evidence is weak
 *  the card says "chapter revision" and offers the other topics instead
 *  of confidently recommending a wrong branch. */
export function TopicRevisionCard({ chapterKey, subtopic, questionText }: {
  chapterKey?: string | null
  subtopic?: string | null
  questionText?: string | null
}) {
  const [hit, setHit] = useState<TopicHit | null>(null)
  const [showAll, setShowAll] = useState(false)
  useEffect(() => {
    if (!chapterKey) return
    let live = true
    Promise.all([loadSubjectChapters(chapterKey), import('@/lib/mindmaps/match')])
      .then(([chapters, m]) => {
        if (live) setHit(m.topicBranchIn(chapters, chapterKey, subtopic, questionText))
      })
      .catch(() => {})
    return () => { live = false }
  }, [chapterKey, subtopic, questionText])
  if (!hit) return null
  const { chapter, branch, confidence, alternatives } = hit
  const confident = confidence !== 'chapter'
  const points = showAll ? branch.points : branch.points.slice(0, 8)
  return (
    <div className="mt-4 rounded-[1.5rem] border border-violet-400/40 bg-violet-500/[0.07] p-4 text-card-foreground sm:p-5">
      <p className="flex flex-wrap items-center gap-2 text-xs font-bold uppercase tracking-wider text-violet-700 dark:text-violet-300">
        <Network className="h-4 w-4" />
        {confident ? 'Revise this exact topic — detailed notes' : 'Chapter revision — detailed notes'}
      </p>
      <p className="mt-1.5 font-display text-base font-bold">
        {branch.title} <span className="text-sm font-medium text-muted-foreground">· {chapter.title}</span>
      </p>
      {!confident && (
        <p className="mt-1 text-xs text-muted-foreground">
          This question&apos;s topic tag is generic, so start here — or pick the exact topic:
        </p>
      )}
      <ul className="mt-2 space-y-1.5 text-sm leading-relaxed">
        {points.map((p) => (
          <li key={p} className="flex gap-2">
            <span aria-hidden className="text-violet-500">▸</span>
            <span className="min-w-0 break-words"><MathText text={p} /></span>
          </li>
        ))}
      </ul>
      {branch.points.length > 8 && (
        <button type="button" onClick={() => setShowAll((v) => !v)} aria-expanded={showAll}
          className="mt-2.5 inline-flex min-h-10 items-center gap-1 rounded-full px-3 text-sm font-semibold text-violet-700 transition hover:bg-violet-500/10 dark:text-violet-300">
          {showAll ? 'Show less' : `Show all ${branch.points.length} points`}
          <ChevronDown className={`h-4 w-4 transition ${showAll ? 'rotate-180' : ''}`} />
        </button>
      )}
      {chapter.traps.slice(0, 3).map((trap) => (
        <p key={trap} className="mt-2 text-xs text-rose-700 dark:text-rose-300">⚠ Trap: {trap}</p>
      ))}
      {!confident && alternatives.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {alternatives.map((a) => (
            <button key={a.title} type="button" onClick={() => navigate(mindmapUrl(chapter.chapterKey, a.title))}
              className="min-h-10 rounded-full border border-violet-400/40 bg-card px-3 py-1.5 text-xs font-medium transition hover:bg-violet-500/10">
              {a.title}
            </button>
          ))}
        </div>
      )}
      <button type="button" onClick={() => navigate(mindmapUrl(chapter.chapterKey, branch.title))}
        className="mt-3 inline-flex min-h-10 items-center gap-1.5 rounded-full border border-violet-400/50 bg-card px-4 text-sm font-semibold text-violet-700 transition hover:bg-violet-500/10 dark:text-violet-300">
        <Network className="h-4 w-4" /> Open full chapter mind map
      </button>
    </div>
  )
}
