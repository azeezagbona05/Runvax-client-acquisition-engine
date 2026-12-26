import { NextRequest, NextResponse } from 'next/server';
import { requireContentAccess } from '@/lib/content/access';
import { createKey } from '@/lib/content/keys';
import { pluginZip } from '@/lib/content/wordpressPlugin';
import { getAppUrl } from '@/lib/url';

export const dynamic = 'force-dynamic';

/** POST : the WordPress plugin with a new read-only key for this organization inside it. POST because it creates a key. */
export async function POST(req: NextRequest) {
  const a = await requireContentAccess(req, 'apikey.manage'); if (!a.ok) return a.response;
  const made = await createKey(a.orgId, a.userId, 'WordPress plugin', { scopes: ['content:read', 'content:report'] });
  if ('error' in made) return NextResponse.json({ error: made.error }, { status: 400 });
  const zip = pluginZip(made.key, `${getAppUrl().replace(/\/$/, '')}/api/v1/content`);
  return new NextResponse(new Uint8Array(zip), { headers: { 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="runvax-blog.zip"', 'Cache-Control': 'no-store' } });
}
