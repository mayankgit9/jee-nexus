import { NextRequest } from 'next/server'
import { dbClient } from '@/lib/db'
import { getSessionUser, jsonError, HttpError, rateLimit, clientIp } from '@/lib/auth'
import { publicQuestionSelect, toPublicQuestion } from '@/lib/questions'

/** Question detail by publicId or internal id (no answers leaked — the
 *  slim select doesn't even fetch correctOptions / option isCorrect) */
export async function GET(req: NextRequest) {
  try {
    const publicId = req.nextUrl.searchParams.get('publicId')
    const id = req.nextUrl.searchParams.get('id')
    // Batch mode (?ids=a,b,c, capped): the Notes smart notebook fetches
    // noted-but-not-bookmarked questions in one request. Same slim public
    // select as single mode — answers are never fetched, let alone sent.
    const idsParam = req.nextUrl.searchParams.get('ids')
    if (idsParam) {
      const ids = [...new Set(idsParam.split(',').map((x) => x.trim()).filter(Boolean))].slice(0, 100)
      if (ids.length === 0 || ids.some((x) => x.length > 64)) {
        throw new HttpError(400, 'Invalid question ids')
      }
      const user = await getSessionUser()
      await rateLimit(`qdetail:${user?.id ?? clientIp(req)}`, 120, 60_000)
      const rows = await dbClient().question.findMany({
        where: { id: { in: ids }, verificationStatus: { not: 'rejected' } },
        select: publicQuestionSelect(user?.id),
      })
      const byId = new Map(rows.map((q) => [q.id, toPublicQuestion(q)]))
      // preserve the caller's order (most recently noted first)
      return Response.json({ questions: ids.flatMap((x) => byId.get(x) ?? []) })
    }
    if (!publicId && !id) throw new HttpError(400, 'publicId is required')
    if ((publicId && publicId.length > 64) || (id && id.length > 64)) {
      throw new HttpError(400, 'Invalid question id')
    }

    const user = await getSessionUser()
    await rateLimit(`qdetail:${user?.id ?? clientIp(req)}`, 120, 60_000)
    const question = await dbClient().question.findUnique({
      where: publicId ? { publicId } : { id: id! },
      select: publicQuestionSelect(user?.id),
    })
    if (!question || question.verificationStatus === 'rejected') {
      throw new HttpError(404, 'Question not found')
    }
    return Response.json({ question: toPublicQuestion(question) })
  } catch (err) {
    return jsonError(err)
  }
}
