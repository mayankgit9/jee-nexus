import type { ChapterNotes, NoteBranch } from '../shortNotes'
import { PHYSICS_MINDMAPS } from './physics'
import { CHEMISTRY_MINDMAPS } from './chemistry'
import { MATHEMATICS_MINDMAPS } from './mathematics'

export const ALL_MINDMAPS: ChapterNotes[] = [
  ...PHYSICS_MINDMAPS, ...CHEMISTRY_MINDMAPS, ...MATHEMATICS_MINDMAPS,
]
const byKey = new Map(ALL_MINDMAPS.map((c) => [c.chapterKey, c]))
export const mindmapForChapter = (k?: string | null) => (k ? byKey.get(k) ?? null : null)

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
const STOP = new Set(['and','of','the','in','to','a','an','for','with','by','on','is','as','at','from','or'])
const words = (s: string) => norm(s).split(' ').filter((w) => w.length > 2 && !STOP.has(w))

/** Exact-topic branch for a question: keyword/subtopic match, else best title overlap, else null. */
export function topicBranchFor(chapterKey?: string | null, subtopic?: string | null): { chapter: ChapterNotes; branch: NoteBranch } | null {
  const chapter = mindmapForChapter(chapterKey)
  if (!chapter) return null
  if (!subtopic?.trim()) return { chapter, branch: chapter.branches[0] }
  const sub = norm(subtopic)
  let best: NoteBranch | null = null, bestScore = 0
  for (const b of chapter.branches) {
    let score = 0
    for (const k of b.keywords ?? []) { const nk = norm(k); if (nk && (sub.includes(nk) || nk.includes(sub))) score += 10 + nk.length / 10 }
    const bw = new Set([...words(b.title), ...(b.keywords ?? []).flatMap(words)])
    for (const w of words(subtopic)) if (bw.has(w)) score += 2
    if (norm(b.title) === sub) score += 20
    if (score > bestScore) { bestScore = score; best = b }
  }
  return { chapter, branch: bestScore > 0 && best ? best : chapter.branches[0] }
}
export const mindmapUrl = (chapterKey: string, topic?: string | null) =>
  `/mindmaps?chapter=${encodeURIComponent(chapterKey)}${topic ? `&topic=${encodeURIComponent(topic)}` : ''}`
