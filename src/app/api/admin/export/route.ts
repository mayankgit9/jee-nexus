import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { requireAdmin, jsonError } from '@/lib/auth'

/**
 * GET /api/admin/export — paged full-bank export for QA verification
 * (admin only). Returns everything needed to verify every question
 * server-to-server: text, options WITH isCorrect, answer payloads,
 * solution bodies, image rows. 500 rows/page keeps request count tiny
 * (the free-tier DB flaps under request storms).
 */
export async function GET(req: NextRequest) {
  try {
    await requireAdmin()
    const sp = req.nextUrl.searchParams
    const page = Math.max(1, Number(sp.get('page') ?? 1))
    const pageSize = Math.min(500, Math.max(50, Number(sp.get('pageSize') ?? 500)))
    const year = sp.get('year') ? Number(sp.get('year')) : null

    // ids=1: lightweight bank inventory (publicId + source coords + tags)
    // for repo<->DB reconciliation without paging full question bodies.
    if (sp.get('ids') === '1') {
      const rows = await db.question.findMany({
        select: {
          id: true, publicId: true, sourceYear: true, sourceDate: true,
          sourceShift: true, sourceQuestionNumber: true, tags: true,
          verificationStatus: true, subject: { select: { key: true } },
        },
        orderBy: { publicId: 'asc' },
        take: 30_000,
      })
      return Response.json({
        total: rows.length,
        questions: rows.map((q) => ({ ...q, subjectKey: q.subject.key, subject: undefined })),
      })
    }

    const where = year ? { sourceYear: year } : {}
    const [total, questions] = await Promise.all([
      db.question.count({ where }),
      db.question.findMany({
        where,
        include: {
          subject: { select: { key: true } },
          chapter: { select: { key: true } },
          options: { orderBy: { idx: 'asc' } },
          images: { where: { hidden: false }, orderBy: { order: 'asc' } },
          solution: true,
        },
        orderBy: [{ sourceYear: 'asc' }, { publicId: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ])

    return Response.json({
      page,
      pageSize,
      total,
      pageCount: Math.max(1, Math.ceil(total / pageSize)),
      questions: questions.map((q) => ({
        id: q.id,
        publicId: q.publicId,
        subjectKey: q.subject.key,
        chapterKey: q.chapter.key,
        type: q.type,
        text: q.text,
        options: q.options.map((o) => ({ idx: o.idx, text: o.text, isCorrect: o.isCorrect })),
        correctOptions: q.correctOptions,
        numericalAnswer: q.numericalAnswer === null ? null : Number(q.numericalAnswer),
        numericalTolerance: q.numericalTolerance === null ? null : Number(q.numericalTolerance),
        sourceYear: q.sourceYear,
        verificationStatus: q.verificationStatus,
        images: q.images.map((i) => ({ url: i.url, kind: i.kind, status: i.status })),
        solution: q.solution
          ? {
              body: q.solution.body,
              verification: q.solution.verification,
              isAiGenerated: q.solution.isAiGenerated,
              reviewStatus: q.solution.reviewStatus,
            }
          : null,
      })),
    })
  } catch (err) {
    return jsonError(err)
  }
}
