import { NextRequest } from 'next/server';
import { requireContentAccessRoute } from '@/lib/whatsapp/http';
import { listConnections, signupReadiness } from '@/lib/whatsapp/connections';

export const dynamic = 'force-dynamic';

/** The organization's WhatsApp accounts (never a token), and whether this server is set up for Meta sign-up at all. */
export const GET = (req: NextRequest) => requireContentAccessRoute(req, 'channel.read', async ({ orgId }) => {
  const r = signupReadiness();
  // The names of missing server settings are for whoever runs the platform: they are shown outside production only.
  return { ready: r.ready, ...(process.env.NODE_ENV !== 'production' && !r.ready ? { missing: r.missing } : {}), connections: await listConnections(orgId) };
});
