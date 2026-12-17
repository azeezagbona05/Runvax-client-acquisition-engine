# Staging readiness, backup and rollout plan (migrations 26-29)

Status: prepared, nothing executed against production. Read-only diagnostics were run against the production server (version, grants, row counts, `COUNT`/`GROUP BY` only; no row contents, no writes). Credentials are never printed or written into this repo.

## 1. Why `mysqldump` cannot authenticate (diagnosed)
| Question | Finding |
|---|---|
| Exact error | `ERROR 2059 (HY000): Authentication plugin 'mysql_native_password' cannot be loaded: ... mysql_native_password.so (no such file)` |
| Credentials? | **Fine.** The same credentials connect through the Prisma/Node driver, which is what the app and `apply-v2-migration.js` use. |
| Host permissions? | Fine. The account is `@'%'` with `ALL PRIVILEGES` on its own database only (`USAGE` globally). |
| SSL? | The server does **not** offer TLS (`--ssl-mode=REQUIRED` fails: "server doesn't support it"; session cipher is empty). Connections, including the app's, are cleartext over the network. |
| Root cause | Client/server plugin mismatch. The account authenticates with `mysql_native_password`; the installed client is **MySQL 9.4**, which removed that plugin. The server is MySQL 8.4.7. |
| Privilege gaps for a dump | No `PROCESS`/`RELOAD`, so a dump must use `--no-tablespaces` and no global locks (`--single-transaction`; all 75 tables are InnoDB). |
| Size | 75 tables, about 25 MB (largest `CachedBusiness` 8.7 MB). A full logical dump takes seconds. |
| Local rehearsal gap | The local test MySQL is 9.4; production is 8.4.7. Rehearse on 8.4 too. |

## 2. Recommended backup and restoration
Two independent copies, because the first is not under our control:
1. **Provider backup (primary, not yet confirmed).** The host is a shared MySQL host. Ask the provider / open the hosting control panel for: automatic daily backups, an on-demand backup or database snapshot, point-in-time restore, and retention period. I cannot see the control panel; **this needs you** (or the provider's support) to confirm and to take one snapshot immediately before the migration window. Record its id/time.
2. **Our own logical dump (secondary).** Install a client that still speaks `mysql_native_password`: `brew install mysql-client@8.4` (the 8.4 client keeps the plugin; this installs a tool only, no production change; needs your OK to install). Then, from a trusted machine:
   `mysqldump --defaults-extra-file=<0600 file outside the repo> --no-tablespaces --single-transaction --routines --triggers --set-gtid-purged=OFF --default-character-set=utf8mb4 <db> | gzip > backup-<utc>.sql.gz`
   Use a 0600 option file for the password (never on the command line), store the dump encrypted and outside the repo. Because the server has no TLS, the dump travels in cleartext: prefer running it over an SSH tunnel to the host if the provider offers shell access, or take the dump from the control panel's own export instead. (Fallback if no client can be installed: a Node/Prisma exporter, which works but is less faithful, so it is the last resort.)
3. **Verify restorability (required before trusting either copy):** restore into a throwaway **MySQL 8.4** database on this machine (never the production host), then compare: table list (75), per-table `COUNT(*)`, `CHECKSUM TABLE` on `User, Prospect, OutreachCampaign, OutreachLead, EmailWallet, Membership, Organization`, and run `scripts/tenant/dev-db.sh drift`-style `prisma migrate diff` against `schema.prisma` (expect the 25-migration state, i.e. differences are exactly migrations 26-29). Then boot the app against the restored copy and sign in as a test user.
4. **Restoring production** (only on your decision): provider restore to the snapshot taken in step 1, or `gunzip < backup | mysql` into an emptied database. Either way, set `ORG_SCOPED_READS` unset first.

## 3. Staging environment readiness (what I could and could not confirm)
- **There is no staging database or deployment I can verify.** `.vercel/project.json` links one project (`runvax-client-acquisition-engine`) and the CLI is not authorized in this session (`Not authorized`), so I could not list environments or variables. Env files in the repo (`.env`, `.env.local`) point at **production**; `.env.example` is a template. Do not point staging at these.
- **Risk to settle first:** on Vercel, Preview deployments inherit the project's Preview environment variables; if `DATABASE_URL` is set for "All environments" a preview deploy would hit production. Use a separate Vercel project (or a branch-scoped Preview-only `DATABASE_URL`) and confirm in the dashboard.
- **Needs from you:** a staging MySQL **8.4** database on a different server (or at minimum a different account and database that has no grant on the production schema), its connection string, and a staging `NEXTAUTH_SECRET`. Do **not** reuse production's `NEXTAUTH_SECRET`: integration secrets are sealed with a key derived from it, and a restored snapshot's sealed secrets will not open under a different secret (that is acceptable for staging, and it keeps real customer credentials unusable there). Also staging gets its own Paystack test keys, no production OpenAI/Google/Hunter keys unless needed, mail and WhatsApp sandbox accounts only.
- **Guard (new):** `node scripts/tenant/assert-target.mjs` refuses any `DATABASE_URL` whose host matches the production host read from the repo's own `.env`, and any target whose host/db name does not say staging/rehearsal/test or local. Run it before every staging command. (Tested: production host refused, unnamed host refused, local and `*staging*` accepted.)
- **Restore path for staging:** restore the verified dump (section 2.3) into the staging database, then run section 4. Because the dump holds real customer data, keep staging access limited and do not enable outbound mail, WhatsApp or crons there (leave `vercel.json` crons off for that project, and unset mail/WhatsApp credentials).
- **Migrations/backfills testable:** yes. All run on any MySQL via `scripts/apply-v2-migration.js` and the admin backfill route.

## 4. Migration 26-29 execution plan
Production today: migrations 23, 24, 25 applied; confirmed none of the 26-29 columns exist. Row counts measured on production (baseline for the rehearsal): User 55, Organization 3 (2 personal, 1 business), Membership 3, Prospect 587, OutreachCampaign 8, OutreachLead 0, CustomAgent 4, CampaignTemplate 0, LeadAssignment/CrmTask/CrmNote 0, CrmMember 0, Invitation 0, EmailWallet 0, UserSettings 43, AtlasBrief 14, BillingBrief 16, OrgAuditLog 3. Users without a personal org: 53. Duplicate (user, business) prospects: 0. Users with more than one personal org: 0.

Commands (staging first, same on production only after approval; every command is preceded by the guard):
```
export DATABASE_URL='<staging url>'            # never the repo .env
node scripts/tenant/assert-target.mjs          # must print OK
node scripts/tenant/verify-rollout.sql ...      # (run via a mysql client: mysql ... < scripts/tenant/verify-rollout.sql) baseline
yes YES | node scripts/apply-v2-migration.js   # applies 26, 27, 28, 29 in numeric order; idempotent; prompts per migration
mysql ... < scripts/tenant/verify-rollout.sql   # schema section
npx prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --exit-code   # expect exit 0
```
What each does (all additive): 26 adds `orgId` + index to OutreachCampaign, OutreachLead, CampaignTemplate, CustomAgent. 27 adds `orgId` + index to LeadAssignment, CrmTask, CrmNote. 28 adds `Prospect.orgId`, `OutreachCampaign.senderKind` (NOT NULL DEFAULT 'personal'), tables `OrgIntegration`, `OrgBrief` (FK cascade to Organization). 29 adds `Prospect.deletedAt/deletedById`, `OutreachCampaign.waSenderKind` (default 'personal'), creates `Prospect(userId,businessId)` index, creates unique `Prospect(orgId,businessId)`, then drops the old unique `(userId,businessId)` and `(orgId,businessId)` index. At this data size each statement is instant; the only locking is brief metadata locks.

**Sequencing with the deploy (important):** 26, 27 and 28 are safe before the new code ships (old code ignores the new columns/tables). The new code **requires** 28 and 29 (it reads `deletedAt`, `waSenderKind`, `senderKind`). Old code keeps working after 29 (it inserts `orgId` NULL, which the new unique index does not constrain; its upsert on `(userId,businessId)` still runs but loses the database-level duplicate guard). So: apply 26-28 ahead of time, apply 29 immediately before deploying, leave the flag off, and deploy only on approval.

## 5. Backfill verification plan
Order (admin session, `POST /api/admin/tenant/backfill`; dry run is the default, re-run until `done`; then run a second time and expect `updated: 0`):
1. Personal orgs (body `{}`): expected **+53 personal orgs and +53 owner memberships** (users 55; 2 already have one). Then orgs = 56, memberships = 56.
2. `{legacyTeam:true}`: CrmMember is 0 on production, so expect 0 migrated memberships/invitations (staging copy: same).
3. `{table:"OutreachCampaign"}`: 8; `CampaignTemplate`: 0; `CustomAgent`: 4; `Prospect`: 587.
4. `{table:"OutreachLead"}`: 0 on production (the parent campaigns must be done first); then `LeadAssignment`, `CrmTask`, `CrmNote`: 0 each.
5. `GET /api/admin/tenant/backfill` → `withoutOrg: 0` for all eight tables; `verify-rollout.sql` sections 2-4 all zero / unchanged; baseline counts for wallets, briefs, users unchanged; unique `(orgId,businessId)` produced no conflict (0 duplicates is guaranteed by the old per-person unique index plus one personal org per person, and checked by section 3).
6. Behavioural check after backfill, flag still off: sign in as two real-shaped test users, confirm screens are identical to before.

## 6. Rollback procedure
- **Level 0 (instant, no data change):** keep `ORG_SCOPED_READS` unset. Reads revert to account-level.
- **Level 1 (code):** redeploy the previous release. Apply order matters in reverse: code first, then schema.
- **Level 2 (schema):** only if a migration itself must be undone, in reverse order, each `down.sql` reviewed on staging first: 29 (pre-check query for duplicate-per-person and soft-deleted twins is inside `down.sql`; soft-deleted prospects come back visible to old code), 28 (drops OrgIntegration/OrgBrief: org mailboxes/WhatsApp connections and org briefs are lost; personal data untouched), 27, 26. Backfilled `orgId` values are dropped with their columns; personal orgs and memberships created by the backfill stay (harmless; remove only on request).
- **Level 3 (data):** restore the provider snapshot or the verified dump (section 2.4). Anything written after the snapshot is lost, so Level 0/1 are always preferred.
- Always rehearse 1-3 on staging first, including `down 29..26` then re-apply, and confirm drift none.

## 7. Remaining risks
1. **No confirmed backup yet.** Provider backup features unverified; own dump needs an 8.4 client (install approval) and travels without TLS.
2. **Database traffic has no TLS** (server limitation), both for the app and for any dump. Worth raising with the provider.
3. **No staging exists/verified;** Vercel is not authorized in this session; preview environments may share production variables.
4. **Engine drift:** local test MySQL is 9.4, production 8.4.7. The migrations use plain DDL, but rehearse on 8.4.
5. **Old code + migration 29** loses the DB-level duplicate guard until the new code is live, so deploy right after 29.
6. **Soft-deleted prospects** reappear if the code is rolled back past 29 without cleanup.
7. **Org WhatsApp** is verified with stubbed Meta calls only; needs a sandbox number in staging.
8. **Sealed secrets** do not open on staging under a different `NEXTAUTH_SECRET` (intended), so integrations must be reconnected there to test them.
9. Personal-sender campaigns can only be sent by their creator (accepted D3 narrowing).
