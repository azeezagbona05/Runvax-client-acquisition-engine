# Activity & Security/Audit

One store (`OrgAuditLog`, migration 54), two audiences. `stream = activity` is business events; `stream = security` is access, exports, keys, domains, billing and permission changes. Both are written only through `src/lib/audit/service.ts` (`recordAudit` inside a transaction, `recordAuditSafe` for events with no business transaction, `recordAgentAudit` for AI agents). `auditOrg` in `src/lib/org/audit.ts` is the original entry point and now delegates there.

**Actors:** `user`, `agent` (id + name stored; never shown as a person), `automation`, `api` (the key record id and prefix, never the secret), `system`, `admin` (RUNVAX support).
**Access** (`src/lib/audit/access.ts`): Activity = owner/admin (all) and manager (prospecting, CRM, campaigns, agents, visibility only). Security & Audit and exports = owner/admin. Agents and viewers: none. Org and role come from the server-side membership; the org header is a request, not trusted.
**Retention** (`retention.ts`): window by plan (free 90 d, paid 365 d, agency 730 d; `AUDIT_RETENTION_DAYS` overrides). Security-stream and security/team/billing/developer/infrastructure rows keep at least 365 d. The window hides rows; nothing deletes them. A purge job is deliberately not built; if one is added it must be a cron, never reachable from a member request.
**Append-only:** the activity routes export GET only; no application code updates or deletes `OrgAuditLog` rows. The database itself does not block a DBA or a future careless query; enforce with a DB user that has INSERT/SELECT only if that guarantee is needed.
**Duplicates:** pass `dedupeKey`; a second event with the same key is ignored. API-key use is folded to one event per key per hour.
**Rollback of migration 54:** drop indexes `OrgAuditLog_dedupeKey_key`, `_orgId_stream_at_idx`, `_orgId_category_at_idx`, `_orgId_actorId_at_idx`, `_orgId_targetType_at_idx`, then the added columns.
