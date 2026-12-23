import { NextRequest, NextResponse } from 'next/server';
import { requireContentAccess } from '@/lib/content/access';
import { addDomain, listDomains } from '@/lib/dns/domains';
import { body, reply } from '@/lib/dns/http';

export const dynamic = 'force-dynamic';

/** The organization's domains. Admins and owners only. */
export async function GET(req: NextRequest) {
  const a = await requireContentAccess(req, 'domain.read'); if (!a.ok) return a.response;
  return NextResponse.json({ domains: await listDomains(a.orgId) }, { headers: { 'Cache-Control': 'no-store' } });
}

/** POST { name } : adds a domain registered elsewhere. Nothing is bought or changed at any registrar. */
export async function POST(req: NextRequest) {
  const a = await requireContentAccess(req, 'dns.manage'); if (!a.ok) return a.response;
  return reply(await addDomain(a.orgId, a.userId, (await body(req)).name), 201);
}
