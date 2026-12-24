import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { jsonError, HttpError } from '@/lib/auth'
import {
  effectiveRoomStatus,
  getRoomByCode,
  listParticipants,
  normalizeRoomCode,
  seatForToken,
} from '@/lib/peerRooms'

/**
 * GET /api/peer-rooms/[code]/paper — the room's questions, WITHOUT answer
 * keys (same public shape as the guest mock start payload). Seat token
 * required; served only once the room is live (or finished, for review of
 * the questions themselves — correct answers come from the submit result).
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  try {
    const code = normalizeRoomCode((await params).code)
    const room = await getRoomByCode(code)
    if (!room) throw new HttpError(404, 'Room not found — it may have expired.')
    const participants = await listParticipants(room.id)
    seatForToken(participants, req.headers.get('x-peer-token'))
    if (effectiveRoomStatus(room) === 'lobby') {
      throw new HttpError(409, 'The host has not started the test yet.')
    }

    const exam = await db.exam.findUnique({
      where: { id: room.exam_id },
      select: {
        id: true, title: true, year: true,
        examQuestions: {
          orderBy: { order: 'asc' },
          select: {
            id: true, order: true, section: true,
            question: {
              select: {
                id: true, publicId: true, type: true, text: true,
                difficulty: true, sourceYear: true, sourceShift: true,
                options: { select: { idx: true, text: true } },
                images: {
                  where: { hidden: false },
                  select: { url: true, altText: true, caption: true, kind: true },
                },
                chapter: { select: { name: true } },
              },
            },
          },
        },
      },
    })
    if (!exam) throw new HttpError(500, 'Room paper could not be loaded')

    return Response.json(
      {
        examId: exam.id,
        title: exam.title,
        year: exam.year,
        endsAt: room.ends_at ? new Date(room.ends_at).toISOString() : null,
        serverNow: new Date().toISOString(),
        questions: exam.examQuestions.map((eq) => ({
          examQuestionId: eq.id,
          order: eq.order,
          section: eq.section,
          question: {
            id: eq.question.id,
            publicId: eq.question.publicId,
            type: eq.question.type,
            text: eq.question.text,
            options: [...eq.question.options].sort((a, b) => a.idx - b.idx).map((o) => ({ idx: o.idx, text: o.text })),
            images: eq.question.images
              .filter((i) => i.kind === 'question')
              .map((i) => ({ url: i.url, altText: i.altText, caption: i.caption ?? undefined })),
            difficulty: eq.question.difficulty,
            chapterName: eq.question.chapter.name,
            sourceYear: eq.question.sourceYear,
            sourceShift: eq.question.sourceShift,
          },
        })),
      },
      { headers: { 'Cache-Control': 'no-store' } }
    )
  } catch (err) {
    return jsonError(err)
  }
}
