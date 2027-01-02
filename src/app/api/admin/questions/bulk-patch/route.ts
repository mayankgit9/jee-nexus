import { NextRequest } from 'next/server'
import { readJsonBody } from '@/lib/jsonBody'
import { db } from '@/lib/db'
import { requireAdmin, jsonError, HttpError } from '@/lib/auth'
import { Prisma } from '@prisma/client'

/**
 * POST /api/admin/questions/bulk-patch — batch field/solution updates by
 * publicId (max 250/request). Only whitelisted fields; solution upserted
 * only when the question has none unless overwriteSolution is set.
 */
export async function POST(req: NextRequest) {
  try {
    await requireAdmin()
    const body = await readJsonBody(req)
    const items = body.items
    if (!Array.isArray(items) || items.length === 0 || items.length > 250)
      throw new HttpError(400, 'items must be an array of 1-250')
    const pids = items.map((i: { publicId: string }) => String(i.publicId))
    const questions = await db.question.findMany({
      where: { publicId: { in: pids } },
      select: { id: true, publicId: true, subjectId: true, solution: { select: { id: true } } },
    })
    const byPid = new Map(questions.map((q) => [q.publicId, q]))
    const chapters = await db.chapter.findMany({ select: { id: true, key: true, subjectId: true } })
    const chapterByKey = new Map(chapters.map((c) => [c.key, c]))
    let updated = 0, solutionsCreated = 0
    const missing: string[] = [], errors: { publicId: string; error: string }[] = []
    for (const item of items) {
      const pid = String(item.publicId)
      const q = byPid.get(pid)
      if (!q) { missing.push(pid); continue }
      try {
        const data: Prisma.QuestionUpdateInput = {}
        if (item.text !== undefined) data.text = String(item.text)
        if (item.type !== undefined) data.type = item.type
        if (item.tags !== undefined) data.tags = item.tags
        if (item.correctOptions !== undefined) data.correctOptions = item.correctOptions
        if (item.numericalTolerance !== undefined) data.numericalTolerance = item.numericalTolerance
        if (item.chapterKey !== undefined) {
          const ch = chapterByKey.get(String(item.chapterKey))
          if (!ch || ch.subjectId !== q.subjectId) throw new Error('chapterKey subject mismatch')
          data.chapter = { connect: { id: ch.id } }
        }
        if (Array.isArray(item.options)) {
          const correct: number[] = item.correctOptions ?? []
          data.options = {
            deleteMany: {},
            create: item.options.map((t: string, idx: number) => ({ idx, text: String(t), isCorrect: correct.includes(idx) })),
          }
        } else if (item.correctOptions !== undefined) {
          await db.questionOption.updateMany({ where: { questionId: q.id }, data: { isCorrect: false } })
          for (const c of item.correctOptions as number[])
            await db.questionOption.updateMany({ where: { questionId: q.id, idx: c }, data: { isCorrect: true } })
        }
        if (Object.keys(data).length) await db.question.update({ where: { id: q.id }, data })
        if (item.solution && !q.solution) {
          const s = item.solution
          await db.solution.create({
            data: {
              questionId: q.id, keyConcept: s.keyConcept ?? null, formulas: s.formulas ?? [],
              body: s.body, commonMistakes: s.commonMistakes ?? null,
              alternativeMethod: s.alternativeMethod ?? null, verification: s.verification ?? null,
              sourceReferences: s.sourceReferences ?? [], isAiGenerated: true,
            },
          })
          solutionsCreated++
        }
        updated++
      } catch (e) {
        errors.push({ publicId: pid, error: (e as Error).message })
      }
    }
    return Response.json({ updated, solutionsCreated, missing, errors })
  } catch (err) {
    return jsonError(err)
  }
}
