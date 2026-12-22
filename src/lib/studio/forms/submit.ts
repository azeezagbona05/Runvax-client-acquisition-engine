import { prisma } from '@/lib/prisma';
import { recordEnquiry, logInteraction, CrmError } from '@/lib/crm/core/service';
import { cleanText, normEmail, normPhone } from '@/lib/crm/core/normalize';
import { sanitizeBrief } from '../sanitize';
import { notifyNewCampaignLead } from '../notify';
import { recordEvent } from '../tracking/record';
import { isCustomKey, type FormField, type PageContent } from '../page/content';

export const MAX_BODY = 16_000;
export const HOURLY_PAGE_CAP = 300;
const ID_RE = /^[A-Za-z0-9_-]{16,64}$/;

export interface Attribution { referrerHost: string | null; utmSource: string | null; utmMedium: string | null; utmCampaign: string | null; utmContent: string | null; utmTerm: string | null }
const utm = (v: unknown) => { const s = typeof v === 'string' ? v.replace(/[^\w .:@+%|/\-]/g, '').trim().slice(0, 100) : ''; return s || null; };
export function hostOfReferrer(v: unknown): string | null {
  if (typeof v !== 'string' || !v || v.length > 2000) return null;
  try { const u = new URL(v); return /^https?:$/.test(u.protocol) ? u.hostname.replace(/^www\./, '').slice(0, 191) : null; } catch { return null; }
}
export function cleanAttribution(raw: unknown): Attribution {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return { referrerHost: hostOfReferrer(r.referrer), utmSource: utm(r.utm_source), utmMedium: utm(r.utm_medium), utmCampaign: utm(r.utm_campaign), utmContent: utm(r.utm_content), utmTerm: utm(r.utm_term) };
}

/**
 * One answer to a question the business added. Returns the text to keep ('' = left blank) or null when it is not acceptable. The visitor can only answer what
 * the form offers: a dropdown answer must be one of its listed choices, a number must be a number, a date must be a real date.
 */
export function cleanAnswer(f: FormField, v: unknown): string | null {
  if (f.type === 'checkbox') return v === true || v === 'true' || v === 'on' ? 'Yes' : '';
  const t = typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : '';
  if (!t) return '';
  if (f.type === 'select') return f.options.includes(t) ? t : null;
  if (f.type === 'number') return /^-?\d{1,15}([.,]\d{1,6})?$/.test(t) ? t.replace(',', '.') : null;
  if (f.type === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(t) && !Number.isNaN(Date.parse(`${t}T00:00:00Z`)) ? t : null;
  return t.slice(0, f.type === 'textarea' ? 1000 : 300);
}

export type CaptureResult = { status: number; body: { ok: boolean; message?: string; error?: string; fields?: string[] } };
const fail = (status: number, error: string, fields?: string[]): CaptureResult => ({ status, body: { ok: false, error, fields } });

/** Everything about the form that received an enquiry. Built by the server from published rows, never from what the visitor sends (except `pageUrl`). */
export interface SubmitTarget {
  orgId: string;
  studioId: string;
  studioName: string;
  brief: unknown;
  formId: string;
  formName: string;
  form: PageContent['form'];
  /** Set for a RUNVAX landing page. */
  pageId: string | null;
  landingPath: string | null;
  /** Set for a form on the business's own website: where it was filled in, without query or fragment. */
  pageUrl: string | null;
}

/** A bot filled the hidden field. Say thanks and store nothing, so it learns nothing. */
export const isHoneypot = (b: Record<string, unknown>) => typeof b.website === 'string' && !!b.website.trim();
export const honeypotThanks = (): CaptureResult => ({ status: 200, body: { ok: true, message: 'Thank you.' } });

/**
 * The one path for every campaign enquiry, from a landing page or from a form on another website. Validates against that form's own settings, records the
 * person in the unified CRM (recordEnquiry: one contact per person, an open enquiry is reused rather than duplicated), stores attribution and consent,
 * and lets the CRM's existing automations and notifications take it from there.
 */
/** `visitor` is set only when the visitor's browser has not asked not to be tracked; without it no analytics event is written (the enquiry itself is still recorded). */
export async function acceptSubmission(t: SubmitTarget, b: Record<string, unknown>, visitor: string | null = null, now = new Date()): Promise<CaptureResult> {
  if (isHoneypot(b)) return honeypotThanks();
  const what = t.pageId ? 'landing page' : 'website form';

  // Only the fields this form actually offers are read; anything else the sender adds is ignored.
  const offered = new Map(t.form.fields.map((f) => [f.key, f]));
  const val = (k: 'name' | 'email' | 'phone' | 'message') => (offered.has(k) ? b[k] : undefined);
  const name = cleanText(val('name'), 200); const emailRaw = cleanText(val('email'), 190); const phoneRaw = cleanText(val('phone'), 40); const message = cleanText(val('message'), 1000);
  const email = normEmail(emailRaw); const phone = normPhone(phoneRaw);
  const bad: string[] = [];
  // Questions the business added: validated against that question's own type and choices, never trusted as sent.
  const answers: Array<{ label: string; value: string }> = [];
  for (const f of t.form.fields) {
    if (!isCustomKey(f.key)) continue;
    const a = cleanAnswer(f, b[f.key]);
    if (a === null || (f.required && !a)) { bad.push(f.key); continue; }
    if (a) answers.push({ label: f.label, value: a });
  }
  if (emailRaw && !email) bad.push('email');
  if (phoneRaw && !phone) bad.push('phone');
  for (const f of t.form.fields) {
    if (isCustomKey(f.key)) continue;
    const have = f.key === 'name' ? name : f.key === 'email' ? email : f.key === 'phone' ? phone : message;
    if (f.required && !have && !bad.includes(f.key)) bad.push(f.key);
  }
  if (!bad.length && !email && !phone) bad.push(offered.has('email') ? 'email' : 'phone');
  if (bad.length) return fail(400, 'Please check the highlighted details.', bad);
  if (b.consent !== true) return fail(400, 'Please tick the box to agree to be contacted.', ['consent']);

  const submissionId = typeof b.submissionId === 'string' && ID_RE.test(b.submissionId) ? b.submissionId : null;
  const thanks: CaptureResult = { status: 200, body: { ok: true, message: t.form.successMessage } };
  if (submissionId && (await prisma.campaignSubmission.findUnique({ where: t.pageId ? { pageId_submissionId: { pageId: t.pageId, submissionId } } : { formId_submissionId: { formId: t.formId, submissionId } }, select: { id: true } }))) return thanks;
  if ((await prisma.campaignSubmission.count({ where: { ...(t.pageId ? { pageId: t.pageId } : { formId: t.formId }), createdAt: { gt: new Date(now.getTime() - 3_600_000) } } })) >= HOURLY_PAGE_CAP) return fail(429, 'This form is getting a lot of enquiries right now. Please try again shortly.');

  const sid = submissionId ?? `s${now.getTime().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
  const brief = sanitizeBrief(t.brief); const attr = cleanAttribution(b.attribution);
  let r;
  try {
    r = await recordEnquiry(t.orgId, { name, email, phone, source: 'campaign', sourceRef: `${t.studioId}:${sid}`, service: brief.offer || t.studioName, summary: message ?? `Enquiry from the "${t.studioName}" ${what}`, message });
  } catch (e) { if (e instanceof CrmError) return fail(400, 'We could not save your details. Please check them and try again.'); throw e; }

  const lines = [`Campaign: ${t.studioName}`, t.landingPath ? `Page: ${t.landingPath}` : `Form: ${t.formName}`, ...(t.pageUrl ? [`Sent from: ${t.pageUrl}`] : []), ...(answers.length ? ['Answers:', ...answers.map((a) => `- ${a.label.replace(/[\r\n]+/g, ' ')}: ${a.value.replace(/[\r\n]+/g, ' ')}`)] : []), `Referrer: ${attr.referrerHost ?? 'none (direct or hidden)'}`, ...(['utmSource', 'utmMedium', 'utmCampaign', 'utmContent', 'utmTerm'] as const).map((k) => `${k.replace('utm', 'utm_').toLowerCase()}: ${attr[k] ?? '-'}`), `Submitted: ${now.toISOString()}`, `Consent given: "${t.form.consentText}"`];
  await logInteraction(prisma, { orgId: t.orgId, contactId: r.contactId, leadId: r.leadId, kind: 'system', summary: `Submitted the "${t.studioName}" ${what}`.slice(0, 600), body: lines.join('\n'), refType: 'campaign', refId: t.studioId, at: now });
  try {
    await prisma.campaignSubmission.create({ data: { orgId: t.orgId, studioId: t.studioId, formId: t.formId, pageId: t.pageId, submissionId: sid, contactId: r.contactId, leadId: r.leadId, createdContact: r.createdContact, createdLead: r.createdLead, campaignName: t.studioName.slice(0, 160), landingPath: t.landingPath, pageUrl: t.pageUrl, ...attr, consentText: t.form.consentText, consentAt: now } });
  } catch (e) { if ((e as { code?: string }).code !== 'P2002') throw e; return thanks; } // the same submission landed twice at once
  if (visitor) {
    // A request is only ever a request: "appointment_confirmed" is never written from a public form.
    const kinds = [['form_submitted', `sub:${sid}`], ...(brief.objective === 'appointments' ? [['appointment_requested', `apt:${sid}`]] : [])] as const;
    for (const [kind, eventId] of kinds) await recordEvent(t, kind as 'form_submitted' | 'appointment_requested', eventId, visitor, attr, now).catch(() => null);
  }
  if (r.createdLead) void notifyNewCampaignLead({ orgId: t.orgId, campaign: t.studioName, via: what, name, email, phone, message, answers }).catch(() => null);
  return thanks;
}
