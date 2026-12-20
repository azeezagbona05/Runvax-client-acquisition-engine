'use client';

import { useCallback, useEffect, useState } from 'react';

interface Connection { id: string; name: string; state: 'connected' | 'configured' | 'not_configured' | 'error'; detail: string; missing: string[] }
interface Status { connections: Connection[]; serviceAccountEmail: string | null; gaTagActive: boolean }

const STATE = { connected: ['Working', '#047857'], configured: ['Set, not tested', '#6d28d9'], not_configured: ['Not connected', '#92400e'], error: ['Failing', '#b91c1c'] } as const;

export default function GrowthSettingsPage() {
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (test: boolean) => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/growth/connections${test ? '?test=1' : ''}`, { cache: 'no-store' });
      const body = await res.json() as Status & { error?: string };
      if (!res.ok) throw new Error(body.error ?? `The server answered ${res.status}.`);
      setStatus(body);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load.');
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => { void load(false); }, [load]);

  return (
    <div className="gc-page">
      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, alignItems: 'end' }}>
        <div>
          <h1 className="gc-h1">AI Growth Settings</h1>
          <p className="gc-muted">Data connections. Agent, budget and publishing controls arrive with the agents in Phases 3 and 4.</p>
        </div>
        <button type="button" className="gc-btn" disabled={busy} onClick={() => void load(true)}>{busy ? 'Checking…' : 'Test connections'}</button>
      </div>
      {error && <div className="gc-notice" style={{ marginTop: 16 }}>{error}</div>}

      <div style={{ display: 'grid', gap: 12, marginTop: 20 }}>
        {status?.connections.map((c) => (
          <div key={c.id} className="gc-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
              <b>{c.name}</b>
              <span style={{ color: STATE[c.state][1], fontWeight: 800, fontSize: 13 }}>{STATE[c.state][0]}</span>
            </div>
            <p className="gc-muted" style={{ marginTop: 4 }}>{c.detail}{c.missing.length > 0 && <> Missing: {c.missing.map((m) => <code key={m} style={{ marginRight: 4 }}>{m}</code>)}</>}</p>
          </div>
        ))}
      </div>

      <h2 className="gc-h2">Connect Google Search Console and Analytics</h2>
      <div className="gc-card">
        <ol className="gc-muted" style={{ listStyle: 'decimal', paddingLeft: 18, display: 'grid', gap: 8 }}>
          <li>In Google Cloud Console, pick the project used for RUNVAX and enable <b>Google Search Console API</b> and <b>Google Analytics Data API</b>.</li>
          <li>Create a <b>service account</b> (no roles needed) and download a JSON key for it.</li>
          <li>In Search Console → Settings → Users and permissions, add the service account&rsquo;s email as a <b>Restricted</b> user.</li>
          <li>In Analytics → Admin → Property access management, add the same email as a <b>Viewer</b>.</li>
          <li>In Vercel, set <code>GOOGLE_SERVICE_ACCOUNT_JSON</code> (the key file&rsquo;s contents, or that base64-encoded), <code>GSC_SITE_URL</code> (for a domain property, <code>sc-domain:runvax.com</code>) and <code>GA4_PROPERTY_ID</code> (the number, not the G- code). Redeploy.</li>
          <li>To send data to GA4 at all, also set <code>NEXT_PUBLIC_GA_MEASUREMENT_ID</code> (the G- code). {status && (status.gaTagActive ? 'It is set here.' : 'It is not set here.')} The Google tag sets cookies, so update the privacy page and add consent before turning it on for visitors in the EU or UK.</li>
        </ol>
        {status?.serviceAccountEmail && <p className="gc-muted" style={{ marginTop: 10 }}>Service account: <code>{status.serviceAccountEmail}</code></p>}
      </div>
    </div>
  );
}
