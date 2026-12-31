/**
 * Records from the rest of the product arriving in the CRM: campaign replies and outcomes, and saved prospects.
 * The live hooks never throw, so a CRM problem cannot lose a reply or stop a save.
 *
 * Two rules keep this safe. Nothing here fires the "new lead" automations, so a person who has just written to us is never
 * emailed automatically. And a saved prospect has not enquired: it becomes a company, not a lead or a contact.
 */
import { prisma } from '@/lib/prisma';
import { atLeast } from '@/lib/org/roles';
import { personalOrgIdOf } from '@/lib/org/scope';
import { REPLY_LABEL, freshText, isPositive, type ReplyClass } from '@/lib/replyIntel';
import { crmCoreEnabled } from './flag';
import { CrmError, logInteraction, recordEnquiry, type Actor } from './service';
import { contactByIdentity } from './identities';
import { cleanText, domainOf, normEmail, normName } from './normalize';

export interface CampaignPerson { id: string; email: string; name?: string | null; business?: string | null; sentAt?: Date | null }
export interface CampaignContext { userId: string; orgId?: string | null; campaignName: string; lead: CampaignPerson }

const orgFor = async (orgId: string | null | undefined, userId: string) => orgId ?? (await personalOrgIdOf(userId));
const quietly = async (what: string, fn: () => Promise<unknown>) => {
  if (!crmCoreEnabled()) return;
  try { await fn(); } catch (e) { console.error(`[crm-feeds] ${what} failed:`, e instanceof Error ? e.message.slice(0, 160) : 'error'); }
};

async function findContact(orgId: string, email: string) {
  const norm = normEmail(email);
  if (!norm) return null;
  const c = await contactByIdentity(orgId, 'email', norm);
  return c?.mergedIntoId ? prisma.crmContact.findFirst({ where: { id: c.mergedIntoId, orgId }, select: { id: true, mergedIntoId: true, emailOptOutAt: true, status: true } }) : c;
}
const logged = (orgId: string, refType: string, refId: string) => prisma.crmInteraction.findFirst({ where: { orgId, refType, refId }, select: { id: true } });

/** The person as a CRM contact with a campaign enquiry, plus a line saying when the campaign emailed them. */
async function enquiry(orgId: string, c: CampaignContext) {
  const r = await recordEnquiry(orgId, { name: c.lead.name, email: c.lead.email, company: c.lead.business, source: 'campaign', sourceRef: `outreach:${c.lead.id}`, summary: `From the "${c.campaignName}" email campaign`, quiet: true });
  await sent(orgId, r.contactId, r.leadId, c);
  return r;
}
async function sent(orgId: string, contactId: string, leadId: string | null, c: CampaignContext) {
  if (!c.lead.sentAt || (await logged(orgId, 'campaign_send', c.lead.id))) return;
  await logInteraction(prisma, { orgId, contactId, leadId, kind: 'email', summary: `Emailed in the "${c.campaignName}" campaign`, refType: 'campaign_send', refId: c.lead.id, at: c.lead.sentAt });
}

export interface ReplyRecord { id: string; replyClass: string; text: string; receivedAt: Date }

/** Returns true when the reply was added. Someone who says no, or asks to stop, is only noted if the CRM already knows them. */
async function addReply(c: CampaignContext, reply: ReplyRecord): Promise<boolean> {
  if (reply.replyClass === 'out_of_office') return false;
  const orgId = await orgFor(c.orgId, c.userId);
  if (!orgId || (await logged(orgId, 'campaign_reply', reply.id))) return false;
  const unwelcome = reply.replyClass === 'unsubscribe' || reply.replyClass === 'not_interested';
  let contactId: string, leadId: string | null = null;
  if (unwelcome) {
    const known = await findContact(orgId, c.lead.email);
    if (!known) return false;
    contactId = known.id;
    await sent(orgId, contactId, null, c);
    if (reply.replyClass === 'unsubscribe' && !known.emailOptOutAt) await prisma.crmContact.update({ where: { id: contactId }, data: { emailOptOutAt: reply.receivedAt } });
  } else ({ contactId, leadId } = await enquiry(orgId, c));
  const label = REPLY_LABEL[reply.replyClass as ReplyClass] ?? 'Reply';
  // Kind 'reply' is what stops any follow-up sequence running for this contact.
  await logInteraction(prisma, { orgId, contactId, leadId, kind: 'reply', summary: `Replied to "${c.campaignName}": ${label}`, body: freshText(reply.text).slice(0, 4000) || null, refType: 'campaign_reply', refId: reply.id, at: reply.receivedAt });
  return true;
}
export const crmFromReply = (c: CampaignContext, reply: ReplyRecord) => quietly('reply', () => addReply(c, reply));

/** What the sender recorded about a campaign contact: interested, demo_booked, proposal_sent, customer or lost. */
async function addOutcome(c: CampaignContext, outcome: string, actorId: string | null): Promise<void> {
  const orgId = await orgFor(c.orgId, c.userId);
  if (!orgId) return;
  if (outcome === 'lost' || outcome === 'not_interested') {
    const lead = await prisma.crmLead.findUnique({ where: { orgId_source_sourceRef: { orgId, source: 'campaign', sourceRef: `outreach:${c.lead.id}` } }, select: { id: true, contactId: true, status: true } });
    if (!lead || lead.status === 'lost' || lead.status === 'converted') return;
    await prisma.crmLead.update({ where: { id: lead.id }, data: { status: 'lost' } });
    await logInteraction(prisma, { orgId, contactId: lead.contactId, leadId: lead.id, kind: 'status_change', summary: `Marked ${outcome.replace('_', ' ')} in the "${c.campaignName}" campaign`, actorId });
    return;
  }
  const { contactId, leadId } = await enquiry(orgId, c);
  const ref = `${c.lead.id}:${outcome}`;
  if (await logged(orgId, 'campaign_stage', ref)) return;
  if (outcome === 'customer') {
    await prisma.crmContact.updateMany({ where: { id: contactId, orgId, status: { not: 'customer' } }, data: { status: 'customer', convertedAt: new Date() } });
    await prisma.crmLead.updateMany({ where: { id: leadId, orgId }, data: { status: 'converted', convertedAt: new Date() } });
  }
  await logInteraction(prisma, { orgId, contactId, leadId, kind: 'status_change', summary: `Marked ${outcome.replace('_', ' ')} in the "${c.campaignName}" campaign`, actorId, refType: 'campaign_stage', refId: ref });
}
export const crmFromOutcome = (c: CampaignContext, outcome: string, actorId: string | null) => quietly('outcome', () => addOutcome(c, outcome, actorId));

/** The sender's answer to a reply, on the contact's history. */
export const crmFromAnswer = (c: { userId: string; orgId?: string | null; email: string; replyId: string; text: string; actorId: string }) => quietly('answer', async () => {
  const orgId = await orgFor(c.orgId, c.userId);
  const contact = orgId ? await findContact(orgId, c.email) : null;
  if (orgId && contact) await logInteraction(prisma, { orgId, contactId: contact.id, kind: 'email', summary: 'You answered their reply', body: c.text.slice(0, 4000), actorId: c.actorId, refType: 'campaign_answer', refId: c.replyId });
});

export interface SavedBusiness { name?: string; website?: string; phone?: string; address?: string; category?: string }
// Pages many businesses share. They are kept as the website but never used to tell two businesses apart.
const SHARED_HOSTS = /(^|\.)(facebook|instagram|linkedin|x|twitter|tiktok|youtube|google|yelp|wixsite|wordpress|blogspot|business\.site|linktr)(\.[a-z.]+)?$|(^|\.)(business\.site|linktr\.ee)$/i;

/** A found business as a company. One already there is never overwritten; one somebody removed is not brought back (`removed`). Null: no name. */
export async function saveBusiness(orgId: string, userId: string, b: SavedBusiness): Promise<{ id: string; created: boolean; removed: boolean } | null> {
  const name = cleanText(b.name, 200);
  if (!name) return null;
  const host = domainOf(b.website);
  const domain = host && !SHARED_HOSTS.test(host) ? host : null;
  const find = () => prisma.crmCompany.findFirst({ where: { orgId, OR: [{ nameNorm: normName(name) }, ...(domain ? [{ domain }] : [])] }, orderBy: { deletedAt: 'asc' }, select: { id: true, deletedAt: true } });
  const was = (c: { id: string; deletedAt: Date | null }) => ({ id: c.id, created: false, removed: !!c.deletedAt });
  const have = await find();
  if (have) return was(have);
  try {
    const c = await prisma.crmCompany.create({ data: { orgId, createdById: userId, name, nameNorm: normName(name), domain, website: cleanText(b.website, 300), phone: cleanText(b.phone, 40), address: cleanText(b.address, 400), industry: cleanText(b.category, 120), notes: 'Saved from Find Prospects.' }, select: { id: true } });
    return { id: c.id, created: true, removed: false };
  } catch (e) { const other = (e as { code?: string }).code === 'P2002' ? await find() : null; if (other) return was(other); throw e; }
}
const addBusiness = async (orgId: string, userId: string, b: SavedBusiness) => !!(await saveBusiness(orgId, userId, b))?.created;
export const crmFromProspects = (orgId: string | null | undefined, userId: string, businesses: SavedBusiness[]) => quietly('prospect', async () => {
  const org = await orgFor(orgId, userId);
  if (org) for (const b of businesses) await addBusiness(org, userId, b);
});

/** Which of these people are already in the CRM of an organization the viewer belongs to, for linking from the campaign screens. */
export async function crmContactsFor(userId: string, people: { orgId: string | null; email: string }[]): Promise<(orgId: string | null, email: string) => string | null> {
  const found = new Map<string, string>();
  if (crmCoreEnabled() && people.length) {
    try {
      const own = await personalOrgIdOf(userId);
      const wanted = Array.from(new Set(people.map((p) => p.orgId ?? own).filter((x): x is string => !!x)));
      const mine = await prisma.membership.findMany({ where: { userId, status: 'active', orgId: { in: wanted } }, select: { orgId: true } });
      const emails = Array.from(new Set(people.map((p) => normEmail(p.email)).filter((x): x is string => !!x)));
      const rows = await prisma.crmContact.findMany({ where: { orgId: { in: mine.map((m) => m.orgId) }, emailNorm: { in: emails }, deletedAt: null }, select: { id: true, orgId: true, emailNorm: true } });
      for (const r of rows) found.set(`${r.orgId} ${r.emailNorm}`, r.id);
      return (orgId, email) => found.get(`${orgId ?? own} ${normEmail(email)}`) ?? null;
    } catch { /* the campaign screen works without the links */ }
  }
  return () => null;
}

/** Bring in what happened before the CRM was switched on. Safe to run again: what is already there is skipped. */
export async function importCampaignRecords(a: Actor): Promise<{ replies: number; companies: number }> {
  if (!atLeast(a.role, 'manager')) throw new CrmError(403, 'Only managers and above can bring in records.');
  const org = await prisma.organization.findUnique({ where: { id: a.orgId }, select: { legacyOwnerUserId: true } });
  const owner = org?.legacyOwnerUserId;
  const campaign = { OR: [{ orgId: a.orgId }, ...(owner ? [{ orgId: null, userId: owner }] : [])] };
  const person = { id: true, email: true, name: true, business: true, sentAt: true, stage: true, outcome: true, userId: true, campaign: { select: { name: true } } } as const;
  const ctx = (l: { userId: string; campaign: { name: string }; id: string; email: string; name: string | null; business: string | null; sentAt: Date | null }): CampaignContext => ({ userId: l.userId, orgId: a.orgId, campaignName: l.campaign.name, lead: l });

  let replies = 0;
  const rows = await prisma.campaignReply.findMany({ where: { campaign }, orderBy: { receivedAt: 'asc' }, take: 2000, include: { lead: { select: person } } });
  for (const r of rows) if (await addReply(ctx(r.lead), r)) replies++;
  const marked = await prisma.outreachLead.findMany({ where: { campaign, OR: [{ stage: { not: null } }, { outcome: 'interested' }] }, take: 2000, select: person });
  for (const l of marked) await addOutcome(ctx(l), l.stage ?? 'interested', null);

  let companies = 0;
  const saved = await prisma.prospect.findMany({ where: { OR: [{ orgId: a.orgId }, ...(owner ? [{ orgId: null, userId: owner }] : [])] }, orderBy: { savedAt: 'asc' }, take: 2000, select: { businessName: true, businessData: true } });
  for (const p of saved) if (await addBusiness(a.orgId, a.userId, { ...(p.businessData as SavedBusiness), name: p.businessName })) companies++;
  return { replies, companies };
}
