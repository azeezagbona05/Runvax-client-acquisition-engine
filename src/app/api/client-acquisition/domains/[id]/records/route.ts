import { NextRequest } from 'next/server';
import { requireContentAccess } from '@/lib/content/access';
import { addRecord, type RecordIn } from '@/lib/dns/domains';
import { body, reply, type P1 } from '@/lib/dns/http';

export const dynamic = 'force-dynamic';

/** POST { type, name, value, ttl?, priority?, weight?, port?, purpose? } : adds a record you want in place at your DNS host. */
export async function POST(req: NextRequest, c: P1) {
  const a = await requireContentAccess(req, 'dns.manage'); if (!a.ok) return a.response;
  return reply(await addRecord(a.orgId, a.userId, (await c.params).id, (await body(req)) as unknown as RecordIn), 201);
}
