// Campaign links and results: pure helpers shared by the server, the browser and the tests.
export const CAMPAIGN_CHANNELS = ['linkedin', 'x', 'facebook', 'instagram', 'whatsapp', 'email', 'paid', 'partner', 'other'] as const;
export type CampaignChannel = (typeof CAMPAIGN_CHANNELS)[number];

/** utm_source and utm_medium per channel. They are chosen so visitor tracking files the visit under the right channel. */
export const UTM_DEFAULTS: Record<CampaignChannel, { source: string; medium: string }> = {
  linkedin: { source: 'linkedin', medium: 'social' }, x: { source: 'x', medium: 'social' }, facebook: { source: 'facebook', medium: 'social' },
  instagram: { source: 'instagram', medium: 'social' }, whatsapp: { source: 'whatsapp', medium: 'social' }, email: { source: 'newsletter', medium: 'email' },
  paid: { source: 'ads', medium: 'cpc' }, partner: { source: 'partner', medium: 'referral' }, other: { source: 'other', medium: 'referral' },
};

export const tag = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100);

/** A link to our own site carrying the campaign tag. `path` must be a path on the site. */
export function utmUrl(site: string, path: string, u: { source: string; medium: string; campaign: string }): string {
  const clean = path.startsWith('/') && !path.startsWith('//') ? path : '/';
  const url = new URL(clean, site);
  url.searchParams.set('utm_source', u.source); url.searchParams.set('utm_medium', u.medium); url.searchParams.set('utm_campaign', u.campaign);
  return url.toString();
}

/** Spend divided by paying customers, in cents. Null when either is zero: there is no cost per customer to state. */
export const costPer = (spendCents: number, count: number): number | null => (spendCents > 0 && count > 0 ? Math.round(spendCents / count) : null);
