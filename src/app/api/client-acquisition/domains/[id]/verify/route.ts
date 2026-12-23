import { NextRequest } from 'next/server';
import { requireContentAccess } from '@/lib/content/access';
import { verifyDomain } from '@/lib/dns/domains';
import { reply, type P1 } from '@/lib/dns/http';

export const dynamic = 'force-dynamic';

/** Looks up the ownership TXT record right now. */
export async function POST(req: NextRequest, c: P1) {
  const a = await requireContentAccess(req, 'dns.manage'); if (!a.ok) return a.response;
  return reply(await verifyDomain(a.orgId, a.userId, (await c.params).id));
}
