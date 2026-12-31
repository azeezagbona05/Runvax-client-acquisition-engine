import { NextRequest } from 'next/server';
import { mcpConnectionsOn } from '@/lib/mcp/config';
import { ClientError, registerClient } from '@/lib/mcp/oauth/clients';
import { oauthError, oauthJson, off, preflight } from '@/lib/mcp/oauth/http';
import { getIp } from '@/lib/rateLimiter';
import { sharedRateLimit } from '@/lib/sharedLimit';

export const dynamic = 'force-dynamic';

/** An AI app introduces itself (RFC 7591). This gives it a name to ask with and nothing more: a person must still sign in and agree. */
export async function POST(req: NextRequest) {
  if (!mcpConnectionsOn()) return off();
  const limit = await sharedRateLimit(`mcp-register:${getIp(req)}`, { maxRequests: 60, windowMs: 3_600_000 });
  if (!limit.ok) return oauthError('temporarily_unavailable', 'Too many registrations. Try again later.', 429, { 'Retry-After': String(limit.retryAfter) });
  const raw = await req.text(); let body: unknown = null;
  try { if (raw.length <= 20_000) body = JSON.parse(raw); } catch { /* answered below */ }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return oauthError('invalid_client_metadata', 'Send the app’s details as JSON.');
  try {
    const c = await registerClient(body as Record<string, unknown>);
    return oauthJson({ client_id: c.clientId, client_id_issued_at: Math.floor(Date.now() / 1000), client_name: c.name, redirect_uris: c.redirectUris, grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }, 201);
  } catch (e) { if (e instanceof ClientError) return oauthError(e.code, e.message); throw e; }
}
export const OPTIONS = preflight;
