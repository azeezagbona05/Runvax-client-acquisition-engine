'use client';

import { CUSTOM_TYPES, FORM_FIELDS, MAX_FORM_FIELDS, MAX_OPTIONS, STANDARD_TYPE, TYPE_LABEL, isCustomKey, newFieldKey, type CustomType, type FormField, type FormFieldKey, type PageContent } from '@/lib/studio/page/content';

type Form = PageContent['form'];
const STD_LABEL: Record<FormFieldKey, string> = { name: 'Your name', email: 'Email', phone: 'Phone', message: 'Message' };
const STD_NOTE: Record<FormFieldKey, string> = { name: 'Name', email: 'Email', phone: 'Phone', message: 'Message' };
const btn: React.CSSProperties = { padding: '2px 8px', minWidth: 32 };

/**
 * Builds the form: add, remove and reorder fields, choose each question's type, and edit the wording. Standard fields (name, email, phone, message) fill in the
 * CRM contact; questions you add are kept with the enquiry on the contact's timeline and in the owner's notification. Used for landing pages and website forms.
 */
export default function FormBuilder({ form, onChange }: { form: Form; onChange: (f: Form) => void }) {
  const set = (fields: FormField[]) => onChange({ ...form, fields });
  const patch = (key: string, p: Partial<FormField>) => set(form.fields.map((f) => (f.key === key ? { ...f, ...p } : f)));
  const move = (i: number, d: -1 | 1) => { const a = [...form.fields]; const j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; set(a); };
  const full = form.fields.length >= MAX_FORM_FIELDS;
  const missing = FORM_FIELDS.filter((k) => !form.fields.some((f) => f.key === k));
  const addStd = (k: FormFieldKey) => set([...form.fields, { key: k, label: STD_LABEL[k], required: false, type: STANDARD_TYPE[k], options: [], placeholder: '' }]);
  const addQ = (type: CustomType) => set([...form.fields, { key: newFieldKey(), label: type === 'checkbox' ? 'I would like to receive offers' : 'New question', required: false, type, options: type === 'select' ? ['Option 1', 'Option 2'] : [], placeholder: '' }]);
  const reachable = form.fields.some((f) => f.key === 'email' || f.key === 'phone');
  const text = (label: string, v: string, on: (s: string) => void) => (
    <label style={{ display: 'block', marginBottom: 10 }}><span className="acq-sub" style={{ fontSize: 12 }}>{label}</span><input className="acq-input" value={v} onChange={(e) => on(e.target.value)} style={{ width: '100%' }} /></label>
  );
  return (
    <div>
      <ul style={{ listStyle: 'none', margin: '0 0 10px', padding: 0, display: 'grid', gap: 8 }}>
        {form.fields.map((f, i) => (
          <li key={f.key} style={{ border: '1px solid #e9d5ff', borderRadius: 12, padding: 10, background: '#fff' }}>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
              <span className="acq-sub" style={{ fontSize: 11, minWidth: 92 }}>{isCustomKey(f.key) ? TYPE_LABEL[f.type as CustomType] ?? 'Question' : `${STD_NOTE[f.key as FormFieldKey]} (contact detail)`}</span>
              <input className="acq-input" aria-label={`Question ${i + 1} label`} value={f.label} maxLength={80} onChange={(e) => patch(f.key, { label: e.target.value })} style={{ flex: 1, minWidth: 140 }} />
              <label style={{ fontSize: 13, whiteSpace: 'nowrap' }}><input type="checkbox" checked={f.required} onChange={(e) => patch(f.key, { required: e.target.checked })} /> required</label>
              <button type="button" className="acq-btn" style={btn} onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move ${f.label} up`}>↑</button>
              <button type="button" className="acq-btn" style={btn} onClick={() => move(i, 1)} disabled={i === form.fields.length - 1} aria-label={`Move ${f.label} down`}>↓</button>
              <button type="button" className="acq-btn" style={btn} onClick={() => set(form.fields.filter((x) => x.key !== f.key))} aria-label={`Remove ${f.label}`}>✕</button>
            </div>
            {isCustomKey(f.key) && (
              <div style={{ display: 'grid', gap: 6, marginTop: 8 }}>
                <label style={{ fontSize: 12 }}><span className="acq-sub">Type </span>
                  <select className="acq-input" value={f.type} style={{ width: 'auto' }} onChange={(e) => { const t = e.target.value as CustomType; patch(f.key, { type: t, options: t === 'select' && f.options.length < 2 ? ['Option 1', 'Option 2'] : f.options }); }}>
                    {CUSTOM_TYPES.map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}</select></label>
                {f.type === 'select' && <label style={{ fontSize: 12 }}><span className="acq-sub">Choices, one per line (at least 2, up to {MAX_OPTIONS})</span>
                  <textarea className="acq-input" rows={4} value={f.options.join('\n')} onChange={(e) => patch(f.key, { options: e.target.value.split('\n').slice(0, MAX_OPTIONS) })} style={{ width: '100%' }} /></label>}
                {(f.type === 'text' || f.type === 'textarea' || f.type === 'number') && <label style={{ fontSize: 12 }}><span className="acq-sub">Hint shown inside the box (optional)</span>
                  <input className="acq-input" value={f.placeholder} maxLength={80} onChange={(e) => patch(f.key, { placeholder: e.target.value })} style={{ width: '100%' }} /></label>}
              </div>
            )}
          </li>
        ))}
      </ul>
      {!reachable && <p role="alert" style={{ color: '#b45309', fontSize: 13, margin: '0 0 8px' }}>This form has no email or phone field, so an email field will be added when you save. A form needs a way to reply.</p>}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
        {missing.map((k) => <button key={k} type="button" className="acq-btn" disabled={full} onClick={() => addStd(k)}>+ {STD_NOTE[k]}</button>)}
        <select className="acq-input" aria-label="Add a question" value="" disabled={full} style={{ width: 'auto' }} onChange={(e) => { if (e.target.value) addQ(e.target.value as CustomType); }}>
          <option value="">+ Add a question…</option>{CUSTOM_TYPES.map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}</select>
        <span className="acq-sub" style={{ fontSize: 12 }}>{form.fields.length} of {MAX_FORM_FIELDS} fields</span>
      </div>
      {text('Button text', form.buttonText, (s) => onChange({ ...form, buttonText: s }))}
      {text('Thank-you message', form.successMessage, (s) => onChange({ ...form, successMessage: s }))}
      {text('Consent tick-box wording', form.consentText, (s) => onChange({ ...form, consentText: s }))}
      <p className="acq-sub" style={{ fontSize: 12, margin: 0 }}>Answers to your own questions are saved with the enquiry on the person&apos;s CRM timeline and included in your new-enquiry email. They are not separate CRM fields.</p>
    </div>
  );
}
