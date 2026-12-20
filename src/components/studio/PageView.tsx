import type { CSSProperties } from 'react';
import LeadForm from './LeadForm';
import { phoneHref, visibleSections, whatsappHref, type Layout, type PageContent } from '@/lib/studio/page/content';

/** Readable text colour on the brand colour (WCAG relative luminance). */
export function onColor(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? '#111827' : '#ffffff';
}

/** `form`: 'live' = real form (Phase 3), 'preview' = shown but not connected, 'off' = not shown. Pure markup, no scripts: safe to render on the server or in the editor. */
export default function PageView({ content: c, layout, form, slug = '' }: { content: PageContent; layout: Layout; form: 'live' | 'preview' | 'off'; slug?: string }) {
  const v = visibleSections(c);
  const showForm = v.form && form !== 'off';
  const style = { '--brand': c.brandColor, '--on-brand': onColor(c.brandColor) } as CSSProperties;
  const wa = c.contact.whatsapp ? whatsappHref(c.contact.whatsapp, c.headline ? `Hello, I am asking about: ${c.headline}` : '') : '';
  const previewForm = (
    <form className="cp-form" id="enquire" aria-label="Enquiry form">
      <p className="cp-ribbon" role="note">Preview: this form is not connected in previews, so nothing you type is sent.</p>
      {c.form.fields.map((f) => (
        <label key={f.key} className="cp-field"><span>{f.label}{f.required ? ' *' : ''}</span>
          {f.key === 'message' ? <textarea name={f.key} rows={3} disabled /> : <input name={f.key} type={f.key === 'email' ? 'email' : f.key === 'phone' ? 'tel' : 'text'} disabled />}
        </label>
      ))}
      <label className="cp-consent"><input type="checkbox" name="consent" disabled /> <span>{c.form.consentText}</span></label>
      <button type="submit" className="cp-btn" disabled>{c.form.buttonText}</button>
      {c.privacyNote && <p className="cp-note">{c.privacyNote}</p>}
    </form>
  );
  const formEl = showForm && (form === 'live' && slug ? <LeadForm slug={slug} c={c} /> : previewForm);
  const actions = (
    <div className="cp-actions">
      {showForm && <a className="cp-btn" href="#enquire" data-action="cta">{c.ctaText}</a>}
      {c.contact.phone && <a className={showForm ? 'cp-btn cp-ghost' : 'cp-btn'} href={phoneHref(c.contact.phone)} data-action="phone">Call {c.contact.phone}</a>}
      {wa && <a className="cp-btn cp-ghost" href={wa} target="_blank" rel="noopener noreferrer" data-action="whatsapp">WhatsApp us</a>}
      {c.contact.email && !showForm && <a className="cp-btn cp-ghost" href={`mailto:${c.contact.email}`} data-action="email">Email us</a>}
    </div>
  );
  return (
    <div className="cp" data-layout={layout} style={style}>
      <header className="cp-hero">
        <div className="cp-hero-text">
          {c.logoUrl && <img className="cp-logo" src={c.logoUrl} alt={c.business ? `${c.business} logo` : 'Logo'} referrerPolicy="no-referrer" />}
          {c.business && <p className="cp-biz">{c.business}</p>}
          <h1>{c.headline || 'Your headline'}</h1>
          {c.subheadline && <p className="cp-sub">{c.subheadline}</p>}
          {actions}
        </div>
        {c.heroImage && <img className="cp-hero-img" src={c.heroImage.url} alt={c.heroImage.alt} loading="eager" referrerPolicy="no-referrer" />}
        {layout === 'split' && formEl && <div className="cp-hero-form">{formEl}</div>}
      </header>
      <main className="cp-main">
        {v.service && <section className="cp-sec"><h2>{c.service.title || 'What we offer'}</h2>{c.service.text && <p>{c.service.text}</p>}</section>}
        {v.benefits && layout !== 'minimal' && <section className="cp-sec"><h2>Why choose this</h2><ul className="cp-grid">{c.benefits.map((b, i) => <li key={i}><strong>{b.title}</strong>{b.text && <p>{b.text}</p>}</li>)}</ul></section>}
        {v.benefits && layout === 'minimal' && <section className="cp-sec"><ul className="cp-list">{c.benefits.map((b, i) => <li key={i}><strong>{b.title}</strong>{b.text ? `: ${b.text}` : ''}</li>)}</ul></section>}
        {v.trust && <section className="cp-sec"><h2>What customers say</h2>{c.testimonials.map((t, i) => <blockquote key={i}><p>{t.quote}</p><footer>{t.author}</footer></blockquote>)}</section>}
        {layout !== 'split' && formEl && <section className="cp-sec cp-formsec"><h2>{c.ctaText}</h2>{formEl}</section>}
        {v.contact && <section className="cp-sec" id="contact"><h2>Contact</h2><ul className="cp-contact">
          {c.contact.phone && <li><a href={phoneHref(c.contact.phone)} data-action="phone">{c.contact.phone}</a></li>}
          {wa && <li><a href={wa} target="_blank" rel="noopener noreferrer" data-action="whatsapp">WhatsApp</a></li>}
          {c.contact.email && <li><a href={`mailto:${c.contact.email}`} data-action="email">{c.contact.email}</a></li>}
          {c.contact.address && <li>{c.contact.address}</li>}
        </ul></section>}
      </main>
      {c.business && <footer className="cp-foot">© {c.business}</footer>}
    </div>
  );
}
