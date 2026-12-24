import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { rateLimit } from '@/lib/rateLimiter';
import { cleanDomain, deleteSnapshot, listCompetitors, MAX_COMPETITORS, readSnapshot, saveCompetitors, takeSnapshot } from '@/lib/growth/competitors';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
const headers = { 'Cache-Control': 'no-store' };

export async function GET() {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  const list = await listCompetitors();
  const competitors = await Promise.all(list.map(async (c) => ({ ...c, snapshot: await readSnapshot(c.domain) })));
  return NextResponse.json({ competitors, max: MAX_COMPETITORS }, { headers });
}

/** body: { action: 'add', domain, name? } | { action: 'remove', domain } | { action: 'refresh', domain } */
export async function POST(req: NextRequest) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  const body = await req.json().catch(() => null) as { action?: string; domain?: string; name?: string } | null;
  const domain = cleanDomain(body?.domain ?? '');
  if (!body || !domain) return NextResponse.json({ error: 'Enter a website address such as apollo.io.' }, { status: 400 });
  const list = await listCompetitors();

  if (body.action === 'add') {
    if (list.some((c) => c.domain === domain)) return NextResponse.json({ error: 'Already on the list.' }, { status: 409 });
    if (list.length >= MAX_COMPETITORS) return NextResponse.json({ error: `The list is limited to ${MAX_COMPETITORS} competitors.` }, { status: 400 });
    const name = (body.name ?? '').replace(/[<>]/g, '').trim().slice(0, 40) || domain.split('.')[0].replace(/^./, (c) => c.toUpperCase());
    await saveCompetitors([...list, { domain, name }], admin.email, `Added ${domain}`);
    return NextResponse.json({ ok: true }, { headers });
  }
  if (body.action === 'remove') {
    await saveCompetitors(list.filter((c) => c.domain !== domain), admin.email, `Removed ${domain}`);
    await deleteSnapshot(domain);
    return NextResponse.json({ ok: true }, { headers });
  }
  if (body.action === 'refresh') {
    if (!list.some((c) => c.domain === domain)) return NextResponse.json({ error: 'That competitor is not on the list.' }, { status: 404 });
    if (!rateLimit(`growth-comp:${admin.email}`, { maxRequests: 12, windowMs: 600_000 }).ok) return NextResponse.json({ error: 'Too many refreshes. Wait a few minutes.' }, { status: 429 });
    return NextResponse.json({ snapshot: await takeSnapshot(domain) }, { headers });
  }
  return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
}
