import { NextRequest } from 'next/server';
import { badRequest, contentEndpoint } from '@/lib/content/handler';
import { recordReport } from '@/lib/content/connections';

export const dynamic = 'force-dynamic';

/** POST { site, items } : a connected website says what it posted. Needs a key with "content:report"; the organization comes from the key. */
export const POST = (req: NextRequest) => contentEndpoint(req, async (c) => {
  const body = await req.text();
  if (body.length > 200_000) return badRequest('That report is too large.');
  let json: unknown; try { json = JSON.parse(body); } catch { return badRequest('Send JSON.'); }
  const r = await recordReport(c.orgId, c.keyId, json);
  return 'error' in r ? badRequest(r.error) : { body: r };
}, 'content:report');
