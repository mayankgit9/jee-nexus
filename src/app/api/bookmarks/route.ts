import { NextRequest } from 'next/server'
import { readJsonBody } from '@/lib/jsonBody'
import { db } from '@/lib/db'
import { requireUser, jsonError, HttpError, rateLimit } from '@/lib/auth'
import { publicQuestionSelect, toPublicQuestion } from '@/lib/questions'

/** List bookmarks (with question data) */
export async function GET() {
  try {
    const user = await requireUser()
    const bookmarks = await db.bookmark.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: 'desc' },
      // Slim public select: the old include fetched option isCorrect and
      // solution-kind images through the Worker on every list (stripped
      // only at serialization). Answers never transit now.
      select: {
        id: true,
        createdAt: true,
        question: { select: publicQuestionSelect(user.id) },
      },
      take: 200,
    })
    return Response.json({
      bookmarks: bookmarks.map((b) => ({
        id: b.id,
        createdAt: b.createdAt,
        question: toPublicQuestion(b.question),
      })),
    })
  } catch (err) {
    return jsonError(err)
  }
}

/** Toggle bookmark for a question */
export async function POST(req: NextRequest) {
  try {
    const user = await requireUser()
    await rateLimit(`bookmarks:${user.id}`, 60, 60_000)
    const { questionId } = await readJsonBody(req)
    if (!questionId) throw new HttpError(400, 'questionId is required')

    const question = await db.question.findUnique({ where: { id: String(questionId) } })
    if (!question) throw new HttpError(404, 'Question not found')

    const existing = await db.bookmark.findUnique({
      where: { userId_questionId: { userId: user.id, questionId: String(questionId) } },
    })
    if (existing) {
      await db.bookmark.delete({ where: { id: existing.id } })
      return Response.json({ bookmarked: false })
    }
    await db.bookmark.create({ data: { userId: user.id, questionId: String(questionId) } })
    return Response.json({ bookmarked: true })
  } catch (err) {
    return jsonError(err)
  }
}
