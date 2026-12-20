/**
 * The only code that loads third-party tracking. Script addresses are fixed here; the single variable part is an ID that already passed its pattern.
 * Nothing a business types is ever run as script. If a blocker stops a script, the queue below simply collects calls and the page carries on.
 */
import type { ResolvedTracking } from './config';
import type { EventKind } from './events';

/* eslint-disable @typescript-eslint/no-explicit-any */
type W = any;

export type VendorCall = { vendor: 'meta' | 'ga4' | 'gads' | 'tiktok' | 'linkedin'; args: unknown[] };

/** Which calls one of our events means for each configured provider. Pure, so it can be tested without a browser. */
export function vendorCalls(t: ResolvedTracking, kind: EventKind, eventId: string): VendorCall[] {
  const c: VendorCall[] = [];
  const contact = kind === 'whatsapp_clicked' || kind === 'phone_clicked' || kind === 'email_clicked';
  if (t.metaPixelId) {
    const ev = kind === 'page_viewed' ? 'PageView' : kind === 'form_submitted' ? 'Lead' : contact ? 'Contact' : kind === 'appointment_requested' ? 'Schedule' : null;
    if (ev) c.push({ vendor: 'meta', args: ['trackSingle', t.metaPixelId, ev, {}, { eventID: eventId }] });
  }
  if (t.ga4Id) {
    // page_view is sent by the GA4 config call itself.
    const ev = kind === 'form_submitted' ? 'generate_lead' : contact ? 'contact_click' : kind === 'cta_clicked' ? 'cta_click' : kind === 'form_viewed' ? 'form_view' : kind === 'appointment_requested' ? 'appointment_request' : null;
    if (ev) c.push({ vendor: 'ga4', args: ['event', ev, { send_to: t.ga4Id, method: kind }] });
  }
  if (t.gadsId) {
    const label = kind === 'form_submitted' ? t.gadsLeadLabel : contact ? t.gadsContactLabel : undefined;
    if (label) c.push({ vendor: 'gads', args: ['event', 'conversion', { send_to: `${t.gadsId}/${label}`, transaction_id: eventId }] });
  }
  if (t.tiktokPixelId) {
    const ev = kind === 'form_submitted' ? 'SubmitForm' : contact ? 'Contact' : kind === 'cta_clicked' ? 'ClickButton' : null;
    if (kind === 'page_viewed') c.push({ vendor: 'tiktok', args: ['page'] });
    else if (ev) c.push({ vendor: 'tiktok', args: ['track', ev, {}, { event_id: eventId }] });
  }
  if (t.linkedinPartnerId && kind === 'form_submitted' && t.linkedinConversionId) c.push({ vendor: 'linkedin', args: ['track', { conversion_id: Number(t.linkedinConversionId), event_id: eventId }] });
  return c;
}

function script(id: string, src: string) {
  if (document.getElementById(id)) return; // never load a tag twice
  const s = document.createElement('script'); s.id = id; s.async = true; s.src = src; document.head.appendChild(s);
}

export function loadVendors(t: ResolvedTracking): void {
  const w = window as W;
  if (t.metaPixelId && !w.__cpMeta) {
    w.__cpMeta = true;
    if (!w.fbq) { const f: W = function (...a: unknown[]) { if (f.callMethod) f.callMethod(...a); else f.queue.push(a); }; f.queue = []; f.loaded = true; f.version = '2.0'; f.push = f; w.fbq = f; w._fbq = f; }
    w.fbq('init', t.metaPixelId); script('cp-meta', 'https://connect.facebook.net/en_US/fbevents.js');
  }
  const google = [t.ga4Id, t.gadsId].filter(Boolean) as string[];
  if (google.length && !w.__cpGoogle) {
    w.__cpGoogle = true; w.dataLayer = w.dataLayer || [];
    // gtag needs the Arguments object itself, not an array.
    // eslint-disable-next-line prefer-rest-params
    w.gtag = w.gtag || function () { w.dataLayer.push(arguments); };
    w.gtag('js', new Date()); for (const id of google) w.gtag('config', id);
    script('cp-gtag', `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(google[0])}`);
  }
  if (t.tiktokPixelId && !w.__cpTikTok) {
    w.__cpTikTok = true; w.TiktokAnalyticsObject = 'ttq';
    const q: W = (w.ttq = w.ttq || []);
    q.methods = ['page', 'track', 'identify', 'instances', 'debug', 'on', 'off', 'once', 'ready', 'alias', 'group', 'enableCookie', 'disableCookie'];
    for (const m of q.methods) q[m] = (...a: unknown[]) => q.push([m, ...a]);
    q._i = q._i || {}; q._i[t.tiktokPixelId] = []; q._i[t.tiktokPixelId]._u = 'https://analytics.tiktok.com/i18n/pixel/events.js'; q._t = q._t || {}; q._t[t.tiktokPixelId] = Date.now();
    script('cp-tiktok', `https://analytics.tiktok.com/i18n/pixel/events.js?sdkid=${encodeURIComponent(t.tiktokPixelId)}&lib=ttq`);
  }
  if (t.linkedinPartnerId && !w.__cpLinkedIn) {
    w.__cpLinkedIn = true; w._linkedin_data_partner_ids = w._linkedin_data_partner_ids || []; w._linkedin_data_partner_ids.push(t.linkedinPartnerId);
    if (!w.lintrk) { const l: W = (a: unknown, b: unknown) => l.q.push([a, b]); l.q = []; w.lintrk = l; }
    script('cp-linkedin', 'https://snap.licdn.com/li.lms-analytics/insight.min.js');
  }
}

export function sendToVendors(t: ResolvedTracking, kind: EventKind, eventId: string): void {
  const w = window as W;
  for (const c of vendorCalls(t, kind, eventId)) {
    try {
      if (c.vendor === 'meta') w.fbq?.(...c.args);
      else if (c.vendor === 'ga4' || c.vendor === 'gads') w.gtag?.(...c.args);
      else if (c.vendor === 'tiktok') { const [m, ...a] = c.args as [string, ...unknown[]]; w.ttq?.[m]?.(...a); }
      else w.lintrk?.(...c.args);
    } catch { /* a broken or blocked vendor script must never affect the page */ }
  }
}
