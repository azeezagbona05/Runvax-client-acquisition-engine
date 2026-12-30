'use client';
import { useEffect, useRef, useState } from 'react';

const REASONS = ['Price too high', 'Chose someone else', 'No reply', 'Not the right time', 'Not a good fit'];

/** Asked whenever an opportunity is lost, so the reports can say why sales are lost. */
export default function LostReason({ title, onSave, onCancel }: { title: string; onSave: (reason: string) => void; onCancel: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  const [pick, setPick] = useState(''), [other, setOther] = useState('');
  useEffect(() => { box.current?.showModal(); }, []);
  const reason = pick === 'other' ? other.trim() : pick;
  return (
    <dialog ref={box} className="acq-card acq-card-pad" aria-labelledby="lost-title" onCancel={onCancel} style={{ margin: 'auto', width: 'min(420px, calc(100vw - 32px))', color: 'inherit' }}>
      <form onSubmit={(e) => { e.preventDefault(); if (reason) onSave(reason); }}>
        <h2 id="lost-title" style={{ fontSize: 17, fontWeight: 700, margin: '0 0 10px' }}>Why was “{title}” lost?</h2>
        {[...REASONS, 'other'].map((r) => <label key={r} style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 40, fontSize: 14 }}><input type="radio" name="lost" value={r} checked={pick === r} onChange={() => setPick(r)} />{r === 'other' ? 'Something else' : r}</label>)}
        {pick === 'other' && <input className="acq-input" autoFocus aria-label="Reason" placeholder="In a few words" maxLength={300} value={other} onChange={(e) => setOther(e.target.value)} style={{ width: '100%' }} />}
        <div style={{ display: 'flex', gap: 8, marginTop: 14 }}><button type="submit" className="acq-btn acq-btn-primary" disabled={!reason}>Mark as lost</button><button type="button" className="acq-btn" onClick={onCancel}>Cancel</button></div>
      </form>
    </dialog>
  );
}
