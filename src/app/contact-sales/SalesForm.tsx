'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';

const FIELDS = [
  { name: 'name', label: 'Full name', type: 'text', auto: 'name', required: true },
  { name: 'email', label: 'Business email', type: 'email', auto: 'email', required: true },
  { name: 'company', label: 'Company name', type: 'text', auto: 'organization', required: true },
  { name: 'phone', label: 'Phone number', type: 'tel', auto: 'tel', required: true },
  { name: 'organisations', label: 'Number of businesses', type: 'number', auto: 'off', required: true },
  { name: 'teamSize', label: 'Approximate team size', type: 'number', auto: 'off', required: true },
] as const;

export default function SalesForm() {
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState('');

  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (state !== 'idle') return;
    setState('sending'); setError('');
    try {
      const res = await fetch('/api/sales-enquiry', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.fromEntries(new FormData(e.currentTarget))) });
      if (res.ok) return setState('sent');
      setError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'Something went wrong.');
    } catch { setError('We could not reach the server.'); }
    setState('idle');
  }

  if (state === 'sent') return (
    <div role="status" className="rounded-2xl border border-gray-800 bg-gray-900 p-8 text-center">
      <h2 className="text-2xl font-bold mb-3">Enquiry received</h2>
      <p className="text-gray-400 mb-6">Thank you. Our team will reply to the email you gave.</p>
      <Link href="/" className="text-indigo-400 hover:underline">Back to the home page</Link>
    </div>
  );

  return (
    <form onSubmit={send} className="mk-form">
      {FIELDS.map((f) => (
        <label key={f.name}>{f.label}
          <input name={f.name} type={f.type} autoComplete={f.auto} required={f.required} maxLength={160} min={f.type === 'number' ? 1 : undefined} />
        </label>
      ))}
      <label className="mk-form-wide">What do you want to achieve with RUNVAX?<textarea name="goal" rows={4} required maxLength={2000} /></label>
      <label className="mk-form-wide">Additional requirements (optional)<textarea name="requirements" rows={3} maxLength={2000} /></label>
      <label className="mk-form-trap" aria-hidden>Website<input name="website" tabIndex={-1} autoComplete="off" /></label>
      {error && <p role="alert" className="mk-form-wide text-red-400">{error} You can also email <a href="mailto:info@runvax.com" className="underline">info@runvax.com</a>.</p>}
      <p className="mk-form-wide text-gray-500 text-sm">We use these details only to answer your enquiry. See our <Link href="/privacy" className="text-indigo-400 underline">privacy policy</Link>.</p>
      <button type="submit" disabled={state === 'sending'} className="mk-form-wide bg-indigo-600 text-white font-semibold rounded-xl px-8 py-4">{state === 'sending' ? 'Sending…' : 'Send enquiry'}</button>
    </form>
  );
}
