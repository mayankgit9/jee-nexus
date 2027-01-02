import { NextRequest } from 'next/server'
import { readJsonBody } from '@/lib/jsonBody'
import { dbClient } from '@/lib/db'
import { requireUser, jsonError, HttpError, rateLimit } from '@/lib/auth'
import { dualAnswerTag } from '@/lib/exam'
import { recordPracticeAttempt } from '@/lib/attempts'

/**
 * Offline attempt synchronisation (Part H, migration 0019).
 *
 * POST /api/attempts/sync { attempts: [{ clientKey, questionId, selectedOptions?,
 * numericalValue?, timeSpentSeconds?, hintsUsed?, createdAt? }] }
 *
 * The practice client queues submissions while offline and flushes them
 * here on reconnect in chunks of 50 (lib/offline) — the batch cap matches
 * that chunk size. Every item carries a client-generated key; the unique
 * index on attempts.client_key makes replays idempotent. Grading is NOT
 * trusted from the client: each attempt is re-graded server-side.
 *
 * XP anti-farm (lib/attempts): one counted attempt per question per IST
 * day, same as online submit. A same-day repeat reports 'duplicate' (the
 * client drops it from the queue either way) and mints no XP row. This
 * endpoint was previously the fastest farm on the site: 200-item batches
 * at 30/min, each item a fresh XP-bearing row for the same question.
 */

interface SyncItem {
  clientKey: string
  questionId: string
  selectedOptions?: number[]
  numericalValue?: string
  timeSpentSeconds?: number
  hintsUsed?: number
  createdAt?: string
}

const MAX_BATCH = 50

interface SyncQuestion {
  id: string
  type: string
  correctOptions: unknown
  numericalAnswer: unknown
  numericalTolerance: unknown
  tags: unknown
  _count: { options: number }
}

function isCorrectMcqSingle(selected: number[], correct: number[]): boolean {
  return selected.length === 1 && correct.length === 1 && selected[0] === correct[0]
}
function isCorrectMcqMulti(selected: number[], correct: number[]): boolean {
  if (selected.length !== correct.length) return false
  const s = [...new Set(selected)].sort()
  const c = [...new Set(correct)].sort()
  return s.length === selected.length && s.every((v, i) => v === c[i])
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireUser()
    // Client flushes a max-200 queue as 4 chunks; 10/min leaves headroom
    // for retries without letting sync become a bulk XP hose.
    await rateLimit(`attempts-sync:${user.id}`, 10, 60_000)
    const body = await readJsonBody(req)
    const items: SyncItem[] = Array.isArray(body.attempts) ? body.attempts.slice(0, MAX_BATCH) : []
    if (items.length === 0) throw new HttpError(400, 'attempts array is required')

    const prisma = dbClient()

    // Idempotency pre-check + question fetch: two batched queries total,
    // not one full question row per item.
    const keys = items.map((i) => String(i.clientKey ?? '')).filter((k) => k.length >= 8)
    const questionIds = [...new Set(items.map((i) => String(i.questionId ?? '')).filter(Boolean))]
    const [existing, questions] = await Promise.all([
      keys.length
        ? prisma.attempt.findMany({
            where: { clientKey: { in: keys }, userId: user.id },
            select: { clientKey: true },
          })
        : Promise.resolve([]),
      questionIds.length
        ? prisma.question.findMany({
            where: { id: { in: questionIds } },
            select: {
              id: true,
              type: true,
              correctOptions: true,
              numericalAnswer: true,
              numericalTolerance: true,
              tags: true,
              _count: { select: { options: true } },
            },
          })
        : Promise.resolve([] as SyncQuestion[]),
    ])
    const known = new Set(existing.map((e) => e.clientKey))
    const questionById = new Map<string, SyncQuestion>(questions.map((q) => [q.id, q]))

    const results: { clientKey: string; status: 'synced' | 'duplicate' | 'invalid' }[] = []

    for (const item of items) {
      const clientKey = String(item.clientKey ?? '').slice(0, 64)
      const questionId = String(item.questionId ?? '')
      if (clientKey.length < 8 || !questionId) {
        results.push({ clientKey, status: 'invalid' })
        continue
      }
      if (known.has(clientKey)) {
        results.push({ clientKey, status: 'duplicate' })
        continue
      }
      const question = questionById.get(questionId)
      if (!question) {
        results.push({ clientKey, status: 'invalid' })
        continue
      }

      // ---- server-side re-grade (never trust client grading) ----
      let isCorrect: boolean | null = null
      let selectedOptions: number[] | null = null
      let numericalValue: string | null = null
      if (question.type === 'numerical') {
        const raw = String(item.numericalValue ?? '').trim().slice(0, 32)
        if (raw !== '') {
          numericalValue = raw
          const value = Number(raw)
          if (!isNaN(value) && question.numericalAnswer !== null) {
            const tol = question.numericalTolerance !== null ? Number(question.numericalTolerance) : 0.01
            const dual = dualAnswerTag(question.tags)
            if (dual?.startsWith('dual-answer:')) {
              const spec = dual.slice('dual-answer:'.length)
              isCorrect =
                spec === 'any-non-negative-integer'
                  ? Number.isInteger(value) && value >= 0
                  : spec.split(',').some((a) => Math.abs(value - Number(a)) <= Math.max(tol, 1e-9))
            } else {
              isCorrect = Math.abs(value - Number(question.numericalAnswer)) <= Math.max(tol, 1e-9)
            }
          }
        }
      } else {
        const selected = Array.isArray(item.selectedOptions)
          ? item.selectedOptions.map(Number).filter((n) => !isNaN(n))
          : []
        // Out-of-range indices are invalid, not a free wrong-answer XP row.
        if (selected.some((n) => n < 0 || n >= question._count.options)) {
          results.push({ clientKey, status: 'invalid' })
          continue
        }
        if (selected.length > 0) {
          selectedOptions = selected
          const correct = Array.isArray(question.correctOptions) ? (question.correctOptions as number[]) : []
          const dual = dualAnswerTag(question.tags)
          isCorrect = dual?.startsWith('dual-answer-options:')
            ? selected.length === 1 &&
              dual.slice('dual-answer-options:'.length).split(',').map(Number).includes(selected[0])
            : question.type === 'mcq_single'
              ? isCorrectMcqSingle(selected, correct)
              : isCorrectMcqMulti(selected, correct)
        }
      }

      // Empty items must not mint attempt rows (leaderboard/streak farm),
      // and client createdAt is clamped to the last 48 hours (no
      // backdating into a past leaderboard week or future-dating a
      // streak; 48h still covers a legit offline weekend).
      if (selectedOptions === null && numericalValue === null) {
        results.push({ clientKey, status: 'invalid' })
        continue
      }
      const rawCreated = item.createdAt ? new Date(item.createdAt).getTime() : NaN
      const createdAt = Number.isFinite(rawCreated)
        ? new Date(Math.min(Date.now(), Math.max(Date.now() - 2 * 86_400_000, rawCreated)))
        : new Date()

      const counted = await recordPracticeAttempt(prisma, {
        userId: user.id,
        questionId,
        selectedOptions,
        numericalValue,
        isCorrect,
        timeSpentSeconds: Math.max(0, Math.min(3600, Number(item.timeSpentSeconds ?? 0))),
        hintsUsed: Math.max(0, Math.min(10, Number(item.hintsUsed ?? 0))),
        clientKey,
        createdAt,
      })
      known.add(clientKey)
      // Not counted = same question already counted that IST day (or the
      // clientKey was already claimed): report duplicate so the client
      // clears it from the offline queue instead of retrying forever.
      results.push({ clientKey, status: counted ? 'synced' : 'duplicate' })
    }

    return Response.json({ results, synced: results.filter((r) => r.status === 'synced').length })
  } catch (err) {
    return jsonError(err)
  }
}
