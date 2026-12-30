import { auditOrgUser } from '@/lib/audit/route';
import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { saveMetricSettings } from '@/lib/crm/metrics/metrics';

export const dynamic = 'force-dynamic';
/** { businessType?, hiddenGroups?: string[] } : which wording and which metric groups this organization's dashboard uses. */
export const POST = (req: NextRequest) => crmRoute(req, 'manager', async (a) => { const b = await body(req); const r = await saveMetricSettings(a, b); await auditOrgUser(req, a.orgId, a.userId, { action: 'crm.reports.settings', targetType: 'crm_settings', meta: { fields: Object.keys(b).slice(0, 20) } }); return NextResponse.json(r); });
