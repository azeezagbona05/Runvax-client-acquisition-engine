import { prisma } from '@/lib/prisma';
import { gcalToken } from '@/lib/integrations/providers';
import { checkRecipient } from '@/lib/acquisition/recipientGuard';
import { parseDateKey, wallToInstant } from './time';

/**
 * Google Calendar sync for CRM scheduling. It reuses the organization's existing Google Calendar connection (OrgIntegration provider "gcal", connected by an owner/admin
 * in Integrations) and adds nothing to the permissions already granted.
 *
 *  - OUT: confirmed and pending appointments are written to Google (pending ones as tentative), moved when rescheduled and removed when cancelled.
 *  - IN: the events people put on those calendars are treated as busy time, so neither staff nor the AI Receptionist is offered a time that clashes with them.
 *    Events this CRM wrote itself are ignored (the CRM already knows about them), as are free/transparent, cancelled and declined events.
 *  - Google being slow or down never blocks or fails a booking. Failed pushes are marked and retried by the hourly cron.
 *  - Edits made directly in Google to an event this CRM created are NOT read back into the CRM.
 */
const API = 'https://www.googleapis.com/calendar/v3';
export interface Interval { start: Date; end: Date }
export const eventIdFor = (appointmentId: string) => 'crm' + Buffer.from(appointmentId).toString('hex'); // Google ids allow a-v and 0-9 only
const enc = encodeURIComponent;

// ── access token (refreshing one per request would be slow) ────────────────────────────────────────────────────────────────────────────
const tokens = new Map<string, { token: string; exp: number }>();
const busyCache = new Map<string, { at: number; v: Interval[] | null }>();
export function resetGcalCache() { tokens.clear(); busyCache.clear(); }
async function token(orgId: string, fresh = false): Promise<string | null> {
  const c = tokens.get(orgId);
  if (c && !fresh && c.exp > Date.now()) return c.token;
  const t = await gcalToken('', orgId);
  if (!('token' in t)) { tokens.delete(orgId); return null; }
  tokens.set(orgId, { token: t.token, exp: Date.now() + 45 * 60_000 });
  return t.token;
}
async function g(orgId: string, path: string, init: RequestInit = {}, retry = true): Promise<Response | null> {
  const t = await token(orgId); if (!t) return null;
  try {
    const res = await fetch(API + path, { ...init, headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(10_000) });
    if (res.status === 401 && retry) { tokens.delete(orgId); await token(orgId, true); return g(orgId, path, init, false); }
    return res;
  } catch { return null; }
}

export interface SyncConfig { enabled: boolean; invite: boolean; ownerId: string | null }
/** Sync is on only when the organization has switched it on AND its Google connection is healthy. */
export async function syncConfig(orgId: string): Promise<SyncConfig> {
  const [s, i, org] = await Promise.all([
    prisma.crmSchedulingSettings.findUnique({ where: { orgId }, select: { gcalSync: true, gcalInvite: true } }),
    prisma.orgIntegration.findUnique({ where: { orgId_provider: { orgId, provider: 'gcal' } }, select: { status: true } }),
    prisma.organization.findUnique({ where: { id: orgId }, select: { createdById: true } }),
  ]);
  const ownerId = org?.createdById ?? (await prisma.membership.findFirst({ where: { orgId, role: 'owner', status: 'active' }, select: { userId: true } }))?.userId ?? null;
  return { enabled: !!s?.gcalSync && i?.status === 'connected', invite: !!s?.gcalInvite, ownerId };
}

export async function gcalStatus(orgId: string) {
  const [i, errors] = await Promise.all([
    prisma.orgIntegration.findUnique({ where: { orgId_provider: { orgId, provider: 'gcal' } }, select: { status: true, statusDetail: true, meta: true } }),
    prisma.crmAppointment.count({ where: { orgId, gcalSyncState: 'error' } }),
  ]);
  return { connected: i?.status === 'connected', error: i?.status === 'error' ? (i.statusDetail ?? 'Google no longer accepts the saved access.') : null, email: ((i?.meta ?? {}) as { email?: string }).email ?? null, failedPushes: errors };
}

// ── busy time coming IN ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
interface GEvent { id: string; status?: string; transparency?: string; start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string }; attendees?: { self?: boolean; responseStatus?: string }[]; extendedProperties?: { private?: Record<string, string> } }
/** Which events count as the person being busy. */
export function isBusyEvent(e: GEvent): boolean {
  if (e.status === 'cancelled' || e.transparency === 'transparent') return false;
  if (e.extendedProperties?.private?.crmAppointmentId) return false;
  if (e.attendees?.some((a) => a.self && a.responseStatus === 'declined')) return false;
  return !!(e.start && e.end);
}
export function eventInterval(e: GEvent, tz: string): Interval | null {
  if (e.start?.dateTime && e.end?.dateTime) { const s = new Date(e.start.dateTime), en = new Date(e.end.dateTime); return isNaN(s.getTime()) || isNaN(en.getTime()) ? null : { start: s, end: en }; }
  if (e.start?.date && e.end?.date) { // all-day: whole local days in the organization's zone
    const a = parseDateKey(e.start.date), b = parseDateKey(e.end.date); if (!a || !b) return null;
    return { start: wallToInstant(a.y, a.m, a.d, 0, tz), end: wallToInstant(b.y, b.m, b.d, 0, tz) };
  }
  return null;
}

/** Busy intervals on one calendar, or null when Google could not be read (the caller decides what that means). */
export async function calendarBusy(orgId: string, calendarId: string, from: Date, to: Date, tz: string, fresh = false): Promise<Interval[] | null> {
  const key = `${orgId}|${calendarId}|${from.getTime()}|${to.getTime()}`;
  const hit = busyCache.get(key);
  if (hit && !fresh && Date.now() - hit.at < 30_000) return hit.v;
  const out: Interval[] = []; let page = ''; let ok = true;
  for (let n = 0; n < 4; n++) {
    const res = await g(orgId, `/calendars/${enc(calendarId)}/events?singleEvents=true&showDeleted=false&maxResults=250&timeMin=${enc(from.toISOString())}&timeMax=${enc(to.toISOString())}${page ? `&pageToken=${enc(page)}` : ''}&fields=nextPageToken,items(id,status,transparency,start,end,attendees(self,responseStatus),extendedProperties/private)`);
    if (!res || !res.ok) { ok = false; break; }
    const d = await res.json().catch(() => null) as { items?: GEvent[]; nextPageToken?: string } | null;
    if (!d) { ok = false; break; }
    for (const e of d.items ?? []) if (isBusyEvent(e)) { const iv = eventInterval(e, tz); if (iv) out.push(iv); }
    if (!d.nextPageToken) break; page = d.nextPageToken;
  }
  const v = ok ? out : null;
  busyCache.set(key, { at: Date.now(), v });
  return v;
}

export interface StaffCal { id: string; gcalCalendarId: string | null }
/** Busy time per staff member, from each one's calendar (or the connected account's main calendar when none is set). */
export async function externalBusyForStaff(orgId: string, staff: StaffCal[], from: Date, to: Date, tz: string, fresh = false): Promise<{ busy: { staffId: string; start: Date; end: Date }[]; warning?: string }> {
  const cfg = await syncConfig(orgId);
  if (!cfg.enabled || !staff.length) return { busy: [] };
  const cals = Array.from(new Set(staff.map((s) => s.gcalCalendarId || 'primary'))).slice(0, 25);
  const res = await Promise.all(cals.map(async (c) => [c, await calendarBusy(orgId, c, from, to, tz, fresh)] as const));
  const by = new Map(res); const busy: { staffId: string; start: Date; end: Date }[] = []; let failed = false;
  for (const s of staff) { const v = by.get(s.gcalCalendarId || 'primary'); if (v === undefined) continue; if (v === null) { failed = true; continue; } for (const iv of v) busy.push({ staffId: s.id, ...iv }); }
  return { busy, warning: failed ? 'Google Calendar could not be read, so times that clash with events there may still be shown.' : undefined };
}

/** Called just before a booking: does Google show this person busy during the block? Reads fresh, never from the cache. Fails open (see header). */
export async function externalConflict(orgId: string, staffId: string, from: Date, to: Date, tz: string): Promise<boolean> {
  const cfg = await syncConfig(orgId); if (!cfg.enabled) return false;
  const s = await prisma.crmStaff.findFirst({ where: { id: staffId, orgId }, select: { id: true, gcalCalendarId: true } }); if (!s) return false;
  const r = await externalBusyForStaff(orgId, [s], new Date(from.getTime() - 3_600_000), new Date(to.getTime() + 3_600_000), tz, true);
  return r.busy.some((b) => b.start < to && b.end > from);
}

// ── appointments going OUT ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
const OCC = ['pending_confirmation', 'confirmed'];
type Outcome = 'ok' | 'skipped' | 'error';
async function mark(id: string, state: 'ok' | 'error', cal: string | null | undefined) {
  await prisma.crmAppointment.update({ where: { id }, data: { gcalSyncState: state, gcalSyncedAt: new Date(), ...(cal !== undefined ? { gcalCalendarId: cal } : {}) } }).catch(() => null);
}
async function removeEvent(orgId: string, calendarId: string, id: string, notify: boolean): Promise<boolean> {
  const res = await g(orgId, `/calendars/${enc(calendarId)}/events/${eventIdFor(id)}?sendUpdates=${notify ? 'all' : 'none'}`, { method: 'DELETE' });
  return !!res && (res.ok || res.status === 404 || res.status === 410);
}

/** Take these appointments' events off Google without telling anyone. Returns how many could not be removed. */
export async function removeEvents(orgId: string, rows: { id: string; calendarId: string }[]): Promise<number> {
  let left = 0;
  for (let i = 0; i < rows.length; i += 5) left += (await Promise.all(rows.slice(i, i + 5).map((r) => removeEvent(orgId, r.calendarId, r.id, false)))).filter((ok) => !ok).length;
  return left;
}

const chains = new Map<string, Promise<unknown>>();
/** Make Google match one appointment. Safe to call repeatedly (the event id is derived from the appointment id). Never throws. Pushes for one appointment run one after another in this process, each re-reading the latest state; the hourly sweep repairs anything a race across processes leaves behind. */
export function pushAppointment(id: string): Promise<Outcome> {
  const run = (chains.get(id) ?? Promise.resolve()).catch(() => null).then(() => pushNow(id));
  chains.set(id, run); void run.finally(() => { if (chains.get(id) === run) chains.delete(id); });
  return run;
}
async function pushNow(id: string): Promise<Outcome> {
  try {
    const a = await prisma.crmAppointment.findUnique({ where: { id } });
    if (!a) return 'skipped';
    const cfg = await syncConfig(a.orgId);
    if (!cfg.enabled) return 'skipped';
    const staff = a.staffId ? await prisma.crmStaff.findFirst({ where: { id: a.staffId, orgId: a.orgId }, select: { name: true, gcalCalendarId: true } }) : null;
    const want = staff?.gcalCalendarId || 'primary';

    if (!OCC.includes(a.status) || !a.startsAt || !a.endsAt) {
      if (!a.gcalCalendarId) return 'skipped';                         // never pushed, or completed/no-show history we leave alone
      if (a.status !== 'cancelled' && a.status !== 'requested') return 'skipped';
      const ok = await removeEvent(a.orgId, a.gcalCalendarId, a.id, cfg.invite);
      await mark(a.id, ok ? 'ok' : 'error', ok ? null : undefined);
      return ok ? 'ok' : 'error';
    }
    if (a.gcalCalendarId && a.gcalCalendarId !== want) { if (await removeEvent(a.orgId, a.gcalCalendarId, a.id, cfg.invite)) { await prisma.crmAppointment.update({ where: { id: a.id }, data: { gcalCalendarId: null } }); a.gcalCalendarId = null; } else { await mark(a.id, 'error', undefined); return 'error'; } }

    const contact = await prisma.crmContact.findFirst({ where: { id: a.contactId, orgId: a.orgId }, select: { name: true, email: true, phone: true } });
    const pending = a.status === 'pending_confirmation';
    let attendees: { email: string }[] | undefined;
    if (cfg.invite && contact?.email && cfg.ownerId && (await checkRecipient(cfg.ownerId, { email: contact.email })).allowed) attendees = [{ email: contact.email }];
    const body = {
      id: eventIdFor(a.id),
      summary: `${pending ? 'Unconfirmed: ' : ''}${a.serviceName ?? 'Appointment'}${contact?.name ? ` · ${contact.name}` : ''}`,
      description: [`Booked in RUNVAX CRM${a.source === 'ai_receptionist' ? ' by the AI Receptionist' : ''}.`, contact?.name && `Customer: ${contact.name}`, contact?.email && `Email: ${contact.email}`, contact?.phone && `Phone: ${contact.phone}`, staff?.name && `With: ${staff.name}`, a.notes && `Notes: ${a.notes}`].filter(Boolean).join('\n'),
      start: { dateTime: a.startsAt.toISOString() }, end: { dateTime: a.endsAt.toISOString() },
      status: pending ? 'tentative' : 'confirmed', transparency: 'opaque',
      ...(attendees ? { attendees } : {}),
      extendedProperties: { private: { crmAppointmentId: a.id, crmOrgId: a.orgId } },
    };
    const su = attendees ? 'all' : 'none';
    const cal = `/calendars/${enc(want)}/events`;
    let res = a.gcalCalendarId ? await g(a.orgId, `${cal}/${body.id}?sendUpdates=${su}`, { method: 'PUT', body: JSON.stringify(body) }) : await g(a.orgId, `${cal}?sendUpdates=${su}`, { method: 'POST', body: JSON.stringify(body) });
    if (res && !res.ok && (res.status === 404 && a.gcalCalendarId)) res = await g(a.orgId, `${cal}?sendUpdates=${su}`, { method: 'POST', body: JSON.stringify(body) });
    else if (res && res.status === 409) res = await g(a.orgId, `${cal}/${body.id}?sendUpdates=${su}`, { method: 'PUT', body: JSON.stringify(body) });
    if (!res || !res.ok) { await mark(a.id, 'error', undefined); return 'error'; }
    await mark(a.id, 'ok', want);
    return 'ok';
  } catch { return 'error'; }
}

/** Hourly: retry pushes that failed, and push upcoming appointments made before sync was switched on. Capped so one run stays quick. */
export async function syncSweep(cap = 40, onlyOrg?: string, until = Infinity): Promise<{ pushed: number; failed: number }> {
  const orgs = (await prisma.crmSchedulingSettings.findMany({ where: { gcalSync: true, ...(onlyOrg ? { orgId: onlyOrg } : {}) }, select: { orgId: true } })).map((o) => o.orgId);
  if (!orgs.length) return { pushed: 0, failed: 0 };
  const rows = await prisma.crmAppointment.findMany({
    where: { orgId: { in: orgs }, OR: [
      { status: { in: OCC }, startsAt: { gt: new Date() }, gcalSyncState: null }, { status: { in: OCC }, startsAt: { gt: new Date() }, gcalSyncState: 'error' },
      { status: 'cancelled', gcalCalendarId: { not: null } },
    ] }, orderBy: { startsAt: 'asc' }, take: cap, select: { id: true },
  });
  let pushed = 0, failed = 0;
  for (const r of rows) { if (Date.now() > until) break; const o = await pushAppointment(r.id); if (o === 'ok') pushed++; else if (o === 'error') failed++; }
  return { pushed, failed };
}

/** A real read-only check from the settings page: can we reach the main calendar with the saved connection? */
export async function checkConnection(orgId: string): Promise<{ ok: boolean; message: string }> {
  const t = await token(orgId, true);
  if (!t) return { ok: false, message: 'Google Calendar is not connected, or Google no longer accepts the saved access. An owner or admin can reconnect it in Integrations.' };
  const now = new Date(); const r = await calendarBusy(orgId, 'primary', now, new Date(now.getTime() + 86_400_000), 'UTC', true);
  return r === null ? { ok: false, message: 'Connected, but Google would not let us read the calendar. Reconnect and tick every calendar permission.' } : { ok: true, message: 'Google Calendar answered.' };
}
