import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body, num } from '@/lib/crm/core/route';
import { auditOrgUser } from '@/lib/audit/route';
import { keepMine, listLeads, recordEnquiry, bulkUpdateLeads, canWrite, CrmError } from '@/lib/crm/core/service';

export const dynamic = 'force-dynamic';

export const GET = (req: NextRequest) => crmRoute(req, 'viewer', async (a) => {
  const sp = new URL(req.url).searchParams;
  const g = (k: string) => sp.get(k) ?? undefined;
  return NextResponse.json(await listLeads(a, { q: g('q'), tag: g('tag'), status: g('status'), source: g('source'), priority: g('priority'), qualification: g('qualification'), assignee: g('assignee'), sort: g('sort'), limit: num(sp.get('limit'), 50), offset: num(sp.get('offset'), 0) }));
});

/** Manual entry. (The receptionist and forms call recordEnquiry directly, server-side.) */
export const POST = (req: NextRequest) => crmRoute(req, 'agent', async (a) => {
  const b = await body(req);
  const r = await recordEnquiry(a.orgId, { name: b.name, email: b.email, phone: b.phone, company: b.company, service: b.service, summary: b.summary, priority: b.priority, tags: b.tags, source: typeof b.source === 'string' ? b.source : 'manual', actorId: a.userId });
  if (r.createdContact || r.createdLead) await keepMine(a, r.contactId, r.createdLead ? r.leadId : null);
  if (r.createdLead) await auditOrgUser(req, a.orgId, a.userId, { action: 'crm.lead.created', targetType: 'crm_lead', targetId: r.leadId, meta: { source: typeof b.source === 'string' ? b.source : 'manual' } });
  return NextResponse.json(r, { status: r.createdLead ? 201 : 200 });
});

/** Bulk: { ids: string[], status?, assigneeId?, priority?, addTag? } */
export const PATCH = (req: NextRequest) => crmRoute(req, 'agent', async (a) => {
  if (!canWrite(a)) throw new CrmError(403, 'Your role is read-only.');
  const b = await body(req);
  const ids = Array.isArray(b.ids) ? b.ids.filter((x): x is string => typeof x === 'string') : [];
  const out = await bulkUpdateLeads(a, ids, { status: b.status, assigneeId: b.assigneeId, priority: b.priority, addTag: b.addTag });
  await auditOrgUser(req, a.orgId, a.userId, { action: b.assigneeId ? 'crm.lead.assigned' : 'crm.lead.updated', targetType: 'crm_lead', description: `${b.assigneeId ? 'Assigned' : 'Updated'} ${ids.length} lead${ids.length === 1 ? '' : 's'}`, meta: { leads: ids.length, assigneeId: typeof b.assigneeId === 'string' ? b.assigneeId : undefined }, after: { status: b.status, priority: b.priority, assigneeId: b.assigneeId } });
  return NextResponse.json(out);
});
