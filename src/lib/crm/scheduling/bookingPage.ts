/**
 * The public booking page: customers choose a free time themselves. It adds no booking rules of its own. Free times come from findSlots and every booking
 * goes through book(), so staff hours, time off, notice, Google Calendar and the double-booking lock are the same as for the team and the AI Receptionist.
 */
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { getAppUrl } from '@/lib/url';
import { atLeast } from '@/lib/org/roles';
import { crmCoreEnabled } from '../core/flag';
import { type Actor, CrmError, defaultCountry, noteUnconfirmed, queueDuplicate, recordEnquiry } from '../core/service';
import { contactByIdentity } from '../core/identities';
import { cleanText, normEmail, normPhone } from '../core/normalize';
import { book, cancel, findSlots, getSettings, OCCUPYING, reschedule, type BookCtx } from './service';
import { manageToken, openToken } from './manage';
import { addDays, dateKey, parseDateKey, wallOf } from './time';
import { groupByDay } from './slots';

const CUSTOMER = (orgId: string): BookCtx => ({ orgId, userId: null, role: null, source: 'website', byStaff: false });
/** Unfinished business one person may have from the page at once, and bookings a page takes in an hour: a filled diary is a closed shop. */
export const OPEN_PER_PERSON = 3;
export const HOURLY_CAP = 40;
const DAYS_SHOWN = 14;

// ── Settings (managers) ──────────────────────────────────────────────────────────────────────────────────────────────
const RESERVED = new Set(['manage', 'admin', 'api', 'runvax', 'support', 'help', 'login']);
export const slugify = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50).replace(/-+$/, '');
export const validBookingSlug = (s: unknown): s is string => typeof s === 'string' && /^[a-z0-9](?:[a-z0-9-]{1,48}[a-z0-9])$/.test(s) && !s.includes('--') && !RESERVED.has(s);
export const bookingUrl = (slug: string) => `${getAppUrl()}/book/${slug}`;

/** Services with somebody working to do them; anything else would only ever show an empty calendar. */
export const bookable = (orgId: string, online = true) => ({ orgId, active: true, ...(online ? { online: true } : {}), staff: { some: { staff: { active: true, rules: { some: { kind: 'hours' } } } } } }) satisfies Prisma.CrmServiceWhereInput;

export async function bookingPageSettings(orgId: string) {
  const [s, org, ready] = await Promise.all([
    prisma.crmSchedulingSettings.findUnique({ where: { orgId }, select: { bookingOn: true, bookingSlug: true, bookingIntro: true } }),
    prisma.organization.findUnique({ where: { id: orgId }, select: { name: true } }),
    prisma.crmService.count({ where: bookable(orgId) }),
  ]);
  return { on: !!s?.bookingOn, slug: s?.bookingSlug ?? '', suggested: slugify(org?.name ?? ''), intro: s?.bookingIntro ?? '', url: s?.bookingSlug ? bookingUrl(s.bookingSlug) : null, ready: ready > 0 };
}

export async function saveBookingPage(a: Actor, p: Record<string, unknown>) {
  if (!atLeast(a.role, 'manager')) throw new CrmError(403, 'Only managers and above can change the booking page.');
  const cur = await bookingPageSettings(a.orgId), data: { bookingOn?: boolean; bookingSlug?: string; bookingIntro?: string | null } = {};
  if (p.slug !== undefined) {
    const slug = typeof p.slug === 'string' ? p.slug.trim().toLowerCase() : '';
    if (!validBookingSlug(slug)) throw new CrmError(400, 'Use 3 to 50 letters, numbers and single dashes for the address, for example bright-smiles.');
    data.bookingSlug = slug;
  }
  if (p.intro !== undefined) data.bookingIntro = cleanText(p.intro, 400);
  if (p.on !== undefined) {
    if (typeof p.on !== 'boolean') throw new CrmError(400, 'Choose on or off.');
    if (p.on && !(data.bookingSlug ?? cur.slug)) throw new CrmError(400, 'Choose the address of your page first.');
    if (p.on && !cur.ready) throw new CrmError(409, 'Add a service, and give somebody who offers it working hours, before switching the page on.');
    data.bookingOn = p.on;
  }
  try { await prisma.crmSchedulingSettings.upsert({ where: { orgId: a.orgId }, create: { orgId: a.orgId, ...data }, update: data }); }
  catch (e) { if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new CrmError(409, 'That address is taken. Please choose another.'); throw e; }
  return bookingPageSettings(a.orgId);
}

// ── The page (public) ────────────────────────────────────────────────────────────────────────────────────────────────
const logoOf = (branding: unknown) => { const u = (branding as { logoUrl?: unknown } | null)?.logoUrl; return typeof u === 'string' && /^https:\/\//.test(u) ? u : null; };
export interface PublicPage { orgId: string; slug: string; business: string; logoUrl: string | null; intro: string | null; timezone: string; confirms: boolean; services: { id: string; name: string; description: string | null; durationMin: number; staff: { id: string; name: string }[] }[] }

/** A page that is switched on, for an active business. Null for everything else, so an address never says which it was. */
export async function loadBookingPage(slug: unknown): Promise<PublicPage | null> {
  if (!crmCoreEnabled() || !validBookingSlug(slug)) return null;
  const s = await prisma.crmSchedulingSettings.findUnique({ where: { bookingSlug: slug }, select: { orgId: true, bookingOn: true, bookingIntro: true, timezone: true, confirmationPolicy: true, org: { select: { name: true, status: true, settings: { select: { branding: true } } } } } });
  if (!s?.bookingOn || s.org.status !== 'active') return null;
  const services = await prisma.crmService.findMany({ where: bookable(s.orgId), orderBy: { name: 'asc' }, take: 100, select: { id: true, name: true, description: true, durationMin: true, staff: { where: { staff: { active: true, rules: { some: { kind: 'hours' } } } }, select: { staff: { select: { id: true, name: true } } } } } });
  return { orgId: s.orgId, slug, business: s.org.name, logoUrl: logoOf(s.org.settings?.branding), intro: s.bookingIntro, timezone: s.timezone, confirms: s.confirmationPolicy === 'auto', services: services.map((x) => ({ id: x.id, name: x.name, description: x.description, durationMin: x.durationMin, staff: x.staff.map((y) => y.staff).sort((p, q) => p.name.localeCompare(q.name)) })) };
}

export interface FreeDays { days: { date: string; times: { start: string; staffId: string }[] }[]; from: string; next: string | null; timezone: string }
/** Two weeks of free times. With no person chosen, each time is shown once, with whoever is free then. */
async function freeDays(orgId: string, q: { serviceId: string; staffId?: string; from?: unknown; ignoreAppointmentId?: string }): Promise<FreeDays> {
  const set = await getSettings(orgId), w = wallOf(new Date(), set.timezone), today = dateKey(w.y, w.m, w.d);
  const asked = typeof q.from === 'string' ? parseDateKey(q.from) : null, askedKey = asked ? dateKey(asked.y, asked.m, asked.d) : today;
  const last = addDays(w.y, w.m, w.d, set.maxAdvanceDays), lastKey = dateKey(last.y, last.m, last.d);
  const from = askedKey < today ? today : askedKey > lastKey ? lastKey : askedKey, f = parseDateKey(from)!;
  const { slots } = await findSlots(orgId, { serviceId: q.serviceId, staffId: q.staffId || undefined, from, days: DAYS_SHOWN, ignoreAppointmentId: q.ignoreAppointmentId });
  const days = groupByDay(slots, set.timezone).map((d) => {
    const seen = new Set<number>();
    return { date: d.date, times: d.slots.filter((s) => !seen.has(s.start.getTime()) && !!seen.add(s.start.getTime())).map((s) => ({ start: s.start.toISOString(), staffId: s.staffId })) };
  });
  const n = addDays(f.y, f.m, f.d, DAYS_SHOWN), next = dateKey(n.y, n.m, n.d);
  return { days, from, next: next <= lastKey ? next : null, timezone: set.timezone };
}
export async function pageTimes(page: PublicPage, q: { service?: unknown; staff?: unknown; from?: unknown }): Promise<FreeDays | null> {
  const svc = page.services.find((s) => s.id === q.service); if (!svc) return null;
  const staff = q.staff ? svc.staff.find((s) => s.id === q.staff) : undefined; if (q.staff && !staff) return null;
  return freeDays(page.orgId, { serviceId: svc.id, staffId: staff?.id, from: q.from });
}

export type Answer = { status: number; body: Record<string, unknown> };
const no = (status: number, error: string, fields?: string[]): Answer => ({ status, body: { ok: false, error, ...(fields ? { fields } : {}) } });
const ID_RE = /^[A-Za-z0-9_-]{16,32}$/;
/** Said for every reason a time cannot be had, so a stranger who types somebody's email learns nothing about them. */
const GONE = 'That time is not available any more. Please choose another.';

const view = async (orgId: string, a: { id: string; status: string; serviceName: string | null; staffId: string | null; startsAt: Date | null; endsAt: Date | null }) => ({
  status: a.status, service: a.serviceName, start: a.startsAt?.toISOString() ?? null, end: a.endsAt?.toISOString() ?? null,
  staff: a.staffId ? (await prisma.crmStaff.findFirst({ where: { id: a.staffId, orgId }, select: { name: true } }))?.name ?? null : null,
});

export async function bookFromPage(page: PublicPage, b: Record<string, unknown>, now = new Date()): Promise<Answer> {
  if (typeof b.website === 'string' && b.website.trim()) return { status: 200, body: { ok: true } }; // a bot filled the hidden field: nothing is stored
  const svc = page.services.find((s) => s.id === b.service), staff = svc?.staff.find((s) => s.id === b.staff), start = new Date(typeof b.start === 'string' ? b.start : NaN);
  if (!svc || !staff || isNaN(start.getTime())) return no(409, GONE);
  const name = cleanText(b.name, 200), rawEmail = cleanText(b.email, 190), rawPhone = cleanText(b.phone, 40);
  const email = normEmail(rawEmail), phone = normPhone(rawPhone, await defaultCountry(page.orgId)), bad: string[] = [];
  if (!name) bad.push('name');
  if (rawEmail ? !email : !phone) bad.push('email');
  if (rawPhone && !phone) bad.push('phone');
  if (bad.length) return no(400, !rawEmail && !rawPhone ? 'Please give your name, and an email address or phone number.' : 'Please check the highlighted details.', bad);

  const ref = typeof b.submissionId === 'string' && ID_RE.test(b.submissionId) ? `page:${b.submissionId}` : null;
  const notice = (await getSettings(page.orgId)).cancelNoticeHours;
  const done = async (a: Parameters<typeof view>[1]): Promise<Answer> => ({ status: 200, body: { ok: true, appointment: await view(page.orgId, a), manage: `/book/manage/${manageToken(a.id)}`, emailed: !!email, changeUntilHours: notice, canChange: !!a.startsAt && a.startsAt.getTime() - now.getTime() >= notice * 3_600_000 } });
  // Sent again after a dropped connection: the same booking, not a second one.
  const again = ref ? await prisma.crmAppointment.findFirst({ where: { orgId: page.orgId, chatId: ref } }) : null;
  if (again) return done(again);
  if ((await prisma.crmAppointment.count({ where: { orgId: page.orgId, source: 'website', createdAt: { gt: new Date(now.getTime() - 3_600_000) } } })) >= HOURLY_CAP) return no(429, 'We are getting a lot of bookings right now. Please try again shortly, or contact us directly.');
  // Look before recording an enquiry, so a time that has gone leaves nothing behind.
  const day = wallOf(start, page.timezone);
  const free = await findSlots(page.orgId, { serviceId: svc.id, staffId: staff.id, from: dateKey(day.y, day.m, day.d), days: 1 });
  if (!free.slots.some((s) => s.start.getTime() === start.getTime())) return no(409, GONE);

  const ids = await prisma.crmContactIdentity.findMany({ where: { orgId: page.orgId, OR: [...(email ? [{ kind: 'email', norm: email }] : []), ...(phone ? [{ kind: 'phone', norm: phone }] : [])] }, select: { contactId: true } });
  const known = await prisma.crmContact.findMany({ where: { orgId: page.orgId, OR: [{ id: { in: ids.map((i) => i.contactId) } }, ...(email ? [{ emailNorm: email }] : []), ...(phone ? [{ phoneNorm: phone }] : [])] }, select: { id: true } });
  if (known.length && (await prisma.crmAppointment.count({ where: { orgId: page.orgId, contactId: { in: known.map((c) => c.id) }, source: 'website', status: { in: [...OCCUPYING] }, startsAt: { gt: now } } })) >= OPEN_PER_PERSON) return no(409, 'We could not take this booking online. Please contact us directly.');

  // With an email, the email says who this is. A phone that already belongs to another record is left for the team, so nobody books in, or gets mail about, someone else's.
  const holder = email && phone ? await contactByIdentity(page.orgId, 'phone', phone) : null;
  const clash = holder && holder.id !== (await contactByIdentity(page.orgId, 'email', email!))?.id ? holder : null;
  try {
    const enq = await recordEnquiry(page.orgId, { name, email, phone: clash ? null : phone, source: 'website_form', sourceRef: ref, service: svc.name, summary: cleanText(b.note, 600) ?? undefined });
    if (clash) { await noteUnconfirmed(page.orgId, enq.contactId, 'phone', phone!); if (!clash.deletedAt) await queueDuplicate(page.orgId, enq.contactId, clash.id, 'email_phone_conflict'); }
    return done(await book(CUSTOMER(page.orgId), { contactId: enq.contactId, leadId: enq.leadId, serviceId: svc.id, staffId: staff.id, start, notes: b.note, chatId: ref }));
  } catch (e) {
    if (!(e instanceof CrmError)) throw e;
    // The same form sent twice at once: whichever came second is given the first one's booking.
    const twin = ref ? await prisma.crmAppointment.findFirst({ where: { orgId: page.orgId, chatId: ref } }) : null;
    return twin ? done(twin) : no(e.status === 400 ? 400 : 409, e.status === 400 ? 'Please check your details and try again.' : GONE);
  }
}

// ── The customer's own link ──────────────────────────────────────────────────────────────────────────────────────────
async function mine(token: unknown) {
  const id = crmCoreEnabled() ? openToken(token) : null;
  const a = id ? await prisma.crmAppointment.findUnique({ where: { id }, include: { org: { select: { name: true, status: true, settings: { select: { branding: true } } } } } }) : null;
  return a && a.org.status === 'active' ? a : null;
}
/** Only what the person holding the link needs: never a name, an address or the business's notes. */
export async function loadManaged(token: unknown) {
  const a = await mine(token); if (!a) return null;
  const s = await getSettings(a.orgId), page = await prisma.crmSchedulingSettings.findUnique({ where: { orgId: a.orgId }, select: { bookingOn: true, bookingSlug: true } });
  const live = (OCCUPYING as readonly string[]).includes(a.status) && !!a.startsAt && a.startsAt.getTime() > Date.now();
  const inTime = !!a.startsAt && a.startsAt.getTime() - Date.now() >= s.cancelNoticeHours * 3_600_000;
  return { business: a.org.name, logoUrl: logoOf(a.org.settings?.branding), timezone: s.timezone, appointment: await view(a.orgId, a), canChange: live && inTime, tooLate: live && !inTime, noticeHours: s.cancelNoticeHours, bookAgain: page?.bookingOn && page.bookingSlug ? `/book/${page.bookingSlug}` : null };
}
export async function managedTimes(token: unknown, from: unknown): Promise<FreeDays | null> {
  const a = await mine(token); if (!a?.serviceId || !a.staffId) return null;
  return freeDays(a.orgId, { serviceId: a.serviceId, staffId: a.staffId, from, ignoreAppointmentId: a.id });
}
export async function changeManaged(token: unknown, b: Record<string, unknown>): Promise<Answer> {
  const a = await mine(token); if (!a) return no(404, 'This link does not work any more.');
  try {
    if (b.action === 'cancel') await cancel(CUSTOMER(a.orgId), a.id, 'Cancelled by the customer online');
    else if (b.action === 'move' && typeof b.start === 'string') await reschedule(CUSTOMER(a.orgId), a.id, { start: b.start });
    else return no(400, 'Unknown request.');
  } catch (e) { if (e instanceof CrmError) return no(e.status, e.message); throw e; }
  return { status: 200, body: { ok: true, ...(await loadManaged(token)) } };
}
