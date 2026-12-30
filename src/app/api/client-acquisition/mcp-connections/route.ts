import { NextRequest, NextResponse } from 'next/server';
import { mcpConnectionsOn, resourceUrl } from '@/lib/mcp/config';
import { settingsView } from '@/lib/mcp/connections';
import { SCOPES } from '@/lib/mcp/scopes';
import { requireOrg } from '@/lib/org/context';

export const dynamic = 'force-dynamic';

/** The person's own AI connections; for an owner or admin, also their colleagues' connections to the selected organization. Never a token. */
export async function GET(req: NextRequest) {
  const g = await requireOrg(req); if (!g.ok) return g.response;
  if (!mcpConnectionsOn()) return NextResponse.json({ enabled: false });
  return NextResponse.json({ enabled: true, endpoint: resourceUrl(), scopes: SCOPES, ...(await settingsView(g.ctx.userId, g.ctx.orgId, g.ctx.role)) });
}
