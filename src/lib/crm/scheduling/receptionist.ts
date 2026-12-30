import { recordAgentAudit } from '@/lib/audit/service';
import type { CustomAgent } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { crmCoreEnabled } from '../core/flag';
import { CrmError, defaultCountry, recordEnquiry } from '../core/service';
import { contactByIdentity } from '../core/identities';
import { normEmail, normPhone } from '../core/normalize';
import { orgOfAgent } from '../core/conversations';
import { book, findSlots, contactAppointments, type BookCtx } from './service';
import { when } from './notify';
import type { Slot } from './slots';

interface Visitor { name?: string; email?: string; phone?: string; company?: string; need?: string }
const CUSTOMER = (orgId: string): BookCtx => ({ orgId, userId: null, role: null, source: 'ai_receptionist', byStaff: false });

/** A token names one slot the assistant was shown: service, staff and start minute. It is only an identifier; booking re-checks everything on the server. */
export const tokenOf = (serviceId: string, staffId: string, start: Date) => `${serviceId.slice(-6)}-${staffId.slice(-6)}-${Math.floor(start.getTime() / 60_000).toString(36)}`;
export function parseToken(t: unknown): { svc: string; staff: string; start: Date } | null {
  const m = typeof t === 'string' ? t.trim().match(/^([a-z0-9]{6})-([a-z0-9]{6})-([a-z0-9]{4,9})$/i) : null;
  if (!m) return null;
  const mins = parseInt(m[3].toLowerCase(), 36);
  return Number.isFinite(mins) ? { svc: m[1], staff: m[2], start: new Date(mins * 60_000) } : null;
}

const short = (d: Date, tz: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(d);
/** At most two times a day over the first few days, so the assistant offers a spread rather than eight slots on one morning. */
const spread = (slots: Slot[], tz: string, max: number) => {
  const per = new Map<string, number>(); const out: Slot[] = [];
  for (const s of slots) { const k = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(s.start); if ((per.get(k) ?? 0) >= 2) continue; per.set(k, (per.get(k) ?? 0) + 1); out.push(s); if (out.length >= max) break; }
  return out;
};

export interface BookingContext {
  /** Text appended to the assistant's instructions. */
  prompt: string;
  /** True when the visitor is clearly trying to book, so an unfinished attempt is worth recording. */
  intent: boolean;
  orgId: string;
  /** Act on the token the assistant returned. Resolves to the reply the visitor should see, or null when no booking was made or attempted. */
  tryBook: (token: unknown, visitor: Visitor, chatId: string) => Promise<string | null>;
}

const INTENT = /\b(book|booking|appointment|schedule|reserve|slot|available|availability|come in|visit|consultation|check.?up)\b/i;

/**
 * Prepare the real calendar for one chat turn, or null when the CRM scheduling is not set up (no services, nobody offering them, or the feature is off), in which case the
 * receptionist behaves exactly as before. The customer is looked up only to show their EXISTING appointments; nothing is created until they choose a time.
 */
export async function bookingContext(agent: CustomAgent, hasBookingSkill: boolean, visitor: Visitor, text: string, history: number): Promise<BookingContext | null> {
  if (!crmCoreEnabled() || !hasBookingSkill) return null;
  try {
    const orgId = await orgOfAgent(agent); if (!orgId) return null;
    const services = await prisma.crmService.findMany({ where: { orgId, active: true, staff: { some: { staff: { active: true, rules: { some: { kind: 'hours' } } } } } }, orderBy: { name: 'asc' }, take: 3 });
    if (!services.length) return null;
    const tz = (await findSlots(orgId, { serviceId: services[0].id, days: 1 })).settings.timezone;
    const lines: string[] = []; let any = false;
    for (const s of services) {
      const r = await findSlots(orgId, { serviceId: s.id, days: 14 });
      const picks = spread(r.slots, tz, 4);
      if (picks.length) any = true;
      lines.push(`- ${s.name} (${s.durationMin} min): ${picks.length ? picks.map((p) => `${short(p.start, tz)} with ${p.staffName} [${tokenOf(s.id, p.staffId, p.start)}]`).join('; ') : 'NO free times in the next 14 days'}`);
    }
    let existing = '';
    const email = normEmail(visitor.email), phone = normPhone(visitor.phone, await defaultCountry(orgId));
    const known = [email ? await contactByIdentity(orgId, 'email', email) : null, phone ? await contactByIdentity(orgId, 'phone', phone) : null];
    const contact = known.find((c) => c && !c.deletedAt) ?? null;
    if (contact) {
      const mine = await contactAppointments(orgId, contact.id);
      if (mine.upcoming.length) existing = `\nThis customer ALREADY has: ${mine.upcoming.map((a) => `${a.serviceName ?? 'an appointment'} on ${a.startsAt ? short(a.startsAt, tz) : '?'} (${a.status === 'confirmed' ? 'confirmed' : 'awaiting confirmation'})`).join('; ')}. Mention it instead of booking a duplicate.`;
    }
    const prompt = [
      'LIVE CALENDAR (this overrides any earlier line about a booking page or not seeing the calendar). These are the ONLY times that are free. Never offer, confirm or hint at any other time, date or person, and never say a time is free if it is not listed.',
      ...lines,
      any ? 'When the visitor clearly chooses one of these times AND has given their name and an email or phone, put that exact bracketed code in "book". Otherwise "book" must be null. Never say an appointment is booked or confirmed yourself: the system confirms it and replaces your reply.' : 'There is nothing free right now: say so, do not invent times, and offer to have the team arrange one.',
      existing.trim(),
    ].filter(Boolean).join('\n');
    return {
      prompt, orgId, intent: INTENT.test(text) || history > 0 && INTENT.test(visitor.need ?? ''),
      tryBook: async (token, v, chatId) => {
        if (token === null || token === undefined || token === '' || token === 'null') return null;
        const t = parseToken(token);
        if (!t) return `I could not confirm that time. ${any ? 'Which of the available times would you like?' : 'The team will arrange a time with you.'}`;
        const svc = services.find((s) => s.id.endsWith(t.svc)); const stf = await prisma.crmStaff.findFirst({ where: { orgId, id: { endsWith: t.staff }, active: true } });
        if (!svc || !stf) return 'I could not confirm that time. Which of the available times would you like?';
        if (!v.email && !v.phone) return 'I can book that for you. What is the best email address or phone number to confirm it with?';
        const enq = await recordEnquiry(orgId, { name: v.name, email: v.email, phone: v.phone, company: v.company, service: svc.name, source: 'ai_receptionist', sourceRef: chatId, continuing: true });
        try {
          const a = await book(CUSTOMER(orgId), { contactId: enq.contactId, leadId: enq.leadId, serviceId: svc.id, staffId: stf.id, start: t.start, chatId });
          await recordAgentAudit(prisma, agent, { action: 'agent.appointment.booked', description: a.status === 'confirmed' ? 'Appointment booked' : 'Appointment requested, awaiting confirmation', targetType: 'appointment', targetId: a.id, meta: { service: svc.name, status: a.status }, run: { id: chatId, initiated: 'automated', approval: a.status === 'confirmed' ? 'not_required' : 'pending' }, dedupeKey: `appt:${a.id}:booked` });
          const pending = a.status !== 'confirmed'; const c = await prisma.crmContact.findUnique({ where: { id: enq.contactId }, select: { email: true, phone: true } });
          return `Done: ${svc.name} with ${stf.name} on ${when(a.startsAt!, tz)}. ${pending ? 'The team will confirm it shortly' : 'It is confirmed'}${c?.email ? `, and you will get an email at ${c.email}.` : c?.phone ? `, and they will contact you on ${c.phone} if anything changes.` : '.'}`;
        } catch (e) {
          if (!(e instanceof CrmError)) throw e;
          if (/already has an appointment/.test(e.message)) return 'It looks like you already have an appointment at that time. Would you like a different time?';
          const r = await findSlots(orgId, { serviceId: svc.id, days: 14 });
          const alt = spread(r.slots, tz, 3).map((p) => `${short(p.start, tz)} with ${p.staffName} [${tokenOf(svc.id, p.staffId, p.start)}]`);
          return `Sorry, that time is no longer available.${alt.length ? ` The next free times are: ${alt.map((x) => x.replace(/ \[[^\]]+\]/, '')).join('; ')}. Which would you like?` : ' The team will get back to you with options.'}`;
        }
      },
    };
  } catch (e) { console.error('[crm-scheduling] booking context failed:', e instanceof Error ? e.message.slice(0, 160) : 'error'); return null; }
}
