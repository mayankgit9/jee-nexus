import { NextRequest } from 'next/server'
import { readJsonBody } from '@/lib/jsonBody'
import { requireAdmin, jsonError, HttpError, rateLimit } from '@/lib/auth'
import { restoreBackup } from '@/lib/backup'

export const dynamic = 'force-dynamic'

/**
 * POST /api/admin/backup/restore — admin session ONLY (the cron secret can
 * create backups but can never restore).
 *
 * Body: { key: "jee-backup:v1:...", dryRun?: boolean (default true),
 *         mode?: "merge" | "overwrite" (default "merge"),
 *         confirm?: "RESTORE" (required when dryRun is false) }
 *
 * Always dry-run first: it decrypts + checksum-verifies the backup and
 * reports per-table would-insert counts and missing question-bank FK
 * references without writing. Real restore is merge-only (never deletes);
 * "overwrite" additionally upserts existing rows to backed-up values.
 * See docs/BACKUP.md.
 */
export async function POST(req: NextRequest) {
  try {
    const admin = await requireAdmin()
    await rateLimit(`backup-restore:${admin.id}`, 6, 60 * 60_000)
    const body = (await readJsonBody(req, { allowEmpty: true })) as {
      key?: string
      dryRun?: boolean
      mode?: string
      confirm?: string
    } | null
    if (!body?.key) throw new HttpError(400, 'key is required (see GET /api/admin/backup)')
    const dryRun = body.dryRun !== false // default: dry run
    const mode = body.mode === 'overwrite' ? 'overwrite' : 'merge'
    if (!dryRun && body.confirm !== 'RESTORE') {
      throw new HttpError(400, 'Refusing real restore without confirm:"RESTORE" (run dryRun first)')
    }
    const report = await restoreBackup(body.key, { dryRun, mode })
    return Response.json({ ok: true, report })
  } catch (err) {
    return jsonError(err)
  }
}
