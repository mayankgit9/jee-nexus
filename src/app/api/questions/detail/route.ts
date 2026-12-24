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
