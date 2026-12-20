/** Tracking settings. Only public IDs in a fixed shape are accepted: there is no field where script or HTML could be entered. */

export const TRACK_FIELDS = {
  metaPixelId: { label: 'Meta Pixel ID', re: /^\d{10,20}$/, hint: '10 to 20 digits' },
  ga4Id: { label: 'Google Analytics 4 measurement ID', re: /^G-[A-Z0-9]{6,12}$/, hint: 'Looks like G-AB12CD34EF' },
  gadsId: { label: 'Google Ads conversion ID', re: /^AW-\d{8,12}$/, hint: 'Looks like AW-1234567890' },
  gadsLeadLabel: { label: 'Google Ads label for enquiries', re: /^[A-Za-z0-9_-]{8,40}$/, hint: 'The conversion label, without the ID' },
  gadsContactLabel: { label: 'Google Ads label for call / WhatsApp / email clicks', re: /^[A-Za-z0-9_-]{8,40}$/, hint: 'Optional' },
  tiktokPixelId: { label: 'TikTok Pixel ID', re: /^[A-Z0-9]{16,32}$/, hint: 'Capital letters and digits' },
  linkedinPartnerId: { label: 'LinkedIn Insight Tag partner ID', re: /^\d{4,12}$/, hint: 'Digits' },
  linkedinConversionId: { label: 'LinkedIn conversion ID for enquiries', re: /^\d{4,16}$/, hint: 'Optional, digits' },
} as const;
export type TrackField = keyof typeof TRACK_FIELDS;
export const TRACK_KEYS = Object.keys(TRACK_FIELDS) as TrackField[];
export type ConsentMode = 'ask' | 'off';
export type TrackingValues = Partial<Record<TrackField, string | null>> & { consentMode?: ConsentMode | null };
export interface ResolvedTracking extends Partial<Record<TrackField, string>> { consentMode: ConsentMode }

/** Cleans form input. An empty value means "not set"; a badly shaped one is reported, never silently kept. */
export function parseTracking(raw: unknown): { values: Record<TrackField, string | null> & { consentMode: ConsentMode | null }; errors: Partial<Record<TrackField, string>> } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const errors: Partial<Record<TrackField, string>> = {};
  const values = {} as Record<TrackField, string | null> & { consentMode: ConsentMode | null };
  for (const k of TRACK_KEYS) {
    let v = typeof r[k] === 'string' ? (r[k] as string).trim() : '';
    if (k === 'ga4Id' || k === 'gadsId' || k === 'tiktokPixelId') v = v.toUpperCase();
    if (!v) values[k] = null;
    else if (TRACK_FIELDS[k].re.test(v)) values[k] = v;
    else { values[k] = null; errors[k] = `${TRACK_FIELDS[k].label}: that does not look right. ${TRACK_FIELDS[k].hint}.`; }
  }
  values.consentMode = r.consentMode === 'ask' || r.consentMode === 'off' ? r.consentMode : null;
  return { values, errors };
}

/** Campaign settings win only where they are filled in; everything else comes from the organization default. Every value is re-checked on the way out. */
export function resolveTracking(org: TrackingValues | null | undefined, campaign: TrackingValues | null | undefined): ResolvedTracking {
  const out: ResolvedTracking = { consentMode: campaign?.consentMode ?? org?.consentMode ?? 'ask' };
  if (out.consentMode !== 'off') out.consentMode = 'ask';
  for (const k of TRACK_KEYS) { const v = campaign?.[k] || org?.[k]; if (v && TRACK_FIELDS[k].re.test(v)) out[k] = v; }
  return out;
}
export const hasVendors = (t: ResolvedTracking): boolean => !!(t.metaPixelId || t.ga4Id || t.gadsId || t.tiktokPixelId || t.linkedinPartnerId);
