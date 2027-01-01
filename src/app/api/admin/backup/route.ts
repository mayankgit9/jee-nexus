import { NextRequest } from 'next/server'
import { requireAdmin, jsonError, HttpError, rateLimit, clientIp } from '@/lib/auth'
import {
  bearerMatches,
  createBackup,
  deleteBackupByKey,
  envSecret,
  listBackups,
} from '@/lib/backup'

export const dynamic = 'force-dynamic'

/**
 * Daily user-data backup (see docs/BACKUP.md).
 *
 * POST   /api/admin/backup  — create a backup now. Auth: admin session OR
 *        `Authorization: Bearer <BACKUP_CRON_SECRET>` (the daily GitHub
 *        Actions cron has no session; same pattern as leaderboard/snapshot).
 * GET    /api/admin/backup  — list backup manifests (counts only, no PII).
 *        Admin session only.
 * DELETE /api/admin/backup?key=jee-backup:v1:... — delete one backup.
 *        Admin session only.
 */
export async function POST(req: NextRequest) {
  try {
    const cronOk = await bearerMatches(
      req.headers.get('authorization'),
      envSecret('BACKUP_CRON_SECRET')
    )
    let trigger = 'cron'
    if (!cronOk) {
      const admin = await requireAdmin() // throws 401/403
      trigger = `admin:${admin.username}`
    }
    // Backup creation is a full-DB scan + KV write: cap it hard.
    await rateLimit(`backup-create:${trigger}:${clientIp(req)}`, 6, 60 * 60_000)
    const manifest = await createBackup(trigger)
    return Response.json({ ok: true, backup: manifest }, { status: 201 })
  } catch (err) {
    return jsonError(err)
  }
}

export async function GET(req: NextRequest) {
  try {
    const admin = await requireAdmin()
    await rateLimit(`backup-list:${admin.id}`, 30, 60_000)
    const backups = await listBackups()
    return Response.json({ backups, count: backups.length })
  } catch (err) {
    return jsonError(err)
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const admin = await requireAdmin()
    await rateLimit(`backup-delete:${admin.id}`, 10, 60 * 60_000)
    const key = req.nextUrl.searchParams.get('key')
    if (!key) throw new HttpError(400, 'key query parameter is required')
    await deleteBackupByKey(key)
    return Response.json({ ok: true, deleted: key })
  } catch (err) {
    return jsonError(err)
  }
}
