import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { jsonError, HttpError, rateLimit } from '@/lib/auth'
import {
  getRoomByCode,
  listParticipants,
  normalizeRoomCode,
  roomStatePayload,
  seatForToken,
  startRoom,
} from '@/lib/peerRooms'

/**
 * POST /api/peer-rooms/[code]/start — host only. Sets the one shared
 * server deadline (now + room duration) for every seat. Idempotent:
 * a double-click / second tab returns the already-live room unchanged.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  try {
    const code = normalizeRoomCode((await params).code)
    const room = await getRoomByCode(code)
    if (!room) throw new HttpError(404, 'Room not found — it may have expired.')
    const participants = await listParticipants(room.id)
    const seat = seatForToken(participants, req.headers.get('x-peer-token'))
    if (!seat.is_host) throw new HttpError(403, 'Only the host can start the test.')
    await rateLimit(`peer-room-start:${seat.id}`, 10, 60_000)
    const started = await startRoom(room)
    const questionCount = await db.examQuestion.count({ where: { examId: room.exam_id } }).catch(() => null)
    return Response.json(roomStatePayload(started, participants, seat, questionCount))
  } catch (err) {
    return jsonError(err)
  }
}
