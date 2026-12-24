import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { rateLimit } from '@/lib/rateLimiter';
import { adminRoute, audit, daysParam, fail, json, readBody, str } from '@/lib/growth/api';
import { LINK_KINDS, LINK_STATUSES, referringSites, verifyLink } from '@/lib/growth/links';
import { section } from '@/lib/growth/metrics';
import { UnsafeUrlError } from '@/lib/safeFetch';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  return adminRoute(async () => {
    const referrals = await section(() => referringSites(daysParam(req, 90)));
    let links: unknown[] = []; let tableMissing = false;
    try { links = await prisma.growthLink.findMany({ orderBy: { updatedAt: 'desc' }, take: 300 }); }
    catch (e) { if ((e as { code?: string }).code !== 'P2021') throw e; tableMissing = true; }
    return json({ referrals, links, tableMissing, kinds: LINK_KINDS, statuses: LINK_STATUSES });
  });
}

const pick = <T extends readonly string[]>(v: unknown, list: T, fallback: T[number]): T[number] => (list.includes(v as string) ? (v as T[number]) : fallback);

export async function POST(req: NextRequest) {
  return adminRoute(async (admin) => {
    const b = await readBody(req);
    if (b.action === 'add') {
      let u: URL;
      try { u = new URL(str(b.url, 500)); } catch { return fail('Enter the full address of the page, starting with https://'); }
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return fail('Only http and https pages.');
      const target = str(b.target, 191) || '/';
      if (!target.startsWith('/') || target.startsWith('//')) return fail('The target must be a path on this site, such as /blog.');
      await prisma.growthLink.create({ data: { url: u.toString().slice(0, 500), domain: u.hostname.replace(/^www\./, '').slice(0, 191), target, kind: pick(b.kind, LINK_KINDS, 'other'), status: pick(b.status, LINK_STATUSES, 'idea'), notes: str(b.notes, 2000) || null } });
      return json({ ok: true });
    }
    const id = str(b.id, 40);
    if (b.action === 'status') { await prisma.growthLink.update({ where: { id }, data: { status: pick(b.status, LINK_STATUSES, 'idea') } }); return json({ ok: true }); }
    if (b.action === 'remove') {
      const l = await prisma.growthLink.delete({ where: { id } });
      await audit(admin.email, 'growth_links', 'Link removed', l.url);
      return json({ ok: true });
    }
    if (b.action === 'check') {
      if (!rateLimit(`growth-link:${admin.email}`, { maxRequests: 30, windowMs: 600_000 }).ok) return fail('Too many checks. Wait a few minutes.', 429);
      const link = await prisma.growthLink.findUnique({ where: { id } });
      if (!link) return fail('That link no longer exists.', 404);
      let r;
      try { r = await verifyLink(link.url); }
      catch (e) { return fail(e instanceof UnsafeUrlError ? e.message : 'The page could not be reached.', 502); }
      if (r.status >= 400) return fail(`The page answered ${r.status}, so the link could not be checked.`, 502);
      // A link that was live and is now gone is marked lost; a found link is live whatever it was before.
      const status = r.found ? 'live' : link.status === 'live' ? 'lost' : link.status;
      await prisma.growthLink.update({ where: { id }, data: { foundOnPage: r.found, lastCheckedAt: new Date(), status } });
      return json({ found: r.found, follow: r.follow });
    }
    return fail('Unknown action.');
  });
}
