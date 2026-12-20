/** Owner review of what a website taught: conflicts with both sources, manual facts, role and organization rules, go-live readiness. Real MySQL. */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { prisma } from '@/lib/prisma';
import { buildScope } from '@/lib/org/scope';
import { addManualFact, dismissFact, editFact, openConflicts, removeManualFact, resolveConflict, reviewSource } from '@/lib/knowledge/discovery/review';
import { reconcileFacts } from '@/lib/knowledge/discovery/process';
import { goLiveCheck } from '@/lib/knowledge/discovery/golive';
import { KnowledgeAccessError } from '@/lib/knowledge/discovery/manage';

const UA = 'u_rv_a', UB = 'u_rv_b'; let orgA = '', orgB = '';
async function wipe() {
  for (const t of ['KnowledgeJob', 'KnowledgeScan', 'KnowledgeFact', 'KnowledgeChunk', 'KnowledgePage', 'KnowledgeSource']) await prisma.$executeRawUnsafe(`DELETE FROM \`${t}\``);
  await prisma.$executeRawUnsafe('DELETE FROM `Organization` WHERE slug LIKE ?', 'rv-%'); await prisma.$executeRawUnsafe('DELETE FROM `User` WHERE id LIKE ?', 'u_rv_%');
}
const scopeA = (role = 'owner') => buildScope(UA, { orgId: orgA, orgKind: 'business', role }, true);
const scopeB = (role = 'owner') => buildScope(UB, { orgId: orgB, orgKind: 'business', role }, true);
const site = (userId: string, orgId: string, status = 'ready', error: string | null = null) => prisma.knowledgeSource.create({ data: { userId, orgId, kind: 'website', name: 'acme.com', status, error, meta: { url: 'https://acme.com', host: 'acme.com', discovery: true } } });
const wf = (s: { id: string; orgId: string | null }, type: string, subject: string | null, text: string, key: string | null, status = 'active') => prisma.knowledgeFact.create({ data: { sourceId: s.id, orgId: s.orgId, type, subject, value: { text }, evidence: text, origin: 'website', status, conflictKey: key, sourceUrl: 'https://acme.com/pricing' } });
const st = async (id: string) => (await prisma.knowledgeFact.findUniqueOrThrow({ where: { id } })).status;
const fail = async (p: Promise<unknown>) => p.then(() => null, (e) => e as KnowledgeAccessError);

beforeEach(async () => {
  await wipe();
  for (const id of [UA, UB]) await prisma.user.create({ data: { id, email: `${id}@t.test`, name: id } });
  orgA = (await prisma.organization.create({ data: { name: 'A', slug: 'rv-a' } as never })).id; orgB = (await prisma.organization.create({ data: { name: 'B', slug: 'rv-b' } as never })).id;
});
afterAll(async () => { await wipe(); await prisma.$disconnect(); });

describe('manual facts and conflicts', () => {
  it('a manual price beats the website price, both are shown with their sources, nothing manual is changed by a rescan', async () => {
    const s = await site(UA, orgA); const web = await wf(s, 'price', 'Check-up', 'Check-up costs £40', 'price:checkup');
    const m = await addManualFact(scopeA(), { type: 'price', subject: 'Check-up', text: 'Check-up costs £45' });
    expect(await st(web.id)).toBe('needs_review');
    const c = await openConflicts(scopeA()); expect(c).toHaveLength(1);
    expect(c[0].sides.map((x) => [x.origin, x.text, x.sourceName])).toEqual([['manual', 'Check-up costs £45', 'Business details you entered'], ['website', 'Check-up costs £40', 'acme.com']]);
    await reconcileFacts({ id: s.id, orgId: s.orgId, userId: UA }); await reconcileFacts({ id: s.id, orgId: s.orgId, userId: UA });
    expect(await st(m.id)).toBe('active'); expect(await st(web.id)).toBe('needs_review');
    const review = await reviewSource(scopeA(), s.id); expect(review.conflicts).toHaveLength(1); expect(review.manual.map((x) => x.text)).toEqual(['Check-up costs £45']);
  });
  it('resolving keeps the chosen side, retires the other, and never deletes the manual fact', async () => {
    const s = await site(UA, orgA); const web = await wf(s, 'price', 'Check-up', 'Check-up costs £40', 'price:checkup');
    const m = await addManualFact(scopeA(), { type: 'price', subject: 'Check-up', text: 'Check-up costs £45' });
    await resolveConflict(scopeA(), 'price:checkup', web.id); // owner decides the website is right
    expect(await st(web.id)).toBe('edited'); expect(await st(m.id)).toBe('overridden'); expect(await prisma.knowledgeFact.count({ where: { id: m.id } })).toBe(1);
    expect(await openConflicts(scopeA())).toEqual([]);
    await reconcileFacts({ id: s.id, orgId: s.orgId, userId: UA }); expect(await st(web.id)).toBe('edited');
  });
  it('keeping the manual side overrides the website fact', async () => {
    const s = await site(UA, orgA); const web = await wf(s, 'price', 'Check-up', 'Check-up costs £40', 'price:checkup');
    const m = await addManualFact(scopeA(), { type: 'price', subject: 'Check-up', text: 'Check-up costs £45' });
    await resolveConflict(scopeA(), 'price:checkup', m.id); expect(await st(web.id)).toBe('overridden'); expect(await st(m.id)).toBe('active');
  });
  it('edit marks a website fact as the owner\'s version; dismiss retires it; remove deletes only manual facts', async () => {
    const s = await site(UA, orgA); const web = await wf(s, 'phone', null, '020 7946 0958', 'phone'); const m = await addManualFact(scopeA(), { type: 'hours', subject: null, text: 'Mon-Fri 9-5' });
    await editFact(scopeA(), web.id, '020 7946 0000'); expect(await st(web.id)).toBe('edited');
    expect((await prisma.knowledgeFact.findUniqueOrThrow({ where: { id: web.id } })).value).toMatchObject({ text: '020 7946 0000' });
    expect((await fail(removeManualFact(scopeA(), web.id)))?.message).toMatch(/Only details you entered/);
    expect((await fail(dismissFact(scopeA(), m.id)))?.message).toMatch(/removed, not dismissed/);
    await dismissFact(scopeA(), web.id); expect(await st(web.id)).toBe('overridden');
    await removeManualFact(scopeA(), m.id); expect(await prisma.knowledgeFact.count({ where: { id: m.id } })).toBe(0);
  });
  it('rejects an unknown kind of detail and empty text', async () => {
    expect((await fail(addManualFact(scopeA(), { type: 'bogus', text: 'x y' })))?.status).toBe(400); expect((await fail(addManualFact(scopeA(), { type: 'price', text: ' ' })))?.status).toBe(400);
  });
});

describe('the review of one website', () => {
  it('lists what that website and the owner taught, not what another website did', async () => {
    const one = await site(UA, orgA); const two = await site(UA, orgA);
    await wf(one, 'email', null, 'one@acme.com', 'email'); await wf(two, 'email', null, 'two@other.com', null); await addManualFact(scopeA(), { type: 'hours', text: 'Mon-Fri 9-5' });
    const r = JSON.stringify((await reviewSource(scopeA(), two.id)).learned); expect(r).toContain('two@other.com'); expect(r).toContain('Mon-Fri 9-5'); expect(r).not.toContain('one@acme.com');
  });
});

describe('organization and role rules', () => {
  it('another organization cannot see, edit, resolve or review these facts or this website', async () => {
    const s = await site(UA, orgA); const web = await wf(s, 'price', 'Check-up', 'Check-up costs £40', 'price:checkup'); await addManualFact(scopeA(), { type: 'price', subject: 'Check-up', text: '£45' });
    expect((await fail(reviewSource(scopeB(), s.id)))?.status).toBe(404);
    expect((await fail(editFact(scopeB(), web.id, 'hacked')))?.status).toBe(404); expect((await fail(dismissFact(scopeB(), web.id)))?.status).toBe(404);
    expect((await fail(resolveConflict(scopeB(), 'price:checkup', web.id)))?.status).toBe(404);
    expect(await openConflicts(scopeB())).toEqual([]); expect(await st(web.id)).toBe('needs_review');
  });
  it('resolving needs a key that belongs to the chosen fact', async () => {
    const s = await site(UA, orgA); const web = await wf(s, 'price', 'A', '£1', 'price:a');
    expect((await fail(resolveConflict(scopeA(), 'price:other', web.id)))?.status).toBe(400);
  });
  it('viewers and agents can read but not change; managers cannot manage facts; admins can', async () => {
    const s = await site(UA, orgA); const web = await wf(s, 'phone', null, '1', 'phone');
    await reviewSource(scopeA('viewer'), s.id);
    for (const role of ['viewer', 'agent', 'manager']) { expect((await fail(editFact(scopeA(role), web.id, 'nope')))?.status).toBe(403); expect((await fail(addManualFact(scopeA(role), { type: 'phone', text: '123' })))?.status).toBe(403); }
    await editFact(scopeA('admin'), web.id, 'fine');
  });
});

describe('go-live readiness', () => {
  it('blocks (unless notes cover it) while reading or after a failed first read; reports limitations otherwise', async () => {
    const pending = await site(UA, orgA, 'pending'); const failed = await site(UA, orgA, 'failed', 'The site blocks automated readers.'); const ok = await site(UA, orgA, 'ready');
    expect((await goLiveCheck(scopeA(), [pending.id], { hasNotes: false })).blockers[0]).toMatch(/still being read/);
    expect((await goLiveCheck(scopeA(), [failed.id], { hasNotes: false })).blockers[0]).toMatch(/could not be read: The site blocks/);
    expect((await goLiveCheck(scopeA(), [failed.id], { hasNotes: true })).blockers).toEqual([]);
    expect((await goLiveCheck(scopeA(), [failed.id, pending.id], { hasNotes: false })).blockers).toHaveLength(2); // two unreadable sites do not cover each other
    expect((await goLiveCheck(scopeA(), [failed.id, ok.id], { hasNotes: false })).blockers.join(' ')).not.toMatch(/site blocks/);
    const doc = await prisma.knowledgeSource.create({ data: { userId: UA, orgId: orgA, kind: 'pdf', name: 'doc.pdf', status: 'ready' } });
    expect((await goLiveCheck(scopeA(), [failed.id, doc.id], { hasNotes: false })).blockers).toEqual([]);
    // A read with serious gaps (here: nothing but a stored 'ready' row, so no pages) asks too; notes cover it and it is listed instead.
    const r = await goLiveCheck(scopeA(), [ok.id], { hasNotes: false }); expect(r.blockers.join(' ')).toMatch(/could not|Only one page/i);
    const noted = await goLiveCheck(scopeA(), [ok.id], { hasNotes: true }); expect(noted.blockers).toEqual([]); expect(noted.limitations.length).toBeGreaterThan(0);
    expect((await goLiveCheck(scopeB(), [pending.id], { hasNotes: false })).blockers).toEqual([]); // someone else's source is invisible
  });
});
