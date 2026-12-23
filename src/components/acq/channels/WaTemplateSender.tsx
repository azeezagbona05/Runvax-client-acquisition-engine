'use client';

import { useEffect, useState } from 'react';

interface Tpl { id: string; name: string; language: string; category: string | null; sendable: boolean; notSendableReason: string | null; body: string; variableCount: number }

/** Lets staff send one of the WhatsApp account's Meta-approved templates in a conversation. This is the only way to message a customer after the 24-hour window. */
export default function WaTemplateSender({ conversationId, windowOpen, onSent }: { conversationId: string; windowOpen: boolean; onSent: (text: string) => void }) {
  const [show, setShow] = useState(!windowOpen);
  const [tpls, setTpls] = useState<Tpl[] | null>(null);
  const [pick, setPick] = useState(''); const [vals, setVals] = useState<string[]>([]);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  useEffect(() => {
    if (!show || tpls !== null) return; let live = true;
    void fetch(`/api/crm-core/conversations/${conversationId}/templates`).then(async (r) => { const j = await r.json().catch(() => ({})); if (!live) return; setTpls(r.ok ? (j.templates ?? []) : []); if (!r.ok) setErr(String(j.error ?? 'Could not load the templates.')); });
    return () => { live = false; };
  }, [show, tpls, conversationId]);
  if (!show) return <button className="acq-btn" style={{ alignSelf: 'start' }} onClick={() => setShow(true)}>Send a template…</button>;
  const t = tpls?.find((x) => x.id === pick);
  const send = async () => {
    if (!t) return; setBusy(true); setErr('');
    const r = await fetch(`/api/crm-core/conversations/${conversationId}/send-template`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ templateId: t.id, params: vals.slice(0, t.variableCount) }) });
    const j = await r.json().catch(() => ({})); setBusy(false);
    if (r.ok) { setPick(''); setVals([]); onSent(`Template “${t.name}” sent on WhatsApp.`); } else setErr(String(j.error ?? 'Could not send the template.'));
  };
  return (
    <div style={{ border: '1px solid #e2e8f0', borderRadius: 10, padding: 12, display: 'grid', gap: 8 }}>
      <strong style={{ fontSize: 14 }}>Send an approved template</strong>
      {!windowOpen && <p className="acq-faint" style={{ fontSize: 12.5, margin: 0 }}>The 24-hour window has closed. WhatsApp only allows an approved template until the customer writes again. Meta may charge for template messages.</p>}
      {tpls && tpls.length === 0 && <p className="acq-faint" style={{ fontSize: 13, margin: 0 }}>No approved templates yet. Create them in Meta’s WhatsApp Manager, then press “Sync templates” on the WhatsApp page.</p>}
      {tpls && tpls.length > 0 && (<>
        <select className="acq-input" aria-label="Template" value={pick} onChange={(e) => { setPick(e.target.value); setVals([]); setErr(''); }}>
          <option value="">Choose a template…</option>
          {tpls.map((x) => <option key={x.id} value={x.id} disabled={!x.sendable}>{x.name} ({x.language}{x.category ? `, ${x.category.toLowerCase()}` : ''}){x.sendable ? '' : ' – not available here'}</option>)}
        </select>
        {t && <div style={{ background: '#f8fafc', borderRadius: 8, padding: 10, fontSize: 14, whiteSpace: 'pre-wrap' }}>{t.body}</div>}
        {t && Array.from({ length: t.variableCount }, (_, i) => (
          <input key={i} className="acq-input" aria-label={`Blank ${i + 1}`} placeholder={`Blank {{${i + 1}}}`} value={vals[i] ?? ''} maxLength={1000} onChange={(e) => { const n = [...vals]; n[i] = e.target.value; setVals(n); }} />
        ))}
        {t && !t.sendable && <p style={{ color: '#92400e', fontSize: 13, margin: 0 }}>{t.notSendableReason}</p>}
      </>)}
      {err && <p role="alert" style={{ color: '#b91c1c', fontSize: 13, margin: 0 }}>{err}</p>}
      <div style={{ display: 'flex', gap: 8 }}>
        <button className="acq-btn acq-btn-primary" disabled={busy || !t || !t.sendable || vals.filter((v) => v?.trim()).length < t.variableCount} onClick={() => void send()}>Send template</button>
        {windowOpen && <button className="acq-btn" onClick={() => setShow(false)}>Close</button>}
      </div>
    </div>
  );
}
