import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireContentAccess } from '@/lib/content/access';
import { createWebhook, EVENTS, presentWebhook } from '@/lib/content/webhooks';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const a = await requireContentAccess(req, 'webhook.manage'); if (!a.ok) return a.response;
  const rows = await prisma.contentWebhook.findMany({ where: { orgId: a.orgId }, orderBy: { createdAt: 'asc' } });
  return NextResponse.json({ webhooks: rows.map(presentWebhook), events: EVENTS });
}

/** POST { url, events? } : adds a webhook. The signing secret is shown once, here. */
export async function POST(req: NextRequest) {
  const a = await requireContentAccess(req, 'content.keys'); if (!a.ok) return a.response;
  const r = await createWebhook(a.orgId, a.userId, await req.json().catch(() => ({})));
  if ('error' in r) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ webhook: presentWebhook(r.webhook), secret: r.secret, notice: 'Copy the signing secret now; it cannot be shown again.' }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
}
