import { NextRequest } from 'next/server'
import { readJsonBody } from '@/lib/jsonBody'
import { jsonError, HttpError, rateLimit } from '@/lib/auth'
import {
  effectiveRoomStatus,
  getRoomByCode,
  listParticipants,
  normalizeRoomCode,
  seatForToken,
  updateSeatProgress,
} from '@/lib/peerRooms'

/**
 * POST /api/peer-rooms/[code]/progress { answeredCount, visitedCount,
 * currentOrder } — live-progress heartbeat for the leaderboard. Counts
 * only: answers themselves stay on the client until submit (guest-mock
 * model), so nothing here can leak correctness. Client sends on answer
 * change (debounced) + every ~15s; server caps at 30/min per seat.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  try {
    const code = normalizeRoomCode((await params).code)
    const room = await getRoomByCode(code)
    if (!room) throw new HttpError(404, 'Room not found — it may have expired.')
    const participants = await listParticipants(room.id)
    const seat = seatForToken(participants, req.headers.get('x-peer-token'))
    if (seat.status === 'submitted') return Response.json({ ok: true, submitted: true })
    if (effectiveRoomStatus(room) !== 'live') {
      throw new HttpError(409, 'The test is not live.')
    }
    await rateLimit(`peer-room-progress:${seat.id}`, 30, 60_000)
    const body = await readJsonBody(req, { allowEmpty: true })
    const clamp = (v: unknown) => Math.min(Math.max(Math.round(Number(v)) || 0, 0), 200)
    await updateSeatProgress(seat.id, {
      answeredCount: clamp(body.answeredCount),
      visitedCount: clamp(body.visitedCount),
      currentOrder:
        body.currentOrder === null || body.currentOrder === undefined
          ? null
          : clamp(body.currentOrder),
    })
    return Response.json({ ok: true })
  } catch (err) {
    return jsonError(err)
  }
}
