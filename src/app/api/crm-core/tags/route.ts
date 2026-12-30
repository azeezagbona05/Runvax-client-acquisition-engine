import { auditOrgUser } from '@/lib/audit/route';
import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { listTags, changeTag } from '@/lib/crm/core/setup';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest) => crmRoute(req, 'manager', async (a) => NextResponse.json({ tags: await listTags(a) }));
/** { tag, to }: rename; to: null removes it. */
export const POST = (req: NextRequest) => crmRoute(req, 'manager', async (a) => { const b = await body(req); const r = await changeTag(a, b.tag, b.to); await auditOrgUser(req, a.orgId, a.userId, { action: 'crm.tags.changed', targetType: 'crm_tag', meta: { tag: String(b.tag).slice(0, 60), to: b.to === null ? null : String(b.to).slice(0, 60), contacts: r.updated } }); return NextResponse.json(r); });
