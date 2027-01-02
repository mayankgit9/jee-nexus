import { NextRequest } from 'next/server'
import { readJsonBody } from '@/lib/jsonBody'
import { db } from '@/lib/db'
import { clientIp,  requireUser, jsonError, HttpError, rateLimit } from '@/lib/auth'

const REASONS = ['incorrect_answer', 'incorrect_solution', 'missing_diagram', 'typo', 'copyright', 'other']

/** GET /api/reports — the caller's own reports with status (closes the feedback loop) */
export async function GET() {
  try {
    const user = await requireUser()
    const reports = await db.report.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: {
        question: { select: { publicId: true, text: true, sourceYear: true } },
      },
    })
    return Response.json({
      reports: reports.map((r) => ({
        id: r.id,
        reason: r.reason,
        details: r.details,
        status: r.status,
        createdAt: r.createdAt,
        question: {
          publicId: r.question.publicId,
          year: r.question.sourceYear,
          snippet: r.question.text.replace(/\$\$?[^$]*\$\$?/g, ' ').replace(/\s+/g, ' ').slice(0, 140),
        },
      })),
    })
  } catch (err) {
    return jsonError(err)
  }
}

/** Report a question (incorrect answer/solution, missing diagram, etc.) */
export async function POST(req: NextRequest) {
  try {
    const user = await requireUser()
    const ip = clientIp(req)
    await rateLimit(`report:${user.id}:${ip}`, 10, 60_000)

    const body = await readJsonBody(req)
    const questionId = String(body.questionId ?? '')
    const reason = String(body.reason ?? '')
    const details = String(body.details ?? '').slice(0, 2000)

    if (!questionId) throw new HttpError(400, 'questionId is required')
    if (!REASONS.includes(reason)) throw new HttpError(400, 'Invalid report reason')

    const question = await db.question.findUnique({ where: { id: questionId } })
    if (!question) throw new HttpError(404, 'Question not found')

    // avoid duplicate open reports by the same user for the same question
    const dup = await db.report.findFirst({
      where: { userId: user.id, questionId, status: 'open' },
    })
    if (dup) return Response.json({ ok: true, message: 'You already have an open report for this question' })

    await db.report.create({ data: { userId: user.id, questionId, reason, details } })

    // Solution-verification workflow link (0019, Part A): a student-reported
    // incorrect solution moves the solution into reported_for_correction so
    // the admin review queue surfaces it with the report attached. The
    // solution itself stays visible (with its status badge) until reviewed.
    if (reason === 'incorrect_solution') {
      await db.solution.updateMany({
        where: { questionId, reviewStatus: { not: 'expert_verified' } },
        data: { reviewStatus: 'reported_for_correction' },
      }).catch(() => {})
    }

    return Response.json({ ok: true })
  } catch (err) {
    return jsonError(err)
  }
}
