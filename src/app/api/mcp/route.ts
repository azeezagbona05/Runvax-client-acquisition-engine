import { NextRequest, NextResponse } from 'next/server';
import { issuer, MAX_BODY_BYTES, mcpConnectionsOn } from '@/lib/mcp/config';
import { authenticate, isConnectionToken } from '@/lib/mcp/oauth/tokens';
import { allScopes } from '@/lib/mcp/scopes';
import { handle, rpcError, unauthorizedHeader, type Caller, type Rpc } from '@/lib/mcp/server';
import { verifyMcpToken } from '@/lib/mcp/token';
import { getIp, rateLimit } from '@/lib/rateLimiter';
import { getSiteSettings } from '@/lib/siteSettings';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const answer = (status: number, body: unknown, headers: Record<string, string> = {}) => (body === null ? new NextResponse(null, { status, headers }) : NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } }));
const WEB_CLIENTS = new Set(['https://claude.ai', 'https://claude.com', 'https://chatgpt.com', 'https://chat.openai.com']);
/** Browsers say which site is calling. Apps and servers send no Origin; a site we do not know is refused, as the protocol requires. */
function originOk(origin: string | null): boolean {
  if (origin === null) return true;
  if (WEB_CLIENTS.has(origin)) return true;
  try { const u = new URL(origin); return u.origin === new URL(issuer()).origin || (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)); } catch { return false; }
}

/** The RUNVAX MCP endpoint (Streamable HTTP, stateless). Signed-in connections use OAuth; the older personal token still works and is read-only. */
export async function POST(req: NextRequest) {
  if (!originOk(req.headers.get('origin'))) return answer(403, rpcError(null, -32000, 'Origin not allowed'));
  if (!rateLimit(`mcp-ip:${getIp(req)}`, { maxRequests: 600, windowMs: 60_000 }).ok) return answer(429, rpcError(null, -32000, 'Too many requests'), { 'Retry-After': '60' });

  const token = /^Bearer\s+(\S+)$/i.exec(req.headers.get('authorization') ?? '')?.[1] ?? '';
  let caller: Caller | null = null;
  if (mcpConnectionsOn() && isConnectionToken(token)) { const session = await authenticate(token); caller = session && { session }; }
  else if (token) { const userId = await verifyMcpToken(token); caller = userId ? { userId } : null; }
  if (!caller) return answer(401, rpcError(null, -32001, 'Unauthorized: sign in to RUNVAX to connect.'), { 'WWW-Authenticate': unauthorizedHeader(allScopes(), !!token) });
  if ('userId' in caller && !rateLimit(`mcp-user:${caller.userId}`, { maxRequests: 120, windowMs: 60_000 }).ok) return answer(429, rpcError(null, -32000, 'Too many requests'), { 'Retry-After': '60' });
  const site = await getSiteSettings();
  if (site.maintenance.on) return answer(503, rpcError(null, -32000, site.maintenance.message), { 'Retry-After': '300' });

  if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) return answer(413, rpcError(null, -32600, 'Request too large'));
  const raw = await req.text();
  if (Buffer.byteLength(raw) > MAX_BODY_BYTES) return answer(413, rpcError(null, -32600, 'Request too large'));
  let body: unknown; try { body = JSON.parse(raw); } catch { return answer(400, rpcError(null, -32700, 'Parse error')); }

  // Only the oldest clients send several messages at once.
  if (Array.isArray(body)) {
    if (!body.length || body.length > 20) return answer(400, rpcError(null, -32600, 'Send between 1 and 20 messages'));
    const out = []; for (const m of body) { const r = await handle(m as Rpc, caller, req.headers); if (r.body) out.push(r.body); }
    return out.length ? answer(200, out) : answer(202, null);
  }
  const r = await handle(body as Rpc, caller, req.headers);
  return answer(r.status, r.body, r.headers);
}
// This server keeps no sessions and sends no messages of its own.
export const GET = () => new NextResponse(null, { status: 405, headers: { Allow: 'POST' } });
export const DELETE = () => new NextResponse(null, { status: 405, headers: { Allow: 'POST' } });
