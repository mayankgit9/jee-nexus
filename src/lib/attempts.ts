// JEE NEXUS — practice-attempt recording with XP anti-farming.
//
// XP, levels, leagues and the leaderboard are all derived from attempt
// rows (correct*12 + wrong*3), so minting rows is minting XP. The old
// write paths let one account re-submit the SAME question unlimited
// times (60/min via /api/questions/submit, 200-item batches via
// /api/attempts/sync) and farm thousands of XP an hour without solving
// anything new.
//
// Rule: at most ONE counted practice attempt per user + question per IST
// calendar day. Re-answering the same question the same day still grades
// and reveals the solution exactly as before (revision / notebook retry
// UX is untouched) — it just does not mint another XP-bearing row. A
// fresh day counts again, so spaced revision still earns.
//
// The insert is a single INSERT ... SELECT ... WHERE NOT EXISTS so the
// check-and-write is atomic: parallel bursts cannot race past it the
// way a findFirst-then-create would. ON CONFLICT DO NOTHING also makes
// a clientKey collision (retry / another account's key) a quiet
// "not counted" instead of a 500.
import { randomBytes } from 'crypto'
import type { PrismaClient } from '@prisma/client'

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000

/** [start, end) instants of the IST calendar day containing `at`. */
export function istDayBounds(at: Date): { start: Date; end: Date } {
  const ist = new Date(at.getTime() + IST_OFFSET_MS)
  const startUtcMs =
    Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - IST_OFFSET_MS
  return { start: new Date(startUtcMs), end: new Date(startUtcMs + 86_400_000) }
}

export interface PracticeAttemptInput {
  userId: string
  questionId: string
  selectedOptions: number[] | null
  numericalValue: string | null
  isCorrect: boolean | null
  timeSpentSeconds: number
  hintsUsed: number
  clientKey?: string | null
  /** When the attempt happened (offline sync); defaults to now. The
   *  one-per-day rule applies to this instant's IST day. */
  createdAt?: Date
}

/**
 * Record a practice attempt if it is the first counted one for this
 * user + question on its IST day. Returns true when a row was written
 * (XP counts), false when it was a same-day repeat / key collision.
 */
export async function recordPracticeAttempt(
  client: PrismaClient,
  input: PracticeAttemptInput
): Promise<boolean> {
  const createdAt = input.createdAt ?? new Date()
  const { start, end } = istDayBounds(createdAt)
  const id = `att_${randomBytes(12).toString('hex')}`
  const selectedJson =
    input.selectedOptions === null ? null : JSON.stringify(input.selectedOptions)
  const rows = await client.$executeRaw`
    insert into attempts
      (id, user_id, question_id, selected_options, numerical_value,
       is_correct, time_spent_seconds, hints_used, client_key, created_at)
    select ${id}, ${input.userId}, ${input.questionId},
           ${selectedJson}::jsonb, ${input.numericalValue},
           ${input.isCorrect}, ${Math.trunc(input.timeSpentSeconds)},
           ${Math.trunc(input.hintsUsed)}, ${input.clientKey ?? null},
           ${createdAt.toISOString()}::timestamptz
     where not exists (
       select 1 from attempts
        where user_id = ${input.userId}
          and question_id = ${input.questionId}
          and created_at >= ${start.toISOString()}::timestamptz
          and created_at < ${end.toISOString()}::timestamptz
     )
    on conflict do nothing`
  return rows > 0
}
