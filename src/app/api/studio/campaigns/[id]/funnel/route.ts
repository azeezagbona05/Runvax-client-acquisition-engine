import { NextRequest, NextResponse } from 'next/server';
import { studioRoute, readBody } from '@/lib/studio/route';
import { parseRange } from '@/lib/studio/results/calc';
import { campaignFunnel, funnelSetup, saveLinks } from '@/lib/studio/funnel';

export const dynamic = 'force-dynamic';
/** GET ?days=7|30|90|all[&setup=1]: the visitor-to-customer journey for one campaign (counts only), or with setup=1 what can be attached to it. */
export const GET = (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => studioRoute(req, 'viewer', async (a) => {
  const id = (await params).id;
  const r = req.nextUrl.searchParams.get('setup') ? await funnelSetup(a.orgId, id) : await campaignFunnel(a.orgId, id, parseRange(req.nextUrl.searchParams.get('days')));
  return r ? NextResponse.json(r) : NextResponse.json({ error: 'Campaign not found.' }, { status: 404 });
});
/** PUT { agentIds, automationIds }: attach receptionists and follow-up sequences to the campaign. */
export const PUT = (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => studioRoute(req, 'manager', async (a) => {
  const r = await saveLinks(a.orgId, (await params).id, await readBody(req));
  return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.error }, { status: r.error === 'Campaign not found.' ? 404 : 400 });
});
