import { NextRequest } from 'next/server';
import { requireContentAccessRoute } from '@/lib/whatsapp/http';
import { listOrgTemplates } from '@/lib/whatsapp/templates';

export const dynamic = 'force-dynamic';

/** The organization's stored WhatsApp templates (optionally for one account: ?connectionId=). Read-only; nothing is created here: Meta approves templates. */
export const GET = (req: NextRequest) => requireContentAccessRoute(req, 'channel.read', async ({ orgId }) => ({ templates: await listOrgTemplates(orgId, req.nextUrl.searchParams.get('connectionId') || undefined) }));
