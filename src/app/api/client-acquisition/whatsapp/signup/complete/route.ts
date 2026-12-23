import { NextRequest } from 'next/server';
import { readBody, requireContentAccessRoute } from '@/lib/whatsapp/http';
import { completeSignup } from '@/lib/whatsapp/connections';

export const dynamic = 'force-dynamic';

/** Finishes the attempt. The body carries the one-time state, Meta's code, and what the browser CLAIMS about the account: all of it is checked with Meta on the server. */
export const POST = (req: NextRequest) => requireContentAccessRoute(req, 'channel.manage', async ({ orgId, userId }) => {
  const b = await readBody(req); return completeSignup(orgId, userId, { state: b.state, code: b.code, wabaId: b.wabaId, phoneNumberId: b.phoneNumberId });
}, { limit: 10, status: 201 });
