import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, num } from '@/lib/crm/core/route';
import { findSlots } from '@/lib/crm/scheduling/service';
import { CrmError } from '@/lib/crm/core/service';

export const dynamic = 'force-dynamic';
/** ?serviceId=&staffId=&locationId=&from=YYYY-MM-DD&days= : the genuinely free times. Staff see times inside the notice window too. */
export const GET = (req: NextRequest) => crmRoute(req, 'viewer', async (a) => {
  const sp = new URL(req.url).searchParams; const serviceId = sp.get('serviceId');
  if (!serviceId) throw new CrmError(400, 'Choose a service.');
  const r = await findSlots(a.orgId, { serviceId, staffId: sp.get('staffId') ?? undefined, locationId: sp.get('locationId') ?? undefined, from: sp.get('from') ?? undefined, days: num(sp.get('days'), 7), ignoreNotice: a.role !== 'viewer' });
  return NextResponse.json({ calendarWarning: r.calendarWarning ?? null, timezone: r.settings.timezone, service: r.service, slots: r.slots.map((s) => ({ staffId: s.staffId, staffName: s.staffName, start: s.start.toISOString(), end: s.end.toISOString() })) });
});
