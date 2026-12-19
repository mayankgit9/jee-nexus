import { db } from '@/lib/db'
import { requireAdmin, jsonError } from '@/lib/auth'
import { canonicalPyqCounts } from '@/lib/canonicalPyq'

/** GET /api/admin/stats — question bank overview: status pipeline, subjects, years, jobs */
export async function GET() {
  try {
    await requireAdmin()

    // Headline bank counts are canonical manifest counts — the same numbers
    // students see (hero/library). Raw DB row counts include legacy
    // duplicates (14,673 rows vs 13,950 canonical) and made admin disagree
    // with the site; raw rows are still exposed as totals.rawQuestions and
    // the verification pipeline below, which are operational DB truth.
    const canonical = canonicalPyqCounts()
    const [byStatus, totals, jobs] = await Promise.all([
      db.question.groupBy({ by: ['verificationStatus'], _count: { _all: true } }),
      Promise.all([
        db.question.count(),
        db.solution.count(),
        db.questionImage.count(),
        db.user.count(),
        db.attempt.count(),
        db.examAttempt.count(),
        db.report.count({ where: { status: 'open' } }),
        db.bookmark.count(),
      ]),
      db.importJob.findMany({ orderBy: { createdAt: 'desc' }, take: 10 }),
    ])

    const [questionCount, solutionCount, imageCount, userCount, attemptCount, examAttemptCount, openReports, bookmarkCount] = totals

    return Response.json({
      pipeline: Object.fromEntries(byStatus.map((s) => [s.verificationStatus, s._count._all])),
      subjects: ['physics', 'chemistry', 'mathematics'].map((key) => ({ key, count: canonical.bySubject[key] ?? 0 })),
      years: canonical.byYear.map((y) => ({ year: y.year, count: y.total })),
      totals: {
        questions: canonical.total,
        rawQuestions: questionCount,
        solutions: solutionCount,
        images: imageCount,
        users: userCount,
        practiceAttempts: attemptCount,
        examAttempts: examAttemptCount,
        openReports,
        bookmarks: bookmarkCount,
      },
      importJobs: jobs.map((j) => ({
        id: j.id,
        fileName: j.fileName,
        total: j.totalRows,
        inserted: j.inserted,
        duplicates: j.skippedDuplicate,
        rejected: j.rejected,
        status: j.status,
        createdAt: j.createdAt,
      })),
    })
  } catch (err) {
    return jsonError(err)
  }
}
