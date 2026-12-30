import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body, num } from '@/lib/crm/core/route';
import { CrmError } from '@/lib/crm/core/service';
import { markRead, myNotifications, saveNoticeSettings } from '@/lib/crm/core/notify';

export const dynamic = 'force-dynamic';
/** The signed-in person's own notices in this organization. Nobody can read or change somebody else's. */
export const GET = (req: NextRequest) => crmRoute(req, 'viewer', async (a) => NextResponse.json(await myNotifications(a, num(new URL(req.url).searchParams.get('limit'), 50))));
/** { action: 'read', ids? } (no ids: all of them), or { action: 'settings', muted?: kind[], email?: kind[] }. */
export const POST = (req: NextRequest) => crmRoute(req, 'agent', async (a) => {
  const b = await body(req);
  if (b.action === 'read') { await markRead(a, Array.isArray(b.ids) ? b.ids.map(String) : undefined); return NextResponse.json({ ok: true }); }
  if (b.action === 'settings') return NextResponse.json({ settings: await saveNoticeSettings(a, b) });
  throw new CrmError(400, 'Unknown action');
});
