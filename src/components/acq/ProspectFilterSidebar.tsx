'use client';

import { useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { NO_AUTOFILL } from '@/lib/noAutofill';
import { EMPTY_GROUP, activeRuleCount, presetOn, togglePreset, type FilterGroup } from '@/lib/prospectQuery';
import { NUMBER_CONTROLS, TEXT_CONTROLS, TOGGLE_CONTROLS, getNumber, getText, groupCounts, setNumber, setText, type SidebarGroupId } from '@/lib/prospecting/sidebar';

const GROUPS: Array<{ id: SidebarGroupId; title: string }> = [
  { id: 'company', title: 'Company' }, { id: 'location', title: 'Location' }, { id: 'contact', title: 'Contact information' }, { id: 'quality', title: 'Data quality' },
];
const lab = { fontSize: 12, fontWeight: 600, color: '#64748b', display: 'block', marginBottom: 4 } as const;

/** Collapsible filter groups for the results. They edit the same rules as the advanced filter, so both always agree. */
export default function ProspectFilterSidebar({ group, onGroup }: { group: FilterGroup; onGroup: (g: FilterGroup) => void }) {
  const [open, setOpen] = useState<Record<SidebarGroupId, boolean>>({ company: true, location: false, contact: true, quality: false });
  const counts = groupCounts(group, (id) => presetOn(group, id));
  const total = activeRuleCount(group);

  const section = (id: SidebarGroupId, title: string, body: ReactNode) => (
    <section key={id} style={{ borderTop: '1px solid #f1f5f9', paddingTop: 8 }}>
      <button type="button" aria-expanded={open[id]} onClick={() => setOpen((o) => ({ ...o, [id]: !o[id] }))}
        style={{ display: 'flex', width: '100%', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 700, color: '#0f172a', padding: '4px 0' }}>
        {open[id] ? <ChevronDown size={15} /> : <ChevronRight size={15} />} {title}
        {counts[id] > 0 && <span className="acq-pill acq-pill-gray" style={{ marginLeft: 'auto' }}>{counts[id]}</span>}
      </button>
      {open[id] && <div style={{ display: 'grid', gap: 10, padding: '6px 0 8px' }}>{body}</div>}
    </section>
  );

  return (
    <aside aria-label="Filters" style={{ width: 240, flex: '0 0 240px', display: 'grid', gap: 8, alignSelf: 'flex-start', padding: 12, border: '1px solid #ede9fe', borderRadius: 12, background: '#fff' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <b style={{ fontSize: 14 }}>Filters{total > 0 ? ` (${total})` : ''}</b>
        <button type="button" className="acq-btn acq-btn-sm" disabled={!group.rules.length} onClick={() => onGroup(EMPTY_GROUP)}>Clear all</button>
      </div>
      {GROUPS.map((g) => section(g.id, g.title, <>
        {TEXT_CONTROLS.filter((c) => c.group === g.id).map((c) => (
          <div key={c.field}>
            <label style={lab} htmlFor={`pfs-${c.field}`}>{c.label}</label>
            <div style={{ display: 'flex', gap: 4 }}>
              <input id={`pfs-${c.field}`} {...NO_AUTOFILL} name={`pfs-${c.field}`} className="acq-input" style={{ height: 34 }} placeholder={c.placeholder} value={getText(group, c.field)} onChange={(e) => onGroup(setText(group, c.field, e.target.value))} />
              {getText(group, c.field) && <button type="button" className="acq-icon-btn" aria-label={`Clear ${c.label}`} onClick={() => onGroup(setText(group, c.field, ''))}>×</button>}
            </div>
          </div>
        ))}
        {TOGGLE_CONTROLS.filter((c) => c.group === g.id).map((c) => (
          <label key={c.preset} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
            <input type="checkbox" checked={presetOn(group, c.preset)} onChange={() => onGroup(togglePreset(group, c.preset))} style={{ accentColor: '#9333ea' }} /> {c.label}
          </label>
        ))}
        {NUMBER_CONTROLS.filter((c) => c.group === g.id).map((c) => (
          <div key={c.field}>
            <label style={lab} htmlFor={`pfs-${c.field}`}>{c.label}</label>
            <input id={`pfs-${c.field}`} {...NO_AUTOFILL} name={`pfs-${c.field}`} className="acq-input" style={{ height: 34, width: 90 }} inputMode="decimal" placeholder="Any" value={getNumber(group, c.field)} onChange={(e) => onGroup(setNumber(group, c.field, e.target.value))} />
          </div>
        ))}
        {g.id === 'contact' && <p className="acq-faint" style={{ fontSize: 11.5, margin: 0 }}>LinkedIn filters need a people-data provider, which is not connected yet.</p>}
        {g.id === 'quality' && <p className="acq-faint" style={{ fontSize: 11.5, margin: 0 }}>&ldquo;Net new&rdquo;, &ldquo;already saved&rdquo; and &ldquo;previously contacted&rdquo; need saved prospect lists, which are not built yet.</p>}
      </>))}
    </aside>
  );
}
