import { NextRequest, NextResponse } from 'next/server';
import { requireContentAccess } from '@/lib/content/access';
import { addRecord, getDomain, isFail, recordsOf } from '@/lib/dns/domains';
import { assessEmailAuth, generateEmailRecords, type EmailSetup } from '@/lib/dns/emailRecords';
import { body, type P1 } from '@/lib/dns/http';

export const dynamic = 'force-dynamic';
const NO_STORE = { 'Cache-Control': 'no-store' };

/** What the records we hold for this domain say about SPF, DKIM, DMARC and mail routing. Records only: not a delivery test. */
export async function GET(req: NextRequest, c: P1) {
  const a = await requireContentAccess(req, 'domain.read'); if (!a.ok) return a.response;
  const id = (await c.params).id;
  if (!(await getDomain(a.orgId, id))) return NextResponse.json({ error: 'Domain not found.' }, { status: 404 });
  return NextResponse.json({ checks: assessEmailAuth(await recordsOf(a.orgId, id)) }, { headers: NO_STORE });
}

/** POST { setup, apply? } : builds the records for a mail setup. With apply, adds the ones that are ready to this domain's wanted records. */
export async function POST(req: NextRequest, c: P1) {
  const a = await requireContentAccess(req, 'dns.manage'); if (!a.ok) return a.response;
  const id = (await c.params).id;
  const d = await getDomain(a.orgId, id);
  if (!d) return NextResponse.json({ error: 'Domain not found.' }, { status: 404 });
  const b = await body(req);
  const gen = generateEmailRecords({ ...((b.setup ?? {}) as Partial<EmailSetup>), domain: d.name }); // the domain always comes from the stored row
  if (!gen.ok) return NextResponse.json({ errors: gen.errors }, { status: 400, headers: NO_STORE });
  const applied: string[] = [], skipped: Array<{ id: string; reason: string }> = [];
  if (b.apply === true) {
    for (const it of gen.items) {
      if (!it.record) { skipped.push({ id: it.id, reason: it.needs ?? 'Waiting for a value from your provider.' }); continue; }
      const r = await addRecord(a.orgId, a.userId, id, { ...it.record, purpose: 'email' });
      if (isFail(r)) skipped.push({ id: it.id, reason: r.error }); else applied.push(it.id);
    }
  }
  return NextResponse.json({ items: gen.items, warnings: gen.warnings, applied, skipped }, { headers: NO_STORE });
}
