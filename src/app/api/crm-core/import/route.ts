import { auditOrgUser } from '@/lib/audit/route';
import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { currentImport, importContacts, previewImport, startImport, type ImportOptions } from '@/lib/crm/core/importer';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** The file being imported now, or the last one from the past day. */
export const GET = (req: NextRequest) => crmRoute(req, 'manager', async (a) => NextResponse.json({ job: await currentImport(a) }));

/**
 * { csv, mapping?: string[], asLeads?, startFollowUps?, source?, commit?, start? }. Without commit or start it only previews.
 * start: true keeps the file and brings it in a slice at a time (see [id]). commit: true does it within this request, for small files.
 */
export const POST = (req: NextRequest) => crmRoute(req, 'manager', async (a) => {
  const b = await body(req), csv = typeof b.csv === 'string' ? b.csv : '';
  const o: ImportOptions = { asLeads: b.asLeads === true, startFollowUps: b.startFollowUps === true, source: typeof b.source === 'string' ? b.source : undefined, mapping: Array.isArray(b.mapping) ? b.mapping.map((x) => (typeof x === 'string' ? x : '')) : undefined };
  if (b.start === true) return NextResponse.json({ job: await startImport(a, csv, o) }, { status: 201 });
  if (b.commit !== true) return NextResponse.json(await previewImport(a, csv, o));
  const r = await importContacts(a, csv, true, o);
  await auditOrgUser(req, a.orgId, a.userId, { action: 'crm.imported', targetType: 'crm_contact', description: `Imported ${r.created} new customer record${r.created === 1 ? '' : 's'} from a file`, meta: { rows: r.total, created: r.created, matched: r.matched, leads: r.newLeads, followUps: o.startFollowUps } });
  return NextResponse.json(r);
});
