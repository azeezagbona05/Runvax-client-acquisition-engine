import { prisma } from '@/lib/prisma';
import { MAX_LEADS_PER_CAMPAIGN, sanitizeLeads } from '@/lib/outreachCampaign';
import { newLeadToken } from '@/lib/outreachSender';

export interface AddLeadsResult {
  added: number;
  /** Already in this campaign. */
  duplicates: number;
  /** Unsubscribed from an earlier campaign of this account, so never added again. */
  optedOut: number;
  invalid: number;
  /** Addresses that bounced (do not exist) in an earlier campaign of this account, so they are never added again. Optional so older callers keep working. */
  bounced?: number;
  /** Past the per-campaign limit. */
  overLimit: number;
}

/** What is already known about these addresses for this campaign and account: shared by the real add and the dry run, so they cannot disagree. */
async function lookups(campaignId: string, userId: string, emails: string[]) {
  const [existing, unsubscribed, bouncedRows, count] = await Promise.all([
    prisma.outreachLead.findMany({ where: { campaignId, email: { in: emails } }, select: { email: true } }),
    prisma.outreachLead.findMany({
      where: { userId, email: { in: emails }, OR: [{ status: 'unsubscribed' }, { unsubscribedAt: { not: null } }] },
      select: { email: true },
    }),
    prisma.outreachLead.findMany({ where: { userId, email: { in: emails }, status: { in: ['failed', 'skipped'] }, error: { startsWith: 'Bounced' } }, select: { email: true } }),
    prisma.outreachLead.count({ where: { campaignId } }),
  ]);
  return { have: new Set(existing.map((e) => e.email)), optedOut: new Set(unsubscribed.map((e) => e.email)), bounced: new Set(bouncedRows.map((e) => e.email)), count };
}

/** What adding these leads WOULD do, without writing anything. Same rules and order as `addLeads`. */
export async function previewLeads(campaignId: string, userId: string, raw: unknown): Promise<AddLeadsResult & { wouldAdd: number }> {
  const { leads, invalid } = sanitizeLeads(raw);
  const r: AddLeadsResult = { added: 0, duplicates: 0, optedOut: 0, invalid, bounced: 0, overLimit: 0 };
  if (!leads.length) return { ...r, wouldAdd: 0 };
  const { have, optedOut, bounced, count } = await lookups(campaignId, userId, leads.map((l) => l.email));
  let fresh = 0;
  for (const l of leads) {
    if (have.has(l.email)) r.duplicates++;
    else if (optedOut.has(l.email)) r.optedOut++;
    else if (bounced.has(l.email)) r.bounced = (r.bounced ?? 0) + 1;
    else fresh++;
  }
  const room = Math.max(0, MAX_LEADS_PER_CAMPAIGN - count);
  r.overLimit = Math.max(0, fresh - room);
  return { ...r, wouldAdd: Math.min(fresh, room) };
}

/**
 * Adds uploaded leads to a campaign. Anyone who has ever unsubscribed from one of this
 * account's campaigns is skipped, so a re-uploaded list can't email them again.
 */
export async function addLeads(campaignId: string, userId: string, raw: unknown): Promise<AddLeadsResult> {
  const { leads, invalid } = sanitizeLeads(raw);
  const result: AddLeadsResult = { added: 0, duplicates: 0, optedOut: 0, invalid, bounced: 0, overLimit: 0 };
  if (!leads.length) return result;

  const { have, optedOut, bounced, count } = await lookups(campaignId, userId, leads.map((l) => l.email));

  const fresh = [];
  for (const l of leads) {
    if (have.has(l.email)) { result.duplicates++; continue; }
    if (optedOut.has(l.email)) { result.optedOut++; continue; }
    if (bounced.has(l.email)) { result.bounced = (result.bounced ?? 0) + 1; continue; }
    fresh.push(l);
  }
  const room = Math.max(0, MAX_LEADS_PER_CAMPAIGN - count);
  const take = fresh.slice(0, room);
  result.overLimit = fresh.length - take.length;
  if (!take.length) return result;

  // Leads belong to the same organization as their campaign.
  const owner = await prisma.outreachCampaign.findUnique({ where: { id: campaignId }, select: { orgId: true } });
  const created = await prisma.outreachLead.createMany({
    data: take.map((l) => ({
      campaignId, userId, orgId: owner?.orgId ?? null, email: l.email, name: l.name ?? null, business: l.business ?? null,
      website: l.website ?? null, token: newLeadToken(),
    })),
    skipDuplicates: true,
  });
  result.added = created.count;

  // Phone numbers live in their own table so a database without it yet still adds leads normally.
  const withPhone = take.filter((l) => l.phone);
  if (withPhone.length) {
    try {
      const ids = await prisma.outreachLead.findMany({ where: { campaignId, email: { in: withPhone.map((l) => l.email) } }, select: { id: true, email: true } });
      const idOf = new Map(ids.map((i) => [i.email, i.id]));
      await prisma.leadWhatsApp.createMany({ data: withPhone.flatMap((l) => (idOf.has(l.email) ? [{ userId, campaignId, leadId: idOf.get(l.email)!, phone: l.phone! }] : [])), skipDuplicates: true });
    } catch { /* WhatsApp table not created yet: leads are still added, WhatsApp just has no numbers */ }
  }
  return result;
}
