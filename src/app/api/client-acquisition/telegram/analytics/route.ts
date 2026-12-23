import { NextRequest } from 'next/server';
import { parseFilters, telegramAnalytics } from '@/lib/telegram/analytics';
import { requireContentAccessRoute } from '@/lib/telegram/http';

export const dynamic = 'force-dynamic';

/** GET ?from=YYYY-MM-DD&to=YYYY-MM-DD&botId=&agentId=&status=open|resolved : Telegram analytics for the selected workspace only. Managers and above. */
export const GET = (req: NextRequest) => requireContentAccessRoute(req, 'channel.read', async ({ orgId }) => telegramAnalytics(orgId, await parseFilters(orgId, req.nextUrl.searchParams)), { limit: 30 });
