import { auditOrgUser } from '@/lib/audit/route';
import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body, num } from '@/lib/crm/core/route';
import { listAppointments, changeable, book, requestAppointment, appointmentCounts, campaignMeetings, type BookCtx } from '@/lib/crm/scheduling/service';
import { CrmError } from '@/lib/crm/core/service';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest) => crmRoute(req, 'viewer', async (a) => {
  const sp = new URL(req.url).searchParams; const g = (k: string) => sp.get(k) ?? undefined;
  const scope = g('scope') === 'upcoming' || g('scope') === 'past' ? (g('scope') as 'upcoming' | 'past') : undefined;
  const rows = await listAppointments(a.orgId, { from: g('from'), to: g('to'), status: g('status'), staffId: g('staffId'), serviceId: g('serviceId'), locationId: g('locationId'), q: g('q'), scope, limit: num(sp.get('limit'), 200) });
  const mine = await changeable(a, rows);
  return NextResponse.json({ appointments: rows.map((r) => ({ ...r, canChange: mine.has(r.id) })), counts: await appointmentCounts(a.orgId), campaign: await campaignMeetings(a, g('from'), g('to')) });
});

/** { contactId, serviceId, staffId, start, notes?, pending? } books; { request: true, contactId, serviceId?, note? } records a request with no time. */
export const POST = (req: NextRequest) => crmRoute(req, 'agent', async (a) => {
  const b = await body(req); const ctx: BookCtx = { orgId: a.orgId, userId: a.userId, role: a.role, source: 'manual', byStaff: true };
  if (b.request === true) return NextResponse.json(await requestAppointment(ctx, { contactId: String(b.contactId ?? ''), serviceId: b.serviceId ? String(b.serviceId) : null, note: b.note }), { status: 201 });
  if (!b.contactId || !b.serviceId || !b.staffId || !b.start) throw new CrmError(400, 'Choose a customer, service, person and time.');
  const appt = await book(ctx, { contactId: String(b.contactId), serviceId: String(b.serviceId), staffId: String(b.staffId), start: String(b.start), notes: b.notes, status: b.pending === true ? 'pending_confirmation' : undefined });
  await auditOrgUser(req, a.orgId, a.userId, { action: 'crm.appointment.created', targetType: 'appointment', targetId: (appt as { id?: string }).id });
  return NextResponse.json(appt, { status: 201 });
});
