import crypto from 'crypto';
import { prisma } from '@/lib/prisma';

export const newFormKey = () => `rvf_${crypto.randomBytes(18).toString('base64url')}`;

/** The form record behind a landing page, made the first time it is needed (pages published before forms existed have none). */
export async function ensureHostedForm(page: { id: string; orgId: string; studioId: string }, campaignName: string) {
  const find = () => prisma.campaignForm.findUnique({ where: { pageId: page.id }, select: { id: true, name: true } });
  const have = await find(); if (have) return have;
  try {
    return await prisma.campaignForm.create({ data: { orgId: page.orgId, studioId: page.studioId, pageId: page.id, publicKey: newFormKey(), name: campaignName.slice(0, 120), kind: 'hosted', status: 'published', config: {} }, select: { id: true, name: true } });
  } catch (e) { const raced = (e as { code?: string }).code === 'P2002' ? await find() : null; if (raced) return raced; throw e; } // two visitors at once
}
