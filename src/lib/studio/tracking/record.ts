import crypto from 'crypto';
import { prisma } from '@/lib/prisma';
import type { Attribution } from '../forms/submit';
import type { EventKind } from './events';

export const HOURLY_EVENT_CAP = 20_000;
/** A visitor is only recognisable within one day on one page; nothing that identifies them is stored. */
export function visitorHash(ip: string, ua: string, pageId: string, now = new Date()): string {
  return crypto.createHmac('sha256', process.env.NEXTAUTH_SECRET ?? '').update(`${now.toISOString().slice(0, 10)}|${pageId}|${ip}|${ua}`).digest('hex').slice(0, 32);
}

/** Where an event happened: a landing page, or a form on another website (no page). */
export interface EventTarget { orgId: string; studioId: string; formId: string; pageId: string | null; pageUrl?: string | null }

/** Store one event. The same eventId on the same page or form is ignored, so retries and double fires count once. */
export async function recordEvent(t: EventTarget, kind: EventKind, eventId: string, visitor: string, attr: Attribution, now = new Date()): Promise<boolean> {
  try {
    await prisma.campaignEvent.create({ data: { orgId: t.orgId, studioId: t.studioId, formId: t.formId, pageId: t.pageId, pageUrl: t.pageUrl ?? null, kind, eventId, visitor, ...attr, createdAt: now } });
    return true;
  } catch (e) { if ((e as { code?: string }).code === 'P2002') return false; throw e; }
}
