import { NextRequest, NextResponse } from 'next/server';
import { mcpConnectionsOn } from '@/lib/mcp/config';
import { off, open, preflight } from '@/lib/mcp/oauth/http';
import { revokeByToken } from '@/lib/mcp/oauth/tokens';

export const dynamic = 'force-dynamic';

/** An AI app gives its access back (RFC 7009). Always answers 200, so it says nothing about whether a token was real. */
export async function POST(req: NextRequest) {
  if (!mcpConnectionsOn()) return off();
  const f = new URLSearchParams((await req.text()).slice(0, 10_000));
  await revokeByToken(f.get('token'), f.get('client_id') ?? undefined);
  return new NextResponse(null, { status: 200, headers: { 'Cache-Control': 'no-store', ...open } });
}
export const OPTIONS = preflight;
