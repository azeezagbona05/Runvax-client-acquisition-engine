'use client';

import { useParams } from 'next/navigation';
import Link from 'next/link';
import { useState } from 'react';
import { api, useApi } from '@/components/crm/api';
import { Card, Skeleton } from '@/components/acq/ui';
import { FORM_FIELDS, type FormFieldKey, type PageContent } from '@/lib/studio/page/content';
import { SITE_URL } from '@/lib/seo';

interface F { id: string; name: string; publicKey: string; status: string; config: PageContent['form']; published: boolean; changed: boolean; destinationUrl: string | null; lastSeenHost: string | null; lastSeenAt: string | null }
const STATUS: Record<string, string> = { draft: 'Draft: not live', published: 'Live', disabled: 'Switched off' };
const snippet = (key: string) => `<div data-runvax-form="${key}"></div>\n<script async src="${SITE_URL}/embed/form.js"></script>`;
const frameCode = (key: string) => `<iframe src="${SITE_URL}/embed/frame/${key}" title="Enquiry form" style="border:0;width:100%;max-width:560px;height:480px"></iframe>`;
const tracking = `<script>\ndocument.addEventListener('runvax:lead', function (e) {\n  if (window.fbq) fbq('track', 'Lead', {}, { eventID: e.detail.eventId });\n  if (window.gtag) gtag('event', 'generate_lead');\n});\n</script>`;

export default function WebsiteForms() {
  const { id } = useParams<{ id: string }>();
  const { data, error, reload } = useApi<{ forms: F[] }>(`/api/studio/campaigns/${id}/forms`);
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState('');
  const back = <Link href={`/client-acquisition/campaign-studio/${id}`} className="acq-sub" style={{ fontSize: 13 }}>← Back to the campaign</Link>;
  if (error) return <div className="acq-stack">{back}<p role="alert" style={{ color: '#b91c1c' }}>{error}</p></div>;
  if (!data) return <Skeleton h={200} />;
  const create = async () => { setBusy(true); const r = await api(`/api/studio/campaigns/${id}/forms`, { method: 'POST', body: {} }); setBusy(false); if (r.ok) reload(); else setMsg(r.error); };
  return (
    <div className="acq-stack">
      <div style={{ paddingTop: 4 }}>{back}<h1 className="acq-page-title">Website form</h1>
        <p className="acq-sub">A form for your own website. Paste two lines where you want it. Enquiries go into your RUNVAX CRM as new leads from this campaign. You do not need a RUNVAX landing page.</p></div>
      {data.forms.length === 0 && <Card pad><p style={{ marginTop: 0 }}>You have no form yet.</p><button className="acq-btn acq-btn-primary" disabled={busy} onClick={() => void create()}>{busy ? 'Creating…' : 'Create a form'}</button></Card>}
      {msg && <p role="alert" style={{ color: '#b91c1c' }}>{msg}</p>}
      {data.forms.map((f) => <FormCard key={f.id} f={f} reload={reload} />)}
      {data.forms.length > 0 && <div><button className="acq-btn" disabled={busy} onClick={() => void create()}>Add another form</button></div>}
    </div>
  );
}

function FormCard({ f, reload }: { f: F; reload: () => void }) {
  const [name, setName] = useState(f.name); const [c, setC] = useState(f.config); const [dest, setDest] = useState(f.destinationUrl ?? '');
  const [dirty, setDirty] = useState(false); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState('');
  const up = (fn: (x: PageContent['form']) => PageContent['form']) => { setC(fn(c)); setDirty(true); };
  const text = (label: string, v: string, on: (s: string) => void, hint = '') => (
    <label style={{ display: 'block', marginBottom: 10 }}><span className="acq-sub" style={{ fontSize: 12 }}>{label}</span>
      <input className="acq-input" value={v} onChange={(e) => { on(e.target.value); setDirty(true); }} style={{ width: '100%' }} />{hint && <span className="acq-sub" style={{ fontSize: 11 }}>{hint}</span>}</label>
  );
  const save = async () => { setBusy(true); const r = await api(`/api/studio/forms/${f.id}`, { method: 'PATCH', body: { name, config: c, destinationUrl: dest } }); setBusy(false); setMsg(r.ok ? 'Saved.' : r.error); if (r.ok) { setDirty(false); reload(); } return r.ok; };
  const act = async (what: 'publish' | 'disable') => {
    if (dirty && !(await save())) return;
    setBusy(true); const r = await api(`/api/studio/forms/${f.id}/${what}`, { method: 'POST' }); setBusy(false);
    setMsg(r.ok ? (what === 'publish' ? 'Live. Forms already pasted on your website show these changes without any new code.' : 'Switched off. The form disappears from every website where it is pasted.') : r.error); if (r.ok) reload();
  };
  const copy = (t: string, what: string) => { void navigator.clipboard?.writeText(t); setMsg(`${what} copied.`); };
  return (
    <>
      <Card title={`${f.name} · ${STATUS[f.status] ?? f.status}${f.status === 'published' && f.changed ? ' · changes not live yet' : ''}`} pad>
        {text('Form name (only you see this)', name, setName)}
        {FORM_FIELDS.map((k: FormFieldKey) => { const fd = c.fields.find((x) => x.key === k); return (
          <div key={k} style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 6, fontSize: 14, flexWrap: 'wrap' }}>
            <label><input type="checkbox" checked={!!fd} onChange={(e) => up((x) => ({ ...x, fields: e.target.checked ? [...x.fields, { key: k, label: k === 'name' ? 'Your name' : k[0].toUpperCase() + k.slice(1), required: false }] : x.fields.filter((y) => y.key !== k) }))} /> {k}</label>
            {fd && <><label><input type="checkbox" checked={fd.required} onChange={(e) => up((x) => ({ ...x, fields: x.fields.map((y) => (y.key === k ? { ...y, required: e.target.checked } : y)) }))} /> required</label>
              <input className="acq-input" aria-label={`${k} label`} value={fd.label} onChange={(e) => up((x) => ({ ...x, fields: x.fields.map((y) => (y.key === k ? { ...y, label: e.target.value } : y)) }))} style={{ maxWidth: 220 }} /></>}
          </div>); })}
        {text('Button text', c.buttonText, (s) => up((x) => ({ ...x, buttonText: s })))}
        {text('Thank-you message', c.successMessage, (s) => up((x) => ({ ...x, successMessage: s })))}
        {text('Consent tick-box wording', c.consentText, (s) => up((x) => ({ ...x, consentText: s })))}
        {text('Where will you put it? (optional note for you)', dest, setDest, 'For example https://yoursite.com/contact. It does not restrict where the form works.')}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button className="acq-btn acq-btn-primary" disabled={busy || !dirty} onClick={() => void save()}>Save</button>
          {f.status !== 'published' || f.changed || dirty ? <button className="acq-btn" disabled={busy} onClick={() => void act('publish')}>{f.status === 'published' ? 'Publish changes' : 'Publish'}</button> : null}
          {f.status === 'published' && <button className="acq-btn" disabled={busy} onClick={() => void act('disable')}>Switch off</button>}
          {msg && <span role="status" style={{ fontSize: 13 }}>{msg}</span>}
        </div>
      </Card>
      <Card title="Put it on your website" pad>
        {f.status !== 'published' && <p role="note" className="acq-sub" style={{ marginTop: 0 }}>Publish the form first. Until then the code below shows nothing on your site.</p>}
        <pre style={{ background: '#faf5ff', border: '1px solid #e9d5ff', borderRadius: 8, padding: 10, overflow: 'auto', fontSize: 13 }}>{snippet(f.publicKey)}</pre>
        <button className="acq-btn" onClick={() => copy(snippet(f.publicKey), 'Code')}>Copy code</button>
        <ul className="acq-sub" style={{ fontSize: 13, lineHeight: 1.7 }}>
          <li>Paste it into the page where the form should appear. WordPress: a Custom HTML block (needs a plan or role that allows scripts). Shopify: a Custom Liquid block. Wix, Squarespace and Webflow: an embed or code block.</li>
          <li>If your site blocks scripts, allow <code>{SITE_URL.replace(/^https?:\/\//, '')}</code> in its content security policy.</li>
          <li>Anyone who copies this code can show your form on their page, so you can switch it off here at any time.</li>
          <li>{f.lastSeenHost ? <>Last seen on <strong>{f.lastSeenHost}</strong>.</> : 'Not seen on any website yet.'}</li>
        </ul>
      </Card>
      <Card title="If your website blocks scripts" pad>
        <p className="acq-sub" style={{ marginTop: 0, fontSize: 13 }}>Some website builders remove script code or block it for safety. Paste this instead. It shows the same form inside a frame. Edits and switching off work the same way.</p>
        <pre style={{ background: '#faf5ff', border: '1px solid #e9d5ff', borderRadius: 8, padding: 10, overflow: 'auto', fontSize: 13 }}>{frameCode(f.publicKey)}</pre>
        <button className="acq-btn" onClick={() => copy(frameCode(f.publicKey), 'Frame code')}>Copy frame code</button>
        <p className="acq-sub" style={{ fontSize: 12 }}>A plain frame does not resize itself or tell your ad tags about enquiries, so set a height that fits. If your site does allow the script, add <code>data-mode=&quot;iframe&quot;</code> to the <code>div</code> in the first code instead: the frame then resizes itself and ad-tag events work.</p>
      </Card>
      <Card title="Count it in your ad tools (optional)" pad>
        <p className="acq-sub" style={{ marginTop: 0, fontSize: 13 }}>RUNVAX never loads ad pixels on your website. If you use Meta or Google tags there, add this once so they count each enquiry. It carries no visitor details.</p>
        <pre style={{ background: '#faf5ff', border: '1px solid #e9d5ff', borderRadius: 8, padding: 10, overflow: 'auto', fontSize: 12 }}>{tracking}</pre>
        <button className="acq-btn" onClick={() => copy(tracking, 'Tracking code')}>Copy tracking code</button>
      </Card>
    </>
  );
}
