import { NextRequest } from 'next/server';
import { requireContentAccessRoute } from '@/lib/whatsapp/http';
import { syncConnection } from '@/lib/whatsapp/connections';

export const dynamic = 'force-dynamic';

/** Asks Meta for the account's current details (name, quality, limits, verification). */
export const POST = (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => requireContentAccessRoute(req, 'channel.manage', async ({ orgId, userId }) => ({ connection: await syncConnection(orgId, userId, (await params).id) }), { limit: 10 });
