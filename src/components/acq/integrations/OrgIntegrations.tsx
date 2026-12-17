'use client';

import { useCallback, useEffect, useState } from 'react';
import { Card } from '@/components/acq/ui';
import { ORG_CHANGED_EVENT, useOrg } from '@/context/OrgContext';

interface Row { provider: 'mailbox' | 'wa' | 'webhooks' | 'gcal'; state: 'connected' | 'not_connected' | 'error'; summary: string; detail?: string; extra?: Record<string, string> }
const LABEL: Record<Row['provider'], string> = { mailbox: 'Shared mailbox', wa: 'WhatsApp Business', webhooks: 'CRM webhook', gcal: 'Calendar' };
const HELP: Record<Row['provider'], string> = {
  mailbox: 'One address the whole team can send campaigns from. Replies arrive here and are filed on the contact for everyone.',
  wa: 'The organization\'s WhatsApp Business number.',
  webhooks: 'Posts replies and interested leads to your CRM.',
  gcal: 'A shared calendar the team can book meetings on.',
};
const FIELDS: Record<Row['provider'], Array<[string, string, string]>> = {
  mailbox: [['email', 'Mailbox address', 'text'], ['password', 'Password or app password', 'password'], ['host', 'SMTP server (e.g. smtp.example.com)', 'text'], ['businessName', 'Business name (signs every email)', 'text']],
  wa: [['phoneNumberId', 'Phone number ID', 'text'], ['accessToken', 'Permanent access token', 'password'], ['wabaId', 'WhatsApp Business account ID (to check the template)', 'text'], ['templateName', 'Approved message template name', 'text'], ['appSecret', 'Meta app secret (to receive replies)', 'password']],
  webhooks: [['url', 'https:// endpoint', 'text']],
  gcal: [],
};

/**
 * Integrations owned by the ORGANIZATION. Everyone with access sees which are connected; only owners and admins can connect, test or disconnect.
 * Credentials are typed here, sent once, and never shown again: the server never returns them.
 */
export default function OrgIntegrations() {
  const { active } = useOrg();
  const [rows, setRows] = useState<Row[] | null>(null); const [canManage, setCanManage] = useState(false); const [denied, setDenied] = useState(false);
  const [open, setOpen] = useState<Row['provider'] | null>(null); const [form, setForm] = useState<Record<string, string>>({}); const [busy, setBusy] = useState(''); const [msg, setMsg] = useState(''); const [secret, setSecret] = useState('');
  const load = useCallback(async () => {
    const r = await fetch('/api/orgs/integrations', { cache: 'no-store' });
    if (!r.ok) { setDenied(true); return; }
    const j = await r.json() as { integrations: Row[]; canManage: boolean };
    setRows(j.integrations); setCanManage(j.canManage); setDenied(false);
  }, []);
  useEffect(() => { void load(); const on = () => { setOpen(null); void load(); }; window.addEventListener(ORG_CHANGED_EVENT, on); return () => window.removeEventListener(ORG_CHANGED_EVENT, on); }, [load]);
  const act = async (provider: Row['provider'], action: string, extra: Record<string, unknown> = {}) => {
    setBusy(`${provider}:${action}`); setMsg(''); setSecret('');
    try {
      const r = await fetch(`/api/orgs/integrations/${provider}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...extra }) });
      const j = await r.json() as { ok?: boolean; message?: string; redirect?: string; error?: string; data?: { secret?: string } };
      if (j.redirect) { window.location.href = j.redirect; return; }
      setMsg(j.message ?? j.error ?? (r.ok ? 'Done.' : 'That did not work.'));
      if (j.data?.secret) setSecret(j.data.secret);
      if (j.ok && action === 'connect') { setOpen(null); setForm({}); }
      await load();
    } catch { setMsg('Could not reach the server.'); } finally { setBusy(''); }
  };
  if (active?.kind !== 'business' || denied || !rows) return null; // a personal organization is just you: nothing is shared
  return (
    <section style={{ display: 'grid', gap: 12 }}>
      <h2 style={{ fontSize: 15, fontWeight: 800 }}><span className="acq-pill" style={{ background: '#e0f2fe', color: '#0369a1' }}>Organization integrations</span></h2>
      <Card title="Shared by everyone in this organization">
        <p className="acq-sub" style={{ marginBottom: 10 }}>{canManage ? 'You can connect, test and disconnect these. Your own personal integrations are below and stay private to you.' : 'An owner or admin manages these. You can use them when you create campaigns or book meetings.'}</p>
        {msg && <p role="status" className="acq-notice" style={{ marginBottom: 8 }}>{msg}</p>}
        {secret && <p className="acq-notice" style={{ marginBottom: 8 }}>Signing secret (copy it now, it is not shown again): <code>{secret}</code></p>}
        <div style={{ display: 'grid', gap: 8 }}>{rows.map((r) => (
          <div key={r.provider} style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: '10px 12px' }}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <b style={{ flex: 1, minWidth: 160 }}>{LABEL[r.provider]}</b>
              <span className="acq-faint" style={{ fontSize: 12.5 }}>{r.summary}</span>
              <span className={`acq-pill${r.state === 'connected' ? '' : r.state === 'error' ? ' acq-pill-red' : ''}`}>{r.state === 'connected' ? 'Connected' : r.state === 'error' ? 'Needs attention' : 'Not connected'}</span>
              {canManage && r.state !== 'not_connected' && <button className="acq-btn acq-btn-sm" disabled={!!busy} onClick={() => void act(r.provider, 'test')}>Test</button>}
              {canManage && r.state !== 'not_connected' && <button className="acq-btn acq-btn-sm" disabled={!!busy} onClick={() => { if (window.confirm(`Disconnect the ${LABEL[r.provider].toLowerCase()} for the whole organization?`)) void act(r.provider, 'disconnect'); }}>Disconnect</button>}
              {canManage && <button className="acq-btn acq-btn-sm acq-btn-primary" disabled={!!busy} onClick={() => (r.provider === 'gcal' ? void act('gcal', 'connect', { tz: Intl.DateTimeFormat().resolvedOptions().timeZone }) : (setOpen(open === r.provider ? null : r.provider), setForm({})))}>{r.state === 'not_connected' ? 'Connect' : 'Replace'}</button>}
            </div>
            <p className="acq-faint" style={{ fontSize: 12.5, marginTop: 4 }}>{HELP[r.provider]}{r.detail ? ` ${r.detail}` : ''}</p>
            {r.provider === 'wa' && r.extra?.webhookUrl && <p className="acq-faint" style={{ fontSize: 12, marginTop: 4, wordBreak: 'break-all' }}>To receive replies, register this callback in your Meta app: {r.extra.webhookUrl} with verify token {r.extra.verifyToken}.</p>}
            {canManage && open === r.provider && (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
                {FIELDS[r.provider].map(([k, label, type]) => <input key={k} className="acq-input" type={type} aria-label={label} placeholder={label} autoComplete="off" value={form[k] ?? ''} onChange={(e) => setForm({ ...form, [k]: e.target.value })} style={{ flex: 1, minWidth: 200, height: 36 }} />)}
                <button className="acq-btn acq-btn-primary acq-btn-sm" disabled={!!busy} onClick={() => void act(r.provider, 'connect', form)}>Save</button>
              </div>
            )}
          </div>))}
        </div>
      </Card>
    </section>
  );
}
