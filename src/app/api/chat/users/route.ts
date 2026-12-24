import { NextRequest } from 'next/server'
import { dbClient } from '@/lib/db'
import { requireUser, jsonError, rateLimit } from '@/lib/auth'

/**
 * GET /api/chat/users?q=... — searchable directory for starting DMs and
 * adding group members. Matches on name OR username only.
 *
 * SECURITY (2026-12-25 audit): this used to match on email substring and
 * return a masked email — an oracle that let any signed-in user probe a
 * victim's recovery email character-by-character (then abuse the old
 * recover endpoint). Emails never ship here in any form now.
 */
export async function GET(req: NextRequest) {
  try {
    const user = await requireUser()
    const q = (req.nextUrl.searchParams.get('q') ?? '').trim().slice(0, 64)
    if (q.length < 2) return Response.json({ users: [] })

    const client = dbClient()
    await rateLimit(`chat-users:${user.id}`, 60, 60 * 1000, client)
    const escaped = q.replace(/[%_\\]/g, '\\$&')
    const rows = (await client.$queryRawUnsafe(
      `select id, name, username
         from app_users
        where id <> $1
          and (name ilike $2 or username ilike $2)
        order by (case when lower(name) like $3 or lower(username) like $3 then 0 else 1 end),
                 created_at desc
        limit 10`,
      user.id,
      `%${escaped}%`,
      `${escaped.toLowerCase()}%`
    )) as { id: string; name: string | null; username: string }[]

    return Response.json({
      users: rows.map((u) => ({ id: u.id, name: u.name ?? 'Student', username: u.username, email: `@${u.username}` })),
    })
  } catch (err) {
    return jsonError(err)
  }
}
