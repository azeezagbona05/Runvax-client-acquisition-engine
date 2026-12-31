# Release, rollback and recovery

## Before a release that has a migration
1. `./scripts/backup-db.sh`, then `./scripts/restore-drill.sh <that file>`. Stop if either fails.
2. Apply the migration (`prisma/migrations/<n>/migration.sql`). All are additive: the running code keeps working.
3. Add the number and date to the ledger below.
4. Deploy (merge to `main` of the deploy repository).
5. Check `https://runvax.com/api/health` answers `{"ok":true}`, sign in, and send one test email.

## Rolling back
- Code: in Vercel, promote the previous deployment (Deployments → ⋯ → Promote). No rebuild needed.
- Database: additive migrations can stay. `down.sql` drops the new columns **and their data**; use it only if the column itself is the fault.
- Data loss: restore into a new database first, check it, then point `DATABASE_URL` at it. Never restore over the live one.

## Migration ledger (production)
Migrations are applied by hand, so this table is the record. Earlier ones: applied before this ledger started.

| Migration | Applied | Note |
|---|---|---|
| 65_business_billing | 2026-12-27 | |
| 66_org_account_records | 2026-12-30 | went live with PR #45; confirmed on the database |
| 67_launch_hardening | 2026-12-30 | |
| 71_mcp_connections | **not applied** | six new tables; needed before `MCP_CONNECTIONS=1` (docs/mcp/README.md) |

## Monitoring
- Point an uptime monitor at `/api/health` (503 = database unreachable).
- Scheduled jobs live on cron-job.org. `/api/cron/crm-reminders` must run every 15 minutes. The admin Overview lists every job, how often it should run and which are late; `/api/health` with the `CRON_SECRET` bearer header answers 503 when one is.
- With `Authorization: Bearer $CRON_SECRET` it also returns 503 when a scheduled job has not run for 48 hours.
- Alerts (failed payments, unstoppable renewals, send failures) are emailed to `ADMIN_EMAILS` through `SMTP_*`.

## Daily off-site backup (to set up)
Run on a machine that is always on, with `BACKUP_PASSPHRASE` and `BACKUP_UPLOAD` set:
`0 2 * * * cd <project> && ./scripts/backup-db.sh >> ~/runvax-backup.log 2>&1`
