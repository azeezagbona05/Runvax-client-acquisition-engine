import { NextRequest, NextResponse } from 'next/server';
import { crmRoute } from '@/lib/crm/core/route';
import { importCampaignRecords } from '@/lib/crm/core/feeds';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
/** Bring earlier campaign replies, campaign outcomes and saved prospects into the CRM. */
export const POST = (req: NextRequest) => crmRoute(req, 'manager', async (a) => NextResponse.json(await importCampaignRecords(a)));
