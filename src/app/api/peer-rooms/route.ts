import { NextRequest } from 'next/server'
import { readJsonBody } from '@/lib/jsonBody'
import { db } from '@/lib/db'
import { getSessionUser, jsonError, HttpError, rateLimit, clientIp } from '@/lib/auth'
import { ensurePyqPaperExam } from '@/lib/pyqPaper'
import {
  ROOM_DURATIONS,
  cleanDisplayName,
  createRoom,
  listParticipants,
  roomStatePayload,
} from '@/lib/peerRooms'

/**
 * POST /api/peer-rooms — create a live peer mock room (guest-friendly).
 * Body: { name?, year, date, shift, durationMinutes?, allowInflated? }
 *
 * The paper is the shared deterministic PYQ exam (lib/pyqPaper) — every
 * seat in the room sits exactly the same questions. Returns the room code
 * to share plus the host's one-time seat token (only its hash is stored;
 * the client keeps the token in localStorage).
 */
export async function POST(req: NextRequest) {
  try {
    const user = await getSessionUser().catch(() => null)
    await rateLimit(`peer-room-create:${user?.id ?? clientIp(req)}`, 6, 60_000)
    const body = await readJsonBody(req, { allowEmpty: true })

    const durationMinutes = (ROOM_DURATIONS as readonly number[]).includes(Number(body.durationMinutes))
      ? Number(body.durationMinutes)
      : 180
    const paper = await ensurePyqPaperExam({
      year: Number(body.year),
      date: String(body.date ?? ''),
      shift: String(body.shift ?? ''),
      mode: 'simulated',
      allowInflated: body.allowInflated === true,
      createdById: user?.id ?? null,
    })

    const hostName = cleanDisplayName(body.name, user?.name || user?.username || 'Host')
    const { room, seat, token } = await createRoom({
      examId: paper.examId,
      paperTitle: paper.title,
      durationMinutes,
      hostName,
      hostUserId: user?.id ?? null,
    })
    const participants = await listParticipants(room.id)
    const questionCount = await db.examQuestion.count({ where: { examId: paper.examId } }).catch(() => paper.questionCount)

    return Response.json(
      {
        ...roomStatePayload(room, participants, seat, questionCount),
        participantToken: token,
        warnings: paper.warnings,
      },
      { status: 201 }
    )
  } catch (err) {
    if (err instanceof HttpError) return jsonError(err)
    return jsonError(err)
  }
}
