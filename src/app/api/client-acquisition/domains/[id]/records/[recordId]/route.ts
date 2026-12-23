import { NextRequest } from 'next/server';
import { requireContentAccess } from '@/lib/content/access';
import { deleteRecord, updateRecord, type RecordIn } from '@/lib/dns/domains';
import { body, reply, type P2 } from '@/lib/dns/http';

export const dynamic = 'force-dynamic';

export async function PATCH(req: NextRequest, c: P2) {
  const a = await requireContentAccess(req, 'dns.manage'); if (!a.ok) return a.response;
  const p = await c.params;
  return reply(await updateRecord(a.orgId, a.userId, p.id, p.recordId, (await body(req)) as unknown as RecordIn));
}

/** DELETE { confirm: true } : critical records (mail, SPF/DKIM/DMARC, ownership, website) are refused without confirm. */
export async function DELETE(req: NextRequest, c: P2) {
  const a = await requireContentAccess(req, 'dns.manage'); if (!a.ok) return a.response;
  const p = await c.params;
  const r = await deleteRecord(a.orgId, a.userId, p.id, p.recordId, (await body(req)).confirm);
  return reply(r === true ? { ok: true } : r);
}
