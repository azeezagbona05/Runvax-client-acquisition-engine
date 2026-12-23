'use client';

import { useEffect, useState } from 'react';
import { alertBox, card, note } from './ui';

const api = '/api/account/notifications';

/** Your own email preference. One real switch today; everything else is described, not faked. */
export default function NotificationsPanel() {
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { fetch(api, { cache: 'no-store' }).then(async (r) => (r.ok ? setOn((await r.json()).tipsAndOffers) : setErr('Could not load your preference.'))).catch(() => setErr('Could not load your preference.')); }, []);
  async function change(next: boolean) {
    setBusy(true); setErr('');
    const r = await fetch(api, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tipsAndOffers: next }) }).catch(() => null);
    if (r?.ok) setOn(next); else setErr('Could not save. Try again.');
    setBusy(false);
  }
  return (
    <div>
      {err && <div style={alertBox('err')}>{err}</div>}
      <div style={card}>
        <strong>Tips and offers</strong>
        <p style={note}>Getting-started tips, reminders to come back, and RUNVAX announcements, sent to your account email. This is the same choice as the unsubscribe link in those emails.</p>
        <label style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 14, marginTop: 8 }}>
          <input type="checkbox" checked={on === true} disabled={on === null || busy} onChange={(e) => change(e.target.checked)} />
          Email me tips and offers
        </label>
      </div>
      <div style={card}>
        <strong>Emails you always get</strong>
        <p style={{ ...note, marginBottom: 0 }}>Account emails, such as verifying your address, are always sent. They are needed to keep your account working and safe.</p>
      </div>
      <div style={card}>
        <strong>What is not here yet</strong>
        <p style={{ ...note, marginBottom: 0 }}>Choosing alerts for replies, appointments, agent activity or billing is not available. Those are not controlled by a preference today, so we do not show switches for them. Emails sent to your own contacts are managed in each campaign.</p>
      </div>
    </div>
  );
}
