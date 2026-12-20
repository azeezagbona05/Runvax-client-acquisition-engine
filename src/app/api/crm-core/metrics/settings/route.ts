import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { saveMetricSettings } from '@/lib/crm/metrics/metrics';

export const dynamic = 'force-dynamic';
/** { businessType?, hiddenGroups?: string[] } : which wording and which metric groups this organization's dashboard uses. */
export const POST = (req: NextRequest) => crmRoute(req, 'manager', async (a) => NextResponse.json(await saveMetricSettings(a, await body(req))));
