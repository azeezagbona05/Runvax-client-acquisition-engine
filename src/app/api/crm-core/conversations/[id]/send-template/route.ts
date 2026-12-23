import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { staffReply } from '@/lib/crm/core/conversations';
import { rateLimit } from '@/lib/rateLimiter';
import { CrmError } from '@/lib/crm/core/service';

/** { templateId, params: string[] }: sends an approved WhatsApp template (allowed after the 24-hour window). Takes the conversation over like any staff reply. */
export const POST = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'agent', async (a) => {
  if (!rateLimit(`crm-reply:${a.userId}`, { maxRequests: 30, windowMs: 60_000 }).ok) throw new CrmError(429, 'You are sending very quickly. Wait a moment.');
  const b = await body(req);
  return NextResponse.json(await staffReply(a, params.id, undefined, { id: b.templateId, params: b.params }), { status: 201 });
});
