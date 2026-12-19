import { db } from '@/lib/db'
import { jsonError } from '@/lib/auth'

/** Subjects + chapters with live question counts (taxonomy for filters & browsing).
 * Also returns distinct subtopics per chapter — powers the custom test
 * builder's topic filter (chapter-level "concepts" like "Acid and Base Strength"). */
// In-isolate memo (120s, matching the Cache-Control intent below — the
// header alone is inert on workers.dev with no zone cache in front).
// Taxonomy is fetched on every app load; counts move only during imports.
let taxonomyCache: { at: number; body: unknown } | null = null

export async function GET() {
  try {
    if (taxonomyCache && Date.now() - taxonomyCache.at < 120_000) {
      return Response.json(taxonomyCache.body, {
        headers: { 'Cache-Control': 's-maxage=120, stale-while-revalidate=300' },
      })
    }
    // one groupBy across the whole bank: [chapter, subtopic] -> count
    const subtopicRows = await db.question.groupBy({
      by: ['chapterId', 'subtopic'],
      where: { subtopic: { not: null } },
      _count: { _all: true },
    })
    const subtopicsByChapter = new Map<string, { name: string; questionCount: number }[]>()
    for (const r of subtopicRows) {
      if (!r.subtopic) continue
      const arr = subtopicsByChapter.get(r.chapterId) ?? []
      arr.push({ name: r.subtopic, questionCount: r._count._all })
      subtopicsByChapter.set(r.chapterId, arr)
    }

    const subjects = await db.subject.findMany({
      orderBy: { order: 'asc' },
      include: {
        chapters: {
          orderBy: { order: 'asc' },
          include: { _count: { select: { questions: true } } },
        },
        _count: { select: { questions: true } },
      },
    })
    const body = { subjects: subjects.map((s) => ({
        key: s.key,
        name: s.name,
        icon: s.icon,
        colorKey: s.colorKey,
        questionCount: s._count.questions,
        chapters: s.chapters.map((c) => ({
          key: c.key,
          name: c.name,
          unit: c.unit,
          questionCount: c._count.questions,
          subtopics: (subtopicsByChapter.get(c.id) ?? []).sort(
            (a, b) => b.questionCount - a.questionCount || a.name.localeCompare(b.name)
          ),
        })),
      })) }
    taxonomyCache = { at: Date.now(), body }
    return Response.json(body, {
      headers: { 'Cache-Control': 's-maxage=120, stale-while-revalidate=300' },
    })
  } catch (err) {
    return jsonError(err)
  }
}
