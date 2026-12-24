// Growth Reports: one period against the one before, built from the same sources as the other pages.
import { prisma } from '@/lib/prisma';
import { getAllPosts } from '@/lib/blog';
import { searchConsoleMissing } from './google';
import { growthOverview, type RangeDays } from './metrics';
import { conversionData } from './conversion';
import { revenueBySource } from './leads';
import { CHANNEL_LABELS } from './sources';
import { formatMoney } from './revenueShared';

export interface Line { label: string; now: string; before: string | null }

const fmt = (n: number) => n.toLocaleString('en-US');

export async function buildReport(days: RangeDays, now = new Date()) {
  const before = new Date(now.getTime() - days * 86_400_000);
  const [overview, conversion, money, previousMoney] = await Promise.all([
    growthOverview(days, now),
    conversionData(days, now),
    revenueBySource(days, 'first', now),
    revenueBySource(days, 'first', before),
  ]);
  const headline: Line[] = [];
  const missing: string[] = [];
  const t = overview.traffic; const a = overview.acquisition; const s = overview.search;
  if (t.status === 'ok' && t.data.trackingSince) {
    const organic = t.data.byChannel.find((c) => c.channel === 'organic')?.visitors ?? 0;
    headline.push({ label: 'Visitors', now: fmt(t.data.current.visitors), before: t.data.previous ? fmt(t.data.previous.visitors) : null });
    headline.push({ label: 'Organic search visitors', now: fmt(organic), before: null });
  } else missing.push('Visitor numbers: no visits recorded.');
  if (s.status === 'ok') {
    headline.push({ label: 'Search clicks (Google)', now: fmt(s.data.current.clicks), before: fmt(s.data.previous.clicks) });
    headline.push({ label: 'Search impressions (Google)', now: fmt(s.data.current.impressions), before: fmt(s.data.previous.impressions) });
  } else missing.push(searchConsoleMissing().length ? 'Google Search Console is not connected.' : 'Google Search Console could not be read.');
  if (a.status === 'ok') {
    headline.push({ label: 'New accounts', now: fmt(a.data.signups), before: fmt(a.data.previousSignups) });
    headline.push({ label: 'Verified', now: fmt(a.data.verified), before: null });
    headline.push({ label: 'New paying customers', now: fmt(a.data.newPayingCustomers), before: null });
  }
  headline.push({ label: 'Money received, after refunds', now: formatMoney(money.total), before: formatMoney(previousMoney.total) });
  headline.push({ label: 'Paying customers in period', now: fmt(money.customers), before: fmt(previousMoney.customers) });

  const since = new Date(now.getTime() - days * 86_400_000);
  const posts = getAllPosts().filter((p) => new Date(p.date) >= since && new Date(p.date) <= now);
  const runs = await prisma.growthRun.findMany({ where: { createdAt: { gte: since }, status: { in: ['ok', 'error'] } }, orderBy: { createdAt: 'desc' }, take: 10 }).catch(() => []);
  const channels = t.status === 'ok' && overview.attribution.status === 'ok'
    ? t.data.byChannel.map((c) => ({
        channel: CHANNEL_LABELS[c.channel], visitors: c.visitors,
        accounts: overview.attribution.status === 'ok' ? overview.attribution.data.byChannel.find((x) => x.channel === c.channel)?.firstTouch ?? 0 : 0,
        revenue: formatMoney(money.byChannel.find((x) => x.key === c.channel)?.revenue ?? {}),
      })).filter((c) => c.visitors || c.accounts || c.revenue !== '–')
    : [];
  // So the channel money adds up to the total: customers who signed up before tracking or blocked it.
  const unsourced = money.byChannel.find((x) => x.key === 'unknown');
  if (unsourced && channels.length) channels.push({ channel: 'No recorded source', visitors: 0, accounts: 0, revenue: formatMoney(unsourced.revenue) });
  return {
    days, from: new Date(now.getTime() - (days - 1) * 86_400_000).toISOString().slice(0, 10), to: now.toISOString().slice(0, 10),
    headline, channels,
    landing: conversion.pages.slice(0, 10).map((p) => ({ path: p.path, visitors: p.visitors, accounts: p.accounts })),
    insights: conversion.insights,
    published: posts.map((p) => ({ title: p.title, slug: p.slug })),
    automation: runs.map((r) => ({ when: r.createdAt.toISOString().slice(0, 10), summary: r.summary, status: r.status })),
    missing,
  };
}
export type Report = Awaited<ReturnType<typeof buildReport>>;
