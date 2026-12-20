import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { SITE_URL } from '@/lib/seo';
import { LAYOUTS, RESERVED_SLUGS, pageFromCampaign, sanitizeForm, sanitizePageContent, slugify, validSlug, visibleSections, type Layout, type PageContent } from './content';
import { sanitizeAdContent, sanitizeBrief, sanitizeStrategy } from '../sanitize';

/** The enquiry form is connected to the CRM (see capture.ts). Flip to false to hide forms on published pages and refuse submissions. */
export const LEAD_CAPTURE_READY = true;
export const PREVIEW_HOURS = 24;
export const publicUrl = (slug: string) => `${SITE_URL}/c/${slug}`;
const hash = (t: string) => crypto.createHash('sha256').update(t).digest('hex');

export const getPage = (orgId: string, studioId: string) => prisma.campaignPage.findFirst({ where: { orgId, studioId } });

async function freeSlug(base: string): Promise<string> {
  const root = validSlug(base) ? base : slugify(base) || 'campaign';
  for (let i = 1; i < 50; i++) {
    const cand = i === 1 ? root : `${root.slice(0, 60)}-${i}`;
    if (!RESERVED_SLUGS.has(cand) && validSlug(cand) && !(await prisma.campaignPage.findUnique({ where: { slug: cand }, select: { id: true } }))) return cand;
  }
  return `${root.slice(0, 50)}-${crypto.randomBytes(3).toString('hex')}`;
}

export async function createPage(orgId: string, studioId: string) {
  const s = await prisma.campaignStudio.findFirst({ where: { id: studioId, orgId } }); if (!s) return null;
  const existing = await getPage(orgId, studioId); if (existing) return existing;
  const brief = sanitizeBrief(s.brief); const content = pageFromCampaign(brief, sanitizeStrategy(s.strategy, brief.objective), sanitizeAdContent(s.adContent, '').content);
  const embed = await prisma.campaignForm.findFirst({ where: { orgId, studioId, kind: 'embed' }, orderBy: { createdAt: 'asc' }, select: { config: true } });
  if (embed) content.form = sanitizeForm(embed.config);
  const slug = await freeSlug(s.name);
  try { return await prisma.campaignPage.create({ data: { orgId, studioId, slug, layout: 'classic', content: content as object } }); }
  catch (e) { if ((e as { code?: string }).code === 'P2002') return getPage(orgId, studioId); throw e; }
}

export type EditResult = { page: NonNullable<Awaited<ReturnType<typeof getPage>>> } | { error: string; status: number };
export async function editPage(orgId: string, studioId: string, b: Record<string, unknown>): Promise<EditResult | null> {
  const cur = await getPage(orgId, studioId); if (!cur) return null;
  const data: Record<string, unknown> = {};
  if (b.content !== undefined) data.content = sanitizePageContent(b.content);
  if (b.layout !== undefined) { if (!(LAYOUTS as readonly string[]).includes(b.layout as string)) return { error: 'Unknown layout.', status: 400 }; data.layout = b.layout as Layout; }
  if (b.slug !== undefined && b.slug !== cur.slug) {
    if (cur.status === 'published') return { error: 'Unpublish the page before changing its address, so the link you shared keeps working.', status: 409 };
    const s = typeof b.slug === 'string' ? slugify(b.slug) : '';
    if (!validSlug(s)) return { error: 'Use 3 to 64 letters, numbers and single hyphens. That address is not allowed.', status: 400 };
    if (await prisma.campaignPage.findUnique({ where: { slug: s }, select: { id: true } })) return { error: 'That address is already taken.', status: 409 };
    data.slug = s;
  }
  if (!Object.keys(data).length) return { page: cur };
  try { return { page: await prisma.campaignPage.update({ where: { id: cur.id }, data }) }; }
  catch (e) { if ((e as { code?: string }).code === 'P2002') return { error: 'That address is already taken.', status: 409 }; throw e; }
}

/** Problems that stop a page going live. Empty = fine. */
export function publishProblems(c: PageContent): string[] {
  const p: string[] = [];
  if (!c.headline) p.push('Add a headline.');
  const hasWay = c.contact.phone || c.contact.whatsapp || c.contact.email;
  if (!hasWay && !(LEAD_CAPTURE_READY && visibleSections(c).form)) p.push('Turn on the enquiry form or add a phone, WhatsApp or email contact, so visitors can reach you.');
  return p;
}

export async function publishPage(orgId: string, studioId: string) {
  const cur = await getPage(orgId, studioId); if (!cur) return null;
  const content = sanitizePageContent(cur.content); const problems = publishProblems(content);
  if (problems.length) return { problems };
  return { page: await prisma.campaignPage.update({ where: { id: cur.id }, data: { status: 'published', publishedContent: content as object, publishedAt: new Date(), previewTokenHash: null, previewExpiresAt: null } }) };
}
export async function unpublishPage(orgId: string, studioId: string) {
  const cur = await getPage(orgId, studioId); if (!cur) return null;
  return prisma.campaignPage.update({ where: { id: cur.id }, data: { status: 'unpublished', publishedContent: Prisma.DbNull, previewTokenHash: null, previewExpiresAt: null } });
}

/** A new preview link replaces the old one. Only the hash is stored, so the link cannot be read back later. */
export async function newPreview(orgId: string, studioId: string) {
  const cur = await getPage(orgId, studioId); if (!cur) return null;
  const token = crypto.randomBytes(24).toString('base64url'); const expires = new Date(Date.now() + PREVIEW_HOURS * 3_600_000);
  await prisma.campaignPage.update({ where: { id: cur.id }, data: { previewTokenHash: hash(token), previewExpiresAt: expires } });
  return { url: `${publicUrl(cur.slug)}?preview=${token}`, expiresAt: expires };
}

export type PublicPage = { version: number; mode: 'live' | 'preview'; layout: Layout; content: PageContent; slug: string; orgId: string; studioId: string };
/** What the public route may show. A draft or unpublished page is invisible unless the preview token matches (constant-time) and has not expired. */
export async function loadPublicPage(slug: string, token?: string | null): Promise<PublicPage | null> {
  if (!validSlug(slug)) return null;
  const p = await prisma.campaignPage.findUnique({ where: { slug }, include: { org: { select: { status: true } } } });
  if (!p || p.org.status !== 'active') return null;
  const layout = (LAYOUTS as readonly string[]).includes(p.layout) ? (p.layout as Layout) : 'classic';
  if (token && p.previewTokenHash && p.previewExpiresAt && p.previewExpiresAt > new Date()) {
    const a = Buffer.from(hash(token), 'hex'), b = Buffer.from(p.previewTokenHash, 'hex');
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return { version: p.updatedAt.getTime(), mode: 'preview', layout, content: sanitizePageContent(p.content), slug, orgId: p.orgId, studioId: p.studioId };
  }
  if (p.status === 'published' && p.publishedContent) return { version: (p.publishedAt ?? p.updatedAt).getTime(), mode: 'live', layout, content: sanitizePageContent(p.publishedContent), slug, orgId: p.orgId, studioId: p.studioId };
  return null;
}
