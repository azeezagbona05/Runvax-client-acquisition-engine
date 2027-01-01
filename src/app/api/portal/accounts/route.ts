import { NextRequest, NextResponse } from 'next/server';
import { myAccounts, portalUser } from '@/lib/crm/portal/customer';

export const dynamic = 'force-dynamic';
/** The businesses this signed-in person is a portal customer of. */
export const GET = (req: NextRequest) => portalUser(req, async (userId) => NextResponse.json({ accounts: await myAccounts(userId) }));
