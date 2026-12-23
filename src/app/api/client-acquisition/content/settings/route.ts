import { NextRequest, NextResponse } from 'next/server';
import { requireContentAccess } from '@/lib/content/access';
import { getPublishSettings, setPublishSettings } from '@/lib/content/mode';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const a = await requireContentAccess(req, 'content.read'); if (!a.ok) return a.response;
  const { agentId, ...s } = await getPublishSettings(a.orgId);
  return NextResponse.json({ ...s, hasAgent: !!agentId });
}

/** PATCH { publishMode?: 'manual'|'scheduled'|'autopilot', autopilotPaused?: boolean, weeklyCap?: 1-14 } : admins and owners only. */
export async function PATCH(req: NextRequest) {
  const a = await requireContentAccess(req, 'content.settings'); if (!a.ok) return a.response;
  const r = await setPublishSettings(a.orgId, a.userId, await req.json().catch(() => ({})));
  if ('error' in r) return NextResponse.json({ error: r.error }, { status: 400 });
  const { agentId, ...s } = r; void agentId;
  return NextResponse.json({ ...s, hasAgent: true });
}
