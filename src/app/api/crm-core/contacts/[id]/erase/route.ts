import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { eraseContact, erasePreview } from '@/lib/crm/core/erase';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
/** What erasing this customer would remove. */
export const GET = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'owner', async (a) => NextResponse.json(await erasePreview(a, params.id)));
/** { confirm: the customer's name as shown }. Permanent. The audit line is written in the same transaction. */
export const POST = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'owner', async (a) => NextResponse.json(await eraseContact(a, params.id, (await body(req)).confirm)));
