import { NextRequest } from 'next/server'
import { db, dbClient } from '@/lib/db'
import { clientIp, hashPassword, hashToken, createSession, rateLimit, jsonError, HttpError } from '@/lib/auth'

export async function POST(req: NextRequest) {
  try {
    const ip = clientIp(req)
    await rateLimit(`reset:${ip}`, 5, 60_000)
    const body = await req.json()
    const token = String(body.token ?? '')
    const password = String(body.password ?? '')
    if (password.length < 8 || password.length > 256) throw new HttpError(400, 'Password must be 8-256 characters')

    // Stored hashed (see lib/auth hashToken); raw fallback covers reset
    // rows created before hashing / by hand — they are single-use anyway.
    const pr =
      (await db.passwordReset.findUnique({ where: { token: hashToken(token) } })) ??
      (await db.passwordReset.findUnique({ where: { token } }))
    if (!pr || pr.usedAt || pr.expiresAt.getTime() < Date.now()) {
      throw new HttpError(400, 'This reset link is invalid or has expired')
    }

    // One client for the whole transaction: through the db Proxy every
    // db.X() in the array would come from a DIFFERENT client (fresh client
    // per access) and the transaction would fail on Workers.
    const prisma = dbClient()
    await prisma.$transaction([
      prisma.user.update({ where: { id: pr.userId }, data: { passwordHash: hashPassword(password) } }),
      prisma.passwordReset.update({ where: { id: pr.id }, data: { usedAt: new Date() } }),
      prisma.session.deleteMany({ where: { userId: pr.userId } }),
    ])
    await createSession(pr.userId)
    return Response.json({ ok: true })
  } catch (err) {
    return jsonError(err)
  }
}
