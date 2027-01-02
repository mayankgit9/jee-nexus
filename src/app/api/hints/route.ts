import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { getSessionUser, jsonError, HttpError, rateLimit } from '@/lib/auth'
import { deriveAndSaveHints, deriveHintsFromSolution } from '@/lib/hints'
import { CURATED_SOLUTIONS } from '@/lib/curatedSolutions'
import { assertGuestNotInMock, assertNotInTest } from '@/lib/inTest'

/**
 * Progressive hints (Part K, migration 0019).
 * GET /api/hints?questionId=…&level=1|2|3
 *
 * Hints are derived from the question's own structured solution (concept →
 * approach → key formula) and never reveal the final answer. The client
 * reveals them one level at a time; usage is recorded with the practice
 * submission (attempts.hints_used) so analytics can show hint dependence.
 * Questions whose solution is still thin honestly return no hints.
 */
export async function GET(req: NextRequest) {
  try {
    const user = await getSessionUser()
    if (user) await assertNotInTest() // no hints mid-test
    if (user) await rateLimit(`hints:${user.id}`, 120, 60_000)
    else await rateLimit(`hints-ip:${req.headers.get('cf-connecting-ip') ?? req.headers.get('x-forwarded-for') ?? 'local'}`, 60, 60_000)

    const questionId = req.nextUrl.searchParams.get('questionId')
    if (!questionId) throw new HttpError(400, 'questionId is required')
    if (!user) await assertGuestNotInMock(req, questionId)
    const level = Math.min(Math.max(Number(req.nextUrl.searchParams.get('level') ?? 3), 1), 3)

    // Always re-derive in memory from the current solution: stored rows from
    // the old derivation could repeat the concept line at every level or
    // leak a one-line solution's answer. Persist only when missing/stale.
    const q = await db.question.findUnique({
      where: { id: questionId },
      select: {
        publicId: true, type: true, subtopic: true,
        chapter: { select: { name: true } },
        solution: { select: { keyConcept: true, formulas: true, body: true, commonMistakes: true } },
      },
    })
    const curated = q && (q.solution?.body ?? '').trim().length < 240 ? CURATED_SOLUTIONS[q.publicId] : undefined
    let hints = q?.solution
      ? deriveHintsFromSolution(
          curated
            ? { keyConcept: curated.keyConcept ?? null, formulas: curated.formulas ?? [], body: curated.body ?? '', commonMistakes: curated.commonMistakes }
            : q.solution,
          { chapterName: q.chapter.name, subtopic: q.subtopic, type: q.type }
        )
      : null
    if (!hints) {
      const stored = await db.questionHint.findUnique({ where: { questionId } })
      hints = stored ? { hint1: stored.hint1, hint2: stored.hint2 ?? '', hint3: stored.hint3 ?? '' } : null
    } else {
      // refresh the stored row in the background of this request when it
      // differs (keeps analytics/admin views consistent, no extra latency
      // on the common path beyond one indexed read)
      const stored = await db.questionHint.findUnique({ where: { questionId }, select: { hint1: true, source: true } })
      if (!stored || stored.source !== 'derived-v2') {
        await deriveAndSaveHints(questionId).catch(() => false)
      }
    }

    if (!hints) {
      return Response.json({
        hints: { hint1: null, hint2: null, hint3: null },
        available: false,
        message: 'No hints for this question yet',
      })
    }

    return Response.json({
      available: true,
      hints: {
        hint1: level >= 1 ? hints.hint1 : null,
        hint2: level >= 2 ? hints.hint2 : null,
        hint3: level >= 3 ? hints.hint3 : null,
      },
    })
  } catch (err) {
    return jsonError(err)
  }
}
