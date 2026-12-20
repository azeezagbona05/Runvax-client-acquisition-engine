import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '@/lib/prisma';
import { recordEnquiry, type Actor } from '@/lib/crm/core/service';
import { getSetup, saveSetup, applySuggested, listTags, changeTag, PRESETS } from '@/lib/crm/core/setup';
import { listPipelines } from '@/lib/crm/core/pipeline';
import { listFields } from '@/lib/crm/core/queries';
import { BUSINESS_TYPES } from '@/lib/crm/metrics/terms';

let ORG = '', OTHER = '';
const U = 'st_owner', A1 = 'st_a1', A2 = 'st_a2', V = 'st_viewer';
const as = (role: Actor['role'], userId = U, o = ORG): Actor => ({ orgId: o, userId, role });
const ids = [U, A1, A2, V];
const clean = async () => { await prisma.organization.deleteMany({ where: { slug: { in: ['st-main', 'st-other'] } } }); await prisma.user.deleteMany({ where: { id: { in: ids } } }); };
const owner = async (leadId: string) => (await prisma.crmLead.findUniqueOrThrow({ where: { id: leadId }, include: { contact: true } }));

beforeAll(async () => {
  await clean();
  for (const id of ids) await prisma.user.create({ data: { id, email: `${id}@t.test`, emailVerified: new Date() } });
  const mk = async (slug: string) => (await prisma.organization.create({ data: { name: slug, slug, kind: 'business', createdById: U } })).id;
  ORG = await mk('st-main'); OTHER = await mk('st-other');
  for (const [userId, role] of [[U, 'admin'], [A1, 'agent'], [A2, 'agent'], [V, 'viewer']]) await prisma.membership.create({ data: { orgId: ORG, userId, role, status: 'active' } });
});
afterAll(clean);

describe('business settings', () => {
  it('are changed by managers, and renames only touch words', async () => {
    await expect(saveSetup(as('agent'), { businessType: 'healthcare' })).rejects.toThrow(/managers/);
    await expect(saveSetup(as('manager'), { defaultCountryCode: 'abc' })).rejects.toThrow(/country code/);
    await saveSetup(as('manager'), { businessType: 'healthcare', defaultCountryCode: '+44', labels: { status: { new: 'Just in', bogus: 'x', lost: '' }, source: { manual: 'Walk-in' } }, wording: { customers: 'Members' } });
    const s = await getSetup(as('viewer'));
    expect(s.labels).toEqual({ status: { new: 'Just in' }, source: { manual: 'Walk-in' } });
    expect(s.terms).toMatchObject({ customer: 'Patient', customers: 'Members' });
    expect(s.defaultCountryCode).toBe('44');
    expect((await getSetup(as('admin', U, OTHER))).labels.status).toEqual({});
    const r = await recordEnquiry(ORG, { name: 'P', phone: '07911 123456' });
    expect((await owner(r.leadId)).contact.phoneNorm).toContain('447911123456');
    expect((await owner(r.leadId)).status).toBe('new');
  });
  it('suggest only what is missing, and add it once', async () => {
    expect(Object.keys(PRESETS).sort()).toEqual(Object.keys(BUSINESS_TYPES).sort());
    await expect(applySuggested(as('manager'))).rejects.toThrow(/admins/);
    expect(await applySuggested(as('admin'))).toEqual({ fields: 3, pipeline: 'Treatment plans' });
    expect(await applySuggested(as('admin'))).toEqual({ fields: 0, pipeline: null });
    expect(await listFields(as('admin'))).toHaveLength(3);
    const p = await listPipelines(as('admin'));
    expect(p.map((x) => x.name)).toEqual(['Sales', 'Treatment plans']);
    expect(p[1].stages.map((s) => s.kind)).toEqual(['open', 'open', 'open', 'won', 'lost']);
    for (const type of Object.keys(PRESETS)) { await saveSetup(as('admin'), { businessType: type }); await applySuggested(as('admin')); }
  });
});

describe('the assignment rule', () => {
  it('is off until chosen, and only names people who can do the work', async () => {
    const r = await recordEnquiry(ORG, { email: 'off@st.test' });
    expect((await owner(r.leadId)).assigneeId).toBeNull();
    await expect(saveSetup(as('manager'), { assignment: { mode: 'person', members: [V, 'nobody'] } })).rejects.toThrow(/at least one/);
  });
  it('shares new enquiries by fewest open, and keeps an existing owner', async () => {
    await saveSetup(as('manager'), { assignment: { mode: 'round_robin', members: [A1, A2] } });
    const got: (string | null)[] = [];
    for (const n of [1, 2, 3, 4]) got.push((await owner((await recordEnquiry(ORG, { email: `rr${n}@st.test` })).leadId)).assigneeId);
    expect(got).toEqual([A1, A2, A1, A2]);
    const first = await prisma.crmContact.findFirstOrThrow({ where: { orgId: ORG, emailNorm: 'rr1@st.test' } });
    await prisma.crmLead.updateMany({ where: { contactId: first.id }, data: { status: 'lost' } });
    const again = await owner((await recordEnquiry(ORG, { email: 'rr1@st.test' })).leadId);
    expect([again.assigneeId, again.contact.assigneeId]).toEqual([A1, A1]);
  });
  it('leaves typed, imported and quiet records alone, and skips someone who has left', async () => {
    for (const x of [{ email: 'typed@st.test', actorId: U }, { email: 'quiet@st.test', quiet: true }]) expect((await owner((await recordEnquiry(ORG, x)).leadId)).assigneeId).toBeNull();
    await saveSetup(as('manager'), { assignment: { mode: 'person', members: [A2] } });
    await prisma.membership.updateMany({ where: { orgId: ORG, userId: A2 }, data: { status: 'removed' } });
    expect((await owner((await recordEnquiry(ORG, { email: 'gone@st.test' })).leadId)).assigneeId).toBeNull();
  });
});

describe('tags', () => {
  it('are renamed, joined and removed within one organization', async () => {
    const mk = (orgId: string, tags: string[]) => prisma.crmContact.create({ data: { orgId, tags } });
    const a = await mk(ORG, ['vip', 'old']), b = await mk(ORG, ['old']), c = await mk(OTHER, ['old']);
    await expect(listTags(as('agent'))).rejects.toThrow(/managers/);
    expect(await listTags(as('manager'))).toEqual([{ tag: 'old', count: 2 }, { tag: 'vip', count: 1 }]);
    await changeTag(as('manager'), 'old', 'VIP');
    const tags = async (id: string) => (await prisma.crmContact.findUniqueOrThrow({ where: { id } })).tags;
    expect([await tags(a.id), await tags(b.id), await tags(c.id)]).toEqual([['vip'], ['vip'], ['old']]);
    await changeTag(as('manager'), 'vip', null);
    expect(await listTags(as('manager'))).toEqual([]);
    await expect(changeTag(as('manager'), 'vip', null)).rejects.toThrow(/No contact/);
  });
});
