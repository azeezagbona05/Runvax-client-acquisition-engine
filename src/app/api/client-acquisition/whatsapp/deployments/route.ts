import { NextRequest } from 'next/server';
import { readBody, requireContentAccessRoute } from '@/lib/whatsapp/http';
import { createDeployment, listAssignableAgents, listDeployments } from '@/lib/whatsapp/deployments';

export const dynamic = 'force-dynamic';

export const GET = (req: NextRequest) => requireContentAccessRoute(req, 'channel.read', async ({ orgId }) => ({ deployments: await listDeployments(orgId), agents: await listAssignableAgents(orgId) }));
/** { phoneRowId, agentId, name?, settings? }: a draft; nothing answers until it is activated. */
export const POST = (req: NextRequest) => requireContentAccessRoute(req, 'channel.manage', async ({ orgId, userId }) => ({ deployment: await createDeployment(orgId, userId, await readBody(req)) }), { limit: 20, status: 201 });
