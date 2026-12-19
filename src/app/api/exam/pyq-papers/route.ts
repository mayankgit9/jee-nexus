import { jsonError } from '@/lib/auth'
import { assessPaper } from '@/lib/exam'
import { canonicalPyqPapers } from '@/lib/canonicalPyq'

/**
 * GET /api/exam/pyq-papers — catalog of original JEE Main papers available as
 * mock tests (user request: "take previous year paper as mock tests, a
 * separate section in mock tests").
 *
 * Counts are canonical manifest counts (canonicalPyqPapers): every real,
 * dated shift paper is its own entry and paper totals sum to the canonical
 * bank total. The old DB-scan catalog (in-isolate 5m + edge
 * stale-while-revalidate) could show short/inflated papers that disagreed
 * with the hero/library totals, and scanning ~15k rows was a Workers CPU
 * hotspot. Public (no auth); starting a paper still requires an account.
 */
export async function GET() {
  try {
    const body = {
      papers: canonicalPyqPapers().map((p) => {
        // Honest paper-shape assessment vs the year's real paper shape.
        const assessment = assessPaper(p.year, p.total, p.subjects)
        return { ...p, ...assessment }
      }),
    }
    return Response.json(body, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    return jsonError(err)
  }
}
