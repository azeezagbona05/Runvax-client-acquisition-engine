import { prisma } from '@/lib/prisma';
import { sanitizeForm } from '../page/content';
import { acceptSubmission, honeypotThanks, isHoneypot, type CaptureResult } from './submit';

export const validFormKey = (v: unknown): v is string => typeof v === 'string' && /^rvf_[A-Za-z0-9_-]{24}$/.test(v);

/** The page a form was filled in on. Query and fragment are dropped: they can carry personal details or tokens from the host site. */
export function cleanPageUrl(v: unknown): string | null {
  if (typeof v !== 'string' || !v || v.length > 2000) return null;
  try { const u = new URL(v); return /^https?:$/.test(u.protocol) ? `${u.origin}${u.pathname}`.slice(0, 500) : null; } catch { return null; }
}

/** A published website form, or null. Draft, disabled, archived-campaign and suspended-organization forms all look the same: not there. */
export async function publishedForm(publicKey: unknown) {
  if (!validFormKey(publicKey)) return null;
  const f = await prisma.campaignForm.findUnique({ where: { publicKey }, include: { org: { select: { status: true } }, studio: { select: { name: true, brief: true, status: true } } } });
  if (!f || f.kind !== 'embed' || f.status !== 'published' || !f.publishedConfig || f.org.status !== 'active' || f.studio.status === 'archived') return null;
  return { ...f, form: sanitizeForm(f.publishedConfig) };
}

/** One enquiry from a form on any website. The organization and campaign come from the form's key, never from the request. */
export async function captureFormLead(publicKey: unknown, raw: unknown, visitor: string | null = null, now = new Date()): Promise<CaptureResult> {
  const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const f = await publishedForm(publicKey);
  if (!f) return { status: 404, body: { ok: false, error: 'This form is not available.' } };
  if (isHoneypot(b)) return honeypotThanks();
  return acceptSubmission({ orgId: f.orgId, studioId: f.studioId, studioName: f.studio.name, brief: f.studio.brief, formId: f.id, formName: f.name, form: f.form, pageId: null, landingPath: null, pageUrl: cleanPageUrl(b.pageUrl) }, b, visitor, now);
}
