import { db } from '@/lib/db'
import { jsonError } from '@/lib/auth'

/** Subjects + chapters with live question counts (taxonomy for filters & browsing).
 * Also returns distinct subtopics per chapter — powers the custom test
 * builder's topic filter (chapter-level "concepts" like "Acid and Base Strength"). */
export async function GET() {
  try {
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
    return Response.json(
      { subjects: subjects.map((s) => ({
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
      })) },
      {
        // taxonomy is read-mostly (counts move only during imports); a short
        // CDN cache keeps the homepage/filters fast without stale risk
        headers: { 'Cache-Control': 's-maxage=120, stale-while-revalidate=300' },
      }
    )
  } catch (err) {
    return jsonError(err)
  }
}
