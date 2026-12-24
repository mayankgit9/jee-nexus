// JEE NEXUS — server-side "student is giving a live test" guard.
// Shared by every answer-revealing / AI surface (ai-assistant, ai-chat,
// questions/submit reveal, hints, solutions/enrich, mistakes notebook):
// a signed-in student with a live (in_progress, unexpired, NON-paused)
// exam attempt or an unsubmitted live peer-room seat must not reach
// answers, solutions, hints or AI help until they submit. Paused
// self-paced tests are allowed (clock frozen, student left the runner).
// Guests have no attempt rows — the client in-test flag is their guard.
// DB failures fail OPEN (client flag still applies): an outage must not
// take practice features down for everyone.
import { getSessionUser, HttpError } from '@/lib/auth'
import { db } from '@/lib/db'
import { listPauseStates } from '@/lib/examService'
import { userHasLivePeerSeat } from '@/lib/peerRooms'

export const IN_TEST_MESSAGE =
  'This is disabled while you are giving a test. Submit or pause the test to use it again.'

export async function assertNotInTest(clientInTest = false): Promise<void> {
  if (clientInTest) throw new HttpError(403, IN_TEST_MESSAGE)
  let userId: string | null = null
  try {
    userId = (await getSessionUser())?.id ?? null
  } catch {
    return
  }
  if (!userId) return
  try {
    const active = await db.examAttempt.findMany({
      where: { userId, status: 'in_progress', endsAt: { gt: new Date() } },
      select: { id: true },
      take: 10,
    })
    if (active.length > 0) {
      const pausedIds = new Set((await listPauseStates(userId)).map((p) => p.attemptId))
      if (active.some((a) => !pausedIds.has(a.id))) {
        throw new HttpError(403, IN_TEST_MESSAGE)
      }
    }
    if (await userHasLivePeerSeat(userId)) {
      throw new HttpError(403, IN_TEST_MESSAGE)
    }
  } catch (err) {
    if (err instanceof HttpError) throw err
    console.error(`[inTest] active-attempt check degraded: ${String((err as Error)?.message ?? err).slice(0, 200)}`)
  }
}
