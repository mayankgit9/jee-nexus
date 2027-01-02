import type { ChapterNotes } from '../shortNotes'
import { PHYSICS_MINDMAPS } from './physics'
import { CHEMISTRY_MINDMAPS } from './chemistry'
import { MATHEMATICS_MINDMAPS } from './mathematics'
import { topicBranchIn, type TopicHit } from './match'

export type { TopicHit }
export const ALL_MINDMAPS: ChapterNotes[] = [
  ...PHYSICS_MINDMAPS, ...CHEMISTRY_MINDMAPS, ...MATHEMATICS_MINDMAPS,
]
const byKey = new Map(ALL_MINDMAPS.map((c) => [c.chapterKey, c]))
export const mindmapForChapter = (k?: string | null) => (k ? byKey.get(k) ?? null : null)

/** Exact-topic branch for a question (see match.ts for confidence rules). */
export function topicBranchFor(
  chapterKey?: string | null,
  subtopic?: string | null,
  questionText?: string | null
): TopicHit | null {
  return topicBranchIn(ALL_MINDMAPS, chapterKey, subtopic, questionText)
}
export const mindmapUrl = (chapterKey: string, topic?: string | null) =>
  `/mindmaps?chapter=${encodeURIComponent(chapterKey)}${topic ? `&topic=${encodeURIComponent(topic)}` : ''}`
