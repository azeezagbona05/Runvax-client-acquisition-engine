import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import PageView from '@/components/studio/PageView';
import PageTracking from '@/components/studio/PageTracking';
import { prisma } from '@/lib/prisma';
import { effectiveTracking } from '@/lib/studio/tracking/store';
import { sanitizeBrief } from '@/lib/studio/sanitize';
import { LEAD_CAPTURE_READY, loadPublicPage, publicUrl } from '@/lib/studio/page/store';
import { studioEnabled } from '@/lib/studio/flag';

export const dynamic = 'force-dynamic';
type P = { params: Promise<{ slug: string }>; searchParams: Promise<{ preview?: string | string[] }> };
const tok = (v: string | string[] | undefined) => (typeof v === 'string' && v.length <= 80 ? v : null);

export async function generateMetadata({ params, searchParams }: P): Promise<Metadata> {
  const { slug } = await params;
  const page = studioEnabled() ? await loadPublicPage(slug, tok((await searchParams).preview)) : null;
  if (!page) return { title: 'Not found', robots: { index: false, follow: false } };
  const live = page.mode === 'live';
  return {
    title: page.content.headline || page.content.business || 'Enquire',
    description: page.content.subheadline.slice(0, 160) || undefined,
    // A preview is never indexed and never leaks its token through the Referer header.
    robots: live ? { index: true, follow: true } : { index: false, follow: false },
    referrer: live ? undefined : 'no-referrer',
    alternates: live ? { canonical: publicUrl(slug) } : undefined,
  };
}

export default async function CampaignLanding({ params, searchParams }: P) {
  if (!studioEnabled()) notFound();
  const { slug } = await params;
  const page = await loadPublicPage(slug, tok((await searchParams).preview));
  if (!page) notFound();
  const view = <PageView content={page.content} layout={page.layout} form={page.mode === 'preview' ? 'preview' : LEAD_CAPTURE_READY ? 'live' : 'off'} slug={page.slug} />;
  if (page.mode === 'preview') return view; // previews are never counted and load no pixels
  const [tracking, studio] = await Promise.all([effectiveTracking(page.orgId, page.studioId), prisma.campaignStudio.findUnique({ where: { id: page.studioId }, select: { brief: true } })]);
  return <>{view}<PageTracking slug={page.slug} tracking={tracking} appointment={sanitizeBrief(studio?.brief).objective === 'appointments'} /></>;
}
