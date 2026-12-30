import { NextRequest } from 'next/server';
import { mcpConnectionsOn } from '@/lib/mcp/config';
import { oauthError, oauthJson, off, preflight, resourceOk } from '@/lib/mcp/oauth/http';
import { exchangeCode, GrantError, refreshTokens } from '@/lib/mcp/oauth/tokens';
import { getIp, rateLimit } from '@/lib/rateLimiter';

export const dynamic = 'force-dynamic';

/** Swaps a one-time code, or a refresh token, for a new pair of tokens. */
export async function POST(req: NextRequest) {
  if (!mcpConnectionsOn()) return off();
  // AI services call from a few shared addresses, so this only stops a flood; the tokens themselves cannot be guessed.
  if (!rateLimit(`mcp-token-ip:${getIp(req)}`, { maxRequests: 600, windowMs: 60_000 }).ok) return oauthError('temporarily_unavailable', 'Too many requests.', 429, { 'Retry-After': '60' });
  if (!(req.headers.get('content-type') ?? '').includes('application/x-www-form-urlencoded')) return oauthError('invalid_request', 'Send the request as a form.');
  const f = new URLSearchParams((await req.text()).slice(0, 10_000)), g = (k: string) => f.get(k) ?? undefined;
  if (!g('client_id')) return oauthError('invalid_request', 'client_id is required.');
  if (!resourceOk(g('resource'))) return oauthError('invalid_target', 'This server only issues tokens for the RUNVAX MCP address.');
  try {
    if (g('grant_type') === 'authorization_code') return oauthJson(await exchangeCode({ code: g('code'), clientId: g('client_id'), redirectUri: g('redirect_uri'), verifier: g('code_verifier') }));
    if (g('grant_type') === 'refresh_token') return oauthJson(await refreshTokens({ token: g('refresh_token'), clientId: g('client_id') }));
    return oauthError('unsupported_grant_type', 'Use authorization_code or refresh_token.');
  } catch (e) {
    if (e instanceof GrantError) return oauthError(e.code, e.message);
    console.error('[mcp-token]', e instanceof Error ? e.message.slice(0, 160) : 'error');
    return oauthError('server_error', 'Something went wrong. Try again.', 500);
  }
}
export const OPTIONS = preflight;
