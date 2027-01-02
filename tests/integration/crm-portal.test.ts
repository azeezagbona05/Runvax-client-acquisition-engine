/** The customer portal through its real web addresses: invitations, what a customer sees, and everything they must never see. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
const mail = vi.hoisted(() => ({ sent: [] as { to: string; html: string; from: string }[], fail: false }));
const st = vi.hoisted(() => ({ uid: '' }));
vi.mock('@/lib/email', async (o) => ({ ...(await o<object>()), createTransporter: () => ({ sendMail: async (m: never) => { if (mail.fail) throw new Error('down'); mail.sent.push(m); return {}; } }) }));
vi.mock('@/lib/requireUser', () => { const g = async () => (st.uid ? { ok: true, userId: st.uid } : { ok: false, response: new Response('{"error":"Unauthorized"}', { status: 401 }) }); return { requireVerifiedUser: g, requireUser: g }; });
import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { recordEnquiry, mergeContacts, type Actor } from '@/lib/crm/core/service';
import { eraseContact, erasePreview } from '@/lib/crm/core/erase';
import { createSale } from '@/lib/crm/sales/sales';
import { createInvoice } from '@/lib/crm/sales/invoices';
import { recordPayment } from '@/lib/crm/sales/payments';
import { saveRule } from '@/lib/crm/sales/commission';
import { saveProduct } from '@/lib/crm/sales/catalogue';
import { changeFile, uploadFile } from '@/lib/crm/sales/files';
import { saveSalesSettings } from '@/lib/crm/sales/settings';
import { invitePortal, portalStatus, revokePortal, staffMessages, staffWrite } from '@/lib/crm/portal/staff';
import { POST as invite } from '@/app/api/portal/invite/route';
import { GET as accounts } from '@/app/api/portal/accounts/route';
import { GET as home } from '@/app/api/portal/[access]/route';
import { GET as part, POST as write } from '@/app/api/portal/[access]/[section]/route';
import { GET as one } from '@/app/api/portal/[access]/[section]/[id]/route';
import { GET as staffSales } from '@/app/api/crm-core/sales/route';
import { as, makeOrg, makePeople, until, wipeOrgs } from '../helpers/crmSales';

const [O, R, O2, EVE] = ['pt_owner', 'pt_rep', 'pt_owner2', 'pt_eve'], ADA = 'ada@pt.test';
let A = '', B = '', oa: Actor, ob: Actor, ada = '', bob = '', adaB = '', adaUser = '', inA = '', inB = ''; const rec: Record<string, string> = {};
const J = (b: object) => new NextRequest('http://x/api', { method: 'POST', body: JSON.stringify(b), headers: { 'content-type': 'application/json' } }), G = (q = '') => new NextRequest(`http://x/api${q}`);
const post = async (b: object) => { const r = await invite(J(b)); return { status: r.status, j: await r.json() }; };
const see = async (access: string, section: string) => { const r = await part(G(), { params: { access, section } }); return { status: r.status, j: await r.json() }; };
const open = (access: string, section: string, id: string) => one(G(), { params: { access, section, id } });
const token = () => new URL(/href="([^"]+)"/.exec(mail.sent.at(-1)!.html)![1]).searchParams.get('token')!;

afterAll(() => wipeOrgs(['pt-a', 'pt-b'])); // an organization with sales cannot simply be deleted, so other suites must not inherit one
beforeAll(async () => {
  process.env.SMTP_HOST = 'test'; await wipeOrgs(['pt-a', 'pt-b']); await prisma.user.deleteMany({ where: { email: ADA } }); await makePeople([O, R, O2, EVE]);
  A = await makeOrg('pt-a', { [O]: 'owner', [R]: 'agent' }); B = await makeOrg('pt-b', { [O2]: 'owner' }); oa = await as(A, O); ob = await as(B, O2); await saveSalesSettings(oa, { businessName: 'Alpha Stores' }); await saveSalesSettings(ob, { businessName: 'Beta Clinic' });
  ada = (await recordEnquiry(A, { name: 'Ada', email: ADA, quiet: true })).contactId; bob = (await recordEnquiry(A, { name: 'Bob', email: 'bob@pt.test', quiet: true })).contactId; adaB = (await recordEnquiry(B, { name: 'Ada', email: ADA, quiet: true })).contactId;
  await saveRule(oa, null, { name: 'HIDDENRULE', basis: 'sale', value: 10, earnedOn: 'confirmed' }); const p = await saveProduct(oa, null, { name: 'Lamp', price: '50', cost: '12.34' });
  const sold = async (a: Actor, contactId: string, k: string, productId?: string) => { rec[`${k}Sale`] = (await createSale(a, { contactId, status: 'confirmed', notes: 'HIDDENNOTE', salespersonId: a.userId, customerNote: 'Thank you', items: [productId ? { productId, quantity: 2 } : { name: `${k} item`, quantity: 1, unitPrice: 100 }] })).id; rec[`${k}Inv`] = (await createInvoice(a, rec[`${k}Sale`], { issue: true })).id; const pay = await recordPayment(a, rec[`${k}Sale`], { amount: '40', method: 'cash', confirm: true, notes: 'HIDDENPAY' }); rec[`${k}Rcp`] = (await prisma.crmReceipt.findUniqueOrThrow({ where: { paymentId: pay.id } })).id; };
  await sold(oa, ada, 'ada', p.id); await sold(oa, bob, 'bob'); await sold(ob, adaB, 'beta'); rec.draft = (await createSale(oa, { contactId: ada, items: [{ name: 'DRAFTTHING', quantity: 1, unitPrice: 9 }] })).id;
  const doc = async (contactId: string, name: string, shared: boolean) => (await uploadFile(oa, { kind: 'customer', name, bytes: Buffer.from(`%PDF-1.4 ${name}`), contactId, shared })).id; rec.shared = await doc(ada, 'contract.pdf', true); rec.private = await doc(ada, 'PRIVATEFILE.pdf', false); rec.bobFile = await doc(bob, 'bob.pdf', true);
});

describe('the invitation', () => {
  it('goes only to the customer\'s own mailbox; the team never sees the link', async () => {
    expect((await portalStatus(oa, ada)).state).toBe('not_invited'); mail.sent = []; const r = await invitePortal(oa, ada); expect(r.state).toBe('invited'); expect(mail.sent[0].to).toBe(ADA); expect(mail.sent[0].from).toContain('Alpha Stores via'); expect(JSON.stringify(r)).not.toContain(token()); expect(await prisma.crmPortalInvite.count({ where: { tokenHash: token() } })).toBe(0);
    await expect(invitePortal(await as(A, R), ada)).rejects.toThrow(); await expect(invitePortal(ob, ada)).rejects.toThrow(/not found/); mail.fail = true; await expect(invitePortal(oa, bob)).rejects.toThrow(/could not be sent/); mail.fail = false; expect((await portalStatus(oa, bob)).state).toBe('revoked');
  });
  it('sending again replaces the earlier link; an expired or made-up one says so', async () => {
    const old = token(); await invitePortal(oa, ada); expect((await post({ action: 'look', token: old })).status).toBe(410); expect((await post({ action: 'look', token: 'made-up' })).status).toBe(404); expect((await post({ action: 'look', token: token() })).j).toEqual({ business: 'Alpha Stores', email: ADA, hasAccount: false });
    await prisma.crmPortalInvite.updateMany({ where: { contactId: ada, status: 'pending' }, data: { expiresAt: new Date(Date.now() - 1000) } }); expect((await portalStatus(oa, ada)).state).toBe('expired'); expect((await post({ action: 'create', token: token(), name: 'Ada', password: 'longenough', terms: true })).status).toBe(410); await invitePortal(oa, ada);
  });
  it('makes an account that belongs to no organization, once', async () => {
    const t = token(); expect((await post({ action: 'create', token: t, name: 'Ada', password: 'short', terms: true })).status).toBe(400); expect((await post({ action: 'create', token: t, name: 'Ada', password: 'longenough' })).status).toBe(400);
    const two = await Promise.all([post({ action: 'create', token: t, name: 'Ada', password: 'longenough', terms: true }), post({ action: 'create', token: t, name: 'Ada', password: 'longenough', terms: true })]); expect(two.map((x) => x.status).filter((s) => s === 201)).toHaveLength(1); expect((await post({ action: 'look', token: t })).j.code).toBe('used');
    const u = await prisma.user.findFirstOrThrow({ where: { email: ADA } }); adaUser = u.id; expect(u.password).not.toContain('longenough'); expect(await prisma.membership.count({ where: { userId: u.id } })).toBe(0); expect(await prisma.lifecycleEmail.count({ where: { userId: u.id, key: 'optout' } })).toBe(1); expect((await portalStatus(oa, ada)).state).toBe('accepted'); await expect(invitePortal(oa, ada)).rejects.toThrow(/already uses/);
  });
  it('a second business uses the same sign-in, and only that address may accept', async () => {
    await invitePortal(ob, adaB); const t = token(); expect((await post({ action: 'look', token: t })).j.hasAccount).toBe(true); expect((await post({ action: 'create', token: t, name: 'x', password: 'longenough', terms: true })).j.code).toBe('has_account'); st.uid = ''; expect((await post({ action: 'accept', token: t })).status).toBe(401); st.uid = EVE; expect((await post({ action: 'accept', token: t })).j.code).toBe('other_account');
    st.uid = adaUser; expect((await post({ action: 'accept', token: t })).status).toBe(200); const l = (await (await accounts(G())).json()).accounts; expect(l.map((x: { business: string }) => x.business)).toEqual(['Alpha Stores', 'Beta Clinic']); [inA, inB] = l.map((x: { id: string }) => x.id);
  });
});

describe('what a customer sees', () => {
  const ALL = ['sales', 'invoices', 'receipts', 'payments', 'documents', 'appointments', 'messages'];
  it('their own records with this one business, and the right totals', async () => {
    st.uid = adaUser; const d = await (await home(G(), { params: { access: inA } })).json(); expect(d.business.name).toBe('Alpha Stores'); expect(d.totals).toEqual({ purchases: 1, total: '100', paid: '40', credited: '0', refunded: '0', outstanding: '60' }); expect(d.due).toHaveLength(1);
    for (const s of ['sales', 'invoices', 'receipts', 'payments', 'documents']) expect((await see(inA, s)).j.rows, s).toHaveLength(1); const s = await (await open(inA, 'sales', rec.adaSale)).json(); expect(s.sale).toMatchObject({ note: 'Thank you', total: '100' }); expect(s.sale.items[0]).toMatchObject({ name: 'Lamp', quantity: '2', unitPrice: '50' });
    expect((await (await home(G(), { params: { access: inB } })).json()).totals.total).toBe('100'); expect(JSON.stringify((await see(inB, 'sales')).j)).toContain('beta item');
  });
  it('never notes, cost, commission, staff, drafts, private files or other customers', async () => {
    const text = [JSON.stringify(await (await home(G(), { params: { access: inA } })).json()), JSON.stringify(await (await open(inA, 'sales', rec.adaSale)).json()), ...(await Promise.all(ALL.map(async (s) => JSON.stringify((await see(inA, s)).j))))].join('\n');
    for (const bad of ['HIDDENNOTE', 'HIDDENPAY', 'HIDDENRULE', '12.34', 'commission', 'salesperson', 'createdBy', 'recordedBy', 'DRAFTTHING', 'PRIVATEFILE', 'Bob', 'bob', 'beta', 'Beta', O, 'orgId']) expect(text, bad).not.toContain(bad);
  });
  it('opens their documents and nobody else\'s, by any address', async () => {
    const pdf = await open(inA, 'invoices', rec.adaInv); expect(pdf.status).toBe(200); expect(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString()).toBe('%PDF-'); expect((await open(inA, 'receipts', rec.adaRcp)).status).toBe(200); expect((await open(inA, 'documents', rec.shared)).status).toBe(200);
    for (const [s, id] of [['sales', rec.bobSale], ['invoices', rec.bobInv], ['receipts', rec.bobRcp], ['documents', rec.bobFile], ['documents', rec.private], ['sales', rec.draft], ['sales', rec.betaSale], ['invoices', rec.betaInv], ['receipts', rec.betaRcp], ['invoices', rec.adaSale], ['made-up', 'x']]) expect((await open(inA, s, id)).status, `${s} ${id}`).toBe(404);
    const draft = await createInvoice(oa, (await createSale(oa, { contactId: ada, status: 'confirmed', items: [{ name: 'Z', quantity: 1, unitPrice: 0 }] })).id); expect((await open(inA, 'invoices', draft.id)).status).toBe(404);
    await changeFile(oa, rec.shared, { downloadable: false }); expect((await open(inA, 'documents', rec.shared)).status).toBe(403); await changeFile(oa, rec.shared, { shared: false }); expect((await open(inA, 'documents', rec.shared)).status).toBe(404); expect(await prisma.orgAuditLog.count({ where: { orgId: A, action: 'crm.portal.document_opened', actorType: 'customer' } })).toBe(3);
  });
  it('somebody else, somebody signed out and a staff member without an account get nothing', async () => {
    for (const [u, code] of [[EVE, 404], [O, 404], ['', 401]] as const) { st.uid = u; expect((await home(G(), { params: { access: inA } })).status).toBe(code); for (const s of ALL) expect((await see(inA, s)).status).toBe(code); expect((await open(inA, 'invoices', rec.adaInv)).status).toBe(code); expect((await write(J({ text: 'hi' }), { params: { access: inA, section: 'messages' } })).status).toBe(code); }
  });
  it('a customer is not staff: the CRM refuses them', async () => { st.uid = adaUser; const r = await staffSales(new NextRequest('http://x/api', { headers: { 'x-org-id': A, cookie: `rvx_org=${A}` } })); expect(r.status === 200 ? (await r.json()).total : 0).toBe(0); });
});

it('messages go both ways and reach the right people', async () => {
  st.uid = adaUser; expect((await write(J({ text: 'Is it ready?' }), { params: { access: inA, section: 'messages' } })).status).toBe(201); expect(await until(() => prisma.crmNotification.findFirst({ where: { orgId: A, kind: 'portal' } }))).toMatchObject({ title: 'Ada wrote in the portal' });
  expect((await portalStatus(oa, ada)).unread).toBe(1); mail.sent = []; await staffWrite(oa, ada, 'Yes, come by'); expect((await staffMessages(oa, ada)).messages.map((m) => m.body)).toEqual(['Is it ready?', 'Yes, come by']); await until(async () => mail.sent.length === 1); expect(mail.sent[0].html).not.toContain('come by');
  const m = (await see(inA, 'messages')).j.rows; expect(m).toHaveLength(2); expect(JSON.stringify(m)).not.toContain(O); expect((await see(inB, 'messages')).j.rows).toHaveLength(0); await expect(staffWrite(oa, bob, 'hello')).rejects.toThrow(/does not use/); expect((await write(J({ text: '' }), { params: { access: inA, section: 'messages' } })).status).toBe(400);
});
it('taking access away works at once, for that business only', async () => {
  st.uid = adaUser; await revokePortal(oa, ada); expect((await home(G(), { params: { access: inA } })).status).toBe(404); expect((await open(inA, 'invoices', rec.adaInv)).status).toBe(404); expect((await home(G(), { params: { access: inB } })).status).toBe(200); expect((await (await accounts(G())).json()).accounts).toHaveLength(1);
  await invitePortal(oa, ada); expect((await post({ action: 'accept', token: token() })).status).toBe(200); expect((await home(G(), { params: { access: inA } })).status).toBe(200);
});
it('joining two records of one customer moves their sales and their access', async () => {
  const twin = (await recordEnquiry(A, { name: 'Ada T', email: 'ada2@pt.test', quiet: true })).contactId; await createSale(oa, { contactId: twin, status: 'confirmed', items: [{ name: 'Twin thing', quantity: 1, unitPrice: 1 }] }); await mergeContacts(oa, twin, ada);
  st.uid = adaUser; const r = await see(inA, 'sales'); expect(r.status).toBe(200); expect(r.j.rows.length).toBe(3); expect(await prisma.crmSale.count({ where: { orgId: A, contactId: ada } })).toBe(0); ada = twin;
});
it('erasing a customer ends the portal and removes files, but keeps the financial records', async () => {
  const before = await prisma.crmSale.count({ where: { orgId: A } }), pv = await erasePreview(oa, ada); expect(JSON.stringify(pv)).toMatch(/"kept":4/); const name = (await prisma.crmContact.findUniqueOrThrow({ where: { id: ada } })).name!; await eraseContact(oa, ada, name);
  st.uid = adaUser; expect((await home(G(), { params: { access: inA } })).status).toBe(404); expect(await prisma.crmSale.count({ where: { orgId: A } })).toBe(before); expect(await prisma.crmSale.findUniqueOrThrow({ where: { id: rec.adaSale } })).toMatchObject({ contactId: null, customerName: 'Ada' }); expect(await prisma.crmFile.count({ where: { orgId: A, contactId: ada } })).toBe(0); expect(await prisma.crmFileBlob.count({ where: { fileId: rec.private } })).toBe(0); expect(await prisma.crmPortalMessage.count({ where: { orgId: A, contactId: ada } })).toBe(0); expect((await home(G(), { params: { access: inB } })).status).toBe(200);
});
