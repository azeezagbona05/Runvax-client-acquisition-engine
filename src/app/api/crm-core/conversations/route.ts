import { auditOrgUser } from '@/lib/audit/route';
import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body, num } from '@/lib/crm/core/route';
import { listConversations, importExistingChats } from '@/lib/crm/core/conversations';
import { CrmError } from '@/lib/crm/core/service';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest) => crmRoute(req, 'viewer', async (a) => {
  const sp = new URL(req.url).searchParams; const g = (k: string) => sp.get(k) ?? undefined;
  return NextResponse.json(await listConversations(a, { q: g('q'), status: g('status'), channel: g('channel'), assignee: g('assignee'), from: g('from'), to: g('to'), limit: num(sp.get('limit'), 50), offset: num(sp.get('offset'), 0) }));
});
/** { action: 'import' }: bring existing receptionist chats into the CRM. */
export const POST = (req: NextRequest) => crmRoute(req, 'manager', async (a) => {
  const b = await body(req);
  if (b.action !== 'import') throw new CrmError(400, 'Unknown action');
  const r = await importExistingChats(a);
  await auditOrgUser(req, a.orgId, a.userId, { action: 'crm.imported', targetType: 'conversation', description: 'Brought existing chats into the CRM', meta: { ...r } });
  return NextResponse.json(r);
});
