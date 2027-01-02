import { NextRequest } from 'next/server'
import { readJsonBody } from '@/lib/jsonBody'
import { getSessionUser, jsonError, HttpError, rateLimit, clientIp } from '@/lib/auth'
import { selectRandomQuestions } from '@/lib/questions'

/** Random practice selection with filters + repeat avoidance.
 *  2026-12-15 bug-hunt hardening: guest practice is a product feature, but
 *  the endpoint now rate-limits (per-IP — it runs an ORDER BY random() scan,
 *  previously the heaviest unthrottled public query) and caps client-supplied
 *  arrays (a hand-crafted 100k-element excludeQuestionIds was a Postgres
 *  parameter-limit DoS vector). */
export async function POST(req: NextRequest) {
  try {
    const user = await getSessionUser()
    await rateLimit(`random:${user?.id ?? clientIp(req)}`, 30, 60_000)

    const body = await readJsonBody(req, { allowEmpty: true })
    if (body.count !== undefined && (!Number.isFinite(Number(body.count)) || Number(body.count) < 1)) {
      throw new HttpError(400, 'count must be a positive number')
    }

    // client-supplied arrays are untrusted — cap before they reach the SQL
    // NOT IN list (a hand-crafted 100k-element excludeQuestionIds was a
    // Postgres parameter-limit DoS vector)
    const parseStrArray = (v: unknown, cap = 500): string[] | undefined =>
      Array.isArray(v) && v.length ? v.map(String).slice(0, cap) : undefined
    const parseNumArray = (v: unknown, cap = 500): number[] | undefined =>
      Array.isArray(v) && v.length ? v.map(Number).filter((n) => !isNaN(n)).slice(0, cap) : undefined

    const questions = await selectRandomQuestions({
      subject: body.subject ? String(body.subject) : undefined,
      chapterKeys: parseStrArray(body.chapterKeys, 100),
      years: parseNumArray(body.years, 100),
      difficulties: parseStrArray(body.difficulties, 10),
      types: parseStrArray(body.types, 10),
      count: body.count ? Number(body.count) : 1,
      excludeQuestionIds: parseStrArray(body.excludeQuestionIds),
      userId: user?.id,
      includeAttempted: body.includeAttempted === true,
    })

    if (questions.length === 0) {
      return Response.json(
        { questions: [], message: 'No questions match these filters. Try widening your selection.' },
        { status: 200 }
      )
    }
    return Response.json({ questions })
  } catch (err) {
    return jsonError(err)
  }
}
