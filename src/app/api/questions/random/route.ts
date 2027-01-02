import { NextRequest } from 'next/server'
import { readJsonBody } from '@/lib/jsonBody'
import { getSessionUser, jsonError, HttpError, rateLimit, clientIp } from '@/lib/auth'
import { selectRandomQuestions, countRandomPool, type RandomFilters } from '@/lib/questions'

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

    const topics = Array.isArray(body.topics)
      ? body.topics
          .slice(0, 200)
          .map((t: unknown) => {
            const o = (t ?? {}) as Record<string, unknown>
            return { chapterKey: String(o.chapterKey ?? '').slice(0, 120), subtopic: String(o.subtopic ?? '').slice(0, 200) }
          })
          .filter((t) => t.chapterKey && t.subtopic)
      : undefined
    const status = ['all', 'fresh', 'correct', 'incorrect'].includes(String(body.status))
      ? (String(body.status) as RandomFilters['status'])
      : undefined
    const filters: RandomFilters = {
      subject: body.subject ? String(body.subject) : undefined,
      subjects: parseStrArray(body.subjects, 3),
      chapterKeys: parseStrArray(body.chapterKeys, 100),
      topics: topics?.length ? topics : undefined,
      years: parseNumArray(body.years, 100),
      shifts: parseStrArray(body.shifts, 2),
      difficulties: parseStrArray(body.difficulties, 10),
      types: parseStrArray(body.types, 10),
      search: body.search ? String(body.search).slice(0, 80) : undefined,
      status,
      count: body.count ? Number(body.count) : 1,
      excludeQuestionIds: parseStrArray(body.excludeQuestionIds),
      userId: user?.id,
      includeAttempted: body.includeAttempted === true,
    }

    // Builder preview: live pool size for the current selection, no draw.
    if (body.preview === true) {
      const poolCount = await countRandomPool(filters)
      return Response.json({ questions: [], poolCount })
    }

    const questions = await selectRandomQuestions(filters)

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
