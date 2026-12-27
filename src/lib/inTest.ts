// JEE NEXUS — server-side "student is giving a live test" guard.
// Shared by every answer-revealing / AI surface (ai-assistant, ai-chat,
// questions/submit reveal, hints, solutions/enrich, mistakes notebook):
// a signed-in student with a live (in_progress, unexpired, NON-paused)
// exam attempt or an unsubmitted live peer-room seat must not reach
// answers, solutions, hints or AI help until they submit. Paused
// self-paced tests are allowed (clock frozen, student left the runner).
// Guests have no attempt rows — assertGuestNotInMock below is their guard.
// DB failures fail OPEN (client flag still applies): an outage must not
// take practice features down for everyone.
import { createHash, timingSafeEqual } from 'crypto'
import { clientIp, getSessionUser, HttpError } from '@/lib/auth'
import { db } from '@/lib/db'
import { guestConfigOf, listPauseStates, verifyGuestToken } from '@/lib/examService'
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

// ---------- Guest mock guard ----------
// Guests have no attempt rows, so assertNotInTest cannot see them: a guest
// mid-sample-mock could open practice in a second tab and reveal the very
// answers being tested via /api/questions/submit or /api/hints. Two
// server-side signals close that path for the questions in the live mock:
//  1. an httpOnly cookie set at guest-mock start (examId + guest token,
//     verified against the hash in the exam config), and
//  2. a salted hash of the starting IP stored in the exam config, so an
//     incognito window on the same connection is covered too.
// The block is narrow: only unauthenticated requests, only questions that
// are in that live ungraded guest mock, only until it is graded or expires.
// Normal guest practice reveal for any other question is untouched.
// Known limit: a second device/network is indistinguishable from a legit
// guest practising, so that path cannot be closed without breaking guest
// practice reveal entirely.

export const GUEST_MOCK_COOKIE = 'jn_guest_mock'

const secureAttr = () => (process.env.NODE_ENV === 'production' ? '; Secure' : '')

export function guestMockCookie(examId: string, token: string, maxAgeSeconds: number): string {
  return `${GUEST_MOCK_COOKIE}=${examId}.${token}; Path=/api; HttpOnly; SameSite=Lax${secureAttr()}; Max-Age=${maxAgeSeconds}`
}

export function clearGuestMockCookie(): string {
  return `${GUEST_MOCK_COOKIE}=; Path=/api; HttpOnly; SameSite=Lax${secureAttr()}; Max-Age=0`
}

/** Salted with the guest token hash so the stored value is not a bare,
 *  brute-forceable IP hash. */
export function hashGuestIp(tokenHash: string, ip: string): string {
  return createHash('sha256').update(`${tokenHash}:${ip}`).digest('hex')
}

function hashEquals(a: string, b: string): boolean {
  const ba = Buffer.from(a)
  const bb = Buffer.from(b)
  return ba.length === bb.length && timingSafeEqual(ba, bb)
}

async function liveGuestExamContains(examId: string, questionId: string): Promise<boolean> {
  const hit = await db.examQuestion.findFirst({
    where: { examId, questionId },
    select: { id: true },
  })
  return !!hit
}

export async function assertGuestNotInMock(req: Request, questionId: string): Promise<void> {
  if (!questionId) return
  try {
    // 1) Cookie signal (same browser).
    const cookieHeader = req.headers.get('cookie') ?? ''
    const raw = cookieHeader
      .split(';')
      .map((c) => c.trim())
      .find((c) => c.startsWith(`${GUEST_MOCK_COOKIE}=`))
      ?.slice(GUEST_MOCK_COOKIE.length + 1)
    if (raw) {
      const dot = raw.indexOf('.')
      const examId = dot > 0 ? raw.slice(0, dot) : ''
      const token = dot > 0 ? raw.slice(dot + 1) : ''
      if (examId && token) {
        const exam = await db.exam.findUnique({ where: { id: examId }, select: { id: true, config: true } })
        const cfg = exam ? guestConfigOf(exam) : null
        if (
          exam && cfg && verifyGuestToken(token, cfg.guestTokenHash) &&
          !cfg.guestGradedAt && Date.now() < new Date(cfg.guestEndsAt).getTime() &&
          (await liveGuestExamContains(exam.id, questionId))
        ) {
          throw new HttpError(403, IN_TEST_MESSAGE)
        }
      }
    }
    // 2) IP signal (same connection, e.g. incognito). Only recent live,
    // ungraded guest mocks are scanned; the set is tiny.
    const ip = clientIp(req)
    if (ip && ip !== 'local') {
      const rows = await db.$queryRaw<{ id: string; config: Record<string, unknown> }[]>`
        select id, config from exams
         where config->>'guest' = 'true'
           and config ? 'guestIpHash'
           and not (config ? 'guestGradedAt')
           and config->>'guestEndsAt' > ${new Date().toISOString()}
         order by created_at desc
         limit 50`
      for (const row of rows) {
        const stored = String(row.config?.guestIpHash ?? '')
        const salt = String(row.config?.guestTokenHash ?? '')
        if (stored && salt && hashEquals(stored, hashGuestIp(salt, ip))) {
          if (await liveGuestExamContains(row.id, questionId)) {
            throw new HttpError(403, IN_TEST_MESSAGE)
          }
        }
      }
    }
  } catch (err) {
    if (err instanceof HttpError) throw err
    console.error(`[inTest] guest-mock check degraded: ${String((err as Error)?.message ?? err).slice(0, 200)}`)
  }
}
