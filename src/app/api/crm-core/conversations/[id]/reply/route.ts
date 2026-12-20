import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { staffReply } from '@/lib/crm/core/conversations';
import { rateLimit } from '@/lib/rateLimiter';
import { CrmError } from '@/lib/crm/core/service';

export const POST = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'agent', async (a) => {
  if (!rateLimit(`crm-reply:${a.userId}`, { maxRequests: 30, windowMs: 60_000 }).ok) throw new CrmError(429, 'You are sending very quickly. Wait a moment.');
  return NextResponse.json(await staffReply(a, params.id, (await body(req)).text), { status: 201 });
});
