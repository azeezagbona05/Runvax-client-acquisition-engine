import { auditOrgUser } from '@/lib/audit/route';
import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { CrmError } from '@/lib/crm/core/service';
import { gcalStatus, checkConnection, syncSweep } from '@/lib/crm/scheduling/gcal';
import { getSettings } from '@/lib/crm/scheduling/service';
import { bookingPageSettings, saveBookingPage } from '@/lib/crm/scheduling/bookingPage';
import { listServices, listStaff, listLocations, listBlocked, saveSettings, saveService, saveStaff, saveLocation, addBlocked, removeBlocked } from '@/lib/crm/scheduling/config';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest) => crmRoute(req, 'viewer', async (a) => NextResponse.json({ settings: await getSettings(a.orgId), services: await listServices(a.orgId), staff: await listStaff(a.orgId), locations: await listLocations(a.orgId), blocked: await listBlocked(a.orgId), page: await bookingPageSettings(a.orgId), gcal: { ...(await gcalStatus(a.orgId)), ...(a.role === 'viewer' ? { email: null } : {}) } }));

/** { kind: settings | page | service | staff | location | blocked, id?, ...fields }. Managers and above. */
export const POST = (req: NextRequest) => crmRoute(req, 'manager', async (a) => {
  const { kind, id, ...rest } = await body(req); const log = (what: string, targetId?: string) => auditOrgUser(req, a.orgId, a.userId, { action: 'crm.scheduling.changed', targetType: 'crm_scheduling', targetId, description: `Changed scheduling: ${what}`, meta: { fields: Object.keys(rest).slice(0, 20) } }); const rid = typeof id === 'string' && id ? id : null;
  switch (kind) {
    case 'settings': { const settings = await saveSettings(a, rest); await log('settings'); return NextResponse.json({ settings }); }
    case 'page': { const page = await saveBookingPage(a, rest); await log('booking page'); return NextResponse.json({ page }); }
    case 'service': { const service = await saveService(a, rid, rest); await log('services', service?.id); return NextResponse.json({ service }); }
    case 'staff': { const staff = await saveStaff(a, rid, rest); await log('staff', staff?.id); return NextResponse.json({ staff }); }
    case 'location': { const location = await saveLocation(a, rest); await log('locations', location?.id); return NextResponse.json({ location }); }
    case 'blocked': { const blocked = await addBlocked(a, rest); await log('time off', blocked?.id); return NextResponse.json({ blocked }); }
    case 'gcalCheck': return NextResponse.json(await checkConnection(a.orgId));
    case 'gcalResync': return NextResponse.json({ ...(await syncSweep(100, a.orgId)), ok: true });
    default: throw new CrmError(400, 'Unknown kind');
  }
});
export const DELETE = (req: NextRequest) => crmRoute(req, 'manager', async (a) => { await removeBlocked(a, String((await body(req)).id ?? '')); await auditOrgUser(req, a.orgId, a.userId, { action: 'crm.scheduling.changed', targetType: 'crm_scheduling', description: 'Changed scheduling: time off removed' }); return NextResponse.json({ ok: true }); });
