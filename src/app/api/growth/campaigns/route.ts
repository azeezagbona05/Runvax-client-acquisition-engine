import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { SITE_URL } from '@/lib/seo';
import { adminRoute, audit, fail, json, readBody, str } from '@/lib/growth/api';
import { campaignResults } from '@/lib/growth/campaigns';
import { CAMPAIGN_CHANNELS, tag, UTM_DEFAULTS, type CampaignChannel } from '@/lib/growth/campaignShared';

export const dynamic = 'force-dynamic';

export async function GET() {
  return adminRoute(async () => {
    try { return json({ campaigns: await campaignResults(), tableMissing: false, site: SITE_URL }); }
    catch (e) { if ((e as { code?: string }).code !== 'P2021') throw e; return json({ campaigns: [], tableMissing: true, site: SITE_URL }); }
  });
}

/** US dollars typed by a person, to cents. Null if it is not a sensible amount. */
const cents = (v: unknown) => { const n = Number(v ?? 0); return Number.isFinite(n) && n >= 0 && n <= 1_000_000 ? Math.round(n * 100) : null; };

export async function POST(req: NextRequest) {
  return adminRoute(async (admin) => {
    const b = await readBody(req);
    if (b.action === 'add') {
      const name = str(b.name, 120); const channel = b.channel as CampaignChannel;
      if (name.length < 2) return fail('Give the campaign a name.');
      if (!CAMPAIGN_CHANNELS.includes(channel)) return fail('Choose a channel.');
      const utmCampaign = tag(str(b.tag, 100) || name);
      if (!utmCampaign) return fail('The campaign tag needs letters or numbers.');
      const d = UTM_DEFAULTS[channel];
      await prisma.growthCampaign.create({ data: { name, channel, utmSource: d.source, utmMedium: d.medium, utmCampaign, notes: str(b.notes, 2000) || null } });
      await audit(admin.email, 'growth_campaigns', 'Campaign created', `${name} (${utmCampaign})`);
      return json({ ok: true });
    }
    const id = str(b.id, 40);
    if (b.action === 'update') {
      const data: { status?: string; spendCents?: number } = {};
      if (['active', 'paused', 'ended'].includes(b.status as string)) data.status = b.status as string;
      if (b.spend !== undefined) { const c = cents(b.spend); if (c === null) return fail('Enter the spend as a number of US dollars.'); data.spendCents = c; }
      if (!Object.keys(data).length) return fail('Nothing to change.');
      await prisma.growthCampaign.update({ where: { id }, data });
      return json({ ok: true });
    }
    if (b.action === 'remove') {
      const c = await prisma.growthCampaign.delete({ where: { id } });
      await audit(admin.email, 'growth_campaigns', 'Campaign removed', `${c.name} (${c.utmCampaign})`);
      return json({ ok: true });
    }
    return fail('Unknown action.');
  });
}
