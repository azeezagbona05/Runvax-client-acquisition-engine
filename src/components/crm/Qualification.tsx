'use client';
import { words } from '@/components/crm/History';

export interface LeadFit { id: string; qualification: string; answers: { q: string; a: string }[]; fit: { value: string; reason: string } | null }
const LEVELS = ['unknown', 'cold', 'warm', 'hot'];
export const fitLabel = (v: string) => (v === 'unknown' ? 'Not judged yet' : words(v));

/** Hot, warm or cold is decided by a person. What the customer answered, and what the records suggest, are shown as the evidence. */
export default function Qualification({ lead, save }: { lead: LeadFit; save: (qualification: string) => void }) {
  return (
    <div style={{ marginTop: 6 }}>
      <label style={{ fontSize: 13, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>How promising is it?
        <select className="acq-input" value={lead.qualification} onChange={(e) => save(e.target.value)} style={{ width: 'auto', height: 36, padding: '0 10px' }}>{LEVELS.map((x) => <option key={x} value={x}>{fitLabel(x)}</option>)}</select></label>
      {lead.fit && <p style={{ fontSize: 13, marginTop: 6 }}>Looks <b>{lead.fit.value}</b>: {lead.fit.reason} <button type="button" className="acq-btn acq-btn-sm" onClick={() => save(lead.fit!.value)}>Mark as {lead.fit.value}</button></p>}
      {lead.answers.length > 0 && <dl style={{ margin: '6px 0 0', fontSize: 13 }}>{lead.answers.map((x) => <div key={x.q} style={{ marginBottom: 4 }}><dt className="acq-faint">{x.q}</dt><dd style={{ margin: 0 }}>{x.a}</dd></div>)}</dl>}
    </div>
  );
}
