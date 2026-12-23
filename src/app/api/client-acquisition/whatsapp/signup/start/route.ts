import { NextRequest } from 'next/server';
import { requireContentAccessRoute } from '@/lib/whatsapp/http';
import { startSignup } from '@/lib/whatsapp/connections';

export const dynamic = 'force-dynamic';

/** Begins a Meta Embedded Signup attempt: returns a one-time state value and the public settings the Meta pop-up needs. Never a secret. */
export const POST = (req: NextRequest) => requireContentAccessRoute(req, 'channel.manage', async ({ orgId, userId }) => startSignup(orgId, userId), { limit: 10 });
