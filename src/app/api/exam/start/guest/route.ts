import { NextRequest } from 'next/server'
import { readJsonBody } from '@/lib/jsonBody'
import { db } from '@/lib/db'
import { jsonError, HttpError, rateLimit, clientIp } from '@/lib/auth'
import { generateExam, ensureDefaultPatterns, newGuestToken } from '@/lib/examService'
import { guestMockCookie, hashGuestIp } from '@/lib/inTest'
import type { SubjectKey } from '@/lib/types'

/**
 * POST /api/exam/start/guest — start a sample/custom mock WITHOUT an account.
 * Body: { totalQuestions?: 5–30 (default 15), subjectKeys?: [...] }
 *
 * Security shape: IP rate-limited; a fresh Exam row is generated per guest
 * (hidden from the catalog); questions are returned WITHOUT answer keys;
 * the response carries a one-time guest token whose hash lives in the
 * exam config. Grading happens server-side, once, at
 * POST /api/exam/answer/guest-grade. Nothing is saved to any account.
 */
export async function POST(req: NextRequest) {
  try {
    await rateLimit(`guest-mock:${clientIp(req)}`, 6, 60_000)
    await ensureDefaultPatterns()
    const body = await readJsonBody(req, { allowEmpty: true })

    const totalQuestions = Math.min(Math.max(Math.round(Number(body.totalQuestions ?? 15)) || 15, 5), 30)
    const subjectKeys = (Array.isArray(body.subjectKeys) ? body.subjectKeys : [])
      .filter((s: unknown) => ['physics', 'chemistry', 'mathematics'].includes(String(s))) as SubjectKey[]
    const subjects = subjectKeys.length ? subjectKeys : (['physics', 'chemistry', 'mathematics'] as SubjectKey[])
    // ~2 minutes per question, capped — a taster, not a full mock
    const durationMinutes = Math.min(75, Math.max(10, totalQuestions * 2))
    const endsAt = new Date(Date.now() + durationMinutes * 60_000)
    const { token, tokenHash } = newGuestToken()

    const { examId, warnings } = await generateExam({
      title: 'Guest sample mock',
      kind: 'custom',
      composition: 'nta',
      totalQuestions,
      durationMinutes,
      filters: { subjectKeys: subjects },
      publish: false,
      extraConfig: {
        guest: true,
        guestTokenHash: tokenHash,
        guestEndsAt: endsAt.toISOString(),
        guestDurationMinutes: durationMinutes,
        // lets practice/hints refuse answer reveal for this mock's
        // questions from the same connection until graded/expired
        guestIpHash: hashGuestIp(tokenHash, clientIp(req)),
      },
    })

    const exam = await db.exam.findUnique({
      where: { id: examId },
      select: {
        title: true,
        examQuestions: {
          orderBy: { order: 'asc' },
          select: {
            id: true, order: true, section: true,
            question: {
              select: {
                id: true, publicId: true, type: true, text: true,
                difficulty: true, sourceYear: true,
                options: { select: { idx: true, text: true } },
                images: {
                  where: { hidden: false },
                  select: { url: true, altText: true, caption: true, kind: true },
                },
                chapter: { select: { name: true } },
              },
            },
          },
        },
      },
    })
    if (!exam) throw new HttpError(500, 'Guest mock could not be created')

    const res = Response.json({
      guest: true,
      examId,
      guestToken: token,
      title: exam.title,
      durationMinutes,
      endsAt: endsAt.toISOString(),
      serverNow: new Date().toISOString(),
      warnings,
      questions: exam.examQuestions.map((eq) => ({
        examQuestionId: eq.id,
        order: eq.order,
        section: eq.section,
        question: {
          id: eq.question.id,
          publicId: eq.question.publicId,
          type: eq.question.type,
          text: eq.question.text,
          options: [...eq.question.options].sort((a, b) => a.idx - b.idx).map((o) => ({ idx: o.idx, text: o.text })),
          images: eq.question.images
            .filter((i) => i.kind === 'question')
            .map((i) => ({ url: i.url, altText: i.altText, caption: i.caption ?? undefined })),
          difficulty: eq.question.difficulty,
          chapterName: eq.question.chapter.name,
          sourceYear: eq.question.sourceYear,
        },
      })),
    })
    res.headers.append('Set-Cookie', guestMockCookie(examId, token, durationMinutes * 60))
    return res
  } catch (err) {
    return jsonError(err)
  }
}
