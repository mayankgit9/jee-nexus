import { NextRequest } from 'next/server'
import { readJsonBody } from '@/lib/jsonBody'
import { db } from '@/lib/db'
import { requireAdmin, jsonError, HttpError } from '@/lib/auth'
import type { Prisma, VerificationStatus } from '@prisma/client'

/**
 * GET /api/admin/questions — list with filters + pagination (admin only).
 *   ?id=<questionId> — full single-question fetch (options + answers + solution
 *   body) for the remote enrichment pipeline (sandbox script → admin API).
 * PATCH /api/admin/questions — edit question fields / verify / reject.
 */
export async function GET(req: NextRequest) {
  try {
    await requireAdmin()
    const sp = req.nextUrl.searchParams

    // ---- single-question mode: everything the enrichment prompt needs ----
    const byId = sp.get('id')
    if (byId) {
      const q = await db.question.findUnique({
        where: { id: byId },
        include: {
          subject: { select: { key: true, name: true } },
          chapter: { select: { name: true } },
          options: { orderBy: { idx: 'asc' } },
          solution: true,
        },
      })
      if (!q) throw new HttpError(404, 'Question not found')
      return Response.json({
        question: {
          id: q.id,
          publicId: q.publicId,
          subject: q.subject.name,
          subjectKey: q.subject.key,
          chapter: q.chapter.name,
          type: q.type,
          text: q.text,
          options: q.options.map((o) => ({ idx: o.idx, text: o.text, isCorrect: o.isCorrect })),
          correctOptions: q.correctOptions,
          numericalAnswer: q.numericalAnswer,
          numericalTolerance: q.numericalTolerance,
          sourceExam: q.sourceExam,
          sourceYear: q.sourceYear,
          sourceShift: q.sourceShift,
          solution: q.solution
            ? {
                id: q.solution.id,
                keyConcept: q.solution.keyConcept,
                formulas: q.solution.formulas,
                body: q.solution.body,
                commonMistakes: q.solution.commonMistakes,
                verification: q.solution.verification,
              }
            : null,
        },
      })
    }

    const page = Math.max(1, Number(sp.get('page') ?? 1))
    const status = sp.get('status') ?? undefined
    const search = sp.get('search') ?? undefined
    const subject = sp.get('subject') ?? undefined
    const pageSize = 20

    const where: Prisma.QuestionWhereInput = {}
    if (status && ['imported', 'needs_review', 'verified', 'rejected'].includes(status)) {
      where.verificationStatus = status as VerificationStatus
    }
    if (subject && ['physics', 'chemistry', 'mathematics'].includes(subject)) {
      where.subject = { key: subject }
    }
    if (search) {
      where.OR = [
        { text: { contains: search } },
        { publicId: { contains: search } },
      ]
    }

    const [total, questions] = await Promise.all([
      db.question.count({ where }),
      db.question.findMany({
        where,
        include: {
          subject: { select: { key: true } },
          chapter: { select: { name: true } },
          options: { orderBy: { idx: 'asc' } },
          solution: { select: { id: true, isAiGenerated: true } },
          _count: { select: { reports: { where: { status: 'open' } }, images: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ])

    return Response.json({
      total,
      page,
      pageCount: Math.max(1, Math.ceil(total / pageSize)),
      questions: questions.map((q) => ({
        id: q.id,
        publicId: q.publicId,
        subject: q.subject.key,
        chapter: q.chapter.name,
        type: q.type,
        text: q.text.slice(0, 300),
        fullText: q.text,
        options: q.options.map((o) => ({ idx: o.idx, text: o.text, isCorrect: o.isCorrect })),
        correctOptions: Array.isArray(q.correctOptions) ? (q.correctOptions as number[]) : null,
        numericalAnswer: q.numericalAnswer,
        numericalTolerance: q.numericalTolerance,
        difficulty: q.difficulty,
        sourceYear: q.sourceYear,
        sourceShift: q.sourceShift,
        sourceReference: q.sourceReference,
        verificationStatus: q.verificationStatus,
        hasSolution: !!q.solution,
        solutionIsAi: q.solution?.isAiGenerated ?? null,
        openReports: q._count.reports,
        imageCount: q._count.images,
        createdAt: q.createdAt,
      })),
    })
  } catch (err) {
    return jsonError(err)
  }
}

const EDITABLE_STATUSES = ['imported', 'needs_review', 'verified', 'rejected']

export async function PATCH(req: NextRequest) {
  try {
    await requireAdmin()
    const body = await readJsonBody(req)
    const id = String(body.id ?? '')
    if (!id) throw new HttpError(400, 'id is required')

    const question = await db.question.findUnique({ where: { id } })
    if (!question) throw new HttpError(404, 'Question not found')

    const data: Prisma.QuestionUpdateInput = {}
    // options swap is staged and applied atomically in the final update below
    let pendingOptions: Prisma.QuestionUpdateInput['options'] | undefined

    if (body.verificationStatus !== undefined) {
      const s = String(body.verificationStatus)
      if (!EDITABLE_STATUSES.includes(s)) throw new HttpError(400, 'Invalid verificationStatus')
      data.verificationStatus = s as VerificationStatus
      // Verifying a solution stamps the verification time and clears the AI flag requirement
      if (s === 'verified') {
        await db.solution.updateMany({ where: { questionId: id }, data: { verifiedAt: new Date() } })
      }
    }
    if (body.text !== undefined) {
      const t = String(body.text)
      if (t.trim().length < 10) throw new HttpError(400, 'Question text too short')
      data.text = t
    }
    if (body.difficulty !== undefined) {
      if (!['easy', 'medium', 'hard'].includes(body.difficulty)) throw new HttpError(400, 'Invalid difficulty')
      data.difficulty = body.difficulty
    }
    // chapter remap (taxonomy repair): validate the chapter exists AND its
    // subject matches the question's subject — cross-subject mapping is how
    // the corpus migration mis-filed 173 physics questions under
    // chemistry/math chapters (subject split mismatched the year cards).
    if (body.chapterKey !== undefined) {
      const chapter = await db.chapter.findUnique({ where: { key: String(body.chapterKey) } })
      if (!chapter) throw new HttpError(400, 'Unknown chapterKey')
      const subject = await db.subject.findUnique({ where: { id: question.subjectId } })
      if (subject && chapter.subjectId !== subject.id) {
        throw new HttpError(400, `chapterKey "${chapter.key}" belongs to a different subject than ${question.publicId} (${subject.key})`)
      }
      data.chapter = { connect: { id: chapter.id } }
    }
    if (body.sourceYear !== undefined) data.sourceYear = body.sourceYear ? Number(body.sourceYear) : null
    if (body.sourceDate !== undefined) data.sourceDate = body.sourceDate || null
    if (body.sourceShift !== undefined) data.sourceShift = body.sourceShift || null
    if (body.sourceQuestionNumber !== undefined) {
      data.sourceQuestionNumber = body.sourceQuestionNumber ? Number(body.sourceQuestionNumber) : null
    }
    if (body.tags !== undefined) {
      if (!Array.isArray(body.tags) || body.tags.some((t) => typeof t !== 'string')) {
        throw new HttpError(400, 'tags must be an array of strings')
      }
      data.tags = body.tags.slice(0, 20)
    }
    if (body.sourceReference !== undefined) data.sourceReference = body.sourceReference || null

    // Options replacement (full set, with isCorrect flags)
    // 2026-12-15 bug-hunt fix: the old flow ran `deleteMany` here and then
    // re-read options from the DB to validate `correctOptions` — a combined
    // options+correctOptions PATCH left the question with ZERO options when
    // validation threw (data loss). Now: validate against the INCOMING list,
    // and swap delete/create inside the single final `question.update`.
    if (Array.isArray(body.options)) {
      const options = body.options as { text: string; isCorrect?: boolean }[]
      if (options.length < 2) throw new HttpError(400, 'Need at least 2 options')
      pendingOptions = {
        deleteMany: {},
        create: options.map((o, idx) => ({ idx, text: String(o.text), isCorrect: !!o.isCorrect })),
      }
      if (body.correctOptions !== undefined && Array.isArray(body.correctOptions)) {
        // correctOptions must reference idx within the NEW options list
        for (const c of body.correctOptions) {
          if (!options.some((_, idx) => idx === c)) throw new HttpError(400, `correctOption ${c} out of range`)
        }
        const correct = [...new Set(body.correctOptions as number[])]
        if (question.type === 'mcq_single' && correct.length !== 1) throw new HttpError(400, 'mcq_single needs exactly one correct option')
        if (question.type === 'mcq_multi' && correct.length < 2) throw new HttpError(400, 'mcq_multi needs at least two correct options')
        data.correctOptions = correct
        // flags come from the new options themselves
        pendingOptions.create = options.map((o, idx) => ({ idx, text: String(o.text), isCorrect: correct.includes(idx) || !!o.isCorrect }))
      }
    } else if (body.correctOptions !== undefined && Array.isArray(body.correctOptions)) {
      // no options replacement: validate against the EXISTING options in DB
      const opts = await db.questionOption.findMany({ where: { questionId: id } })
      for (const c of body.correctOptions) {
        if (!opts.some((o) => o.idx === c)) throw new HttpError(400, `correctOption ${c} out of range`)
      }
      const correct = [...new Set(body.correctOptions as number[])]
      if (question.type === 'mcq_single' && correct.length !== 1) throw new HttpError(400, 'mcq_single needs exactly one correct option')
      if (question.type === 'mcq_multi' && correct.length < 2) throw new HttpError(400, 'mcq_multi needs at least two correct options')
      data.correctOptions = correct
      // sync option flags
      await db.questionOption.updateMany({ where: { questionId: id }, data: { isCorrect: false } })
      for (const c of correct) {
        await db.questionOption.updateMany({ where: { questionId: id, idx: c }, data: { isCorrect: true } })
      }
    }
    if (pendingOptions) data.options = pendingOptions
    if (body.numericalAnswer !== undefined) {
      const v = String(body.numericalAnswer)
      if (v !== '' && isNaN(Number(v))) throw new HttpError(400, 'numericalAnswer must be numeric')
      data.numericalAnswer = v === '' ? null : Number(v)
    }

    // Solution upsert
    if (body.solution && typeof body.solution === 'object') {
      const s = body.solution as {
        keyConcept?: string; formulas?: string[]; body?: string; commonMistakes?: string
        alternativeMethod?: string; verification?: string; sourceReferences?: string[]
      }
      if (!s.body || s.body.trim().length < 20) throw new HttpError(400, 'Solution body too short')
      const payload = {
        keyConcept: s.keyConcept ?? null,
        formulas: s.formulas ?? [],
        body: s.body,
        commonMistakes: s.commonMistakes ?? null,
        alternativeMethod: s.alternativeMethod ?? null,
        verification: s.verification ?? null,
        sourceReferences: s.sourceReferences ?? [],
      }
      const existing = await db.solution.findUnique({ where: { questionId: id } })
      if (existing) {
        await db.solution.update({ where: { id: existing.id }, data: { ...payload, version: { increment: 1 } } })
      } else {
        await db.solution.create({ data: { questionId: id, ...payload, isAiGenerated: true } })
      }
    }

    await db.question.update({ where: { id }, data })
    return Response.json({ ok: true })
  } catch (err) {
    return jsonError(err)
  }
}

/**
 * DELETE /api/admin/questions — bulk question removal (admin only).
 *
 * Body: { confirm: 'DELETE ALL QUESTIONS' }  — remove EVERY question
 *    or { confirm: 'DELETE', prefix: 'PYQ' } — remove by publicId prefix
 *    or { confirm: 'DELETE', sourceYear: 2019 } — remove by source year
 *
 * The explicit confirm phrase makes accidental mass deletion impossible via
 * a stray request. Returns exact counts; attempts, hints, bookmarks and
 * reports referencing the removed questions are cascade-deleted by the
 * schema, so use this only for full corpus replacement cycles.
 */
export async function DELETE(req: NextRequest) {
  try {
    await requireAdmin()
    const body = (await readJsonBody(req)) as { confirm?: string; prefix?: string; sourceYear?: number }
    if (body.confirm !== 'DELETE' && body.confirm !== 'DELETE ALL QUESTIONS') {
      throw new HttpError(400, 'confirm phrase missing — send { confirm: "DELETE ALL QUESTIONS" }')
    }
    const where: Prisma.QuestionWhereInput = {}
    if (body.sourceYear !== undefined) {
      where.sourceYear = Number(body.sourceYear)
    }
    if (body.prefix !== undefined) {
      if (typeof body.prefix !== 'string' || body.prefix.length < 2) {
        throw new HttpError(400, 'prefix must be a string of at least 2 characters')
      }
      where.publicId = { startsWith: body.prefix }
    }
    if (body.confirm !== 'DELETE ALL QUESTIONS' && !body.prefix && body.sourceYear === undefined) {
      throw new HttpError(400, 'provide prefix or sourceYear, or confirm: "DELETE ALL QUESTIONS"')
    }
    // children WITHOUT onDelete cascade must go first
    await db.report.deleteMany({ where: { question: where } })
    await db.attempt.deleteMany({ where: { question: where } })
    await db.bookmark.deleteMany({ where: { question: where } })
    await db.examQuestion.deleteMany({ where: { question: where } })
    const result = await db.question.deleteMany({ where })
    return Response.json({ ok: true, deleted: result.count })
  } catch (err) {
    return jsonError(err)
  }
}
