import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { exportOrgLogsCsv, getOrgLog, listAdminLogs, listOrgLogs } from '@/lib/adminConsole/auditLogs';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

/**
 * Platform audit reader. `?source=org` (every organization's activity log, default) or `?source=admin` (the admin action log).
 * `?id=` returns one org event with redacted before/after. `?export=csv` downloads the filtered org events; the export itself is logged.
 */
export async function GET(req: NextRequest) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  const sp = new URL(req.url).searchParams, g = (k: string) => sp.get(k) ?? undefined;
  const page = Number(sp.get('page')) || 1, size = Number(sp.get('pageSize')) || 25;
  try {
    if (sp.get('id')) { const e = await getOrgLog(sp.get('id')!); return e ? NextResponse.json(e) : NextResponse.json({ error: 'Not found' }, { status: 404 }); }
    if (sp.get('source') === 'admin') return NextResponse.json(await listAdminLogs({ q: g('q'), actor: g('actor'), action: g('action'), from: g('from'), to: g('to') }, page, size));
    const f = { orgId: g('orgId'), q: g('q'), actorType: g('actorType'), stream: g('stream'), category: g('category'), outcome: g('outcome'), action: g('action'), from: g('from'), to: g('to') };
    if (sp.get('export') === 'csv') {
      const r = await exportOrgLogsCsv(f);
      await prisma.adminAuditLog.create({ data: { actorEmail: admin.email, action: 'audit_export', title: `Exported ${r.rows} audit events`, detail: JSON.stringify(Object.fromEntries(Object.entries(f).filter(([, v]) => v))).slice(0, 500) } }).catch(() => undefined);
      return new NextResponse(r.csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="runvax-audit-${new Date().toISOString().slice(0, 10)}.csv"`, 'X-Export-Capped': r.capped ? '1' : '0', 'Cache-Control': 'no-store' } });
    }
    return NextResponse.json(await listOrgLogs(f, page, size));
  } catch (e) {
    console.error('[admin audit-logs]', e);
    return NextResponse.json({ error: 'Could not load the audit log.' }, { status: 500 });
  }
}
