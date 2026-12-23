'use client';

import { useRef, useState } from 'react';

const ACCEPT = 'image/jpeg,image/png,application/pdf,text/plain,.doc,.docx,.xls,.xlsx,.ppt,.pptx';
const MAX = 10 * 1024 * 1024;

/** Attach a JPEG/PNG image or a document to a WhatsApp reply. Only offered inside the 24-hour window; the server checks the file again. */
export default function WaMediaSender({ conversationId, onSent }: { conversationId: string; onSent: (text: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null); const [caption, setCaption] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const pick = (f: File | null) => { setErr(''); if (f && f.size > MAX) { setErr('That file is too large (the limit is 10 MB).'); setFile(null); return; } setFile(f); };
  const send = async () => {
    if (!file) return; setBusy(true); setErr('');
    const form = new FormData(); form.set('file', file); if (caption.trim()) form.set('caption', caption.trim());
    const r = await fetch(`/api/crm-core/conversations/${conversationId}/send-media`, { method: 'POST', body: form }); const j = await r.json().catch(() => ({})); setBusy(false);
    if (r.ok) { onSent(`File “${file.name}” sent on WhatsApp.`); setFile(null); setCaption(''); if (input.current) input.current.value = ''; } else setErr(String(j.error ?? 'Could not send the file.'));
  };
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <input ref={input} type="file" accept={ACCEPT} aria-label="Attach a file" onChange={(e) => pick(e.target.files?.[0] ?? null)} style={{ fontSize: 13 }} />
      {file && (<>
        <input className="acq-input" aria-label="File caption" placeholder="Add a caption (optional)" value={caption} maxLength={1000} onChange={(e) => setCaption(e.target.value)} />
        <div><button className="acq-btn acq-btn-primary" disabled={busy} onClick={() => void send()}>Send file</button></div>
      </>)}
      {err && <p role="alert" style={{ color: '#b91c1c', fontSize: 13, margin: 0 }}>{err}</p>}
    </div>
  );
}
