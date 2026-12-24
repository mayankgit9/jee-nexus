# Daily DB backup & restore (user data)

Added 2026-12-24. Code: `src/lib/backup.ts`,
`src/app/api/admin/backup/route.ts`, `src/app/api/admin/backup/restore/route.ts`,
scheduler: `.github/workflows/daily-backup.yml`.

## What is / isn't backed up

Backed up (user-generated state): `app_users` (incl. password hashes),
practice `attempts`, `exam_attempts` + answers, `bookmarks`,
`mistake_entries`, `revision_schedule`/`revision_attempts`,
`saved_test_configs`, `formula_progress`, `chapter_progress`,
`daily_targets`, `reports`, chat (conversations/members/messages/mentions/
reactions), `weekly_winners` — plus the small reference rows their foreign
keys need (subjects, chapters, formula cards, exam patterns, exams,
exam-question id mappings) so a restore into an empty DB satisfies FKs.

NOT backed up: the 13,950-question bank (questions/options/images/solutions/
hints — that lives in this repo/seed), and ephemeral/security rows
(`app_sessions`, `password_resets`, `rate_limit_counters`, `chat_typing`,
and peer mock rooms `peer_rooms`/`peer_room_participants` — ephemeral
rooms that expire within days and hold seat-token hashes; restoring them
would resurrect dead rooms and stale seat credentials).
A restore therefore forces everyone to log in again — intended.

## Storage & encryption

- Cloudflare KV. Uses binding **`BACKUP_KV`** if present, else falls back to
  the existing `NEXT_INC_CACHE_KV` namespace under the isolated
  `jee-backup:v1:` key prefix (R2 is not enabled on this account).
  **Recommended:** create a dedicated namespace so a cache purge can never
  touch backups, and add to `wrangler.jsonc`:
  `bunx wrangler kv namespace create jee-nexus-backups`, then append
  `{ "binding": "BACKUP_KV", "id": "<returned id>" }` to `kv_namespaces`.
  (Not added yet because there is no namespace id to put there; the fallback
  works immediately after deploy.)
- Payload = JSON → gzip → **AES-256-GCM** with the `BACKUP_ENCRYPTION_KEY`
  Worker secret, AAD-bound to the backup key, base64-chunked into 8 MiB KV
  values (`<key>:part:0000…`) under KV's 25 MiB cap. `<key>:manifest`
  (written last = completeness marker) holds only counts/sizes/SHA-256/IV —
  no PII. **Fail-closed:** without `BACKUP_ENCRYPTION_KEY`, backup and
  restore both refuse (503). Password hashes/emails never sit in KV plaintext.
- Retention, pruned after each backup: newest **14** + first backup of each
  month for **90 days**.

## One-time setup (coordinator, before/with deploy)

1. Generate secrets locally (never paste into chat/repo):
   - `openssl rand -base64 32` → `BACKUP_ENCRYPTION_KEY`
     **Store a copy in a password manager.** Lose it and every backup is
     unrecoverable ciphertext — that is the point, and the risk.
   - `openssl rand -hex 32` → `BACKUP_CRON_SECRET`
2. Set both as Worker secrets (`bunx wrangler secret put BACKUP_ENCRYPTION_KEY`,
   same for `BACKUP_CRON_SECRET`) and add `BACKUP_CRON_SECRET` as a GitHub
   Actions repo secret (same value).
3. Optional but recommended: dedicated `BACKUP_KV` namespace (above).
4. Deploy, then trigger once manually (Actions → "Daily DB backup" → Run
   workflow, or the admin POST below) and confirm a 201 + manifest.

Scheduling note: the OpenNext-generated Worker exports no `scheduled`
handler, so a Cloudflare Cron Trigger can't run this in-Worker today; the
GitHub Actions cron (19:30 UTC = 01:00 IST daily) calls the endpoint with the
bearer secret — same pattern as `leaderboard/snapshot`. Any external cron
hitting the same endpoint is an equivalent fallback.

## Endpoints

| Call | Auth | Effect |
|---|---|---|
| `POST /api/admin/backup` | admin session **or** `Bearer BACKUP_CRON_SECRET` | create backup now → 201 + manifest |
| `GET /api/admin/backup` | admin session | list manifests (newest first) |
| `DELETE /api/admin/backup?key=…` | admin session | delete one backup |
| `POST /api/admin/backup/restore` | admin session **only** (cron secret cannot restore) | dry-run / restore |

## Restore procedure

```bash
# 1. List backups, pick a key
curl -b <admin-session-cookie> https://jee-nexus-app.jee-nexus.workers.dev/api/admin/backup

# 2. ALWAYS dry-run first (default): decrypts + checksum-verifies, writes
#    nothing, reports per-table rows/existing/wouldInsert and
#    missingQuestionRefs (question ids referenced by user data that are
#    absent from the current bank — must be 0, else re-seed the bank first)
curl -b <admin-session-cookie> -X POST -H 'content-type: application/json' \
  -d '{"key":"jee-backup:v1:2026-12-25T01-00-00Z"}' \
  https://jee-nexus-app.jee-nexus.workers.dev/api/admin/backup/restore

# 3. Apply (merge: insert missing rows only, never deletes, idempotent)
curl -b <admin-session-cookie> -X POST -H 'content-type: application/json' \
  -d '{"key":"jee-backup:v1:2026-12-25T01-00-00Z","dryRun":false,"confirm":"RESTORE"}' \
  https://jee-nexus-app.jee-nexus.workers.dev/api/admin/backup/restore
```

- `mode:"overwrite"` (with `dryRun:false, confirm:"RESTORE"`) additionally
  upserts existing PKs back to backed-up values — use only when rows were
  corrupted in place. It is per-row, so slower; merge is the default.
- Disaster case (empty/new Supabase): re-seed schema + question bank from
  the repo first, deploy with the same `BACKUP_ENCRYPTION_KEY`, then restore.
  Verify with the dry-run report (`missingQuestionRefs: 0`) before applying,
  and spot-check login + a user's attempts/bookmarks after.
- Unique-conflict rows in merge mode (e.g. same username, different id) are
  skipped and visible as `rows - inserted` in the report — reconcile manually.

## Limits / known edges

- Export paginates 1,000 rows/table; restore merge inserts in 500-row
  batches. Fine at current scale; if attempts grow to ~100k+, watch Workers
  CPU (free-plan) and consider moving to R2 + a dedicated cron Worker.
- KV is eventually consistent: a backup listed seconds after creation may
  briefly 404 on restore from another region. Wait a minute and retry.
- This protects against DB loss/corruption, not against losing the
  Cloudflare account or the encryption key. For real off-site safety,
  periodically download a manifest+parts (admin, via wrangler KV) to
  offline storage — still encrypted, useless without the key.
