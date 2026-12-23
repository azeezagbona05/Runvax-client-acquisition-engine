import { NextRequest } from 'next/server';
import { requireContentAccessRoute } from '@/lib/whatsapp/http';
import { activateDeployment } from '@/lib/whatsapp/deployments';

export const dynamic = 'force-dynamic';

export const POST = (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => requireContentAccessRoute(req, 'channel.manage', async ({ orgId, userId }) => ({ deployment: await activateDeployment(orgId, userId, (await params).id) }), { limit: 20 });
