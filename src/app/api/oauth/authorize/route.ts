import { NextRequest, NextResponse } from 'next/server';
import { issuer, mcpConnectionsOn } from '@/lib/mcp/config';
import { createConnection } from '@/lib/mcp/connections';
import { off } from '@/lib/mcp/oauth/http';
import { backTo, checkRequest, readParams } from '@/lib/mcp/oauth/request';
import { issueCode } from '@/lib/mcp/oauth/tokens';
import { requireVerifiedUser } from '@/lib/requireUser';
import { rateLimit } from '@/lib/rateLimiter';

export const dynamic = 'force-dynamic';

/** The person's decision from the consent screen. Everything is checked again here; the screen is only a way of asking. */
export async function POST(req: NextRequest) {
  if (!mcpConnectionsOn()) return off();
  // Only our own page may answer for the person (their session cookie alone is not enough).
  if (req.headers.get('origin') !== new URL(issuer()).origin || !(req.headers.get('content-type') ?? '').includes('application/json')) return NextResponse.json({ error: 'Not allowed.' }, { status: 403 });
  const u = await requireVerifiedUser(req); if (!u.ok) return u.response;
  if (!rateLimit(`mcp-consent:${u.userId}`, { maxRequests: 20, windowMs: 60_000 }).ok) return NextResponse.json({ error: 'Slow down: try again in a minute.' }, { status: 429 });
  const b = (await req.json().catch(() => ({}))) as { params?: Record<string, unknown>; approve?: unknown; orgIds?: unknown; scopes?: unknown };
  const c = await checkRequest(readParams((k) => b.params?.[k]));
  if (!c.ok) return 'back' in c ? NextResponse.json({ redirect: c.back }) : NextResponse.json({ error: c.message }, { status: 400 });
  const r = c.request;
  if (b.approve !== true) return NextResponse.json({ redirect: backTo(r.redirectUri, { error: 'access_denied', error_description: 'The person declined', state: r.state }) });
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 100) : []);
  // Never more than the app asked for, whatever was posted.
  const made = await createConnection({ userId: u.userId, clientId: r.clientId, clientName: r.known ?? r.name, clientHost: r.host, orgIds: list(b.orgIds), scopes: list(b.scopes).filter((x) => r.scopes.includes(x)) });
  if ('error' in made) return NextResponse.json({ error: made.error }, { status: 400 });
  return NextResponse.json({ redirect: backTo(r.redirectUri, { code: await issueCode(made.id, r.redirectUri, r.codeChallenge), state: r.state }) });
}
