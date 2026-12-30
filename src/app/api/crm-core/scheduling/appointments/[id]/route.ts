import { auditOrgUser } from '@/lib/audit/route';
import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { confirm, cancel, reschedule, markOutcome, book, setNotes, getAppointment, assertMayChange, type BookCtx } from '@/lib/crm/scheduling/service';
import { CrmError } from '@/lib/crm/core/service';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'viewer', async (a) => NextResponse.json(await getAppointment(a, params.id)));

/** { action: confirm | cancel (reason?) | reschedule (start, staffId?) | schedule (serviceId, staffId, start: gives a request its time) | notes (notes) | complete | no_show } */
export const PATCH = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'agent', async (a) => {
  const b = await body(req); const ctx: BookCtx = { orgId: a.orgId, userId: a.userId, role: a.role, source: 'manual', byStaff: true };
  await assertMayChange(a, params.id);
  let r;
  switch (b.action) {
    case 'confirm': r = await confirm(ctx, params.id); break;
    case 'cancel': r = await cancel(ctx, params.id, b.reason); break;
    case 'reschedule': r = await reschedule(ctx, params.id, { start: String(b.start ?? ''), staffId: b.staffId ? String(b.staffId) : undefined }); break;
    case 'schedule': {
      const { appointment } = await getAppointment(a, params.id);
      r = await book(ctx, { contactId: appointment.contactId, serviceId: String(b.serviceId ?? ''), staffId: String(b.staffId ?? ''), start: String(b.start ?? ''), requestId: appointment.id }); break;
    }
    case 'notes': r = await setNotes(ctx, params.id, b.notes); break;
    case 'complete': r = await markOutcome(ctx, params.id, 'completed'); break;
    case 'no_show': r = await markOutcome(ctx, params.id, 'no_show'); break;
    default: throw new CrmError(400, 'Unknown action');
  }
  await auditOrgUser(req, a.orgId, a.userId, { action: 'crm.appointment.updated', targetType: 'appointment', targetId: r.id, description: `Appointment ${String(b.action).replace('_', ' ')}`, after: { status: r.status, startsAt: r.startsAt } });
  return NextResponse.json({ id: r.id, status: r.status, startsAt: r.startsAt });
});
