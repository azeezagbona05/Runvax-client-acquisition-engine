import { prisma } from '@/lib/prisma';
import { cleanLine } from '../sanitize';
import { defaultForm, sanitizeForm, sanitizePageContent } from '../page/content';
import { newFormKey } from './hosted';

/** Forms a business installs on its own website. Every lookup by id is limited to the caller's organization; hosted forms are managed through their page. */
export const MAX_FORMS_PER_CAMPAIGN = 20;
const mine = (orgId: string, id: string) => prisma.campaignForm.findFirst({ where: { id, orgId, kind: 'embed' } });

/** Where the business says the form will sit. Only a note for them and their reports: the form is not limited to this address. */
export function cleanDestination(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim(); if (!t || t.length > 1000 || /[\s<>"']/.test(t)) return null;
  try { const u = new URL(t); return /^https?:$/.test(u.protocol) && !u.username && !u.password ? u.toString() : null; } catch { return null; }
}

export const listForms = (orgId: string, studioId: string) => prisma.campaignForm.findMany({ where: { orgId, studioId, kind: 'embed' }, orderBy: { createdAt: 'asc' } });

export async function createForm(orgId: string, studioId: string, name: unknown) {
  const studio = await prisma.campaignStudio.findFirst({ where: { id: studioId, orgId }, select: { name: true, page: { select: { content: true } } } });
  if (!studio) return null;
  if ((await prisma.campaignForm.count({ where: { orgId, studioId, kind: 'embed' } })) >= MAX_FORMS_PER_CAMPAIGN) return null;
  // A campaign that already has a landing page starts its website form from the page's fields and wording.
  const config = studio.page ? sanitizePageContent(studio.page.content).form : defaultForm();
  return prisma.campaignForm.create({ data: { orgId, studioId, publicKey: newFormKey(), name: cleanLine(name, 120) || studio.name.slice(0, 120), kind: 'embed', config: config as object } });
}

export async function updateForm(orgId: string, id: string, b: { name?: unknown; config?: unknown; destinationUrl?: unknown }) {
  const cur = await mine(orgId, id); if (!cur) return null;
  const data: Record<string, unknown> = {};
  if (b.name !== undefined) data.name = cleanLine(b.name, 120) || cur.name;
  if (b.config !== undefined) data.config = sanitizeForm(b.config);
  if (b.destinationUrl !== undefined) data.destinationUrl = cleanDestination(b.destinationUrl);
  return prisma.campaignForm.update({ where: { id: cur.id }, data });
}

/** Makes the current draft live. Installed snippets pick it up without being changed. */
export async function publishForm(orgId: string, id: string) {
  const cur = await mine(orgId, id); if (!cur) return null;
  return prisma.campaignForm.update({ where: { id: cur.id }, data: { status: 'published', publishedConfig: sanitizeForm(cur.config) as object, publishedAt: new Date() } });
}

/** Switches the form off everywhere it is installed. Publishing turns it back on. */
export async function disableForm(orgId: string, id: string) {
  const cur = await mine(orgId, id); if (!cur) return null;
  return prisma.campaignForm.update({ where: { id: cur.id }, data: { status: 'disabled' } });
}

/** What the screen needs about a form. `changed` is true when the draft differs from what is live. */
export const shapeForm = (f: NonNullable<Awaited<ReturnType<typeof mine>>>) => ({ id: f.id, name: f.name, publicKey: f.publicKey, status: f.status, config: sanitizeForm(f.config), published: !!f.publishedConfig, changed: f.status === 'published' && JSON.stringify(sanitizeForm(f.config)) !== JSON.stringify(sanitizeForm(f.publishedConfig)), destinationUrl: f.destinationUrl, lastSeenHost: f.lastSeenHost, lastSeenAt: f.lastSeenAt, publishedAt: f.publishedAt });
