'use client';

import { useState } from 'react';
import FormFields from './FormFields';
import type { PageContent } from '@/lib/studio/page/content';

const CSS = `.rvx-prev form{display:grid;gap:12px;font:16px/1.4 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#1f2937}.rvx-prev .cp-field{display:grid;gap:4px;font-size:14px;font-weight:600}.rvx-prev input,.rvx-prev textarea,.rvx-prev select{font:inherit;font-weight:400;padding:10px 12px;border:1px solid #cbd5e1;border-radius:8px;width:100%;background:#fff;color:#111827;box-sizing:border-box}.rvx-prev textarea{min-height:96px;resize:vertical}.rvx-prev .cp-consent{display:flex;gap:8px;align-items:flex-start;font-size:14px}.rvx-prev .cp-consent input{width:auto;margin-top:3px}.rvx-prev button[type=submit]{font:inherit;font-weight:600;padding:12px 18px;border:0;border-radius:8px;background:var(--c);color:#fff;cursor:pointer}.rvx-prev .ok{padding:16px;border-radius:8px;background:#ecfdf5;color:#065f46}`;

/** What the form will look like on a website, drawn from the draft as it is being edited. You can type in it; nothing is sent. Mirrors the embed script's styling. */
export default function FormPreview({ form, color = '#7c3aed' }: { form: PageContent['form']; color?: string }) {
  const [wide, setWide] = useState(false); const [sent, setSent] = useState(false);
  // Choices still being typed (blank lines) are left out; a dropdown with fewer than two choices is shown as it will be saved: a short answer.
  const fields = form.fields.map((f) => { const options = f.options.map((o) => o.trim()).filter(Boolean); return f.type === 'select' && options.length < 2 ? { ...f, type: 'text' as const, options: [] } : { ...f, options }; });
  return (
    <div>
      <div style={{ display: 'flex', gap: 6, marginBottom: 8, alignItems: 'center' }}>
        <span className="acq-sub" style={{ fontSize: 12, marginRight: 'auto' }}>Live preview. You can type in it, but nothing is sent.</span>
        <button type="button" className="acq-btn" aria-pressed={!wide} onClick={() => setWide(false)}>Phone</button>
        <button type="button" className="acq-btn" aria-pressed={wide} onClick={() => setWide(true)}>Wide</button>
      </div>
      <div className="rvx-prev" style={{ border: '1px dashed #ddd6fe', borderRadius: 12, padding: 14, background: '#fff', maxWidth: wide ? 560 : 340, '--c': color } as React.CSSProperties}>
        <style>{CSS}</style>
        {sent ? <div className="ok" role="status">{form.successMessage}<br /><button type="button" className="acq-btn" style={{ marginTop: 8 }} onClick={() => setSent(false)}>Show the form again</button></div> : (
          <form onSubmit={(e) => { e.preventDefault(); setSent(true); }} aria-label="Form preview">
            <FormFields fields={fields} />
            <label className="cp-consent"><input type="checkbox" /> <span>{form.consentText}</span></label>
            <button type="submit">{form.buttonText}</button>
          </form>
        )}
      </div>
    </div>
  );
}
