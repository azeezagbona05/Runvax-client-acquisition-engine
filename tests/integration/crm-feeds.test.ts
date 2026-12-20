import { describe, it, expect, beforeAll } from 'vitest';
import { prisma } from '@/lib/prisma';
import { ingestReply } from '@/lib/acqReplies';
import { crmFromOutcome, crmFromProspects, importCampaignRecords, crmContactsFor } from '@/lib/crm/core/feeds';
import { listConversations, getConversation, addConversationNote, takeOver } from '@/lib/crm/core/conversations';
import type { Actor } from '@/lib/crm/core/service';

let ORG = '', OTHER = '', CAMPAIGN = '';
const lead: Record<string, string> = {};
const U = 'fd_owner';
const manager = (o = ORG): Actor => ({ orgId: o, userId: U, role: 'manager' });
const contact = (email: string) => prisma.crmContact.findFirst({ where: { orgId: ORG, emailNorm: email } });
const reply = (who: string, text: string, messageId: string) => ingestReply({ userId: U, leadId: lead[who], text, source: 'inbox', messageId });

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { slug: { in: ['fd-main', 'fd-other'] } } });
  await prisma.user.deleteMany({ where: { id: U } });
  await prisma.user.create({ data: { id: U, email: `${U}@t.test`, emailVerified: new Date() } });
  const mk = async (slug: string) => (await prisma.organization.create({ data: { name: slug, slug, kind: 'business', createdById: U } })).id;
  ORG = await mk('fd-main'); OTHER = await mk('fd-other');
  await prisma.membership.create({ data: { orgId: ORG, userId: U, role: 'manager', status: 'active' } });
  CAMPAIGN = (await prisma.outreachCampaign.create({ data: { userId: U, orgId: ORG, name: 'Spring', subject: 's', body: 'b' } })).id;
  for (const who of ['ida', 'ned', 'oli', 'uma']) {
    lead[who] = (await prisma.outreachLead.create({ data: { userId: U, orgId: ORG, campaignId: CAMPAIGN, email: `${who}@fd.test`, name: who, business: `${who} Ltd`, token: `fd-${who}-${Date.now()}`, status: 'sent', sentAt: new Date(Date.now() - 86_400_000) } })).id;
  }
});

describe('campaign replies reach the CRM', () => {
  it('adds an interested person once, with what happened, and starts no automation', async () => {
    await reply('ida', 'Yes, I am interested. Please tell me more.', 'fd-1');
    await reply('ida', 'Yes, I am interested. Please tell me more.', 'fd-1');
    const c = await contact('ida@fd.test');
    const kinds = (await prisma.crmInteraction.findMany({ where: { contactId: c!.id } })).map((x) => x.kind);
    expect(kinds.filter((k) => k === 'reply')).toHaveLength(1);
    expect(kinds).toContain('email');
    expect(await prisma.crmLead.count({ where: { contactId: c!.id, source: 'campaign' } })).toBe(1);
    expect(await prisma.crmAutomationRun.count({ where: { contactId: c!.id } })).toBe(0);
  });
  it('does not add strangers who say no or are away', async () => {
    await reply('ned', 'Not interested, thanks.', 'fd-2');
    await reply('oli', 'I am out of the office until Monday. This is an automatic reply.', 'fd-3');
    expect(await contact('ned@fd.test')).toBeNull();
    expect(await contact('oli@fd.test')).toBeNull();
  });
  it('honours an unsubscribe from someone already in the CRM', async () => {
    await reply('ida', 'Please unsubscribe me.', 'fd-4');
    expect((await contact('ida@fd.test'))!.emailOptOutAt).not.toBeNull();
  });
  it('records a sale once', async () => {
    const l = await prisma.outreachLead.findUniqueOrThrow({ where: { id: lead.uma } });
    const ctx = { userId: U, orgId: ORG, campaignName: 'Spring', lead: l };
    await crmFromOutcome(ctx, 'customer', U); await crmFromOutcome(ctx, 'customer', U);
    const c = await contact('uma@fd.test');
    expect(c!.status).toBe('customer');
    expect(await prisma.crmInteraction.count({ where: { contactId: c!.id, refType: 'campaign_stage' } })).toBe(1);
  });
  it('links the campaign screen only to the viewer\'s own organizations', async () => {
    const find = await crmContactsFor(U, [{ orgId: ORG, email: 'ida@fd.test' }, { orgId: OTHER, email: 'ida@fd.test' }]);
    expect(find(ORG, 'ida@fd.test')).toBe((await contact('ida@fd.test'))!.id);
    expect(find(OTHER, 'ida@fd.test')).toBeNull();
  });
});

describe('saved prospects', () => {
  it('become companies, not leads, and are not duplicated', async () => {
    const before = await prisma.crmLead.count({ where: { orgId: ORG } });
    const shop = { name: 'Corner Shop', website: 'https://facebook.com/cornershop', phone: '0801' };
    await crmFromProspects(ORG, U, [shop, shop, { name: 'Other Shop', website: 'https://facebook.com/othershop' }]);
    expect(await prisma.crmCompany.count({ where: { orgId: ORG, name: { in: ['Corner Shop', 'Other Shop'] } } })).toBe(2);
    expect(await prisma.crmLead.count({ where: { orgId: ORG } })).toBe(before);
  });
});

describe('bringing in earlier records', () => {
  it('is for managers and adds nothing twice', async () => {
    await expect(importCampaignRecords({ orgId: ORG, userId: U, role: 'agent' })).rejects.toThrow(/managers/);
    expect(await importCampaignRecords(manager())).toEqual({ replies: 0, companies: 0 });
    expect(await importCampaignRecords(manager(OTHER))).toEqual({ replies: 0, companies: 0 });
    // A reply that arrived while the CRM was off.
    await prisma.campaignReply.create({ data: { userId: U, campaignId: CAMPAIGN, leadId: lead.oli, fromEmail: 'oli@fd.test', text: 'Send me the price', receivedAt: new Date(), replyClass: 'info_request' } });
    expect((await importCampaignRecords(manager())).replies).toBe(1);
    expect((await importCampaignRecords(manager())).replies).toBe(0);
    expect(await contact('oli@fd.test')).not.toBeNull();
  });
});

describe('conversations', () => {
  it('lists who is waiting for staff and keeps team notes inside the organization', async () => {
    const t = (m: number) => new Date(Date.now() - m * 60_000);
    const mk = (chatId: string, data: object) => prisma.crmConversation.create({ data: { orgId: ORG, chatId: `${chatId}-${ORG}`, agentId: 'a', channel: 'web', ...data } });
    await mk('asked', { handoffAt: t(5) });
    const held = await mk('held', { takeoverBy: U, lastStaffAt: t(10), lastVisitorAt: t(2) });
    await mk('answered', { takeoverBy: U, lastStaffAt: t(1), lastVisitorAt: t(2) });
    await mk('ai', {});
    const r = await listConversations(manager(), { status: 'needs_person' });
    expect(r.total).toBe(2);
    expect(r.counts).toEqual({ all: 4, open: 4, needs_person: 2, resolved: 0 });
    await addConversationNote(manager(), held.id, 'Call back after 3pm');
    expect((await getConversation(manager(), held.id)).notes.map((n) => n.body)).toEqual(['Call back after 3pm']);
    await expect(addConversationNote(manager(OTHER), held.id, 'x')).rejects.toThrow(/not found/);
    await expect(addConversationNote({ orgId: ORG, userId: U, role: 'viewer' }, held.id, 'x')).rejects.toThrow(/read-only/);
    await takeOver(manager(), held.id);
  });
});
