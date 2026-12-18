import { dbClient } from '@/lib/db'
import { jsonError } from '@/lib/auth'
import { assessPaper } from '@/lib/exam'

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
export async function GET() {
  try {
    const prisma = dbClient()

    const rows = await prisma.question.groupBy({
      by: ['sourceYear', 'sourceDate', 'sourceShift', 'subjectId'],
      where: {
        verificationStatus: { not: 'rejected' },
        sourceYear: { not: null },
        sourceShift: { not: null },
      },
      _count: { _all: true },
    })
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
      p.subjects[sk] = (p.subjects[sk] ?? 0) + r._count._all
      p.total += r._count._all
      papers.set(key, p)
    }

    return Response.json({
      papers: [...papers.values()]
        .sort((a, b) => (b.year - a.year) || a.date.localeCompare(b.date) || a.shift.localeCompare(b.shift))
        .map((p) => {
          // Honest paper-shape assessment: incomplete (<70 / below the
          // year's real total), inflated (>90 / above it — duplicate
          // leakage, seen in some 2021 shifts), optional-numerical rule.
          const assessment = assessPaper(p.year, p.total, p.subjects)
          return { ...p, ...assessment }
        }),
    })
  } catch (err) {
    return jsonError(err)
  }
}
