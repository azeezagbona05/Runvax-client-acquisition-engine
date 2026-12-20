'use client';

import '@/app/c/c.css';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, useApi } from '@/components/crm/api';
import { Card, Skeleton } from '@/components/acq/ui';
import PageView from '@/components/studio/PageView';
import SeoSettings from '@/components/studio/SeoSettings';
import { FORM_FIELDS, LAYOUTS, LAYOUT_LABEL, SECTIONS, sanitizePageContent, type FormFieldKey, type Layout, type PageContent, type SectionKey } from '@/lib/studio/page/content';

interface Page { id: string; slug: string; layout: Layout; status: string; content: PageContent; url: string; problems: string[]; hasUnpublishedChanges: boolean; publishedAt: string | null }
const SECTION_LABEL: Record<SectionKey, string> = { hero: 'Top banner', service: 'What you offer', benefits: 'Benefits', trust: 'Testimonials', form: 'Enquiry form', contact: 'Contact details' };
const STATUS: Record<string, string> = { draft: 'Draft: not public', published: 'Published', unpublished: 'Unpublished: not public' };

export default function Landing() {
  const { id } = useParams<{ id: string }>();
  const { data, error, reload } = useApi<{ page: Page | null }>(`/api/studio/campaigns/${id}/page`);
  const [c, setC] = useState<PageContent | null>(null); const [layout, setLayout] = useState<Layout>('classic'); const [slug, setSlug] = useState('');
  const [dirty, setDirty] = useState(false); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState(''); const [link, setLink] = useState('');
  useEffect(() => { if (data?.page) { setC(data.page.content); setLayout(data.page.layout); setSlug(data.page.slug); setDirty(false); } }, [data]);
  if (error) return <p role="alert" style={{ color: '#b91c1c' }}>{error}</p>;
  if (!data) return <Skeleton h={200} />;
  const page = data.page;
  const back = <Link href={`/client-acquisition/campaign-studio/${id}`} className="acq-sub" style={{ fontSize: 13 }}>← Back to the campaign</Link>;

  if (!page || !c) return (
    <div className="acq-stack">{back}<h1 className="acq-page-title">Landing page</h1>
      <Card pad><p>Create a simple page for this campaign. It starts from your campaign details only: no reviews, prices or claims are added for you.</p>
        <button className="acq-btn acq-btn-primary" disabled={busy} onClick={async () => { setBusy(true); const r = await api(`/api/studio/campaigns/${id}/page`, { method: 'POST' }); setBusy(false); if (r.ok) reload(); else setMsg(r.error); }}>{busy ? 'Creating…' : 'Create landing page'}</button>
        {msg && <p role="alert" style={{ color: '#b91c1c' }}>{msg}</p>}</Card></div>
  );

  const up = (f: (x: PageContent) => PageContent) => { setC(f(c)); setDirty(true); };
  const text = (label: string, v: string, on: (s: string) => void, rows = 0, hint = '') => (
    <label style={{ display: 'block', marginBottom: 10 }}><span className="acq-sub" style={{ fontSize: 12 }}>{label}</span>
      {rows ? <textarea className="acq-input" rows={rows} value={v} onChange={(e) => on(e.target.value)} style={{ width: '100%' }} /> : <input className="acq-input" value={v} onChange={(e) => on(e.target.value)} style={{ width: '100%' }} />}
      {hint && <span className="acq-sub" style={{ fontSize: 11 }}>{hint}</span>}</label>
  );
  const save = async (): Promise<boolean> => {
    setBusy(true); const r = await api(`/api/studio/campaigns/${id}/page`, { method: 'PATCH', body: { content: c, layout, slug } }); setBusy(false);
    setMsg(r.ok ? 'Saved.' : r.error); if (r.ok) { setDirty(false); reload(); } return r.ok;
  };
  const act = async (what: 'publish' | 'unpublish' | 'preview') => {
    if (dirty && !(await save())) return;
    setBusy(true); const r = await api<{ url?: string; error?: string }>(`/api/studio/campaigns/${id}/page/${what}`, { method: 'POST' }); setBusy(false);
    if (!r.ok) { setMsg(r.error); return; }
    if (what === 'preview') { setLink(r.j.url ?? ''); setMsg('Preview link made. It works for 24 hours and cannot be shown again.'); }
    else { setMsg(what === 'publish' ? 'Published.' : 'Unpublished. The address no longer shows the page.'); setLink(''); reload(); }
  };
  const live = page.status === 'published';
  const san = sanitizePageContent(c);

  return (
    <div className="acq-stack">
      <div style={{ paddingTop: 4 }}>{back}<h1 className="acq-page-title">Landing page</h1>
        <p className="acq-sub"><strong>{STATUS[page.status] ?? page.status}</strong>{live && page.hasUnpublishedChanges ? ' · you have changes that are not published yet' : ''}. Address: <code>{page.url}</code></p>
        <p className="acq-sub" style={{ fontSize: 12 }}>Enquiries from the form go straight into your CRM as new leads from this campaign. In a preview the form is shown but does not send.</p></div>
      <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit,minmax(320px,1fr))', alignItems: 'start' }}>
        <div className="acq-stack">
          <Card title="Look" pad>
            <fieldset style={{ border: 0, padding: 0, margin: '0 0 10px' }}><legend className="acq-sub" style={{ fontSize: 12 }}>Layout</legend>
              {LAYOUTS.map((l) => <label key={l} style={{ display: 'block', fontSize: 14 }}><input type="radio" name="layout" checked={layout === l} onChange={() => { setLayout(l); setDirty(true); }} /> {LAYOUT_LABEL[l]}</label>)}</fieldset>
            <label style={{ display: 'block', marginBottom: 10 }}><span className="acq-sub" style={{ fontSize: 12 }}>Brand colour</span><br /><input type="color" value={c.brandColor} onChange={(e) => up((x) => ({ ...x, brandColor: e.target.value }))} aria-label="Brand colour" /></label>
            {text('Web address ending', slug, (s) => { setSlug(s); setDirty(true); }, 0, live ? 'Unpublish the page before changing this.' : 'Letters, numbers and hyphens.')}
          </Card>
          <Card title="Words" pad>
            {text('Business name', c.business, (s) => up((x) => ({ ...x, business: s })))}
            {text('Headline', c.headline, (s) => up((x) => ({ ...x, headline: s })))}
            {text('Description', c.subheadline, (s) => up((x) => ({ ...x, subheadline: s })), 3)}
            {text('Button text', c.ctaText, (s) => up((x) => ({ ...x, ctaText: s })))}
            {text('Image web address (https)', c.heroImage?.url ?? '', (s) => up((x) => ({ ...x, heroImage: s ? { url: s, alt: x.heroImage?.alt ?? '' } : null })), 0, 'Use a picture you own or have permission to use.')}
            {c.heroImage && text('Image description (for screen readers)', c.heroImage.alt, (s) => up((x) => ({ ...x, heroImage: x.heroImage ? { ...x.heroImage, alt: s } : null })))}
            {text('What you offer: title', c.service.title, (s) => up((x) => ({ ...x, service: { ...x.service, title: s } })))}
            {text('What you offer: details', c.service.text, (s) => up((x) => ({ ...x, service: { ...x.service, text: s } })), 3)}
            {text('Benefits (one per line: "Title: detail")', c.benefits.map((b) => (b.text ? `${b.title}: ${b.text}` : b.title)).join('\n'), (s) => up((x) => ({ ...x, benefits: s.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const i = l.indexOf(':'); return i > 0 ? { title: l.slice(0, i).trim(), text: l.slice(i + 1).trim() } : { title: l, text: '' }; }) })), 4, 'Only write benefits that are true. Nothing is added for you.')}
            {text('Real customer testimonials (one per line: "Quote | Name")', c.testimonials.map((t) => `${t.quote} | ${t.author}`).join('\n'), (s) => up((x) => ({ ...x, testimonials: s.split('\n').map((l) => l.split('|')).filter((p) => p.length >= 2).map((p) => ({ quote: p[0].trim(), author: p.slice(1).join('|').trim() })) })), 3, 'Only add testimonials from real customers who agreed to be quoted.')}
          </Card>
          <Card title="Form and contact" pad>
            {FORM_FIELDS.map((k: FormFieldKey) => { const f = c.form.fields.find((x) => x.key === k); return (
              <div key={k} style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 6, fontSize: 14, flexWrap: 'wrap' }}>
                <label><input type="checkbox" checked={!!f} onChange={(e) => up((x) => ({ ...x, form: { ...x.form, fields: e.target.checked ? [...x.form.fields, { key: k, label: k === 'name' ? 'Your name' : k[0].toUpperCase() + k.slice(1), required: false }] : x.form.fields.filter((y) => y.key !== k) } }))} /> {k}</label>
                {f && <label><input type="checkbox" checked={f.required} onChange={(e) => up((x) => ({ ...x, form: { ...x.form, fields: x.form.fields.map((y) => (y.key === k ? { ...y, required: e.target.checked } : y)) } }))} /> required</label>}
              </div>); })}
            {text('Form button', c.form.buttonText, (s) => up((x) => ({ ...x, form: { ...x.form, buttonText: s } })))}
            {text('Thank-you message', c.form.successMessage, (s) => up((x) => ({ ...x, form: { ...x.form, successMessage: s } })))}
            {text('Consent tick-box wording', c.form.consentText, (s) => up((x) => ({ ...x, form: { ...x.form, consentText: s } })))}
            {text('Privacy note under the form', c.privacyNote, (s) => up((x) => ({ ...x, privacyNote: s })), 2)}
            {text('Phone', c.contact.phone, (s) => up((x) => ({ ...x, contact: { ...x.contact, phone: s } })))}
            {text('WhatsApp number (with country code)', c.contact.whatsapp, (s) => up((x) => ({ ...x, contact: { ...x.contact, whatsapp: s } })))}
            {text('Email', c.contact.email, (s) => up((x) => ({ ...x, contact: { ...x.contact, email: s } })))}
            {text('Address', c.contact.address, (s) => up((x) => ({ ...x, contact: { ...x.contact, address: s } })))}
          </Card>
          <SeoSettings content={san} url={page.url} live={live} onChange={(f) => up(f)} field={text} />
          <Card title="Sections" pad>
            {SECTIONS.filter((s) => s !== 'hero').map((s) => <label key={s} style={{ display: 'block', fontSize: 14 }}><input type="checkbox" checked={c.show[s]} onChange={(e) => up((x) => ({ ...x, show: { ...x.show, [s]: e.target.checked } }))} /> {SECTION_LABEL[s]}</label>)}
            <p className="acq-sub" style={{ fontSize: 12 }}>A section with nothing in it is left out automatically.</p>
          </Card>
        </div>
        <div style={{ position: 'sticky', top: 8 }}>
          <p className="acq-sub" style={{ fontSize: 12, margin: '0 0 6px' }}>Live preview (phone-sized)</p>
          <div style={{ border: '1px solid #ddd6fe', borderRadius: 16, overflow: 'auto', maxHeight: '78vh', maxWidth: 420, background: '#fff' }}><PageView content={san} layout={layout} form="preview" /></div>
        </div>
      </div>
      <div style={{ position: 'sticky', bottom: 0, background: '#fff', borderTop: '1px solid #ede9fe', padding: '10px 0', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <button className="acq-btn acq-btn-primary" disabled={busy || !dirty} onClick={() => void save()}>Save</button>
        <button className="acq-btn" disabled={busy} onClick={() => void act('preview')}>Make a preview link</button>
        {live ? <button className="acq-btn" disabled={busy} onClick={() => void act('unpublish')}>Unpublish</button> : <button className="acq-btn" disabled={busy} onClick={() => void act('publish')}>Publish</button>}
        {live && page.hasUnpublishedChanges && <button className="acq-btn" disabled={busy} onClick={() => void act('publish')}>Publish changes</button>}
        {msg && <span role="status" style={{ fontSize: 13 }}>{msg}</span>}
        {link && <span style={{ fontSize: 12, wordBreak: 'break-all' }}>Preview: <a href={link} target="_blank" rel="noopener noreferrer">{link}</a></span>}
      </div>
    </div>
  );
}
