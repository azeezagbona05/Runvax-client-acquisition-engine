import { NextRequest } from 'next/server';
import { requireContentAccessRoute } from '@/lib/whatsapp/http';
import { syncTemplates } from '@/lib/whatsapp/templates';

export const dynamic = 'force-dynamic';
type P = { params: Promise<{ id: string }> };

/** Reads the account's templates and approval status from Meta. */
export const POST = (req: NextRequest, { params }: P) => requireContentAccessRoute(req, 'channel.manage', async ({ orgId, userId }) => syncTemplates(orgId, userId, (await params).id), { limit: 10 });
