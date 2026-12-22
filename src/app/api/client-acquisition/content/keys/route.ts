import { NextRequest, NextResponse } from 'next/server';
import { requireContentAccess } from '@/lib/content/access';
import { createKey, listKeys, recentActivity } from '@/lib/content/keys';
import { SCOPES } from '@/lib/api/scopes';
import { getAppUrl } from '@/lib/url';

export const dynamic = 'force-dynamic';

/** The organization's content API keys (prefix only), and the last requests made with them. */
export async function GET(req: NextRequest) {
  const a = await requireContentAccess(req, 'apikey.read'); if (!a.ok) return a.response;
  const [keys, activity] = await Promise.all([listKeys(a.orgId), recentActivity(a.orgId)]);
  return NextResponse.json({ scopes: SCOPES, baseUrl: `${getAppUrl().replace(/\/$/, '')}/api/v1/content`, keys, activity });
}

/** POST { label, scopes?, expiresAt? } : makes a key. The full key is in this response only, never again. */
export async function POST(req: NextRequest) {
  const a = await requireContentAccess(req, 'apikey.manage'); if (!a.ok) return a.response;
  const b = await req.json().catch(() => ({})) as { label?: unknown; scopes?: unknown; expiresAt?: unknown };
  const r = await createKey(a.orgId, a.userId, b.label, { scopes: b.scopes, expiresAt: b.expiresAt });
  if ('error' in r) return NextResponse.json({ error: r.error }, { status: 409 });
  return NextResponse.json({ id: r.id, key: r.key, notice: 'Copy this key now. For your security it cannot be shown again.' }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
}
