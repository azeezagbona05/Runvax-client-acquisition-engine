import type { FormField } from '@/lib/studio/page/content';

const AUTOCOMPLETE: Record<string, string> = { name: 'name', email: 'email', phone: 'tel' };

/** The fields of an enquiry form, drawn from the form's own settings: standard fields and the questions the business added. `disabled` is for previews. */
export default function FormFields({ fields, disabled = false, bad = [] }: { fields: FormField[]; disabled?: boolean; bad?: string[] }) {
  return (
    <>
      {fields.map((f) => {
        const invalid = bad.includes(f.key); const star = f.required ? ' *' : '';
        if (f.type === 'checkbox') return <label key={f.key} className="cp-consent"><input type="checkbox" name={f.key} required={f.required} disabled={disabled} aria-invalid={invalid} /> <span>{f.label}{star}</span></label>;
        return (
          <label key={f.key} className="cp-field"><span>{f.label}{star}</span>
            {f.type === 'textarea' ? <textarea name={f.key} rows={3} required={f.required} maxLength={1000} placeholder={f.placeholder || undefined} disabled={disabled} aria-invalid={invalid} />
              : f.type === 'select' ? <select name={f.key} required={f.required} disabled={disabled} aria-invalid={invalid} defaultValue=""><option value="">Choose…</option>{f.options.map((o) => <option key={o} value={o}>{o}</option>)}</select>
              : <input name={f.key} type={f.type === 'email' ? 'email' : f.type === 'phone' ? 'tel' : f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'} step={f.type === 'number' ? 'any' : undefined} required={f.required} maxLength={f.type === 'email' ? 190 : 200} placeholder={f.placeholder || undefined} autoComplete={AUTOCOMPLETE[f.key] ?? 'off'} disabled={disabled} aria-invalid={invalid} />}
          </label>
        );
      })}
    </>
  );
}
