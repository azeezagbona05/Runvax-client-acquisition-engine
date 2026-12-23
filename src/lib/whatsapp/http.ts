import { NextRequest, NextResponse } from 'next/server';
import { requireContentAccess } from '@/lib/content/access';
import { rateLimit } from '@/lib/rateLimiter';
import type { Action } from '@/lib/org/roles';
import { WaError } from './connections';
import { redactMeta } from './graph';

type Ctx = { orgId: string; userId: string };
/** Resolves the workspace and role on the server (never from the request body), runs the handler and turns a WaError into a plain-sentence response. */
export async function requireContentAccessRoute(req: NextRequest, action: Action, run: (c: Ctx) => Promise<unknown>, opts: { limit?: number; status?: number } = {}) {
  const a = await requireContentAccess(req, action); if (!a.ok) return a.response;
  if (opts.limit && !rateLimit(`wastudio:${a.userId}:${action}:${req.method}`, { maxRequests: opts.limit, windowMs: 60_000 }).ok) return NextResponse.json({ error: 'Slow down: try again in a minute.' }, { status: 429 });
  try { return NextResponse.json(await run({ orgId: a.orgId, userId: a.userId }), { status: opts.status ?? 200, headers: { 'Cache-Control': 'no-store' } }); }
  catch (e) { if (e instanceof WaError) return NextResponse.json({ error: e.message, code: e.code }, { status: e.status }); console.error('[whatsapp-studio]', e instanceof Error ? redactMeta(e.message).slice(0, 200) : 'error'); return NextResponse.json({ error: 'Something went wrong. Nothing was changed.' }, { status: 500 }); }
}
export const readBody = async (req: Request) => (await req.json().catch(() => ({}))) as Record<string, unknown>;
