import { NextRequest } from 'next/server'
import { readJsonBody } from '@/lib/jsonBody'
import { db } from '@/lib/db'
import { requireAdmin, jsonError, HttpError } from '@/lib/auth'

/**
 * POST /api/admin/formulas — bulk upsert of formula flashcards (admin only).
 *
 * Body: { cards: [{ subject, chapterKey, topic?, title, formula,
 *                   explanation?, conditions?, units?, tags?, status? }] }
 *
 * Cards are upserted by (subjectKey, chapterKey, title): an existing card
 * with the same identity is updated (keeping its id and student progress),
 * new ones are created. Status defaults to 'published' so cards go live
 * immediately — send status: 'needs_review' to hold a batch back.
 */
interface CardInput {
  subject?: string
  chapterKey?: string
  topic?: string | null
  title?: string
  formula?: string
  explanation?: string
  conditions?: string
  units?: string
  tags?: string[]
  status?: string
}

const SUBJECTS = new Set(['physics', 'chemistry', 'mathematics'])
const STATUSES = new Set(['published', 'needs_review', 'rejected'])

export async function POST(req: NextRequest) {
  try {
    await requireAdmin()
    const body = (await readJsonBody(req, { allowEmpty: true })) as { cards?: CardInput[] }
    const cards = Array.isArray(body.cards) ? body.cards : []
    if (cards.length === 0) throw new HttpError(400, 'cards array is required')
    if (cards.length > 500) throw new HttpError(400, 'max 500 cards per request')

    let inserted = 0
    let updated = 0
    const errors: { index: number; title?: string; error: string }[] = []

    for (let i = 0; i < cards.length; i++) {
      const c = cards[i]
      try {
        const subject = String(c.subject ?? '').trim()
        const chapterKey = String(c.chapterKey ?? '').trim()
        const title = String(c.title ?? '').trim()
        const formula = String(c.formula ?? '').trim()
        if (!SUBJECTS.has(subject)) throw new Error(`invalid subject "${subject}"`)
        if (!chapterKey || !chapterKey.startsWith(subject + ':')) throw new Error(`invalid chapterKey "${chapterKey}"`)
        if (!title || title.length < 3) throw new Error('title missing')
        if (!formula || formula.length < 2) throw new Error('formula missing')
        const status = c.status && STATUSES.has(c.status) ? c.status : 'published'

        const existing = await db.formulaCard.findFirst({
          where: { subjectKey: subject, chapterKey, title },
          select: { id: true },
        })
        const data = {
          subjectKey: subject,
          chapterKey,
          topic: c.topic ? String(c.topic).slice(0, 120) : null,
          title,
          formula,
          explanation: c.explanation ? String(c.explanation) : null,
          conditions: c.conditions ? String(c.conditions) : null,
          units: c.units ? String(c.units) : null,
          tags: (Array.isArray(c.tags) ? c.tags : []) as object,
          status,
        }
        if (existing) {
          await db.formulaCard.update({ where: { id: existing.id }, data })
          updated++
        } else {
          await db.formulaCard.create({ data })
          inserted++
        }
      } catch (e) {
        errors.push({ index: i, title: c.title, error: (e as Error).message })
      }
    }

    return Response.json({ ok: true, total: cards.length, inserted, updated, errors: errors.slice(0, 50) })
  } catch (err) {
    return jsonError(err)
  }
}
