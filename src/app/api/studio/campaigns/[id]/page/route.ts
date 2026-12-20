import { NextRequest, NextResponse } from 'next/server';
import { studioRoute, readBody } from '@/lib/studio/route';
import { createPage, editPage, getPage, publicUrl, publishProblems } from '@/lib/studio/page/store';
import { sanitizePageContent } from '@/lib/studio/page/content';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };
const gone = () => NextResponse.json({ error: 'Campaign not found.' }, { status: 404 });
const view = (p: NonNullable<Awaited<ReturnType<typeof getPage>>>) => {
  const draft = sanitizePageContent(p.content);
  return {
    id: p.id, slug: p.slug, layout: p.layout, status: p.status, content: draft, publishedAt: p.publishedAt, updatedAt: p.updatedAt,
    url: publicUrl(p.slug), problems: publishProblems(draft), hasUnpublishedChanges: p.status === 'published' && JSON.stringify(draft) !== JSON.stringify(sanitizePageContent(p.publishedContent)),
  };
};

export const GET = (req: NextRequest, { params }: Ctx) => studioRoute(req, 'viewer', async (a) => {
  const p = await getPage(a.orgId, (await params).id);
  return NextResponse.json({ page: p ? view(p) : null });
});

/** POST: make the page for this campaign from what the campaign already holds. If one exists it is returned unchanged. */
export const POST = (req: NextRequest, { params }: Ctx) => studioRoute(req, 'agent', async (a) => {
  const p = await createPage(a.orgId, (await params).id); if (!p) return gone();
  return NextResponse.json({ page: view(p) }, { status: 201 });
});

/** PATCH { content?, layout?, slug? }: edits the draft. A published page does not change until it is published again. */
export const PATCH = (req: NextRequest, { params }: Ctx) => studioRoute(req, 'agent', async (a) => {
  const r = await editPage(a.orgId, (await params).id, await readBody(req));
  if (!r) return NextResponse.json({ error: 'This campaign has no landing page yet.' }, { status: 404 });
  if ('error' in r) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ page: view(r.page) });
});
