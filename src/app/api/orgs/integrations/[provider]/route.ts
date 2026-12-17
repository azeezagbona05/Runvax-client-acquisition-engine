import { NextRequest, NextResponse } from 'next/server';
import { requireOrg } from '@/lib/org/context';
import { connectOrgIntegration, removeOrgIntegration, testOrgIntegration } from '@/lib/org/integrations';
import { isOrgProvider } from '@/lib/org/integrationStore';
import { gcalStartUrl } from '@/lib/integrations/providers';
import { rateLimit } from '@/lib/rateLimiter';

export const dynamic = 'force-dynamic';

/**
 * POST { action: connect | test | disconnect, ...fields } for ONE organization integration (mailbox | wa | webhooks | gcal).
 * Owners and admins only: the role is checked here AND again inside the service. Responses never contain credentials
 * (the one exception is the webhook signing secret, returned once on connect, exactly like the personal webhook).
 */
export async function POST(req: NextRequest, { params }: { params: { provider: string } }) {
  const g = await requireOrg(req, { minRole: 'admin' });
  if (!g.ok) return g.response;
  if (!isOrgProvider(params.provider)) return NextResponse.json({ error: 'Unknown integration' }, { status: 404 });
  if (!rateLimit(`org-integrations:${g.ctx.userId}`, { maxRequests: 30, windowMs: 60_000 }).ok) return NextResponse.json({ error: 'Too many requests. Wait a minute.' }, { status: 429 });
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const a = { orgId: g.ctx.orgId, actorId: g.ctx.userId, actorRole: g.ctx.role, provider: params.provider };
  const action = typeof body.action === 'string' ? body.action : '';
  try {
    if (params.provider === 'gcal' && action === 'connect') {
      const url = gcalStartUrl(g.ctx.userId, typeof body.tz === 'string' ? body.tz.slice(0, 60) : 'UTC', g.ctx.orgId);
      return NextResponse.json(url ? { ok: true, redirect: url } : { ok: false, message: 'Google sign-in is not configured on this server.' });
    }
    if (action === 'connect') return NextResponse.json(await connectOrgIntegration({ ...a, input: body }));
    if (action === 'test') return NextResponse.json(await testOrgIntegration(a));
    if (action === 'disconnect') return NextResponse.json(await removeOrgIntegration(a));
    return NextResponse.json({ ok: false, message: 'That action is not available.' }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ ok: false, message: e instanceof Error ? e.message.slice(0, 200) : 'Something went wrong.' }, { status: 500 });
  }
}
