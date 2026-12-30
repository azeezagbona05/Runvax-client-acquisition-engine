import { recordAgentAudit } from '@/lib/audit/service';
import type { CustomAgent } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { crmCoreEnabled } from '../core/flag';
import { CrmError, defaultCountry, recordEnquiry } from '../core/service';
import { contactByIdentity } from '../core/identities';
import { normEmail, normPhone } from '../core/normalize';
import { orgOfAgent } from '../core/conversations';
import { parseWaExternalId } from '@/lib/whatsapp/crm';
import { book, cancel, findSlots, getSettings, OCCUPYING, reschedule, type BookCtx } from './service';
import { when } from './notify';
import type { Slot } from './slots';

/** The chat this turn belongs to, and what was just said in it, oldest first. */
export interface Turn { chatId: string | null; externalId: string; recent: { r: string; t: string }[] }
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
  /** Move or cancel one of this customer's own appointments. Resolves to the reply the visitor should see, or null when nothing was asked for. */
  tryChange: (change: unknown, text: string) => Promise<string | null>;
}

/** Times are looked up for this many services at a time; with more, the assistant is given every name and asks which one. */
const DETAILED = 3;
const plain = (s: string) => ` ${s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[\s.,;:!?()'"\/&+*_-]+/g, ' ').trim()} `;
/** The services being talked about: what the visitor said counts before what the assistant said, and recent before old. */
export function mentioned<T extends { name: string }>(services: T[], recent: { r: string; t: string }[], extra = ''): T[] {
  const lines = [...recent.filter((m) => m.r === 'v').reverse(), { r: 'v', t: extra }, ...recent.filter((m) => m.r !== 'v').reverse()].map((m) => plain(m.t));
  const rank = (s: T) => {
    const full = plain(s.name), words = full.trim().split(' ').filter((w) => w.length >= 4);
    const whole = lines.findIndex((l) => full.trim() && l.includes(full));
    const part = lines.findIndex((l) => words.some((w) => l.includes(` ${w}`)));
    return whole >= 0 ? whole : part >= 0 ? part + 0.5 : -1;
  };
  return services.map((s) => ({ s, at: rank(s) })).filter((x) => x.at >= 0).sort((a, b) => a.at - b.at).map((x) => x.s);
}

/** Said word for word before anything is cancelled. Only a plain yes straight after it cancels, whatever the model returns. */
const askCancel = (what: string) => `Just to check: shall I cancel your ${what}? Please reply yes to cancel it, or no to keep it.`;
const YES = /^\s*(yes|yeah|yep|yh|y|ok|okay|sure|correct|confirm(ed)?|go ahead|please do|do it|cancel it)\b/i, NO = /\b(no|not|don'?t|do not|keep|wait|instead|move|change|reschedule|actually)\b/i;
export const saysYes = (t: string) => YES.test(t) && !NO.test(t);

const CHANGE = /\b(cancel\w*|re-?schedul\w*|move|moving|change|postpone|another time|different time|can'?t make it|cannot make it)\b/i;
const INTENT = /\b(book|booking|appointment|schedule|reserve|slot|available|availability|come in|visit|consultation|check.?up)\b/i;

/**
 * Prepare the real calendar for one chat turn, or null when the CRM scheduling is not set up (no services, nobody offering them, or the feature is off), in which case the
 * receptionist behaves exactly as before. The customer is looked up only to show their EXISTING appointments; nothing is created until they choose a time.
 */
export async function bookingContext(agent: CustomAgent, hasBookingSkill: boolean, visitor: Visitor, text: string, history: number, turn: Turn = { chatId: null, externalId: '', recent: [] }): Promise<BookingContext | null> {
  if (!crmCoreEnabled() || !hasBookingSkill) return null;
  try {
    const orgId = await orgOfAgent(agent); if (!orgId) return null;
    const services = await prisma.crmService.findMany({ where: { orgId, active: true, staff: { some: { staff: { active: true, rules: { some: { kind: 'hours' } } } } } }, orderBy: { name: 'asc' }, take: 60 });
    if (!services.length) return null;
    const settings = await getSettings(orgId), tz = settings.timezone;
    const shown = services.length <= DETAILED ? services : mentioned(services, [...turn.recent.slice(-6), { r: 'v', t: text }], visitor.need).slice(0, DETAILED);
    const lines: string[] = []; let any = false;
    for (const s of shown) {
      const r = await findSlots(orgId, { serviceId: s.id, days: 14 });
      const picks = spread(r.slots, tz, 6);
      if (picks.length) any = true;
      lines.push(`- ${s.name} (${s.durationMin} min): ${picks.length ? picks.map((p) => `${short(p.start, tz)} with ${p.staffName} [${tokenOf(s.id, p.staffId, p.start)}]`).join('; ') : 'NO free times in the next 14 days'}`);
    }
    if (services.length > shown.length) lines.push(`${shown.length ? 'Other services' : 'Services'} that can be booked: ${services.filter((x) => !shown.includes(x)).map((x) => `${x.name} (${x.durationMin} min)`).join('; ')}. ${shown.length ? 'If they want one of these' : 'Ask which one they want, by its name'}, and its free times will be listed here next. Do not give times for a service without a list.`);

    // Typing somebody's email proves nothing, so only appointments made in this same chat, or by the owner of the WhatsApp number that is writing, are shown or changed.
    // A record that also has an email may have been matched by that email, so its phone is not proof enough; those customers have the link in their emails.
    const wa = parseWaExternalId(turn.externalId), caller = wa ? await contactByIdentity(orgId, 'phone', normPhone(`+${wa.waId}`, await defaultCountry(orgId)) ?? '') : null;
    const own = [...(turn.chatId ? [{ chatId: turn.chatId }] : []), ...(caller && !caller.deletedAt && !caller.emailNorm && !(await prisma.crmContactIdentity.count({ where: { orgId, contactId: caller.id, kind: 'email' } })) ? [{ contactId: caller.id }] : [])];
    const mine = own.length ? await prisma.crmAppointment.findMany({ where: { orgId, OR: own, status: { in: [...OCCUPYING] }, startsAt: { gt: new Date() } }, orderBy: { startsAt: 'asc' }, take: 5 }) : [];
    const people = new Map((await prisma.crmStaff.findMany({ where: { orgId, id: { in: mine.map((m) => m.staffId).filter((x): x is string => !!x) } }, select: { id: true, name: true } })).map((p) => [p.id, p.name]));
    const label = (a: (typeof mine)[number]) => `${a.serviceName ?? 'appointment'}${a.staffId && people.has(a.staffId) ? ` with ${people.get(a.staffId)}` : ''} on ${short(a.startsAt!, tz)}`;
    const code = (a: { id: string }) => `appt-${a.id.slice(-8)}`;
    const changeable = mine.filter((a) => a.startsAt!.getTime() - Date.now() >= settings.cancelNoticeHours * 3_600_000);
    // Times it could move to: the same service with the same person, so nothing else about it changes.
    const moves: string[] = [], wantsChange = CHANGE.test(text) || turn.recent.slice(-4).some((m) => CHANGE.test(m.t));
    if (wantsChange) for (const a of changeable.slice(0, 2)) if (a.serviceId && a.staffId) {
      const free = spread((await findSlots(orgId, { serviceId: a.serviceId, staffId: a.staffId, days: 21, ignoreAppointmentId: a.id })).slots.filter((s) => s.start.getTime() !== a.startsAt!.getTime()), tz, 6);
      moves.push(`- [${code(a)}] can move to: ${free.length ? free.map((p) => `${short(p.start, tz)} [${tokenOf(a.serviceId!, p.staffId, p.start)}]`).join('; ') : 'NO free times in the next 3 weeks'}`);
    }
    const existing = mine.length ? [
      `This customer ALREADY has: ${mine.map((a) => `${label(a)} (${a.status === 'confirmed' ? 'confirmed' : 'awaiting confirmation'}) [${code(a)}]${changeable.includes(a) ? '' : ', too soon to change here: the team must do it'}`).join('; ')}. Mention it instead of booking a duplicate.`,
      ...moves,
      changeable.length ? `Only if they clearly ask to cancel one of these, put { "action": "cancel", "appointment": its code } in "change". To move one, ${moves.length ? 'offer only the times listed for it and, once they choose, put' : 'ask which one; its free times will be listed here next. Then put'} { "action": "move", "appointment": its code, "to": the code of the new time } in "change", and leave "book" null. Otherwise "change" must be null. Never say it is moved or cancelled yourself: the system does it and replaces your reply.` : '',
    ].filter(Boolean).join('\n') : 'If they ask about, move or cancel an appointment that is not listed here, say you cannot see it in this chat: they can use the link in their confirmation email, or the team can help. Never confirm or deny that somebody has an appointment.';
    const prompt = [
      'LIVE CALENDAR (this overrides any earlier line about a booking page or not seeing the calendar). These are the ONLY times that are free. Never offer, confirm or hint at any other time, date or person, and never say a time is free if it is not listed.',
      ...lines,
      any || shown.length < services.length ? 'When the visitor clearly chooses one of these times AND has given their name and an email or phone, put that exact bracketed code in "book". Otherwise "book" must be null. Never say an appointment is booked or confirmed yourself: the system confirms it and replaces your reply.' : 'There is nothing free right now: say so, do not invent times, and offer to have the team arrange one.',
      'Codes in square brackets are for you only: never write them in "reply".',
      existing,
    ].filter(Boolean).join('\n');
    return {
      prompt, orgId, intent: INTENT.test(text) || history > 0 && INTENT.test(visitor.need ?? ''),
      tryChange: async (raw, said) => {
        const last = [...turn.recent].reverse().find((m) => m.r !== 'v')?.t ?? '';
        const asked = mine.find((a) => last === askCancel(label(a)));
        const log = (a: { id: string }, action: string, description: string) => recordAgentAudit(prisma, agent, { action, description, targetType: 'appointment', targetId: a.id, run: { id: turn.chatId ?? a.id, initiated: 'automated', approval: 'not_required' }, dedupeKey: `appt:${a.id}:${action}:${Date.now().toString(36)}` });
        try {
          if (asked && saysYes(said)) {
            await cancel(CUSTOMER(orgId), asked.id, 'Cancelled by the customer in a chat');
            await log(asked, 'agent.appointment.cancelled', 'Appointment cancelled at the customer\'s request');
            return `Your ${label(asked)} is cancelled. Would you like another time?`;
          }
          const c = raw && typeof raw === 'object' ? raw as { action?: unknown; appointment?: unknown; to?: unknown } : null;
          if (!c || (c.action !== 'cancel' && c.action !== 'move')) return null;
          const a = mine.find((x) => code(x) === String(c.appointment ?? '').replace(/[[\]\s]/g, ''));
          if (!a) return 'I cannot see that appointment in this chat. You can use the link in your confirmation email, or the team can help you.';
          if (c.action === 'cancel') return changeable.includes(a) ? askCancel(label(a)) : `Your ${label(a)} is too soon for me to cancel. Please contact the team directly.`;
          const t = parseToken(c.to);
          if (!t || !a.serviceId || !a.staffId || !a.serviceId.endsWith(t.svc) || !a.staffId.endsWith(t.staff)) return 'Which of the available times would you like to move it to?';
          const u = await reschedule(CUSTOMER(orgId), a.id, { start: t.start });
          await log(a, 'agent.appointment.moved', 'Appointment moved at the customer\'s request');
          return `Done: your ${a.serviceName ?? 'appointment'} is now on ${when(u.startsAt!, tz)}. ${u.status === 'confirmed' ? 'It is confirmed.' : 'The team will confirm the new time shortly.'}`;
        } catch (e) {
          if (!(e instanceof CrmError)) throw e;
          return e.status === 403 ? e.message : /no longer available|just taken|overlaps/.test(e.message) ? 'Sorry, that time is no longer available. Which other time would suit you?' : 'I could not change that appointment. The team can help you with it.';
        }
      },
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
