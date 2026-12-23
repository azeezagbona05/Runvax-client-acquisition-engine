import { NextRequest } from 'next/server';
import { readBody, requireContentAccessRoute } from '@/lib/whatsapp/http';
import { deleteDeployment, updateDeployment } from '@/lib/whatsapp/deployments';

export const dynamic = 'force-dynamic';
type P = { params: Promise<{ id: string }> };

/** { name?, agentId?, settings? } */
export const PATCH = (req: NextRequest, { params }: P) => requireContentAccessRoute(req, 'channel.manage', async ({ orgId, userId }) => ({ deployment: await updateDeployment(orgId, userId, (await params).id, await readBody(req)) }), { limit: 30 });
export const DELETE = (req: NextRequest, { params }: P) => requireContentAccessRoute(req, 'channel.manage', async ({ orgId, userId }) => deleteDeployment(orgId, userId, (await params).id), { limit: 20 });
