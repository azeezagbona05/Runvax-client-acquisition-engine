'use client';

import { useState } from 'react';
import { Mark } from '@/components/auth/AuthShell';
import type { ScopeInfo } from '@/lib/mcp/scopes';

interface Group { key: string; name: string; orgs: { id: string; name: string; role: string }[] }
interface Props { params: Record<string, string | undefined>; app: { name: string; known: boolean; host: string }; email: string; groups: Group[]; scopes: ScopeInfo[] }

const box = 'rounded-xl border border-slate-200 p-4';
const row = 'flex items-start gap-3 py-1.5 text-sm text-slate-800 cursor-pointer';
const tick = 'mt-0.5 h-4 w-4 flex-none accent-purple-600';

/** What a person agrees to when an AI app asks to connect. Viewing is ticked; anything that changes records is left for them to tick. */
export default function ConsentForm({ params, app, email, groups, scopes }: Props) {
  const [group, setGroup] = useState(groups[0]?.key ?? '');
  const orgs = groups.find((g) => g.key === group)?.orgs ?? [];
  const [picked, setPicked] = useState<string[]>(orgs.length === 1 ? [orgs[0].id] : []);
  const [allowed, setAllowed] = useState<string[]>(scopes.filter((s) => s.level === 'read').map((s) => s.id));
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const flip = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const choose = (key: string) => { setGroup(key); const o = groups.find((g) => g.key === key)?.orgs ?? []; setPicked(o.length === 1 ? [o[0].id] : []); };

  async function decide(approve: boolean) {
    setBusy(true); setErr('');
    const r = await fetch('/api/oauth/authorize', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ params, approve, orgIds: picked, scopes: allowed }) }).catch(() => null);
    const j = await r?.json().catch(() => null);
    if (j?.redirect) { window.location.assign(j.redirect); return; }
    setBusy(false); setErr(j?.error ?? 'Something went wrong. Try again.');
  }
  const reads = scopes.filter((s) => s.level === 'read'), writes = scopes.filter((s) => s.level !== 'read');
  const permission = (s: ScopeInfo) => (
    <label key={s.id} className={row}><input type="checkbox" className={tick} checked={allowed.includes(s.id)} onChange={() => setAllowed((v) => flip(v, s.id))} /><span><span className="font-semibold">{s.label}</span><span className="block text-[13px] text-slate-500">{s.description}</span></span></label>
  );

  return (
    <main className="min-h-dvh bg-slate-50 flex items-center justify-center px-4 py-8">
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 text-slate-800 shadow-sm">
        <Mark size={36} />
        <h1 className="mt-4 text-xl font-bold text-slate-900">Connect {app.name} to RUNVAX?</h1>
        <p className="mt-1 text-sm text-slate-500">Signed in as {email}. You will be sent back to <strong className="text-slate-700">{app.host}</strong>.</p>
        {!app.known && <p role="note" className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-900">RUNVAX has not checked this app; “{app.name}” is the name it gave itself. Only continue if you started this yourself.</p>}

        <div className="mt-5 space-y-4">
          {groups.length > 1 && (
            <fieldset className={box}><legend className="px-1 text-[13px] font-semibold text-slate-600">Business Account</legend>
              {groups.map((g) => <label key={g.key} className={row}><input type="radio" name="account" className={tick} checked={group === g.key} onChange={() => choose(g.key)} />{g.name}</label>)}
            </fieldset>
          )}
          <fieldset className={box}><legend className="px-1 text-[13px] font-semibold text-slate-600">Organizations it can use</legend>
            {orgs.map((o) => <label key={o.id} className={row}><input type="checkbox" className={tick} checked={picked.includes(o.id)} onChange={() => setPicked((v) => flip(v, o.id))} /><span>{o.name} <span className="text-slate-500">(you are {o.role})</span></span></label>)}
          </fieldset>
          {!!reads.length && <fieldset className={box}><legend className="px-1 text-[13px] font-semibold text-slate-600">Look things up</legend>{reads.map(permission)}</fieldset>}
          {!!writes.length && <fieldset className={box}><legend className="px-1 text-[13px] font-semibold text-slate-600">Make changes (optional)</legend>{writes.map(permission)}</fieldset>}
        </div>

        <p className="mt-4 text-[13px] leading-relaxed text-slate-500">What {app.name} reads here, including customer details, goes to its provider and follows that provider’s privacy terms. It can never do more than your own role allows. You can disconnect at any time in Settings → MCP Connections.</p>
        {err && <p role="alert" className="mt-3 text-sm text-red-700">{err}</p>}
        <div className="mt-5 flex gap-3">
          <button type="button" disabled={busy} onClick={() => void decide(false)} className="h-11 flex-1 rounded-lg border border-slate-300 bg-white text-[15px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60">Cancel</button>
          <button type="button" disabled={busy || !picked.length || !allowed.length} onClick={() => void decide(true)} className="h-11 flex-1 rounded-lg bg-purple-600 text-[15px] font-semibold text-white hover:bg-purple-700 disabled:opacity-50">{busy ? 'Connecting…' : 'Allow'}</button>
        </div>
      </div>
    </main>
  );
}
