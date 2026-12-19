import { db } from '@/lib/db'
import { jsonError } from '@/lib/auth'
import { canonicalPyqCounts } from '@/lib/canonicalPyq'
import { CANONICAL_CHAPTER_COUNTS, CANONICAL_SUBTOPIC_COUNTS } from '@/lib/canonicalChapterCounts'

/** Subjects + chapters with canonical question counts (taxonomy for filters
 * & browsing), plus distinct subtopics per chapter for the custom test
 * builder's topic filter.
 * Counts are canonical (13,950 manifest questions), NOT DB row counts —
 * the DB also holds legacy duplicates and row counts made hero/library
 * totals disagree. Chapter/subtopic counts are static generated maps:
 * a 13,950-id IN groupBy blew the Workers CPU budget mid-response. */
let taxonomyCache: { at: number; body: unknown } | null = null
// no-store (was s-maxage + stale-while-revalidate): edge/SW stale copies of
// this payload are exactly how the hero kept showing the pre-canonical
// 14,673 total after the API already returned 4,650/subject. Counts here
// are static manifest numbers, so the in-isolate cache above is the only
// cache allowed — it can never resurrect a previous deploy's totals.
const NO_STORE = { 'Cache-Control': 'no-store' }

export async function GET() {
  try {
    if (taxonomyCache && Date.now() - taxonomyCache.at < 120_000) {
      return Response.json(taxonomyCache.body, {
        headers: NO_STORE,
      })
    }
    const canonical = canonicalPyqCounts()
    const subjects = await db.subject.findMany({
      orderBy: { order: 'asc' },
      include: { chapters: { orderBy: { order: 'asc' } } },
    })
    const body = {
      // single canonical bank total — hero, footer, palette all derive from
      // this payload, so they cannot disagree with each other
      total: canonical.total,
      subjects: subjects.map((s) => ({
        key: s.key,
        name: s.name,
        icon: s.icon,
        colorKey: s.colorKey,
        questionCount: canonical.bySubject[s.key] ?? 0,
        chapters: s.chapters.map((c) => ({
          key: c.key,
          name: c.name,
          unit: c.unit,
          questionCount: CANONICAL_CHAPTER_COUNTS[c.key] ?? 0,
          subtopics: CANONICAL_SUBTOPIC_COUNTS[c.key] ?? [],
        })),
      })),
    }
    taxonomyCache = { at: Date.now(), body }
    return Response.json(body, {
      headers: NO_STORE,
    })
  } catch (err) {
    return jsonError(err)
  }
}
