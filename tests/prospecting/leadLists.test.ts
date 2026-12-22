import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { campaignContacts, dedupeKeys, itemsToCsv, mergeItem, normalizeLinkedIn, sanitizeItem } from '@/lib/prospecting/leadLists';

describe('identity and merging', () => {
  it('accepts only real LinkedIn profile URLs and normalises them', () => {
    expect(normalizeLinkedIn('linkedin.com/in/Ada-Obi/?utm=1')).toBe('https://www.linkedin.com/in/ada-obi');
    expect(normalizeLinkedIn('https://evil.com/in/ada')).toBeUndefined();
    expect(normalizeLinkedIn('https://linkedin.com/feed')).toBeUndefined();
  });
  it('never treats a name alone as an identity', () => {
    expect(sanitizeItem({ kind: 'person', name: 'John Smith', source: 'manual' })).toBeNull();
    const a = sanitizeItem({ kind: 'person', name: 'John Smith', company: 'Acme', source: 'manual' })!;
    const b = sanitizeItem({ kind: 'person', name: 'John Smith', company: 'Globex', source: 'manual' })!;
    expect(dedupeKeys(a)[0]).not.toBe(dedupeKeys(b)[0]);
  });
  it('a found email is never assumed verified', () => {
    expect(sanitizeItem({ kind: 'person', name: 'Ada', company: 'X', email: 'Ada@X.com', source: 'engine' })).toMatchObject({ email: 'ada@x.com', emailStatus: 'unverified' });
  });
  it('a weaker record never overwrites a stronger one, but fills blanks and upgrades the same address', () => {
    const have = sanitizeItem({ kind: 'person', name: 'Ada', company: 'X', email: 'ada@x.com', emailStatus: 'verified', emailBasis: 'published', source: 'a' })!;
    const weak = sanitizeItem({ kind: 'person', name: 'Ada', company: 'X', email: 'other@x.com', emailStatus: 'unverified', emailBasis: 'guess', phone: '123', source: 'b' })!;
    expect(mergeItem(have, weak)).toMatchObject({ email: 'ada@x.com', emailStatus: 'verified', phone: '123' });
    const upgrade = mergeItem({ ...have, emailStatus: 'unverified' }, { ...have, emailStatus: 'verified' });
    expect(upgrade.emailStatus).toBe('verified');
  });
  it('only verified contacts go to a campaign unless unverified are chosen; invalid never', () => {
    const items = [
      { kind: 'person' as const, name: 'A', company: 'X', email: 'a@x.com', emailStatus: 'verified' as const },
      { kind: 'person' as const, name: 'B', company: 'X', email: 'b@x.com', emailStatus: 'unverified' as const },
      { kind: 'business' as const, name: 'C', email: 'c@x.com', emailStatus: 'invalid' as const },
    ];
    expect(campaignContacts(items, false)).toMatchObject({ skipped: 2, contacts: [{ email: 'a@x.com' }] });
    expect(campaignContacts(items, true).contacts.map((c) => c.email)).toEqual(['a@x.com', 'b@x.com']);
  });
  it('neutralises spreadsheet formulas in the CSV', () => {
    const csv = itemsToCsv([{ kind: 'business', name: '=HYPERLINK("x")', source: 'manual' }]);
    expect(csv.split('\r\n')[1]).toContain(`"'=HYPERLINK`);
  });
});

// ── routes, with an in-memory database ──
const m = vi.hoisted(() => ({
  lists: [] as Array<Record<string, unknown>>, items: [] as Array<Record<string, unknown>>, n: 0,
  ctx: { userId: 'u1', orgId: 'org1', role: 'owner' as string | null },
  leads: [] as unknown[],
}));
const dup = () => Object.assign(new Error('dup'), { code: 'P2002' });
vi.mock('@/lib/prisma', () => ({
  prisma: {
    leadList: {
      findFirst: async (a: { where: { id?: string; orgId: string; nameKey?: string } }) => m.lists.find((l) => l.orgId === a.where.orgId && (!a.where.id || l.id === a.where.id) && (!a.where.nameKey || l.nameKey === a.where.nameKey)) ?? null,
      create: async (a: { data: Record<string, unknown> }) => { if (m.lists.some((l) => l.orgId === a.data.orgId && l.nameKey === a.data.nameKey)) throw dup(); const l = { id: `l${++m.n}`, ...a.data }; m.lists.push(l); return l; },
      update: async () => ({}), delete: async (a: { where: { id: string } }) => { m.lists = m.lists.filter((l) => l.id !== a.where.id); m.items = m.items.filter((i) => i.listId !== a.where.id); return {}; },
      findMany: async (a: { where: { orgId: string } }) => m.lists.filter((l) => l.orgId === a.where.orgId).map((l) => ({ ...l, _count: { items: m.items.filter((i) => i.listId === l.id).length } })),
    },
    leadListItem: {
      findMany: async (a: { where: { listId: string; orgId: string; OR?: Array<Record<string, { in: string[] }>> } }) => m.items.filter((i) => i.listId === a.where.listId && i.orgId === a.where.orgId && (!a.where.OR || a.where.OR.some((c) => Object.entries(c).some(([f, v]) => v.in.includes(i[f] as string))))),
      count: async (a: { where: { listId: string } }) => m.items.filter((i) => i.listId === a.where.listId).length,
      create: async (a: { data: Record<string, unknown> }) => { if (m.items.some((i) => i.listId === a.data.listId && i.dedupeKey === a.data.dedupeKey)) throw dup(); const r = { id: `i${++m.n}`, ...a.data }; m.items.push(r); return r; },
      update: async (a: { where: { id: string }; data: Record<string, unknown> }) => { Object.assign(m.items.find((i) => i.id === a.where.id)!, a.data); return {}; },
      deleteMany: async (a: { where: { id: { in: string[] }; listId: string; orgId: string } }) => { const before = m.items.length; m.items = m.items.filter((i) => !(a.where.id.in.includes(i.id as string) && i.listId === a.where.listId && i.orgId === a.where.orgId)); return { count: before - m.items.length }; },
    },
    outreachCampaign: { findFirst: async (a: { where: { id: string; orgId?: string } }) => (a.where.orgId === 'org1' && a.where.id === 'c1' ? { id: 'c1', status: 'draft' } : null), update: async () => ({}) },
  },
}));
vi.mock('@/lib/campaignAuth', () => ({ requireCampaignUser: async () => ({ ok: true, userId: m.ctx.userId, scope: async () => ({ orgId: m.ctx.orgId, role: m.ctx.role, where: { orgId: m.ctx.orgId } }) }) }));
vi.mock('@/lib/outreachLeads', () => ({ addLeads: async (_c: string, _u: string, leads: unknown[]) => { m.leads = leads; return { added: leads.length, duplicates: 0, optedOut: 0, invalid: 0, overLimit: 0 }; } }));

import { GET as listGet, POST as listPost } from '@/app/api/client-acquisition/lead-lists/route';
import { GET as oneGet, DELETE as oneDelete } from '@/app/api/client-acquisition/lead-lists/[id]/route';
import { POST as itemsPost } from '@/app/api/client-acquisition/lead-lists/[id]/items/route';
import { POST as campaignPost } from '@/app/api/client-acquisition/lead-lists/[id]/campaign/route';

const req = (body?: unknown) => new NextRequest('http://x/api', { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
const ctx = (id: string) => ({ params: { id } });
beforeEach(() => { Object.assign(m, { lists: [], items: [], n: 0, leads: [], ctx: { userId: 'u1', orgId: 'org1', role: 'owner' } }); });

describe('lead list routes', () => {
  const person = (over = {}) => ({ kind: 'person', name: 'Ada Obi', company: 'Acme', email: 'ada@acme.com', emailStatus: 'verified', emailBasis: 'published', source: 'engine', ...over });

  it('creates a list, saves prospects once, and a repeat only merges (idempotent)', async () => {
    const made = await (await listPost(req({ name: 'Lagos MDs', items: [person()] }))).json();
    expect(made.saved).toMatchObject({ added: 1, merged: 0 });
    const again = await (await itemsPost(req({ items: [person(), person({ phone: '0800' })] }), ctx(made.id))).json();
    expect(again).toMatchObject({ added: 0, merged: 2 });
    expect(m.items).toHaveLength(1);
    expect(m.items[0]).toMatchObject({ phone: '0800', emailStatus: 'verified' });
  });
  it('rejects a duplicate list name within the organization but allows it in another', async () => {
    await listPost(req({ name: 'Leads' }));
    expect((await listPost(req({ name: ' leads ' }))).status).toBe(409);
    m.ctx.orgId = 'org2';
    expect((await listPost(req({ name: 'Leads' }))).status).toBe(201);
  });
  it("never shows or changes another organization's list", async () => {
    const made = await (await listPost(req({ name: 'Private', items: [person()] }))).json();
    m.ctx.orgId = 'org2';
    expect((await (await listGet(req())).json()).lists).toEqual([]);
    expect((await oneGet(req(), ctx(made.id))).status).toBe(404);
    expect((await itemsPost(req({ items: [person()] }), ctx(made.id))).status).toBe(404);
    expect((await oneDelete(req(), ctx(made.id))).status).toBe(404);
    expect(m.items).toHaveLength(1);
  });
  it('viewers can read but not write; only managers and above delete', async () => {
    const made = await (await listPost(req({ name: 'Team' }))).json();
    m.ctx.role = 'viewer';
    expect((await listPost(req({ name: 'Other' }))).status).toBe(403);
    expect((await itemsPost(req({ items: [person()] }), ctx(made.id))).status).toBe(403);
    expect((await oneGet(req(), ctx(made.id))).status).toBe(200);
    m.ctx.role = 'agent';
    expect((await oneDelete(req(), ctx(made.id))).status).toBe(403);
    m.ctx.role = 'manager';
    expect((await oneDelete(req(), ctx(made.id))).status).toBe(200);
  });
  it('starts a campaign from a list with verified contacts only, in the caller\'s organization', async () => {
    const made = await (await listPost(req({ name: 'Camp', items: [person(), person({ name: 'Bo', email: 'bo@acme.com', emailStatus: 'unverified' }), person({ name: 'No Email', email: undefined })] }))).json();
    const r = await (await campaignPost(req({ campaignId: 'c1' }), ctx(made.id))).json();
    expect(m.leads).toHaveLength(1);
    expect(r).toMatchObject({ added: 1, withoutEmail: 1, heldBack: 1 });
    expect((await campaignPost(req({ campaignId: 'someone-elses' }), ctx(made.id))).status).toBe(404);
  });
});
