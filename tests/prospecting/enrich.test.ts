import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { estimateOf, planEnrichment, stateOf } from '@/lib/prospecting/enrichPlan';

describe('enrichment rules', () => {
  const items = [
    { id: 'a', kind: 'business', website: 'https://a.test', email: null },
    { id: 'b', kind: 'business', email: 'b@b.test', emailStatus: 'unverified' },
    { id: 'c', kind: 'business', email: null },
    { id: 'd', kind: 'person', email: null, website: 'https://d.test' },
    { id: 'e', kind: 'business', email: 'e@e.test', emailStatus: 'verified' },
  ];
  it('finding only touches businesses with a website and no email; people need a provider', () => {
    const p = planEnrichment(items, 'find_email');
    expect(p.eligible).toEqual(['a']);
    expect(p.skipped).toEqual({ has_email: 2, no_website: 1, person_needs_provider: 1 });
  });
  it('verifying only touches saved addresses that are not already checked', () => {
    const p = planEnrichment(items, 'verify_email');
    expect(p.eligible).toEqual(['b']);
    expect(p.skipped).toEqual({ no_email: 3, already_checked: 1 });
  });
  it('always states the credit cost (zero: no paid provider) and caps the job', () => {
    const e = estimateOf('find_email', { eligible: Array.from({ length: 5 }, (_, i) => String(i)), skipped: {} }, 3);
    expect(e).toMatchObject({ credits: 0, willProcess: 3, overCap: 2 });
    expect(e.basis).toMatch(/no credits/i);
  });
  it('only a confirmed address counts as verified', () => {
    expect([stateOf('VERIFIED'), stateOf('LIKELY_VALID'), stateOf('CATCH_ALL'), stateOf('UNKNOWN'), stateOf('INVALID'), stateOf('DISPOSABLE')]).toEqual(['verified', 'unverified', 'unverified', 'unverified', 'invalid', 'invalid']);
  });
});

// ── queue behaviour, with an in-memory database ──
type Row = Record<string, unknown>;
const H = vi.hoisted(() => {
  type R = Record<string, unknown>;
  const db = { lists: [] as R[], items: [] as R[], jobs: [] as R[], eitems: [] as R[], n: 0, engineCalls: 0, hasKey: true, revealCalls: [] as string[][], reveal: (_ids: string[]): unknown => ({ ok: true, result: { matches: {}, creditsConsumed: 0, asked: 0 } }), engine: (_site: string): unknown => null, status: (_e: string) => ({ status: 'UNKNOWN' }) as { status: string; statusNote?: string }, ctx: { userId: 'u1', orgId: 'org1', role: 'owner' as string | null } };
  const dup = () => Object.assign(new Error('dup'), { code: 'P2002' });
  const match = (r: R, w: R): boolean => Object.entries(w).every(([k, v]) => {
    if (k === 'OR') return (v as R[]).some((x) => match(r, x));
    const x = r[k];
    if (v && typeof v === 'object' && !(v instanceof Date)) {
      const o = v as { in?: unknown[]; lt?: Date; lte?: Date };
      if (o.in) return o.in.includes(x);
      if (o.lt) return x instanceof Date && x < o.lt;
      if (o.lte) return x instanceof Date && x <= o.lte;
    }
    return (x ?? null) === (v ?? null);
  });
  const table = (rows: () => R[], prefix: string, uniques: string[][] = []) => ({
    findFirst: async (a: { where: R }) => rows().find((r) => match(r, a.where)) ?? null,
    findUnique: async (a: { where: R }) => rows().find((r) => match(r, a.where)) ?? null,
    findMany: async (a: { where?: R; take?: number }) => rows().filter((r) => match(r, a.where ?? {})).slice(0, a.take ?? 1e9),
    count: async (a: { where?: R } = {}) => rows().filter((r) => match(r, a.where ?? {})).length,
    create: async (a: { data: R }) => { for (const u of uniques) if (rows().some((r) => u.every((k) => r[k] === a.data[k] && a.data[k] != null))) throw dup(); const r = { id: `${prefix}${++db.n}`, createdAt: new Date(), runAfter: new Date(), status: 'queued', attempts: 0, ...a.data }; rows().push(r); return r; },
    update: async (a: { where: R; data: R }) => { const r = rows().find((x) => match(x, a.where)); if (!r) throw new Error('missing'); if ('openKey' in a.data && a.data.openKey && rows().some((x) => x !== r && x.openKey === a.data.openKey)) throw dup(); Object.assign(r, a.data); return r; },
    updateMany: async (a: { where: R; data: R }) => { const hit = rows().filter((r) => match(r, a.where)); hit.forEach((r) => Object.assign(r, a.data)); return { count: hit.length }; },
    delete: async (a: { where: R }) => { const r = rows().find((x) => match(x, a.where)); rows().splice(rows().indexOf(r!), 1); return r; },
    createMany: async (a: { data: R[] }) => { for (const d of a.data) if (!rows().some((r) => r.jobId === d.jobId && r.itemId === d.itemId)) rows().push({ id: `${prefix}${++db.n}`, status: 'pending', attempts: 0, ...d }); return { count: a.data.length }; },
  });
  return { db, table };
});
const db = H.db;
vi.mock('@/lib/prisma', () => ({ prisma: { leadList: H.table(() => H.db.lists, 'l'), leadListItem: H.table(() => H.db.items, 'i'), enrichmentJob: H.table(() => H.db.jobs, 'j', [['openKey']]), enrichmentItem: H.table(() => H.db.eitems, 'e') } }));
vi.mock('@/lib/emailEngineApp', () => ({ runEngine: async (s: string) => { db.engineCalls++; return db.engine(s); }, emailStatusOf: async (e: string) => db.status(e) }));
vi.mock('@/lib/campaignAuth', () => ({ requireCampaignUser: async () => ({ ok: true, userId: db.ctx.userId, scope: async () => ({ orgId: db.ctx.orgId, role: db.ctx.role, where: { orgId: db.ctx.orgId } }) }) }));

vi.mock('@/lib/integrations/store', () => ({ getConnection: async () => (db.hasKey ? { status: 'connected', secrets: { apiKey: 'KEY' } } : null) }));
vi.mock('@/lib/prospecting/providers/apollo', () => ({ REVEAL_BATCH: 10, revealEmails: async (_k: string, ids: string[]) => { db.revealCalls.push(ids); return db.reveal(ids); } }));

import { cancelJob, progressOf, retryFailed, startJob, tick } from '@/lib/prospecting/enrichJobs';
import { POST as enrichPost, GET as enrichGet } from '@/app/api/client-acquisition/lead-lists/[id]/enrich/route';
import { POST as jobPost } from '@/app/api/client-acquisition/lead-lists/[id]/enrich/[jobId]/route';

const found = (email: string, status = 'VERIFIED') => ({ discovered: [{ email, onSiteDomain: true, sources: [{ url: 'https://x.test/contact', method: 'text' }], verification: { status, confidence: 0.9 } }] });
const seed = () => {
  Object.assign(db, { lists: [{ id: 'L1', orgId: 'org1' }, { id: 'L2', orgId: 'org2' }], items: [
    { id: 'i1', orgId: 'org1', listId: 'L1', kind: 'business', website: 'https://one.test', email: null },
    { id: 'i2', orgId: 'org1', listId: 'L1', kind: 'business', website: 'https://two.test', email: null },
    { id: 'i3', orgId: 'org1', listId: 'L1', kind: 'business', website: 'https://three.test', email: 'keep@three.test', emailStatus: 'unverified', emailBasis: 'published' },
    { id: 'o1', orgId: 'org2', listId: 'L2', kind: 'business', website: 'https://other.test', email: null },
  ], jobs: [], eitems: [], n: 0, engineCalls: 0, ctx: { userId: 'u1', orgId: 'org1', role: 'owner' } });
};
const job = (kind: 'find_email' | 'verify_email' = 'find_email') => startJob({ orgId: 'org1', userId: 'u1', listId: 'L1', kind });
beforeEach(seed);

describe('queued jobs', () => {
  it('asking twice returns the same open job; the work is queued once', async () => {
    const a = await job(); const b = await job();
    expect(a).toMatchObject({ ok: true, created: true }); expect(b).toMatchObject({ ok: true, created: false });
    expect(db.jobs).toHaveLength(1); expect(db.eitems).toHaveLength(2); // i1 and i2 only: i3 already has an email
  });
  it('says so when there is nothing to do', async () => {
    db.items.forEach((i) => { if (i.orgId === 'org1') i.email = 'x@y.test'; });
    expect(await job()).toMatchObject({ ok: false, reason: 'nothing_to_do' });
    expect(db.jobs).toHaveLength(0);
  });
  it('finds published emails, records where each came from, and only fills blanks', async () => {
    db.engine = (s) => (s.includes('one') ? found('Info@One.test') : { discovered: [] });
    await job(); const r = await tick({ orgId: 'org1' });
    expect(r).toMatchObject({ ran: true, state: 'done' });
    expect(db.items.find((i) => i.id === 'i1')).toMatchObject({ email: 'info@one.test', emailStatus: 'verified', emailBasis: 'published' });
    expect(db.items.find((i) => i.id === 'i2')!.email).toBeNull();
    expect(db.items.find((i) => i.id === 'i3')).toMatchObject({ email: 'keep@three.test' });
    const p = await progressOf('org1', db.jobs[0].id as string);
    expect(p).toMatchObject({ status: 'done', total: 2, processed: 2, found: 1, notFound: 1, failed: 0 });
    expect(db.eitems.find((e) => e.itemId === 'i1')!.result).toMatchObject({ method: 'website', sourceUrl: 'https://x.test/contact', basis: 'published' });
  });
  it('never overwrites an address someone saved while the website was being read', async () => {
    db.engine = () => { db.items.find((i) => i.id === 'i1')!.email = 'typed@one.test'; return found('scraped@one.test'); };
    await job(); await tick({ orgId: 'org1' });
    expect(db.items.find((i) => i.id === 'i1')!.email).toBe('typed@one.test');
    expect(db.eitems.find((e) => e.itemId === 'i1')!.outcome).toBe('skipped');
  });
  it('a found address that is not confirmed stays "unverified"', async () => {
    db.engine = () => found('a@one.test', 'LIKELY_VALID');
    await job(); await tick({ orgId: 'org1' });
    expect(db.items.find((i) => i.id === 'i1')).toMatchObject({ emailStatus: 'unverified' });
  });
  it('verifying is a separate job and never lowers a verified address', async () => {
    db.items.push({ id: 'i4', orgId: 'org1', listId: 'L1', kind: 'business', email: 'v@four.test', emailStatus: 'verified' });
    db.status = () => ({ status: 'INVALID' });
    expect((await job('verify_email'))).toMatchObject({ ok: true });
    await tick({ orgId: 'org1' });
    expect(db.items.find((i) => i.id === 'i3')).toMatchObject({ emailStatus: 'invalid' });
    expect(db.items.find((i) => i.id === 'i4')).toMatchObject({ emailStatus: 'verified' });
  });
  it('a failing record is retried once, then fails; a retry redoes only the failed ones, never the done ones', async () => {
    db.engine = (s) => (s.includes('one') ? found('a@one.test') : null); // two.test never answers
    await job(); await tick({ orgId: 'org1' });
    let p = await progressOf('org1', db.jobs[0].id as string);
    expect(p).toMatchObject({ status: 'queued', processed: 1, pending: 1 }); // released to try again later
    db.jobs[0].runAfter = new Date(0); await tick({ orgId: 'org1' });
    p = await progressOf('org1', db.jobs[0].id as string);
    expect(p).toMatchObject({ status: 'done', processed: 1, failed: 1 });
    expect(p!.error).toMatch(/1 could not be processed/);
    const callsBefore = db.engineCalls;
    expect(await retryFailed('org1', db.jobs[0].id as string)).toBe('ok');
    db.engine = () => found('b@two.test'); await tick({ orgId: 'org1' });
    expect(db.engineCalls - callsBefore).toBe(1); // only two.test was looked at again
    expect(db.items.find((i) => i.id === 'i1')!.email).toBe('a@one.test');
    expect(db.items.find((i) => i.id === 'i2')!.email).toBe('b@two.test');
  });
  it('a worker that dies mid-job is taken over after its lease expires, without redoing finished records', async () => {
    await job(); const j = db.jobs[0]; j.status = 'running'; j.lockedUntil = new Date(Date.now() + 60_000);
    expect(await tick({ orgId: 'org1' })).toEqual({ ran: false }); // a live lease is respected
    j.lockedUntil = new Date(Date.now() - 1); db.eitems[0].status = 'done'; db.eitems[0].outcome = 'found';
    db.engine = () => ({ discovered: [] }); const before = db.engineCalls;
    await tick({ orgId: 'org1' }); expect(db.engineCalls - before).toBe(1);
  });
  it('cancelling stops the job', async () => {
    await job(); const id = db.jobs[0].id as string;
    expect(await cancelJob('org1', id)).toBe(true);
    expect(await tick({ orgId: 'org1' })).toEqual({ ran: false });
    expect(db.jobs[0]).toMatchObject({ status: 'canceled', openKey: null });
  });
  it('another organization cannot see, run or cancel the job', async () => {
    await job(); const id = db.jobs[0].id as string;
    expect(await progressOf('org2', id)).toBeNull();
    expect(await cancelJob('org2', id)).toBe(false);
    expect(await tick({ orgId: 'org2' })).toEqual({ ran: false });
  });
});

describe('enrichment routes', () => {
  const post = (body: unknown) => new NextRequest('http://x/api', { method: 'POST', body: JSON.stringify(body) });
  const p = { params: { id: 'L1' } };
  it('a dry run returns the estimate and writes nothing', async () => {
    const r = await (await enrichPost(post({ kind: 'find_email', dryRun: true }), p)).json();
    expect(r.estimate).toMatchObject({ willProcess: 2, credits: 0 });
    expect(db.jobs).toHaveLength(0);
  });
  it('viewers can look at the estimate but not start, run or cancel; other organizations get 404', async () => {
    db.ctx.role = 'viewer';
    expect((await enrichPost(post({ kind: 'find_email', dryRun: true }), p)).status).toBe(200);
    expect((await enrichPost(post({ kind: 'find_email' }), p)).status).toBe(403);
    db.ctx.role = 'owner';
    const made = await (await enrichPost(post({ kind: 'find_email' }), p)).json();
    db.ctx.role = 'viewer';
    expect((await jobPost(post({ action: 'cancel' }), { params: { id: 'L1', jobId: made.jobId } })).status).toBe(403);
    db.ctx.role = 'owner'; db.ctx.orgId = 'org2';
    expect((await enrichGet(post({}), p)).status).toBe(404);
    expect((await jobPost(post({ action: 'run' }), { params: { id: 'L1', jobId: made.jobId } })).status).toBe(404);
  });
  it('rejects an unknown kind', async () => {
    expect((await enrichPost(post({ kind: 'scrape_linkedin' }), p)).status).toBe(400);
  });
});

describe('Apollo email lookup (paid, your own key)', () => {
  const people = (n: number, org = 'org1', list = 'L1') => Array.from({ length: n }, (_, k) => ({ id: `p${org}${k}`, orgId: org, listId: list, kind: 'person', source: 'apollo', sourceRef: `ap${k}`, name: `P${k}`, email: null, linkedinUrl: null }));
  const matchAll = (ids: string[], email = (id: string) => `${id}@co.test`, credits?: number) => ({ ok: true, result: { matches: Object.fromEntries(ids.map((id) => [id, { providerId: id, email: email(id), emailStatus: 'verified', linkedinUrl: 'https://www.linkedin.com/in/x-' + id }])), creditsConsumed: credits ?? ids.length, asked: ids.length } });
  const start = () => startJob({ orgId: 'org1', userId: 'u1', listId: 'L1', kind: 'apollo_email' });
  const post = (body: unknown) => enrichPost(new NextRequest('http://x/api', { method: 'POST', body: JSON.stringify(body) }), { params: { id: 'L1' } });
  beforeEach(() => { seed(); db.items.push(...people(3)); db.revealCalls = []; db.hasKey = true; db.reveal = (ids) => matchAll(ids); });

  it('only people saved from an Apollo search without an email are eligible; the estimate is the most it can cost', async () => {
    db.items.push({ id: 'm1', orgId: 'org1', listId: 'L1', kind: 'person', source: 'manual', email: null }, { id: 'm2', orgId: 'org1', listId: 'L1', kind: 'person', source: 'apollo', sourceRef: 'x', email: 'has@co.test' });
    const r = await start();
    expect(r).toMatchObject({ ok: true, estimate: { willProcess: 3, credits: 3, paid: true, account: 'your Apollo account' } });
    expect((r as { estimate: { skipped: object } }).estimate.skipped).toMatchObject({ not_apollo: 3, has_email: 2 });
  });
  it('will not start without the caller\'s own Apollo key, or without confirming the credit maximum', async () => {
    db.hasKey = false;
    expect((await post({ kind: 'apollo_email', confirmCredits: 3 })).status).toBe(409);
    db.hasKey = true;
    const noConfirm = await post({ kind: 'apollo_email' });
    expect(noConfirm.status).toBe(400); expect(await noConfirm.json()).toMatchObject({ needsConfirm: true, maxCredits: 3 });
    expect((await post({ kind: 'apollo_email', confirmCredits: 1 })).status).toBe(400);
    expect(db.jobs).toHaveLength(0); expect(db.revealCalls).toHaveLength(0);
    expect((await post({ kind: 'apollo_email', confirmCredits: 3 })).status).toBe(201);
  });
  it('saves a revealed email as unconfirmed with provider basis, keeps Apollo\'s label as a note, and reports Apollo\'s credits', async () => {
    db.reveal = (ids) => { const r = matchAll(ids, (id) => `${id}@co.test`, 2) as { result: { matches: Record<string, { email: string | null }> } }; r.result.matches.ap1.email = null; return r; };
    await start(); await tick({ orgId: 'org1' });
    const a = db.items.find((i) => i.sourceRef === 'ap0')!;
    expect(a).toMatchObject({ email: 'ap0@co.test', emailStatus: 'unverified', emailBasis: 'provider', linkedinUrl: 'https://www.linkedin.com/in/x-ap0' });
    expect(db.eitems.find((e) => e.itemId === a.id)!.result).toMatchObject({ method: 'apollo', apolloStatus: 'verified', status: 'unverified' });
    expect(db.items.find((i) => i.sourceRef === 'ap1')!.email).toBeNull(); // Apollo had no usable address for this person
    expect(await progressOf('org1', db.jobs[0].id as string)).toMatchObject({ status: 'done', found: 2, notFound: 1, creditsUsed: 2 });
  });
  it('sends people in groups of at most 10 and never the same person twice', async () => {
    db.items.push(...people(22).map((p, k) => ({ ...p, id: `q${k}`, sourceRef: `bq${k}` })));
    await start(); await tick({ orgId: 'org1', budgetMs: 60_000 });
    expect(db.revealCalls.map((c) => c.length)).toEqual([10, 10, 5]);
    expect(new Set(db.revealCalls.flat()).size).toBe(25);
  });
  it('an unclear failure is not retried on its own; a manual retry asks only the failed people', async () => {
    db.reveal = () => ({ ok: false, error: { kind: 'unavailable', message: 'Could not reach Apollo.' } });
    await start(); await tick({ orgId: 'org1' });
    expect(db.revealCalls).toHaveLength(1); // one attempt, no automatic second one
    expect(await progressOf('org1', db.jobs[0].id as string)).toMatchObject({ status: 'done', failed: 3, found: 0 });
    db.reveal = (ids) => matchAll(ids);
    expect(await retryFailed('org1', db.jobs[0].id as string)).toBe('ok'); await tick({ orgId: 'org1' });
    expect(db.revealCalls).toHaveLength(2);
    expect(await progressOf('org1', db.jobs[0].id as string)).toMatchObject({ found: 3, failed: 0 });
    expect(await retryFailed('org1', db.jobs[0].id as string)).toBe('nothing'); // done people are never asked again
  });
  it('marks people as sent BEFORE the paid call, so a crash afterwards can never ask Apollo for them again on its own', async () => {
    let during: unknown[] = [];
    db.reveal = (ids) => { during = db.eitems.map((e) => ({ status: e.status, error: e.error })); return matchAll(ids); };
    await start(); await tick({ orgId: 'org1' });
    expect(during).toHaveLength(3);
    for (const d of during as Array<{ status: string; error: string }>) { expect(d.status).toBe('failed'); expect(d.error).toMatch(/Sent to Apollo/); }
    expect(db.eitems.every((e) => e.status === 'done' && e.error === null)).toBe(true);
  });
  it('a rate limit leaves everyone queued for later: nothing is failed or charged', async () => {
    db.reveal = () => ({ ok: false, error: { kind: 'rate_limited', message: 'slow' } });
    await start(); const r = await tick({ orgId: 'org1' });
    expect(r).toMatchObject({ state: 'released' });
    expect(await progressOf('org1', db.jobs[0].id as string)).toMatchObject({ status: 'queued', pending: 3, failed: 0, processed: 0 });
    expect((db.jobs[0].runAfter as Date).getTime()).toBeGreaterThan(Date.now() + 5 * 60_000);
  });
  it('a rejected key fails the people without touching them, and the list stays as it was', async () => {
    db.reveal = () => ({ ok: false, error: { kind: 'key_rejected', message: 'Apollo did not accept your API key.' } });
    await start(); await tick({ orgId: 'org1' });
    expect(db.items.filter((i) => i.kind === 'person' && i.email).length).toBe(0);
    expect(db.eitems[0].error).toMatch(/did not accept/);
  });
  it('never overwrites an address saved while the lookup ran', async () => {
    db.reveal = (ids) => { db.items.find((i) => i.sourceRef === 'ap0')!.email = 'typed@co.test'; return matchAll(ids); };
    await start(); await tick({ orgId: 'org1' });
    const a = db.items.find((i) => i.sourceRef === 'ap0')!;
    expect(a.email).toBe('typed@co.test');
    expect(db.eitems.find((e) => e.itemId === a.id)!.outcome).toBe('skipped');
  });
  it('another organization\'s people are never looked up', async () => {
    db.items.push(...people(2, 'org2', 'L2'));
    expect(await startJob({ orgId: 'org1', userId: 'u1', listId: 'L2', kind: 'apollo_email' })).toMatchObject({ ok: false, reason: 'nothing_to_do' });
    await start(); await tick({ orgId: 'org1' });
    expect(db.revealCalls.flat().sort()).toEqual(['ap0', 'ap1', 'ap2']);
    expect(db.items.filter((i) => i.orgId === 'org2' && i.email).length).toBe(0);
  });
  it('without a connected key at run time, the people fail with a plain message and Apollo is not called', async () => {
    await start(); db.hasKey = false; await tick({ orgId: 'org1' });
    expect(db.revealCalls).toHaveLength(0);
    expect(db.eitems[0].error).toMatch(/No Apollo key/);
  });
});
