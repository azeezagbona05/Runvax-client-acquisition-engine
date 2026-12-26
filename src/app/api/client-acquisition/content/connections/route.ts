import { NextRequest, NextResponse } from 'next/server';
import { requireContentAccess } from '@/lib/content/access';
import { listConnections, publicationsFor } from '@/lib/content/connections';

export const dynamic = 'force-dynamic';

/** GET : connected websites. GET ?postId= : where one article is on them. */
export async function GET(req: NextRequest) {
  const a = await requireContentAccess(req, 'content.read'); if (!a.ok) return a.response;
  const postId = new URL(req.url).searchParams.get('postId');
  return NextResponse.json(postId ? { publications: await publicationsFor(a.orgId, postId) } : { connections: await listConnections(a.orgId) });
}
