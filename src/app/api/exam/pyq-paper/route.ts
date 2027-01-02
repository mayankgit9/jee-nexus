import { NextRequest } from 'next/server'
import { readJsonBody } from '@/lib/jsonBody'
import { requireUser, jsonError, rateLimit } from '@/lib/auth'
import { ensurePyqPaperExam } from '@/lib/pyqPaper'

/**
 * POST /api/exam/pyq-paper { year, date, shift, mode } — turn an ORIGINAL
 * previous-year JEE Main paper (a real, dated shift) into a startable mock
 * test. Paper assembly lives in src/lib/pyqPaper.ts (shared with peer mock
 * rooms, whose guest hosts create the same deterministic paper exam);
 * this route keeps the signed-in requirement + per-user rate limit.
 */
export async function POST(req: NextRequest) {
  try {
    const user = await requireUser()
    // creating a paper writes Exam + N examQuestions rows — bound per user
    await rateLimit(`pyq-paper:${user.id}`, 12, 60_000)
    const body = await readJsonBody(req)
    const result = await ensurePyqPaperExam({
      year: Number(body.year),
      date: String(body.date ?? ''),
      shift: String(body.shift ?? ''),
      mode: body.mode === 'full' ? 'full' : 'simulated',
      allowInflated: body.allowInflated === true,
      createdById: user.id,
    })
    const { title: _title, ...rest } = result
    return Response.json(rest)
  } catch (err) {
    return jsonError(err)
  }
}
