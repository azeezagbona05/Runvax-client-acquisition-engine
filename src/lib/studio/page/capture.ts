import { prisma } from '@/lib/prisma';
import { LEAD_CAPTURE_READY } from './store';
import { sanitizePageContent } from './content';
import { acceptSubmission, honeypotThanks, isHoneypot, type CaptureResult } from '../forms/submit';
import { ensureHostedForm } from '../forms/hosted';

export { MAX_BODY, HOURLY_PAGE_CAP, cleanAttribution, hostOfReferrer, type Attribution, type CaptureResult } from '../forms/submit';

const gone = (): CaptureResult => ({ status: 404, body: { ok: false, error: 'This page is not available.' } });

/** One landing-page enquiry. The organization and campaign come from the PUBLISHED page found by its address; the rest is acceptSubmission. */
export async function captureLead(slug: string, raw: unknown, visitor: string | null = null, now = new Date()): Promise<CaptureResult> {
  if (!LEAD_CAPTURE_READY) return { status: 404, body: { ok: false, error: 'Not found' } };
  const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (isHoneypot(b)) return honeypotThanks();
  const page = await prisma.campaignPage.findUnique({ where: { slug }, include: { org: { select: { status: true } }, studio: { select: { name: true, brief: true, status: true } } } });
  if (!page || page.org.status !== 'active' || page.status !== 'published' || !page.publishedContent || page.studio.status === 'archived') return gone();
  const content = sanitizePageContent(page.publishedContent);
  if (!content.show.form) return gone();
  const form = await ensureHostedForm(page, page.studio.name);
  return acceptSubmission({ orgId: page.orgId, studioId: page.studioId, studioName: page.studio.name, brief: page.studio.brief, formId: form.id, formName: form.name, form: content.form, pageId: page.id, landingPath: `/c/${slug}`, pageUrl: null }, b, visitor, now);
}
