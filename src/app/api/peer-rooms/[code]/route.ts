import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { jsonError, HttpError } from '@/lib/auth'
import {
  getRoomByCode,
  listParticipants,
  normalizeRoomCode,
  roomStatePayload,
  seatForToken,
  touchSeat,
} from '@/lib/peerRooms'

/**
 * GET /api/peer-rooms/[code] — room state + live leaderboard (poll target,
 * ~every 4s from the client). Requires the seat token in x-peer-token:
 * the code alone is for joining, not for watching. Leaderboard shows
 * answered counts live; scores appear only once a seat submits.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  try {
    const code = normalizeRoomCode((await params).code)
    const room = await getRoomByCode(code)
    if (!room) throw new HttpError(404, 'Room not found — it may have expired.')
    const participants = await listParticipants(room.id)
    const seat = seatForToken(participants, req.headers.get('x-peer-token'))
    void touchSeat(seat.id)
    const questionCount = await db.examQuestion.count({ where: { examId: room.exam_id } }).catch(() => null)
    return Response.json(roomStatePayload(room, participants, seat, questionCount), {
      headers: { 'Cache-Control': 'no-store' },
    })
  } catch (err) {
    return jsonError(err)
  }
}
