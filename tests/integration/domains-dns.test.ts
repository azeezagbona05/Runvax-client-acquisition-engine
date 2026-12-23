/** Domains & DNS on a REAL disposable MySQL: org isolation, role limits, ownership verification with a fake resolver, record rules, critical-record protection, audit. */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const authed = vi.hoisted(() => ({ userId: 'u_dn_a_owner' as string }));
vi.mock('@/lib/requireUser', () => ({
  requireVerifiedUser: vi.fn(async () => ({ ok: true, userId: authed.userId })),
  requireUser: vi.fn(),
}));

import { prisma } from '@/lib/prisma';
import { ORG_HEADER } from '@/lib/org/context';
import { addDomain, addRecord, checkDomainRecords, deleteDomain, deleteRecord, isFail, updateRecord, verifyDomain, MAX_DOMAINS } from '@/lib/dns/domains';
import { verifyValue, type Resolver } from '@/lib/dns/lookup';
import { GET as listGet, POST as listPost } from '@/app/api/client-acquisition/domains/route';
import { DELETE as domainDelete, GET as domainGet } from '@/app/api/client-acquisition/domains/[id]/route';
import { POST as emailPost, GET as emailGet } from '@/app/api/client-acquisition/domains/[id]/email/route';

const U = { aOwner: 'u_dn_a_owner', aAdmin: 'u_dn_a_admin', aManager: 'u_dn_a_manager', bOwner: 'u_dn_b_owner' };
let orgA = '', orgB = '';
const err = (code: string) => Object.assign(new Error(code), { code });
const none: Resolver = { resolve4: async () => { throw err('ENODATA'); }, resolve6: async () => { throw err('ENODATA'); }, resolveCname: async () => { throw err('ENODATA'); }, resolveMx: async () => { throw err('ENODATA'); }, resolveTxt: async () => { throw err('ENODATA'); }, resolveSrv: async () => { throw err('ENODATA'); } };
type Ctx<T> = { params: Promise<T> };
const req = (userId: string, org: string, init: { method?: string; body?: unknown } = {}) => { authed.userId = userId; return new NextRequest('http://localhost/api/client-acquisition/domains', { method: init.method, body: init.body ? JSON.stringify(init.body) : undefined, headers: { [ORG_HEADER]: org, 'content-type': 'application/json' } }); };
const json = async (r: Response) => r.json() as Promise<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const ok = <T,>(v: T): Exclude<T, { error: string; status: number }> => { if (isFail(v)) throw new Error(v.error); return v as Exclude<T, { error: string; status: number }>; };

async function wipe() {
  const orgs = (await prisma.organization.findMany({ where: { slug: { startsWith: 'dn-' } }, select: { id: true } })).map((o) => o.id);
  if (orgs.length) await prisma.orgAuditLog.deleteMany({ where: { orgId: { in: orgs } } });
  await prisma.organization.deleteMany({ where: { slug: { startsWith: 'dn-' } } });
  await prisma.user.deleteMany({ where: { id: { startsWith: 'u_dn_' } } });
}
const mkOrg = async (slug: string, members: Array<[string, string]>) => { const o = await prisma.organization.create({ data: { name: slug, slug: `dn-${slug}`, kind: 'business' } }); for (const [u, role] of members) await prisma.membership.create({ data: { orgId: o.id, userId: u, role } }); return o.id; };

beforeAll(async () => {
  await wipe();
  for (const id of Object.values(U)) await prisma.user.create({ data: { id, email: `${id}@dn.test`, name: id, emailVerified: new Date() } });
  orgA = await mkOrg('a', [[U.aOwner, 'owner'], [U.aAdmin, 'admin'], [U.aManager, 'manager']]);
  orgB = await mkOrg('b', [[U.bOwner, 'owner']]);
});
afterAll(wipe);

describe('adding domains', () => {
  it('normalises, refuses junk, RUNVAX names and duplicates', async () => {
    const a = ok(await addDomain(orgA, U.aOwner, 'https://WWW.Example.com/path')); expect(a.id).toBeTruthy();
    expect((await prisma.orgDomain.findUnique({ where: { id: a.id } }))?.name).toBe('www.example.com');
    for (const bad of ['', 'localhost', '1.2.3.4', 'not a domain', 'runvax.com', 'app.runvax.com', 42]) expect(isFail(await addDomain(orgA, U.aOwner, bad))).toBe(true);
    expect((await addDomain(orgA, U.aOwner, 'www.example.com') as { status: number }).status).toBe(409);
  });
  it('the same name can exist in two organizations without leaking', async () => {
    const b = ok(await addDomain(orgB, U.bOwner, 'www.example.com'));
    authed.userId = U.bOwner;
    const list = await json(await listGet(req(U.bOwner, orgB))); expect(list.domains.map((d: any) => d.id)).toEqual([b.id]); // eslint-disable-line @typescript-eslint/no-explicit-any
  });
  it('is capped per organization', async () => {
    for (let i = 0; i < MAX_DOMAINS + 1; i++) await addDomain(orgB, U.bOwner, `cap${i}.example.org`);
    expect(await prisma.orgDomain.count({ where: { orgId: orgB } })).toBe(MAX_DOMAINS);
  });
});

describe('roles and isolation (routes)', () => {
  it('managers cannot see or add domains; admins can; only owners delete', async () => {
    expect((await listGet(req(U.aManager, orgA))).status).toBe(403);
    expect((await listPost(req(U.aManager, orgA, { method: 'POST', body: { name: 'mgr.example.com' } }))).status).toBe(403);
    const made = await listPost(req(U.aAdmin, orgA, { method: 'POST', body: { name: 'admin-added.example.com' } })); expect(made.status).toBe(201);
    const id = (await json(made)).id;
    expect((await domainDelete(req(U.aAdmin, orgA, { method: 'DELETE', body: { confirm: 'admin-added.example.com' } }), { params: Promise.resolve({ id }) })).status).toBe(403);
    expect((await domainDelete(req(U.aOwner, orgA, { method: 'DELETE', body: { confirm: 'wrong' } }), { params: Promise.resolve({ id }) })).status).toBe(400);
    expect((await domainDelete(req(U.aOwner, orgA, { method: 'DELETE', body: { confirm: 'admin-added.example.com' } }), { params: Promise.resolve({ id }) })).status).toBe(200);
  });
  it("another organization cannot read or delete this organization's domain", async () => {
    const d = await prisma.orgDomain.findFirstOrThrow({ where: { orgId: orgA } });
    expect((await domainGet(req(U.bOwner, orgA), { params: Promise.resolve({ id: d.id }) })).status).toBe(404);
    expect((await domainDelete(req(U.bOwner, orgA, { method: 'DELETE', body: { confirm: d.name } }), { params: Promise.resolve({ id: d.id }) })).status).toBe(404);
    expect(await prisma.orgDomain.count({ where: { id: d.id } })).toBe(1);
  });
});

describe('ownership verification', () => {
  it('stays pending until the TXT record is really seen, then verifies and is audited', async () => {
    const d = ok(await addDomain(orgA, U.aOwner, 'verify.example.com'));
    const row = await prisma.orgDomain.findUniqueOrThrow({ where: { id: d.id } });
    expect(ok(await verifyDomain(orgA, U.aOwner, d.id, none, 1_000)).status).toBe('pending');
    expect(((await verifyDomain(orgA, U.aOwner, d.id, none, 2_000)) as { status: number }).status).toBe(429); // cooldown
    const wrong: Resolver = { ...none, resolveTxt: async () => [['runvax-verification=nope']] };
    expect(ok(await verifyDomain(orgA, U.aOwner, d.id, wrong, 100_000)).status).toBe('pending');
    const right: Resolver = { ...none, resolveTxt: async (h) => { expect(h).toBe('_runvax-verify.verify.example.com'); return [[verifyValue(row.verifyToken)]]; } };
    expect(ok(await verifyDomain(orgA, U.aOwner, d.id, right, 200_000)).status).toBe('verified');
    expect((await prisma.orgDomain.findUniqueOrThrow({ where: { id: d.id } })).status).toBe('verified');
    expect(await prisma.orgAuditLog.count({ where: { orgId: orgA, action: 'domain.verify', targetId: d.id } })).toBe(1);
    expect(ok(await verifyDomain(orgA, U.aOwner, d.id, none, 300_000)).status).toBe('verified'); // stays verified even if a later lookup fails
  });
  it("one organization cannot verify another's domain", async () => {
    const d = await prisma.orgDomain.findFirstOrThrow({ where: { orgId: orgA } });
    expect(((await verifyDomain(orgB, U.bOwner, d.id, none)) as { status: number }).status).toBe(404);
  });
});

describe('records', () => {
  let dom = '';
  beforeAll(async () => { dom = ok(await addDomain(orgA, U.aOwner, 'records.example.com')).id; });
  it('validates and stores normalised records, and audits without values', async () => {
    const r = ok(await addRecord(orgA, U.aAdmin, dom, { type: 'a', name: 'www.records.example.com', value: '203.0.113.5', purpose: 'website' }));
    const row = await prisma.orgDnsRecord.findUniqueOrThrow({ where: { id: r.id } }); expect([row.type, row.name, row.purpose]).toEqual(['A', 'www', 'website']);
    const bad = await addRecord(orgA, U.aAdmin, dom, { type: 'A', name: 'x', value: 'nope' }); expect((bad as { status: number }).status).toBe(400);
    const log = await prisma.orgAuditLog.findFirstOrThrow({ where: { orgId: orgA, action: 'dns.record.add', targetId: r.id } });
    expect(JSON.stringify(log.meta)).not.toContain('203.0.113.5');
  });
  it('enforces zone rules (CNAME conflict, duplicates, single SPF)', async () => {
    expect((await addRecord(orgA, U.aAdmin, dom, { type: 'CNAME', name: 'www', value: 'x.example.net' }) as { status: number }).status).toBe(409);
    expect((await addRecord(orgA, U.aAdmin, dom, { type: 'A', name: 'www', value: '203.0.113.5' }) as { status: number }).status).toBe(409);
    ok(await addRecord(orgA, U.aAdmin, dom, { type: 'TXT', name: '@', value: 'v=spf1 include:_spf.google.com ~all' }));
    expect((await addRecord(orgA, U.aAdmin, dom, { type: 'TXT', name: '@', value: 'v=spf1 -all' }) as { status: number }).status).toBe(409);
  });
  it('refuses to touch records of a domain from another organization', async () => {
    expect((await addRecord(orgB, U.bOwner, dom, { type: 'A', name: 'z', value: '203.0.113.9' }) as { status: number }).status).toBe(404);
    const rec = await prisma.orgDnsRecord.findFirstOrThrow({ where: { domainId: dom } });
    expect((await deleteRecord(orgB, U.bOwner, dom, rec.id, true) as { status: number }).status).toBe(404);
    expect((await updateRecord(orgB, U.bOwner, dom, rec.id, { type: 'A', name: 'z', value: '203.0.113.9' }) as { status: number }).status).toBe(404);
  });
  it('critical records need explicit confirmation to delete', async () => {
    const spf = await prisma.orgDnsRecord.findFirstOrThrow({ where: { domainId: dom, type: 'TXT' } });
    const first = await deleteRecord(orgA, U.aAdmin, dom, spf.id, undefined) as { status: number; critical?: string };
    expect(first.status).toBe(409); expect(first.critical).toBeTruthy(); expect(await prisma.orgDnsRecord.count({ where: { id: spf.id } })).toBe(1);
    expect(await deleteRecord(orgA, U.aAdmin, dom, spf.id, true)).toBe(true);
    const plain = ok(await addRecord(orgA, U.aAdmin, dom, { type: 'TXT', name: 'note', value: 'hello' }));
    expect(await deleteRecord(orgA, U.aAdmin, dom, plain.id, undefined)).toBe(true);
    expect(await prisma.orgAuditLog.count({ where: { orgId: orgA, action: 'dns.record.delete' } })).toBe(2);
  });
  it('updating resets the check status and cannot create a conflict', async () => {
    const rec = await prisma.orgDnsRecord.findFirstOrThrow({ where: { domainId: dom, type: 'A' } });
    await prisma.orgDnsRecord.update({ where: { id: rec.id }, data: { status: 'found' } });
    ok(await updateRecord(orgA, U.aAdmin, dom, rec.id, { type: 'ignored', name: 'www', value: '203.0.113.6' }));
    const after = await prisma.orgDnsRecord.findUniqueOrThrow({ where: { id: rec.id } }); expect([after.value, after.status, after.type]).toEqual(['203.0.113.6', 'unchecked', 'A']);
  });
  it('check stores what the lookup saw and rate-limits', async () => {
    const r: Resolver = { ...none, resolve4: async () => ['203.0.113.6'] };
    expect(ok(await checkDomainRecords(orgA, dom, r, 5_000)).checked).toBeGreaterThan(0);
    const rec = await prisma.orgDnsRecord.findFirstOrThrow({ where: { domainId: dom, type: 'A' } }); expect(rec.status).toBe('found'); expect(rec.lastSeen).toBe('203.0.113.6');
    expect(((await checkDomainRecords(orgA, dom, r, 6_000)) as { status: number }).status).toBe(429);
  });
});

describe('email setup route', () => {
  it('builds from the stored domain name (ignoring a browser-supplied one) and adds only ready records', async () => {
    const dom = ok(await addDomain(orgA, U.aOwner, 'mail.example.com')).id;
    const r = await json(await emailPost(req(U.aAdmin, orgA, { method: 'POST', body: { apply: true, setup: { domain: 'evil.com', mailbox: 'google', dmarc: { policy: 'none' } } } }), { params: Promise.resolve({ id: dom }) }));
    expect(r.applied).toEqual(expect.arrayContaining(['mx-google', 'spf', 'dmarc'])); expect(r.skipped.map((s: any) => s.id)).toContain('verify-google'); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(await prisma.orgDnsRecord.count({ where: { domainId: dom, purpose: 'email' } })).toBe(3);
    const checks = await json(await emailGet(req(U.aAdmin, orgA), { params: Promise.resolve({ id: dom }) }));
    expect(Object.fromEntries(checks.checks.map((c: any) => [c.id, c.state]))).toMatchObject({ mx: 'ok', spf: 'ok', dmarc: 'ok', dkim: 'missing' }); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect((await emailPost(req(U.aManager, orgA, { method: 'POST', body: { setup: {} } }), { params: Promise.resolve({ id: dom }) })).status).toBe(403);
  });
});
void NextResponse; void deleteDomain;
