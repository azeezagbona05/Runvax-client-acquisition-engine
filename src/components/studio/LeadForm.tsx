'use client';

import { useEffect, useRef, useState } from 'react';
import type { PageContent } from '@/lib/studio/page/content';
import { readAttribution, type Attr } from './attribution';

const newId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 14)}${Math.random().toString(36).slice(2, 8)}`);

/** The real enquiry form. Posts to this page's own endpoint. Works with scripts from trackers blocked: it needs nothing but this file. */
export default function LeadForm({ slug, c }: { slug: string; c: PageContent }) {
  const [state, setState] = useState<'idle' | 'sending' | 'done'>('idle');
  const [error, setError] = useState(''); const [bad, setBad] = useState<string[]>([]);
  const attr = useRef<Attr>({}); const sid = useRef(newId());
  useEffect(() => { attr.current = readAttribution(slug); }, [slug]);

  if (state === 'done') return <div className="cp-form" id="enquire" role="status"><p style={{ margin: 0, fontWeight: 700 }}>{c.form.successMessage}</p></div>;
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault(); if (state === 'sending') return;
    const f = new FormData(e.currentTarget); const body: Record<string, unknown> = { submissionId: sid.current, consent: f.get('consent') === 'on', website: String(f.get('website') ?? ''), attribution: attr.current };
    for (const field of c.form.fields) body[field.key] = String(f.get(field.key) ?? '');
    setState('sending'); setError(''); setBad([]);
    try {
      const r = await fetch(`/api/c/${slug}/lead`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string; fields?: string[] };
      if (r.ok && j.ok) { window.dispatchEvent(new CustomEvent('cp:lead', { detail: { submissionId: sid.current } })); setState('done'); return; }
      setBad(j.fields ?? []); setError(j.error ?? 'Something went wrong. Please try again.'); setState('idle');
    } catch { setError('We could not send that. Check your connection and try again, or contact us directly.'); setState('idle'); }
  };
  return (
    <form className="cp-form" id="enquire" onSubmit={submit} aria-label="Enquiry form" noValidate={false}>
      {c.form.fields.map((f) => (
        <label key={f.key} className="cp-field"><span>{f.label}{f.required ? ' *' : ''}</span>
          {f.key === 'message'
            ? <textarea name={f.key} rows={3} required={f.required} maxLength={1000} aria-invalid={bad.includes(f.key)} />
            : <input name={f.key} type={f.key === 'email' ? 'email' : f.key === 'phone' ? 'tel' : 'text'} required={f.required} maxLength={f.key === 'email' ? 190 : 200} autoComplete={f.key === 'name' ? 'name' : f.key} aria-invalid={bad.includes(f.key)} />}
        </label>
      ))}
      {/* Honeypot: invisible to people and screen readers, tempting to bots. */}
      <div aria-hidden="true" style={{ position: 'absolute', left: '-9999px', height: 0, overflow: 'hidden' }}><label>Leave this empty<input name="website" tabIndex={-1} autoComplete="off" /></label></div>
      <label className="cp-consent"><input type="checkbox" name="consent" required aria-invalid={bad.includes('consent')} /> <span>{c.form.consentText}</span></label>
      <button type="submit" className="cp-btn" disabled={state === 'sending'}>{state === 'sending' ? 'Sending…' : c.form.buttonText}</button>
      <p role="alert" className="cp-err" hidden={!error}>{error}</p>
      {c.privacyNote && <p className="cp-note">{c.privacyNote}</p>}
    </form>
  );
}
