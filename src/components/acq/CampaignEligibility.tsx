'use client';

import type { Eligibility } from '@/lib/prospecting/eligibility';

/** The result of the pre-launch check: who can be added, who is left out and why, and which mailbox the campaign sends from. */
export default function CampaignEligibility({ result, onClose }: { result: Eligibility; onClose: () => void }) {
  return (
    <div role="status" style={{ border: '1px solid #ede9fe', background: '#faf5ff', borderRadius: 12, padding: 12, margin: '0 0 10px', display: 'grid', gap: 6, fontSize: 13 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <b style={{ fontSize: 14 }}>{result.eligible} of {result.selected} selected can be added</b>
        <button type="button" className="acq-btn acq-btn-sm" style={{ marginLeft: 'auto' }} onClick={onClose}>Close</button>
      </div>
      {result.excluded.length > 0 && <ul style={{ margin: 0, paddingLeft: 18 }}>{result.excluded.map((x) => <li key={x.key}>{x.count} · {x.label}</li>)}</ul>}
      <div>Sends from: <b>{result.sender.address ?? 'no mailbox connected'}</b> ({result.sender.kind === 'org' ? 'organization mailbox' : 'your own mailbox'})</div>
      {result.blockers.map((b) => <div key={b} className="acq-warn">{b}</div>)}
      <div className="acq-faint" style={{ fontSize: 12 }}>Adding people does not send anything. The campaign only sends when you start it.</div>
    </div>
  );
}
