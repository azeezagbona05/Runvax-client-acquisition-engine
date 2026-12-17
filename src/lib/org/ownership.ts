import { prisma } from '@/lib/prisma';

/**
 * Phase 2 backfill: stamps orgId on rows that predate organizations.
 *  - Root tables take the personal organization of the user who owns the row.
 *  - Leads take their campaign's organization (so a lead is never in a different org than its campaign).
 * Resumable (cursor per table in BackfillCheckpoint), idempotent (only rows with orgId NULL are touched), bounded (batch size, max batches
 * per call). Rows whose owner has no personal organization yet are left alone and counted as `unmatched`: run the personal-org backfill first.
 * Table names come from the fixed list below, never from input.
 */
export const OWNED_TABLES = ['OutreachCampaign', 'CampaignTemplate', 'CustomAgent', 'OutreachLead'] as const;
export type OwnedTable = (typeof OWNED_TABLES)[number];
export const isOwnedTable = (t: unknown): t is OwnedTable => typeof t === 'string' && (OWNED_TABLES as readonly string[]).includes(t);
export const ownershipJob = (t: OwnedTable) => `org.own.${t}`;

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

  // The statement that resolves an organization for a batch of ids.
  const resolveSql = table === 'OutreachLead'
    ? `SELECT t.id AS id, c.orgId AS orgId FROM \`OutreachLead\` t JOIN \`OutreachCampaign\` c ON c.id = t.campaignId WHERE t.id IN `
    : `SELECT t.id AS id, o.id AS orgId FROM \`${table}\` t JOIN \`Organization\` o ON o.legacyOwnerUserId = t.userId WHERE t.id IN `;

  for (let b = 0; b < maxBatches; b++) {
    const rows = await prisma.$queryRawUnsafe<Array<{ id: string }>>(`SELECT id FROM \`${table}\` WHERE orgId IS NULL ${cursor ? 'AND id > ?' : ''} ORDER BY id LIMIT ${size}`, ...(cursor ? [cursor] : []));
    if (rows.length === 0) { r.done = true; break; }
    const ids = rows.map((x) => x.id);
    const marks = ids.map(() => '?').join(',');
    const resolvable = await prisma.$queryRawUnsafe<Array<{ id: string; orgId: string | null }>>(`${resolveSql}(${marks}) AND ${table === 'OutreachLead' ? 'c.orgId' : 'o.id'} IS NOT NULL`, ...ids);
    let updated = 0;
    if (!dryRun && resolvable.length) {
      const okIds = resolvable.map((x) => x.id);
      const m2 = okIds.map(() => '?').join(',');
      updated = Number(await prisma.$executeRawUnsafe(
        table === 'OutreachLead'
          ? `UPDATE \`OutreachLead\` t JOIN \`OutreachCampaign\` c ON c.id = t.campaignId SET t.orgId = c.orgId WHERE t.id IN (${m2}) AND t.orgId IS NULL AND c.orgId IS NOT NULL`
          : `UPDATE \`${table}\` t JOIN \`Organization\` o ON o.legacyOwnerUserId = t.userId SET t.orgId = o.id WHERE t.id IN (${m2}) AND t.orgId IS NULL`,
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
