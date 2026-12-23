import crypto from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { auditOrg } from '@/lib/org/audit';
import { normalizeHost, validateRecord, checkAgainstZone, deletionRisk, type DnsRecord, type DnsRecordInput } from './validate';
import { checkOwnership, checkRecord, systemResolver, VERIFY_NAME, verifyValue, type Resolver } from './lookup';

export const MAX_DOMAINS = 10, MAX_RECORDS = 100, CHECK_COOLDOWN_MS = 20_000;
/** Names an organization may not claim: the platform's own. */
const RESERVED = /(^|\.)(runvax\.com|runvax\.app)$/;

export type Fail = { error: string; status: number };
const fail = (status: number, error: string): Fail => ({ status, error });
export const isFail = (v: unknown): v is Fail => !!v && typeof v === 'object' && 'error' in v && 'status' in v;

const toRecord = (r: { type: string; name: string; value: string; ttl: number; priority: number | null; weight: number | null; port: number | null }): DnsRecord => ({
  type: r.type as DnsRecord['type'], name: r.name, value: r.value, ttl: r.ttl, ...(r.priority !== null ? { priority: r.priority } : {}), ...(r.weight !== null ? { weight: r.weight } : {}), ...(r.port !== null ? { port: r.port } : {}) });

/** Everything the UI may show for a domain. The verification token is not a secret (it is published in DNS) but is only shown to people who can manage DNS. */
export async function listDomains(orgId: string) {
  const rows = await prisma.orgDomain.findMany({ where: { orgId }, orderBy: { createdAt: 'desc' }, include: { _count: { select: { records: true } } } });
  return rows.map((d) => ({ id: d.id, name: d.name, mode: d.mode, status: d.status, verifiedAt: d.verifiedAt, lastCheckedAt: d.lastCheckedAt, records: d._count.records }));
}

export async function getDomain(orgId: string, id: string) {
  const d = await prisma.orgDomain.findFirst({ where: { id, orgId }, include: { records: { orderBy: [{ purpose: 'asc' }, { name: 'asc' }, { type: 'asc' }] } } });
  if (!d) return null;
  return {
    id: d.id, name: d.name, mode: d.mode, status: d.status, verifiedAt: d.verifiedAt, lastCheckedAt: d.lastCheckedAt,
    verification: { type: 'TXT', name: `${VERIFY_NAME}.${d.name}`, host: VERIFY_NAME, value: verifyValue(d.verifyToken) },
    records: d.records.map((r) => ({ id: r.id, type: r.type, name: r.name, value: r.value, ttl: r.ttl, priority: r.priority, weight: r.weight, port: r.port, purpose: r.purpose, status: r.status, lastSeen: r.lastSeen, lastCheckedAt: r.lastCheckedAt, critical: deletionRisk(toRecord(r)) })),
  };
}

export async function addDomain(orgId: string, actorId: string, rawName: unknown): Promise<{ id: string } | Fail> {
  const name = typeof rawName === 'string' ? normalizeHost(rawName.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '')) : null;
  if (!name || !name.includes('.')) return fail(400, 'Enter a domain like example.com.');
  if (RESERVED.test(name)) return fail(400, 'That domain belongs to RUNVAX.');
  if (await prisma.orgDomain.count({ where: { orgId } }) >= MAX_DOMAINS) return fail(409, `An organization can have up to ${MAX_DOMAINS} domains.`);
  if (await prisma.orgDomain.findUnique({ where: { orgId_name: { orgId, name } } })) return fail(409, 'This domain is already added.');
  const d = await prisma.orgDomain.create({ data: { orgId, name, createdById: actorId, verifyToken: crypto.randomBytes(16).toString('hex') } });
  await auditOrg(prisma, { orgId, actorType: 'user', actorId, action: 'domain.add', targetType: 'domain', targetId: d.id, meta: { name } });
  return { id: d.id };
}

export async function deleteDomain(orgId: string, actorId: string, id: string, confirm: unknown): Promise<true | Fail> {
  const d = await prisma.orgDomain.findFirst({ where: { id, orgId } });
  if (!d) return fail(404, 'Domain not found.');
  if (confirm !== d.name) return fail(400, `Type the domain name (${d.name}) to confirm removing it.`);
  await prisma.orgDomain.delete({ where: { id } }); // records go with it; nothing is changed at your registrar or DNS host
  await auditOrg(prisma, { orgId, actorType: 'user', actorId, action: 'domain.remove', targetType: 'domain', targetId: id, meta: { name: d.name } });
  return true;
}

/** Real lookup of the ownership TXT record. Rate-limited per domain so it cannot be used to hammer resolvers. */
export async function verifyDomain(orgId: string, actorId: string, id: string, res: Resolver = systemResolver, now = Date.now()): Promise<{ status: string; seen: string } | Fail> {
  const d = await prisma.orgDomain.findFirst({ where: { id, orgId } });
  if (!d) return fail(404, 'Domain not found.');
  if (d.lastCheckedAt && now - d.lastCheckedAt.getTime() < CHECK_COOLDOWN_MS) return fail(429, 'Checked a moment ago. Wait a few seconds and try again.');
  const seen = await checkOwnership(d.name, d.verifyToken, res);
  const verified = seen === 'found';
  await prisma.orgDomain.update({ where: { id }, data: { lastCheckedAt: new Date(now), ...(verified && d.status !== 'verified' ? { status: 'verified', verifiedAt: new Date(now) } : {}) } });
  if (verified && d.status !== 'verified') await auditOrg(prisma, { orgId, actorType: 'user', actorId, action: 'domain.verify', targetType: 'domain', targetId: id, meta: { name: d.name } });
  return { status: verified || d.status === 'verified' ? 'verified' : 'pending', seen };
}

/** Checks every wanted record with real lookups and stores what was seen. */
export async function checkDomainRecords(orgId: string, id: string, res: Resolver = systemResolver, now = Date.now()): Promise<{ checked: number } | Fail> {
  const d = await prisma.orgDomain.findFirst({ where: { id, orgId }, include: { records: true } });
  if (!d) return fail(404, 'Domain not found.');
  if (d.lastCheckedAt && now - d.lastCheckedAt.getTime() < CHECK_COOLDOWN_MS) return fail(429, 'Checked a moment ago. Wait a few seconds and try again.');
  await prisma.orgDomain.update({ where: { id }, data: { lastCheckedAt: new Date(now) } });
  for (const r of d.records) {
    const o = await checkRecord(toRecord(r), d.name, res);
    await prisma.orgDnsRecord.update({ where: { id: r.id }, data: { status: o.state, lastSeen: o.seen, lastCheckedAt: new Date(now) } });
  }
  return { checked: d.records.length };
}

export interface RecordIn extends DnsRecordInput { purpose?: string }
const PURPOSES = ['website', 'email', 'verify', 'custom'];

export async function addRecord(orgId: string, actorId: string, domainId: string, input: RecordIn): Promise<{ id: string; warnings: string[] } | (Fail & { errors?: string[] })> {
  const d = await prisma.orgDomain.findFirst({ where: { id: domainId, orgId }, include: { records: true } });
  if (!d) return fail(404, 'Domain not found.');
  if (d.records.length >= MAX_RECORDS) return fail(409, `A domain can have up to ${MAX_RECORDS} records here.`);
  const v = validateRecord(input, d.name);
  if (!v.ok) return { ...fail(400, v.errors[0]), errors: v.errors };
  const clash = checkAgainstZone(v.record, d.records.map(toRecord));
  if (clash.length) return { ...fail(409, clash[0]), errors: clash };
  const purpose = PURPOSES.includes(input.purpose ?? '') ? input.purpose! : 'custom';
  const r = await prisma.orgDnsRecord.create({ data: { orgId, domainId, type: v.record.type, name: v.record.name, value: v.record.value, ttl: v.record.ttl, priority: v.record.priority ?? null, weight: v.record.weight ?? null, port: v.record.port ?? null, purpose, createdById: actorId } });
  await auditOrg(prisma, { orgId, actorType: 'user', actorId, action: 'dns.record.add', targetType: 'dns_record', targetId: r.id, meta: { domain: d.name, type: r.type, name: r.name } });
  return { id: r.id, warnings: v.warnings };
}

export async function updateRecord(orgId: string, actorId: string, domainId: string, recordId: string, input: RecordIn): Promise<{ warnings: string[] } | (Fail & { errors?: string[] })> {
  const d = await prisma.orgDomain.findFirst({ where: { id: domainId, orgId }, include: { records: true } });
  const cur = d?.records.find((r) => r.id === recordId);
  if (!d || !cur) return fail(404, 'Record not found.');
  const v = validateRecord({ ...input, type: cur.type }, d.name); // the type cannot change: delete and add instead
  if (!v.ok) return { ...fail(400, v.errors[0]), errors: v.errors };
  const clash = checkAgainstZone(v.record, d.records.filter((r) => r.id !== recordId).map(toRecord));
  if (clash.length) return { ...fail(409, clash[0]), errors: clash };
  await prisma.orgDnsRecord.update({ where: { id: recordId }, data: { name: v.record.name, value: v.record.value, ttl: v.record.ttl, priority: v.record.priority ?? null, weight: v.record.weight ?? null, port: v.record.port ?? null, status: 'unchecked', lastSeen: null, lastCheckedAt: null } });
  await auditOrg(prisma, { orgId, actorType: 'user', actorId, action: 'dns.record.update', targetType: 'dns_record', targetId: recordId, meta: { domain: d.name, type: cur.type, name: v.record.name } });
  return { warnings: v.warnings };
}

/** Critical records (mail routes, SPF/DKIM/DMARC, ownership tokens, website) are only removed with an explicit confirm. */
export async function deleteRecord(orgId: string, actorId: string, domainId: string, recordId: string, confirm: unknown): Promise<true | (Fail & { critical?: string })> {
  const r = await prisma.orgDnsRecord.findFirst({ where: { id: recordId, domainId, orgId }, include: { domain: { select: { name: true } } } });
  if (!r) return fail(404, 'Record not found.');
  const risk = deletionRisk(toRecord(r));
  if (risk.critical && confirm !== true) return { ...fail(409, 'This record is important. Confirm to remove it.'), critical: risk.reason };
  await prisma.orgDnsRecord.delete({ where: { id: recordId } });
  await auditOrg(prisma, { orgId, actorType: 'user', actorId, action: 'dns.record.delete', targetType: 'dns_record', targetId: recordId, meta: { domain: r.domain.name, type: r.type, name: r.name, critical: risk.critical } });
  return true;
}

export const recordsOf = async (orgId: string, domainId: string): Promise<DnsRecord[]> => (await prisma.orgDnsRecord.findMany({ where: { orgId, domainId } })).map(toRecord);
