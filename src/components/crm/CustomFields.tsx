'use client';
import { useApi } from '@/components/crm/api';

interface Field { id: string; entity: string; key: string; label: string; type: string; options: string[] | null }

/** The organization's own fields for one kind of record. Emptying one clears it. */
export default function CustomFields({ entity, values, save }: { entity: 'contact' | 'company'; values: Record<string, string | number | boolean> | null; save: (custom: Record<string, unknown>) => void }) {
  const { data } = useApi<{ fields: Field[] }>('/api/crm-core/fields');
  return (
    <>{(data?.fields ?? []).filter((f) => f.entity === entity).map((f) => {
      const v = String(values?.[f.key] ?? '');
      const set = (value: unknown) => save({ [f.key]: value });
      return (
        <label key={f.id}>{f.label}
          {f.type === 'select' ? <select className="acq-input" value={v} onChange={(e) => set(e.target.value)}><option value="">Not set</option>{(f.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}</select>
            : f.type === 'boolean' ? <select className="acq-input" value={v} onChange={(e) => set(e.target.value === '' ? '' : e.target.value === 'true')}><option value="">Not set</option><option value="true">Yes</option><option value="false">No</option></select>
            : <input key={v} className="acq-input" type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'} defaultValue={v} onBlur={(e) => { if (e.target.value !== v) set(e.target.value); }} />}
        </label>);
    })}</>
  );
}
