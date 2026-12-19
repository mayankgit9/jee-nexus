import { dbClient } from '@/lib/db'
import { jsonError } from '@/lib/auth'
import { assessPaper, isCanonicalPyqId } from '@/lib/exam'

/**
 * GET /api/exam/pyq-papers — catalog of original JEE Main papers available as
 * mock tests (user request: "take previous year paper as mock tests, a
 * separate section in mock tests").
 *
 * The corpus is built from the original NTA papers: every real,
 * dated shift paper is its own entry — grouped by (sourceYear, sourceDate,
 * sourceShift) with per-subject counts. Public (no auth) so the section
 * renders before login; starting a paper still requires an account.
 */
// Paper catalog changes only on question-bank imports. Cache the computed
// catalog in-isolate for 5 minutes: the uncached query scans the whole
// PYQ bank (up to 30k rows) and was a Workers CPU-limit hotspot.
let catalogCache: { at: number; body: unknown } | null = null
const CATALOG_TTL_MS = 5 * 60 * 1000

export async function GET() {
  try {
    if (catalogCache && Date.now() - catalogCache.at < CATALOG_TTL_MS) {
      return Response.json(catalogCache.body, {
        headers: { 'Cache-Control': 's-maxage=300, stale-while-revalidate=600' },
      })
    }
    const prisma = dbClient()

    // Canonical PYQ ids only: hash-suffixed import duplicates and legacy
    // seed questions share paper coords and inflated some papers to
    // 105-141 questions (2020/2021) while others looked short.
    const all = await prisma.question.findMany({
      where: {
        verificationStatus: { not: 'rejected' },
        sourceYear: { not: null },
        sourceShift: { not: null },
        publicId: { startsWith: 'PYQ' },
      },
      select: { publicId: true, sourceYear: true, sourceDate: true, sourceShift: true, subjectId: true },
      take: 30_000,
    })
    const rows = all.filter((q) => isCanonicalPyqId(q.publicId))
    const subjects = await prisma.subject.findMany({ select: { id: true, key: true } })
    const subjKeyById = new Map(subjects.map((s) => [s.id, s.key]))

    type Paper = {
      year: number
      date: string
      shift: string
      total: number
      subjects: Record<string, number>
    }
    const papers = new Map<string, Paper>()
    for (const r of rows) {
      if (r.sourceYear === null || !r.sourceShift) continue
      const sk = subjKeyById.get(r.subjectId) ?? 'other'
      if (sk === 'other') continue // only the three JEE subjects form papers
      const date = r.sourceDate ? String(r.sourceDate).slice(0, 10) : ''
      const key = `${r.sourceYear}::${date}::${r.sourceShift}`
      const p = papers.get(key) ?? {
        year: r.sourceYear, date, shift: r.sourceShift, total: 0, subjects: {},
      }
      p.subjects[sk] = (p.subjects[sk] ?? 0) + 1
      p.total += 1
      papers.set(key, p)
    }

    const body = {
      papers: [...papers.values()]
        .sort((a, b) => (b.year - a.year) || a.date.localeCompare(b.date) || a.shift.localeCompare(b.shift))
        .map((p) => {
          // Honest paper-shape assessment: incomplete (<70 / below the
          // year's real total), inflated (>90 / above it — duplicate
          // leakage, seen in some 2021 shifts), optional-numerical rule.
          const assessment = assessPaper(p.year, p.total, p.subjects)
          return { ...p, ...assessment }
        }),
    }
    catalogCache = { at: Date.now(), body }
    return Response.json(body, {
      headers: { 'Cache-Control': 's-maxage=300, stale-while-revalidate=600' },
    })
  } catch (err) {
    return jsonError(err)
  }
}
