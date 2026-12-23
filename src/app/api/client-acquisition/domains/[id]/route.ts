import { NextRequest, NextResponse } from 'next/server';
import { requireContentAccess } from '@/lib/content/access';
import { deleteDomain, getDomain } from '@/lib/dns/domains';
import { body, reply, type P1 } from '@/lib/dns/http';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest, c: P1) {
  const a = await requireContentAccess(req, 'domain.read'); if (!a.ok) return a.response;
  const d = await getDomain(a.orgId, (await c.params).id);
  return d ? NextResponse.json(d, { headers: { 'Cache-Control': 'no-store' } }) : NextResponse.json({ error: 'Domain not found.' }, { status: 404 });
}

/** DELETE { confirm: "<domain name>" } : forgets the domain and its records here. Owners only. Your registrar and DNS host are not touched. */
export async function DELETE(req: NextRequest, c: P1) {
  const a = await requireContentAccess(req, 'domain.manage'); if (!a.ok) return a.response;
  const r = await deleteDomain(a.orgId, a.userId, (await c.params).id, (await body(req)).confirm);
  return reply(r === true ? { ok: true } : r);
}
