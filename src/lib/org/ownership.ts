import { prisma } from '@/lib/prisma';

/**
 * Phase 2 backfill: stamps orgId on rows that predate organizations.
 *  - Root tables take the personal organization of the user who owns the row.
 *  - Leads take their campaign's organization (so a lead is never in a different org than its campaign).
 *  - Team CRM rows (assignments, tasks, notes) take their lead's organization; a task with no lead takes the personal organization of its ownerId.
 *    Run leads first: a CRM row whose lead has no organization yet is left alone (counted as `unmatched`).
 * Resumable (cursor per table in BackfillCheckpoint), idempotent (only rows with orgId NULL are touched), bounded (batch size, max batches
 * per call). Rows whose owner has no personal organization yet are left alone and counted as `unmatched`: run the personal-org backfill first.
 * Table names come from the fixed list below, never from input.
 */
export const OWNED_TABLES = ['OutreachCampaign', 'CampaignTemplate', 'CustomAgent', 'OutreachLead', 'LeadAssignment', 'CrmTask', 'CrmNote', 'Prospect'] as const;
export type OwnedTable = (typeof OWNED_TABLES)[number];
export const isOwnedTable = (t: unknown): t is OwnedTable => typeof t === 'string' && (OWNED_TABLES as readonly string[]).includes(t);
export const ownershipJob = (t: OwnedTable) => `org.own.${t}`;

const byUser = (col: string) => ({ join: `JOIN \`Organization\` o ON o.legacyOwnerUserId = t.${col}`, expr: 'o.id' });
const viaLead = (nullableLead: boolean) => ({
  join: `LEFT JOIN \`OutreachLead\` l ON l.id = t.leadId LEFT JOIN \`Organization\` o ON o.legacyOwnerUserId = t.ownerId`,
  expr: nullableLead ? 'CASE WHEN t.leadId IS NULL THEN o.id ELSE l.orgId END' : 'l.orgId',
});
const ORG_SQL: Record<OwnedTable, { join: string; expr: string }> = {
  OutreachCampaign: byUser('userId'), Prospect: byUser('userId'), CampaignTemplate: byUser('userId'), CustomAgent: byUser('userId'),
  OutreachLead: { join: 'JOIN `OutreachCampaign` c ON c.id = t.campaignId', expr: 'c.orgId' },
  LeadAssignment: viaLead(false), CrmNote: viaLead(false), CrmTask: viaLead(true),
};

export interface OwnershipResult { table: OwnedTable; dryRun: boolean; scanned: number; updated: number; unmatched: number; cursor: string | null; done: boolean }

export async function backfillOwnership(table: OwnedTable, o: { batchSize?: number; maxBatches?: number; dryRun?: boolean; restart?: boolean } = {}): Promise<OwnershipResult> {
  if (!isOwnedTable(table)) throw new Error('unknown table');
  const size = Math.min(Math.max(o.batchSize ?? 500, 1), 2000);
  const maxBatches = Math.max(o.maxBatches ?? 10, 1);
  const dryRun = !!o.dryRun;
  const job = ownershipJob(table);
  const cp = await prisma.backfillCheckpoint.findUnique({ where: { job } });
  let cursor: string | null = o.restart ? null : (cp?.cursor ?? null);
  const r: OwnershipResult = { table, dryRun, scanned: 0, updated: 0, unmatched: 0, cursor, done: false };
  if (!dryRun) await prisma.backfillCheckpoint.upsert({ where: { job }, create: { job, status: 'running', startedAt: new Date(), cursor }, update: { status: 'running', ...(o.restart ? { cursor: null, processed: 0, failed: 0, startedAt: new Date() } : {}) } });

  // How a row finds its organization: the JOIN part and the expression. Fixed strings, never built from input.
  const sql = ORG_SQL[table];
  const resolveSql = `SELECT t.id AS id, ${sql.expr} AS orgId FROM \`${table}\` t ${sql.join} WHERE t.id IN `;

  for (let b = 0; b < maxBatches; b++) {
    const rows = await prisma.$queryRawUnsafe<Array<{ id: string }>>(`SELECT id FROM \`${table}\` WHERE orgId IS NULL ${cursor ? 'AND id > ?' : ''} ORDER BY id LIMIT ${size}`, ...(cursor ? [cursor] : []));
    if (rows.length === 0) { r.done = true; break; }
    const ids = rows.map((x) => x.id);
    const marks = ids.map(() => '?').join(',');
    const resolvable = await prisma.$queryRawUnsafe<Array<{ id: string; orgId: string | null }>>(`${resolveSql}(${marks}) AND ${sql.expr} IS NOT NULL`, ...ids);
    let updated = 0;
    if (!dryRun && resolvable.length) {
      const okIds = resolvable.map((x) => x.id);
      const m2 = okIds.map(() => '?').join(',');
      updated = Number(await prisma.$executeRawUnsafe(
        `UPDATE \`${table}\` t ${sql.join} SET t.orgId = ${sql.expr} WHERE t.id IN (${m2}) AND t.orgId IS NULL AND ${sql.expr} IS NOT NULL`,
        ...okIds));
    } else if (dryRun) updated = resolvable.length;
    cursor = ids[ids.length - 1];
    r.scanned += ids.length; r.updated += updated; r.unmatched += ids.length - resolvable.length; r.cursor = cursor;
    if (!dryRun) await prisma.backfillCheckpoint.update({ where: { job }, data: { cursor, processed: { increment: ids.length } } });
    if (ids.length < size) { r.done = true; break; }
  }
  if (!dryRun) await prisma.backfillCheckpoint.update({ where: { job }, data: { status: r.done ? 'done' : 'idle' } });
  return r;
}

/** Rows still without an organization, per table: the "is it safe to switch reads on" number. */
export async function ownershipReport(): Promise<Record<OwnedTable, { total: number; withoutOrg: number }>> {
  const out = {} as Record<OwnedTable, { total: number; withoutOrg: number }>;
  for (const t of OWNED_TABLES) {
    const [row] = await prisma.$queryRawUnsafe<Array<{ total: bigint; missing: bigint | null }>>(`SELECT COUNT(*) AS total, SUM(orgId IS NULL) AS missing FROM \`${t}\``);
    out[t] = { total: Number(row.total), withoutOrg: Number(row.missing ?? 0) };
  }
  return out;
}
