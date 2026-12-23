import { auditOrgUser } from '@/lib/audit/route';
import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body, num } from '@/lib/crm/core/route';
import { listContacts, createContact, bulkUpdateContacts } from '@/lib/crm/core/queries';

export const dynamic = 'force-dynamic';

export const GET = (req: NextRequest) => crmRoute(req, 'viewer', async (a) => {
  const sp = new URL(req.url).searchParams; const g = (k: string) => sp.get(k) ?? undefined;
  return NextResponse.json(await listContacts(a, { q: g('q'), view: g('view'), status: g('status'), assignee: g('assignee'), tag: g('tag'), companyId: g('companyId'), sort: g('sort'), limit: num(sp.get('limit'), 50), offset: num(sp.get('offset'), 0) }));
});

export const POST = (req: NextRequest) => crmRoute(req, 'agent', async (a) => {
  const b = await body(req);
  const r = await createContact(a, b);
  if (r.created) await auditOrgUser(req, a.orgId, a.userId, { action: 'crm.contact.created', targetType: 'crm_contact', targetId: r.id });
  return NextResponse.json(r, { status: r.created ? 201 : 200 });
});

/** Bulk: { ids: string[], assigneeId?, status?, addTag?, archive?: boolean } */
export const PATCH = (req: NextRequest) => crmRoute(req, 'agent', async (a) => {
  const b = await body(req);
  const ids = Array.isArray(b.ids) ? b.ids.filter((x): x is string => typeof x === 'string') : [];
  const out = await bulkUpdateContacts(a, ids, { assigneeId: b.assigneeId, status: b.status, addTag: b.addTag, archive: b.archive });
  await auditOrgUser(req, a.orgId, a.userId, { action: 'crm.contact.updated', targetType: 'crm_contact', description: `Updated ${ids.length} contact${ids.length === 1 ? '' : 's'}`, meta: { contacts: ids.length, archived: b.archive === true || undefined }, after: { status: b.status, assigneeId: b.assigneeId } });
  return NextResponse.json(out);
});
