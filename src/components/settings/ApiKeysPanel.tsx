'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useOrg } from '@/context/OrgContext';

interface Scope { id: string; label: string; description: string; available: boolean }
interface KeyRow { id: string; label: string; prefix: string; scopes: string[]; createdAt: string; expiresAt: string | null; expired: boolean; lastUsedAt: string | null; revokedAt: string | null; requests24h: number }
interface Activity { id: string; keyId: string; method: string; path: string; status: number; ms: number; at: string }
interface Data { scopes: Scope[]; baseUrl: string; keys: KeyRow[]; activity: Activity[] }

const card = { border: '1px solid #e5e7eb', borderRadius: 12, padding: 16, background: '#fff', marginBottom: 16 } as const;
const btn = { border: '1px solid #d1d5db', background: '#fff', borderRadius: 8, padding: '6px 12px', fontSize: 13, cursor: 'pointer' } as const;
const primary = { ...btn, background: '#7c3aed', borderColor: '#7c3aed', color: '#fff', fontWeight: 600 } as const;
const when = (s: string | null) => (s ? new Date(s).toLocaleString() : 'Never');

export default function ApiKeysPanel() {
  const { active, version } = useOrg();
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState('');
  const [label, setLabel] = useState('');
  const [picked, setPicked] = useState<string[]>(['content:read']);
  const [expires, setExpires] = useState('');
  const [busy, setBusy] = useState(false);
  // The full secret lives only in this state, only until the person dismisses it. It is never stored or logged.
  const [secret, setSecret] = useState<{ key: string; label: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    setErr('');
    const r = await fetch('/api/client-acquisition/content/keys', { cache: 'no-store' });
    if (r.status === 403) { setData(null); setErr('Only owners and admins can manage API keys for this organization.'); return; }
    if (!r.ok) { setErr('Could not load API keys.'); return; }
    setData(await r.json());
  }, []);
  // Reload when the selected organization changes, and drop any secret that belongs to the previous one.
  useEffect(() => { setSecret(null); setData(null); void load(); }, [load, version]);

  const create = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    const r = await fetch('/api/client-acquisition/content/keys', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ label, scopes: picked, expiresAt: expires ? new Date(expires + 'T23:59:59').toISOString() : undefined }) });
    const b = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) { setErr(b.error ?? 'Could not create the key.'); return; }
    setSecret({ key: b.key, label: label || 'Website' }); setCopied(false); setLabel(''); setExpires(''); void load();
  };
  const rotate = async (k: KeyRow) => {
    if (!window.confirm(`Rotate "${k.label}"? The current key stops working immediately and a new one is shown once.`)) return;
    const r = await fetch(`/api/client-acquisition/content/keys/${k.id}`, { method: 'POST' }); const b = await r.json().catch(() => ({}));
    if (!r.ok) { setErr(b.error ?? 'Could not rotate the key.'); return; }
    setSecret({ key: b.key, label: k.label }); setCopied(false); void load();
  };
  const revoke = async (k: KeyRow) => {
    if (!window.confirm(`Revoke "${k.label}"? Anything using it will stop working immediately. This cannot be undone.`)) return;
    const r = await fetch(`/api/client-acquisition/content/keys/${k.id}`, { method: 'DELETE' });
    if (!r.ok) setErr('Could not revoke the key.'); void load();
  };
  const copy = async () => { if (secret) { await navigator.clipboard.writeText(secret.key).catch(() => undefined); setCopied(true); } };
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  return (
    <div>
      {err && <div role="alert" style={{ ...card, borderColor: '#fecaca', background: '#fef2f2', color: '#991b1b', fontSize: 13 }}>{err}</div>}

      {secret && (
        <div style={{ ...card, borderColor: '#a78bfa', background: '#f5f3ff' }}>
          <strong style={{ fontSize: 14 }}>Copy your new key for “{secret.label}” now.</strong>
          <p style={{ fontSize: 13, margin: '4px 0 10px', color: '#4b5563' }}>For your security it cannot be shown again. If you lose it, rotate the key to get a new one.</p>
          <code style={{ display: 'block', padding: 10, background: '#fff', border: '1px solid #ddd6fe', borderRadius: 8, fontSize: 12, wordBreak: 'break-all' }}>{secret.key}</code>
          <div style={{ marginTop: 10, display: 'flex', gap: 8 }}>
            <button type="button" style={primary} onClick={copy}>{copied ? 'Copied' : 'Copy key'}</button>
            <button type="button" style={btn} onClick={() => setSecret(null)}>I have saved it</button>
          </div>
        </div>
      )}

      {data && (
        <>
          <form onSubmit={create} style={card}>
            <strong style={{ fontSize: 14 }}>Create an API key</strong>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', margin: '12px 0' }}>
              <label style={{ fontSize: 13, flex: '1 1 220px' }}>Name
                <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} placeholder="e.g. Company website" style={{ display: 'block', width: '100%', marginTop: 4, padding: '7px 10px', border: '1px solid #d1d5db', borderRadius: 8 }} />
              </label>
              <label style={{ fontSize: 13 }}>Expires (optional)
                <input type="date" value={expires} onChange={(e) => setExpires(e.target.value)} min={new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)} style={{ display: 'block', marginTop: 4, padding: '6px 10px', border: '1px solid #d1d5db', borderRadius: 8 }} />
              </label>
            </div>
            <fieldset style={{ border: 0, padding: 0, margin: '0 0 12px' }}>
              <legend style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Permissions</legend>
              {data.scopes.map((s) => (
                <label key={s.id} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13, padding: '3px 0', opacity: s.available ? 1 : 0.5 }}>
                  <input type="checkbox" disabled={!s.available} checked={picked.includes(s.id)} onChange={() => toggle(s.id)} style={{ marginTop: 3 }} />
                  <span><code>{s.id}</code> · {s.label}{!s.available && <em style={{ color: '#9ca3af' }}> (not available yet)</em>}{s.available && <span style={{ color: '#6b7280' }}> — {s.description}</span>}</span>
                </label>
              ))}
            </fieldset>
            <button type="submit" style={primary} disabled={busy || !picked.length}>{busy ? 'Creating…' : 'Create key'}</button>
            <span style={{ fontSize: 12, color: '#6b7280', marginLeft: 12 }}>Keys belong to {active?.name ?? 'this organization'} only.</span>
          </form>

          <div style={card}>
            <strong style={{ fontSize: 14 }}>Your keys</strong>
            {!data.keys.length && <p style={{ fontSize: 13, color: '#6b7280' }}>No keys yet.</p>}
            {data.keys.map((k) => {
              const dead = !!k.revokedAt || k.expired;
              return (
                <div key={k.id} style={{ borderTop: '1px solid #f3f4f6', padding: '10px 0', opacity: dead ? 0.6 : 1 }}>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: 14 }}>{k.label}</strong>
                    <code style={{ fontSize: 12, color: '#6b7280' }}>{k.prefix}…</code>
                    <span style={{ fontSize: 11, border: '1px solid #e5e7eb', borderRadius: 999, padding: '0 8px' }}>{k.revokedAt ? 'Revoked' : k.expired ? 'Expired' : 'Active'}</span>
                    <span style={{ flex: 1 }} />
                    {!dead && <><button type="button" style={btn} onClick={() => rotate(k)}>Rotate</button><button type="button" style={{ ...btn, color: '#b91c1c' }} onClick={() => revoke(k)}>Revoke</button></>}
                  </div>
                  <div style={{ fontSize: 12, color: '#6b7280', marginTop: 4 }}>
                    {k.scopes.join(', ') || 'No permissions'} · Created {when(k.createdAt)} · Expires {k.expiresAt ? when(k.expiresAt) : 'never'} · Last used {when(k.lastUsedAt)} · {k.requests24h} requests in 24h
                  </div>
                </div>
              );
            })}
          </div>

          <div style={card}>
            <strong style={{ fontSize: 14 }}>Recent requests</strong>
            {!data.activity.length && <p style={{ fontSize: 13, color: '#6b7280' }}>Nothing yet.</p>}
            <div style={{ fontSize: 12, fontFamily: 'ui-monospace, monospace', marginTop: 8 }}>
              {data.activity.slice(0, 20).map((a) => <div key={a.id} style={{ padding: '2px 0', color: a.status >= 400 ? '#b91c1c' : '#374151' }}>{new Date(a.at).toLocaleTimeString()} {a.method} {a.path} → {a.status} ({a.ms} ms)</div>)}
            </div>
          </div>
          <p style={{ fontSize: 13 }}>Base URL: <code>{data.baseUrl}</code> · <Link href="/developers/api" style={{ color: '#6d28d9' }}>Read the API documentation</Link></p>
        </>
      )}
    </div>
  );
}
