import { NextRequest } from 'next/server';
import { requireContentAccess } from '@/lib/content/access';
import { checkDomainRecords } from '@/lib/dns/domains';
import { reply, type P1 } from '@/lib/dns/http';

export const dynamic = 'force-dynamic';

/** Looks up every wanted record and stores what the public DNS answered. */
export async function POST(req: NextRequest, c: P1) {
  const a = await requireContentAccess(req, 'dns.manage'); if (!a.ok) return a.response;
  return reply(await checkDomainRecords(a.orgId, (await c.params).id));
}
