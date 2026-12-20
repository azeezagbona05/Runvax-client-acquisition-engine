import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { CrmError } from '@/lib/crm/core/service';
import { gcalStatus, checkConnection, syncSweep } from '@/lib/crm/scheduling/gcal';
import { getSettings } from '@/lib/crm/scheduling/service';
import { listServices, listStaff, listLocations, listBlocked, saveSettings, saveService, saveStaff, saveLocation, addBlocked, removeBlocked } from '@/lib/crm/scheduling/config';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest) => crmRoute(req, 'viewer', async (a) => NextResponse.json({ settings: await getSettings(a.orgId), services: await listServices(a.orgId), staff: await listStaff(a.orgId), locations: await listLocations(a.orgId), blocked: await listBlocked(a.orgId), gcal: { ...(await gcalStatus(a.orgId)), ...(a.role === 'viewer' ? { email: null } : {}) } }));

/** { kind: settings | service | staff | location | blocked, id?, ...fields }. Managers and above. */
export const POST = (req: NextRequest) => crmRoute(req, 'manager', async (a) => {
  const { kind, id, ...rest } = await body(req); const rid = typeof id === 'string' && id ? id : null;
  switch (kind) {
    case 'settings': return NextResponse.json({ settings: await saveSettings(a, rest) });
    case 'service': return NextResponse.json({ service: await saveService(a, rid, rest) });
    case 'staff': return NextResponse.json({ staff: await saveStaff(a, rid, rest) });
    case 'location': return NextResponse.json({ location: await saveLocation(a, rest) });
    case 'blocked': return NextResponse.json({ blocked: await addBlocked(a, rest) });
    case 'gcalCheck': return NextResponse.json(await checkConnection(a.orgId));
    case 'gcalResync': return NextResponse.json({ ...(await syncSweep(100, a.orgId)), ok: true });
    default: throw new CrmError(400, 'Unknown kind');
  }
});
export const DELETE = (req: NextRequest) => crmRoute(req, 'manager', async (a) => { await removeBlocked(a, String((await body(req)).id ?? '')); return NextResponse.json({ ok: true }); });
