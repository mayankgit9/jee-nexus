import { db } from '@/lib/db'
import { canonicalPyqCounts } from '@/lib/canonicalPyq'
import { CANONICAL_CHAPTER_COUNTS, CANONICAL_SUBTOPIC_COUNTS } from '@/lib/canonicalChapterCounts'
import { STATIC_TAXONOMY } from '@/lib/staticTaxonomy'

/** Subjects + chapters with canonical question counts (taxonomy for filters
 * & browsing), plus distinct subtopics per chapter for the custom test
 * builder's topic filter.
 * Counts are canonical (13,950 manifest questions), NOT DB row counts —
 * the DB also holds legacy duplicates and row counts made hero/library
 * totals disagree. Chapter/subtopic counts are static generated maps:
 * a 13,950-id IN groupBy blew the Workers CPU budget mid-response.
 *
 * Resilience (2026-12-24 outage): the DB only supplies subject/chapter
 * names + order here — everything else is already static. When the
 * database is unreachable (Supabase pooler ENOTFOUND tenant/user, i.e.
 * project paused/deleted or the jee_app role dropped) this route used to
 * 500 and take the homepage hero counts down with it. It now falls back
 * to the static seed taxonomy (identical shape + counts) and retries the
 * DB after a short fallback-cache window, so recovery is automatic. */
let taxonomyCache: { at: number; body: unknown; fallback: boolean } | null = null
// no-store (was s-maxage + stale-while-revalidate): edge/SW stale copies of
// this payload are exactly how the hero kept showing the pre-canonical
// 14,673 total after the API already returned 4,650/subject. Counts here
// are static manifest numbers, so the in-isolate cache above is the only
// cache allowed — it can never resurrect a previous deploy's totals.
const NO_STORE = { 'Cache-Control': 'no-store' }

type SubjectRow = {
  key: string
  name: string
  icon: string | null
  colorKey: string | null
  chapters: readonly { key: string; name: string; unit: string | null }[]
}

function buildBody(subjects: readonly SubjectRow[]) {
  const canonical = canonicalPyqCounts()
  return {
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
}

export async function GET() {
  const ttl = taxonomyCache?.fallback ? 60_000 : 120_000
  if (taxonomyCache && Date.now() - taxonomyCache.at < ttl) {
    return Response.json(taxonomyCache.body, {
      headers: taxonomyCache.fallback
        ? { ...NO_STORE, 'X-Taxonomy-Source': 'static-fallback' }
        : NO_STORE,
    })
  }
  try {
    const subjects = await db.subject.findMany({
      orderBy: { order: 'asc' },
      include: { chapters: { orderBy: { order: 'asc' } } },
    })
    const body = buildBody(subjects)
    taxonomyCache = { at: Date.now(), body, fallback: false }
    return Response.json(body, { headers: NO_STORE })
  } catch (err) {
    const e = err as { name?: string; code?: string; message?: string }
    console.error(
      `[taxonomy] DB unavailable, serving static fallback: ${e?.name ?? 'Error'} ` +
        `code=${e?.code ?? '-'} msg=${String(e?.message ?? err).slice(0, 300)}`,
    )
    const body = buildBody(STATIC_TAXONOMY)
    taxonomyCache = { at: Date.now(), body, fallback: true }
    return Response.json(body, {
      headers: { ...NO_STORE, 'X-Taxonomy-Source': 'static-fallback' },
    })
  }
}
