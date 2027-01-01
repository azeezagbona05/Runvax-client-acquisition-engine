/** Sales roles, invitations, who sees whose records, and what the server refuses, on a real disposable MySQL. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
const mail = vi.hoisted(() => ({ sent: [] as { to: string; html: string }[] }));
const st = vi.hoisted(() => ({ uid: '' }));
vi.mock('@/lib/email', async (o) => ({ ...(await o<object>()), createTransporter: () => ({ sendMail: async (m: never) => { mail.sent.push(m); return {}; } }) }));
vi.mock('@/lib/requireUser', () => { const g = async () => ({ ok: true, userId: st.uid }); return { requireVerifiedUser: g, requireUser: g }; });
import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { recordEnquiry, listLeads, updateLead, type Actor } from '@/lib/crm/core/service';
import { listContacts } from '@/lib/crm/core/queries';
import { contactProfile } from '@/lib/crm/core/profile';
import { acceptInvitation } from '@/lib/org/invitations';
import { changeMemberRole, removeMember } from '@/lib/org/members';
import { changeMember, deleteRole, getTeam, inviteMember, saveRole } from '@/lib/crm/sales/team';
import { createSale, getSale, listSales } from '@/lib/crm/sales/sales';
import { saveRule } from '@/lib/crm/sales/commission';
import { saveSalesSettings } from '@/lib/crm/sales/settings';
import { GET as salesGet, POST as salesPost } from '@/app/api/crm-core/sales/route';
import { as, makeOrg, makePeople, wipeOrgs } from '../helpers/crmSales';

const [O, A, M, L, R, N, F, X] = ['tm_owner', 'tm_admin', 'tm_manager', 'tm_lead', 'tm_rep', 'tm_new', 'tm_fin', 'tm_other'];
let ORG = '', OTHER = '', owner: Actor; const cust: Record<string, string> = {}, sale: Record<string, string> = {};
const me = (u: string) => as(ORG, u);
afterAll(() => wipeOrgs(['tm-main', 'tm-other'])); // an organization with sales cannot simply be deleted, so other suites must not inherit one
beforeAll(async () => {
  process.env.SMTP_HOST = 'test'; await wipeOrgs(['tm-main', 'tm-other']); await makePeople([O, A, M, L, R, N, F, X]);
  ORG = await makeOrg('tm-main', { [O]: 'owner', [A]: 'admin', [M]: 'manager', [L]: 'agent', [R]: 'agent', [F]: 'agent' }); OTHER = await makeOrg('tm-other', { [X]: 'owner' }); owner = await me(O);
  for (const [k, who] of [['lead', L], ['rep', R], ['boss', M], ['none', null]] as const) {
    cust[k] = (await recordEnquiry(ORG, { name: `Customer ${k}`, email: `${k}@tm.test`, quiet: true })).contactId;
    await prisma.crmContact.update({ where: { id: cust[k] }, data: { assigneeId: who } }); await prisma.crmLead.updateMany({ where: { contactId: cust[k] }, data: { assigneeId: who } });
    sale[k] = (await createSale(owner, { contactId: cust[k], salespersonId: who, items: [{ name: 'Thing', quantity: 1, unitPrice: 10 }] })).id;
  }
});
const numbers = async (a: Actor) => (await listSales(a, {})).sales.map((s) => Object.keys(sale).find((k) => sale[k] === s.id)).filter(Boolean).sort();

describe('invitations', () => {
  it('are emailed, work once for the right person, and give the sales role and manager', async () => {
    mail.sent = []; const r = await inviteMember(owner, { email: `${N}@T.test`, choice: 'finance', reportsToId: M }); expect(r.sent).toBe(true); expect(mail.sent[0].to).toBe(`${N}@t.test`); const token = new URL(r.joinUrl).searchParams.get('token')!; expect(mail.sent[0].html).toContain(token);
    expect((await getTeam(owner)).invitations[0]).toMatchObject({ email: `${N}@t.test`, roleName: 'Finance', expired: false }); expect(JSON.stringify(await getTeam(owner))).not.toContain(token); expect(await prisma.invitation.count({ where: { tokenHash: token } })).toBe(0);
    expect(await acceptInvitation({ userId: X, token })).toMatchObject({ ok: false, code: 'EMAIL_MISMATCH' }); expect(await acceptInvitation({ userId: N, token })).toMatchObject({ ok: true }); expect(await acceptInvitation({ userId: N, token })).toMatchObject({ ok: false, code: 'ALREADY_USED' });
    expect((await getTeam(owner)).members.find((m) => m.userId === N)).toMatchObject({ role: 'viewer', choice: 'finance', roleName: 'Finance', reportsToId: M }); expect((await me(N)).access!.perms.has('payments.confirm')).toBe(true);
  });
  it('only administrators invite, and nobody below their own rank is skipped', async () => {
    for (const u of [M, L, R]) await expect(inviteMember(await me(u), { email: 'z@t.test', choice: 'agent' })).rejects.toThrow(/administrator/);
    await expect(inviteMember(await me(A), { email: 'z@t.test', choice: 'owner' })).rejects.toThrow(/cannot invite/); await expect(inviteMember(owner, { email: 'z@t.test', choice: 'made-up' })).rejects.toThrow(/Choose a role/); await expect(inviteMember(owner, { email: 'nope', choice: 'agent' })).rejects.toThrow(/valid email/); await expect(inviteMember(owner, { email: 'z@t.test', choice: 'agent', reportsToId: X })).rejects.toThrow(/not in this organization/);
  });
});

describe('who sees what', () => {
  it('a salesperson sees their own and unassigned; a team lead also their team\'s; managers everything', async () => {
    expect(await numbers(await me(R))).toEqual(['none', 'rep']); expect(await numbers(await me(M))).toEqual(['boss', 'lead', 'none', 'rep']);
    await changeMember(owner, L, { choice: 'team_lead' }); await changeMember(owner, R, { reportsToId: L }); expect(await numbers(await me(L))).toEqual(['lead', 'none', 'rep']); expect(await numbers(await me(R))).toEqual(['none', 'rep']);
    await expect(getSale(await me(R), sale.lead)).rejects.toThrow(/not found/); await expect(getSale(await me(L), sale.boss)).rejects.toThrow(/not found/);
  });
  it('the same holds for customers and leads, on the existing CRM screens', async () => {
    const people = async (u: string) => (await listContacts(await me(u), {} as never)).contacts.map((c: { name: string | null }) => c.name).sort();
    expect(await people(R)).toEqual(['Customer none', 'Customer rep']); expect(await people(L)).toEqual(['Customer lead', 'Customer none', 'Customer rep']); await expect(contactProfile(await me(R), cust.boss)).rejects.toThrow(/not found/i); expect((await listLeads(await me(L), {})).total).toBe(3);
    const theirs = await prisma.crmLead.findFirstOrThrow({ where: { contactId: cust.rep } }); await updateLead(await me(L), theirs.id, { priority: 'high' }); await expect(updateLead(await me(L), theirs.id, { assigneeId: M })).rejects.toThrow();
  });
  it('"only what is assigned to them" hides unassigned records too', async () => {
    await saveSalesSettings(owner, { strictAssignment: true }); expect(await numbers(await me(R))).toEqual(['rep']); expect((await listContacts(await me(R), {} as never)).total).toBe(1); await expect(contactProfile(await me(R), cust.none)).rejects.toThrow(/not found/i); expect((await numbers(await me(M))).length).toBe(4); await saveSalesSettings(owner, { strictAssignment: false });
  });
  it('sales are recorded for oneself or one\'s team, not for others', async () => {
    const one = async (u: string, salespersonId: string) => createSale(await me(u), { contactId: cust.rep, salespersonId, items: [] }); await expect(one(R, M)).rejects.toThrow(/yourself or your team/); await expect(one(L, M)).rejects.toThrow(/yourself or your team/); await expect(one(L, R)).resolves.toBeTruthy(); await expect(one(R, R)).resolves.toBeTruthy();
    await expect(createSale(await me(R), { contactId: cust.boss, items: [] })).rejects.toThrow(/customer/);
  });
});

describe('roles', () => {
  it('an organization makes its own, never wider than the person making it, and holders change at once', async () => {
    const admin = await me(A), r = await saveRole(admin, null, { name: 'Cashier', base: 'viewer', scope: 'all', perms: ['sales.view', 'payments.record', 'made.up'] }); expect(r.perms).toEqual(['sales.view', 'payments.record']);
    await expect(saveRole(admin, null, { name: 'finance', perms: [] })).rejects.toThrow(/ready-made/); await expect(saveRole(admin, null, { name: 'cashier', perms: [] })).rejects.toThrow(/already have/); await expect(saveRole(admin, null, { name: 'Odd', base: 'viewer', perms: ['sales.create'] })).rejects.toThrow(/able to change customers/); await expect(saveRole(await me(M), null, { name: 'Mine', perms: [] })).rejects.toThrow(/administrator/);
    await changeMember(admin, F, { choice: r.id }); let f = await me(F); expect([f.role, f.access!.roleName, f.access!.perms.has('payments.record'), f.access!.perms.has('payments.confirm')]).toEqual(['viewer', 'Cashier', true, false]);
    await saveRole(admin, r.id, { perms: ['sales.view'], base: 'agent' }); f = await me(F); expect([f.role, f.access!.perms.has('payments.record')]).toEqual(['agent', false]); await expect(deleteRole(admin, r.id)).rejects.toThrow(/has this role/);
    for (const role of ['manager', 'agent']) await changeMemberRole({ orgId: ORG, actorId: O, actorRole: 'owner', targetUserId: F, role }); expect((await me(F)).access!.roleKey).toBeNull(); await deleteRole(admin, r.id);
    const theirs = await saveRole(await as(OTHER, X), null, { name: 'Theirs', perms: [] }); await expect(changeMember(admin, F, { choice: theirs.id })).rejects.toThrow(/Choose a role/); await expect(saveRole(admin, theirs.id, { name: 'Ours' })).rejects.toThrow(/not found/);
  });
  it('a sales role cannot be used to climb', async () => {
    for (const u of [M, L, R]) await expect(changeMember(await me(u), u, { choice: 'admin' })).rejects.toThrow(/administrator/); await expect(changeMember(await me(A), O, { choice: 'finance' })).rejects.toThrow(); await expect(changeMember(owner, O, { choice: 'agent' })).rejects.toThrow(); await expect(getTeam(await me(R))).rejects.toThrow(/managers/);
    await prisma.crmTeamProfile.upsert({ where: { orgId_userId: { orgId: ORG, userId: M } }, create: { orgId: ORG, userId: M, roleKey: 'finance' }, update: { roleKey: 'finance' } }); expect((await me(M)).access!.perms.has('payments.confirm')).toBe(false); // a leftover sales role adds nothing to a manager
  });
  it('nobody can end up reporting to themselves', async () => { await expect(changeMember(owner, L, { reportsToId: R })).rejects.toThrow(/report to each other/); await expect(changeMember(owner, L, { reportsToId: L })).rejects.toThrow(/report to each other/); await expect(changeMember(owner, L, { reportsToId: X })).rejects.toThrow(/not in this organization/); });
});

describe('the web addresses', () => {
  const req = (org: string, b?: object) => new NextRequest('http://x/api', { ...(b ? { method: 'POST', body: JSON.stringify(b) } : {}), headers: { 'x-org-id': org, cookie: `rvx_org=${org}`, 'content-type': 'application/json' } });
  it('use the signed-in person and their membership, whatever the browser says', async () => {
    st.uid = R; const mine = await (await salesGet(req(ORG))).json(); expect(mine.sales.every((s: { salespersonId: string | null }) => s.salespersonId === R || s.salespersonId === null)).toBe(true);
    st.uid = X; const r = await salesGet(req(ORG)); expect(JSON.stringify(await r.json())).not.toContain('Customer'); expect((await salesPost(req(ORG, { contactId: cust.rep, items: [], orgId: ORG }))).status).toBeGreaterThanOrEqual(400);
    st.uid = N; expect((await salesPost(req(ORG, { contactId: cust.rep, items: [] }))).status).toBe(403);
    const was = process.env.CRM_SALES; process.env.CRM_SALES = '0'; st.uid = O; expect((await salesGet(req(ORG))).status).toBe(404); if (was === undefined) delete process.env.CRM_SALES; else process.env.CRM_SALES = was;
  });
});

it('somebody leaving hands over open sales, keeps the finished ones, and their own rules stop', async () => {
  const done = (await createSale(owner, { contactId: cust.rep, salespersonId: R, status: 'confirmed', items: [{ name: 'Old', quantity: 1, unitPrice: 1 }] })).id, rule = await saveRule(owner, null, { name: 'For them', basis: 'sale', value: 1, userId: R });
  expect((await removeMember({ orgId: ORG, actorId: O, actorRole: 'owner', targetUserId: R, transferTo: M })).ok).toBe(true);
  expect((await getSale(owner, sale.rep)).sale.salespersonId).toBe(M); const d = await getSale(owner, done); expect(d.sale.salespersonId).toBe(R); expect(d.people[R]).toBe('Former member'); expect((await prisma.crmCommissionRule.findUniqueOrThrow({ where: { id: rule.id } })).active).toBe(false); expect(await prisma.crmTeamProfile.count({ where: { orgId: ORG, userId: R } })).toBe(0);
  const log = new Set((await prisma.orgAuditLog.findMany({ where: { orgId: ORG } })).map((x) => x.action)); for (const k of ['crm.role.saved', 'crm.role.removed', 'crm.team.reports_to', 'invitation.created']) expect(log, k).toContain(k);
});
