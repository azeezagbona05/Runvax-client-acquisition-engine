import { cleanLine } from '../sanitize';
import type { StudioAdContent, StudioBrief, StudioStrategy } from '../types';

export const LAYOUTS = ['classic', 'split', 'minimal'] as const;
export type Layout = (typeof LAYOUTS)[number];
export const LAYOUT_LABEL: Record<Layout, string> = { classic: 'Classic: centred hero, form below', split: 'Split: text on the left, form on the right', minimal: 'Minimal: short and focused' };
export const FORM_FIELDS = ['name', 'email', 'phone', 'message'] as const;
export type FormFieldKey = (typeof FORM_FIELDS)[number];
/** Questions a business adds itself. Standard fields (name, email, phone, message) keep their fixed meaning because the CRM contact is built from them. */
export const CUSTOM_TYPES = ['text', 'textarea', 'select', 'checkbox', 'number', 'date'] as const;
export type CustomType = (typeof CUSTOM_TYPES)[number];
export type FieldType = 'email' | 'phone' | CustomType;
export const TYPE_LABEL: Record<CustomType, string> = { text: 'Short answer', textarea: 'Long answer', select: 'Dropdown choice', checkbox: 'Tick box (yes/no)', number: 'Number', date: 'Date' };
export const STANDARD_TYPE: Record<FormFieldKey, FieldType> = { name: 'text', email: 'email', phone: 'phone', message: 'textarea' };
export const MAX_FORM_FIELDS = 12;
export const MAX_OPTIONS = 12;
export const isCustomKey = (k: unknown): k is string => typeof k === 'string' && /^q_[a-z0-9]{4,12}$/.test(k);
export const newFieldKey = () => `q_${Math.random().toString(36).slice(2, 8).padEnd(6, '0')}`;
export interface FormField { key: string; label: string; required: boolean; type: FieldType; options: string[]; placeholder: string }
export const SECTIONS = ['hero', 'service', 'benefits', 'trust', 'form', 'contact'] as const;
export type SectionKey = (typeof SECTIONS)[number];

export interface PageContent {
  business: string;
  headline: string;
  subheadline: string;
  ctaText: string;
  brandColor: string;
  heroImage: { url: string; alt: string } | null;
  service: { title: string; text: string };
  benefits: Array<{ title: string; text: string }>;
  /** Only what the business supplied. Nothing is ever written for them. */
  testimonials: Array<{ quote: string; author: string }>;
  form: { fields: FormField[]; buttonText: string; successMessage: string; consentText: string };
  contact: { phone: string; whatsapp: string; email: string; address: string };
  privacyNote: string;
  logoUrl: string;
  /** How the page appears in search results and shared links. An empty value means "work it out from the page" (see seo.ts). */
  seo: { title: string; description: string; socialTitle: string; socialDescription: string; imageUrl: string; faviconUrl: string; canonicalUrl: string; indexable: boolean };
  show: Record<SectionKey, boolean>;
}

export const DEFAULT_BRAND = '#7c3aed';
const FIELD_LABEL: Record<FormFieldKey, string> = { name: 'Your name', email: 'Email', phone: 'Phone', message: 'Message' };

/** A public image URL: https only, no credentials, no embedded script. Anything else is dropped. */
export function cleanUrl(v: unknown): string {
  if (typeof v !== 'string') return '';
  const t = v.trim();
  if (t.length > 1000 || /[\s<>"']/.test(t)) return '';
  try { const u = new URL(t); return u.protocol === 'https:' && !u.username && !u.password ? u.toString() : ''; } catch { return ''; }
}
export const cleanColor = (v: unknown): string => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v.trim()) ? v.trim().toLowerCase() : DEFAULT_BRAND);
const cleanPhone = (v: unknown) => { const s = cleanLine(v, 30); return /^[+\d][\d\s().-]{4,}$/.test(s) ? s : ''; };
const cleanEmail = (v: unknown) => { const s = cleanLine(v, 190); return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(s) ? s : ''; };

export const phoneHref = (p: string) => `tel:${p.replace(/[^\d+]/g, '')}`;
export const whatsappHref = (p: string, text = '') => { const d = p.replace(/\D/g, ''); return d.length >= 7 ? `https://wa.me/${d}${text ? `?text=${encodeURIComponent(text)}` : ''}` : ''; };

export function defaultForm(): PageContent['form'] {
  return {
    fields: (['name', 'email', 'phone', 'message'] as const).map((k) => ({ key: k, label: FIELD_LABEL[k], required: k === 'name' || k === 'email', type: STANDARD_TYPE[k], options: [], placeholder: '' })),
    buttonText: 'Send enquiry', successMessage: 'Thank you. We have your details and will be in touch.', consentText: 'I agree to be contacted about my enquiry.',
  };
}

/** The one field schema for every enquiry form, whether it sits on a landing page or on the business's own website. */
export function sanitizeForm(raw: unknown): PageContent['form'] {
  const form = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>; const d = defaultForm();
  const seen = new Set<string>();
  const fields: FormField[] = [];
  for (const raw of Array.isArray(form.fields) ? form.fields.slice(0, MAX_FORM_FIELDS * 2) : []) {
    if (fields.length >= MAX_FORM_FIELDS) break;
    const f = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    if (typeof f.key !== 'string' || seen.has(f.key)) continue;
    const placeholder = cleanLine(f.placeholder, 80); const required = f.required === true;
    if ((FORM_FIELDS as readonly string[]).includes(f.key)) {
      const k = f.key as FormFieldKey; seen.add(k);
      fields.push({ key: k, label: cleanLine(f.label, 60) || FIELD_LABEL[k], required, type: STANDARD_TYPE[k], options: [], placeholder });
    } else if (isCustomKey(f.key)) {
      seen.add(f.key);
      let type: CustomType = (CUSTOM_TYPES as readonly string[]).includes(f.type as string) ? (f.type as CustomType) : 'text';
      const options = type === 'select' ? Array.from(new Set((Array.isArray(f.options) ? f.options : []).map((o) => cleanLine(o, 60)).filter(Boolean))).slice(0, MAX_OPTIONS) : [];
      if (type === 'select' && options.length < 2) type = 'text'; // a choice needs at least two answers to choose from
      fields.push({ key: f.key, label: cleanLine(f.label, 80) || 'Question', required, type, options, placeholder: type === 'text' || type === 'textarea' || type === 'number' ? placeholder : '' });
    }
  }
  // A form someone can submit needs a way to reply: at least one of email or phone is always collected, and required if it is the only one.
  const list = fields.length ? fields : d.fields;
  if (!list.some((f) => f.key === 'email' || f.key === 'phone')) list.push({ key: 'email', label: FIELD_LABEL.email, required: true, type: 'email', options: [], placeholder: '' });
  return { fields: list, buttonText: cleanLine(form.buttonText, 40) || d.buttonText, successMessage: cleanLine(form.successMessage, 200) || d.successMessage, consentText: cleanLine(form.consentText, 200) || d.consentText };
}

export function sanitizePageContent(raw: unknown): PageContent {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const o = (k: string) => (r[k] && typeof r[k] === 'object' ? r[k] : {}) as Record<string, unknown>;
  const arr = (v: unknown, n: number) => (Array.isArray(v) ? v.slice(0, n) : []);
  const hero = o('heroImage'); const heroUrl = cleanUrl(hero.url);
  const seo = o('seo');
  const contact = o('contact'); const service = o('service'); const show = o('show');
  const sh = (k: SectionKey, def: boolean) => (typeof show[k] === 'boolean' ? (show[k] as boolean) : def);
  return {
    business: cleanLine(r.business, 160), headline: cleanLine(r.headline, 120), subheadline: cleanLine(r.subheadline, 400), ctaText: cleanLine(r.ctaText, 40) || 'Get in touch',
    brandColor: cleanColor(r.brandColor), heroImage: heroUrl ? { url: heroUrl, alt: cleanLine(hero.alt, 160) } : null,
    service: { title: cleanLine(service.title, 120), text: cleanLine(service.text, 1200) },
    benefits: arr(r.benefits, 6).map((b) => (b && typeof b === 'object' ? b : {}) as Record<string, unknown>).map((b) => ({ title: cleanLine(b.title, 80), text: cleanLine(b.text, 240) })).filter((b) => b.title),
    testimonials: arr(r.testimonials, 4).map((t) => (t && typeof t === 'object' ? t : {}) as Record<string, unknown>).map((t) => ({ quote: cleanLine(t.quote, 400), author: cleanLine(t.author, 80) })).filter((t) => t.quote && t.author),
    form: sanitizeForm(r.form),
    contact: { phone: cleanPhone(contact.phone), whatsapp: cleanPhone(contact.whatsapp), email: cleanEmail(contact.email), address: cleanLine(contact.address, 240) },
    privacyNote: cleanLine(r.privacyNote, 400),
    logoUrl: cleanUrl(r.logoUrl),
    seo: {
      title: cleanLine(seo.title, 70), description: cleanLine(seo.description, 200), socialTitle: cleanLine(seo.socialTitle, 90), socialDescription: cleanLine(seo.socialDescription, 200),
      imageUrl: cleanUrl(seo.imageUrl), faviconUrl: cleanUrl(seo.faviconUrl), canonicalUrl: cleanUrl(seo.canonicalUrl),
      indexable: seo.indexable === true, // a page is kept out of search engines unless the business asks for it
    },
    show: { hero: true, service: sh('service', true), benefits: sh('benefits', true), trust: sh('trust', true), form: sh('form', true), contact: sh('contact', true) },
  };
}

/** Which sections will actually render: switched on AND having something to show. A section with nothing in it is omitted rather than padded. */
export function visibleSections(c: PageContent): Record<SectionKey, boolean> {
  const hasContact = !!(c.contact.phone || c.contact.whatsapp || c.contact.email || c.contact.address);
  return {
    hero: true, service: c.show.service && !!(c.service.title || c.service.text), benefits: c.show.benefits && c.benefits.length > 0,
    trust: c.show.trust && c.testimonials.length > 0, form: c.show.form, contact: c.show.contact && hasContact,
  };
}

/** The first draft of a page, built only from what the campaign already holds. No benefits, testimonials, prices or images are made up: those start empty. */
export function pageFromCampaign(brief: StudioBrief, strategy: StudioStrategy, ad: StudioAdContent): PageContent {
  const offer = brief.offer;
  const headline = ad.headlines[0] || (offer ? `${offer}${brief.location ? ` in ${brief.location}` : ''}` : strategy.name);
  return sanitizePageContent({
    business: brief.business, headline, subheadline: strategy.valueProposition || ad.primaryText[0] || '', ctaText: strategy.cta || ad.ctas[0] || 'Get in touch',
    service: { title: offer, text: brief.audience ? `For ${brief.audience}.` : '' }, benefits: [], testimonials: [], form: defaultForm(),
    privacyNote: `Your details are sent to ${brief.business || 'the business'} so they can reply to your enquiry.`,
  });
}

// ── slugs ──
export const RESERVED_SLUGS = new Set(['admin', 'api', 'new', 'preview', 'c', 'app', 'www', 'login', 'signin', 'dashboard', 'static', 'assets', 'null', 'undefined']);
export const slugify = (s: string): string => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 56).replace(/-+$/g, '');
export const validSlug = (s: unknown): s is string => typeof s === 'string' && /^[a-z0-9](?:[a-z0-9-]{1,62}[a-z0-9])$/.test(s) && !RESERVED_SLUGS.has(s) && !s.includes('--');
