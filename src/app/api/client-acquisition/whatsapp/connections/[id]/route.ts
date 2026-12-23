import { NextRequest } from 'next/server';
import { requireContentAccessRoute } from '@/lib/whatsapp/http';
import { disconnectConnection, getConnection } from '@/lib/whatsapp/connections';

export const dynamic = 'force-dynamic';
type P = { params: Promise<{ id: string }> };

export const GET = (req: NextRequest, { params }: P) => requireContentAccessRoute(req, 'channel.read', async ({ orgId }) => ({ connection: await getConnection(orgId, (await params).id) }), { limit: 60 });
/** Disconnects: stops events from Meta, wipes the stored authorization, frees the account. Conversations stay. */
export const DELETE = (req: NextRequest, { params }: P) => requireContentAccessRoute(req, 'channel.manage', async ({ orgId, userId }) => disconnectConnection(orgId, userId, (await params).id), { limit: 10 });
