import { NextRequest } from 'next/server'
import { readJsonBody } from '@/lib/jsonBody'
import { db } from '@/lib/db'
import { getSessionUser, jsonError, HttpError, rateLimit, clientIp } from '@/lib/auth'
import {
  cleanDisplayName,
  getRoomByCode,
  joinRoom,
  listParticipants,
  normalizeRoomCode,
  roomStatePayload,
} from '@/lib/peerRooms'

/**
 * POST /api/peer-rooms/join { code, name? } — take a seat in a room
 * (guest-friendly; joining a live room is allowed, the shared deadline
 * still applies). Returns the seat token once; only its hash is stored.
 * A signed-in user who already holds a seat gets that seat back with a
 * rotated token instead of a duplicate.
 */
export async function POST(req: NextRequest) {
  try {
    await rateLimit(`peer-room-join:${clientIp(req)}`, 20, 60_000)
    const body = await readJsonBody(req, { allowEmpty: true })
    const code = normalizeRoomCode(body.code)
    if (code.length !== 6) throw new HttpError(400, 'Enter the 6-character room code.')
    const room = await getRoomByCode(code)
    if (!room) throw new HttpError(404, 'No room with that code — check it and try again.')

    const user = await getSessionUser().catch(() => null)
    const displayName = cleanDisplayName(body.name, user?.name || user?.username || 'Student')
    const { seat, token } = await joinRoom(room, { displayName, userId: user?.id ?? null })
    const participants = await listParticipants(room.id)
    const questionCount = await db.examQuestion.count({ where: { examId: room.exam_id } }).catch(() => null)

    return Response.json({
      ...roomStatePayload(room, participants, seat, questionCount),
      participantToken: token,
    })
  } catch (err) {
    return jsonError(err)
  }
}
