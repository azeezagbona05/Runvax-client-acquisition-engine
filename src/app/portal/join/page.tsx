'use client';
import Link from 'next/link';
import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { signIn, signOut, useSession } from 'next-auth/react';
import { Skeleton } from '@/components/acq/ui';
import { ask } from '@/components/portal/client';

interface Look { business: string; email: string; hasAccount: boolean }
/** Opened from the invitation email. Somebody with an account signs in; somebody without one chooses a password here. */
function Join() {
  const token = useSearchParams().get('token') ?? '', router = useRouter(), { data: session, status } = useSession();
  const [look, setLook] = useState<Look | null>(null), [err, setErr] = useState(''), [used, setUsed] = useState(false), [f, setF] = useState({ name: '', password: '', terms: false }), [busy, setBusy] = useState(false);
  useEffect(() => { void ask<Look>('/api/portal/invite', { method: 'POST', body: { action: 'look', token } }).then((r) => { if (r.ok) setLook(r.j); else { setErr(r.error); setUsed(r.code === 'used'); } }); }, [token]);
  const me = session?.user?.email?.toLowerCase(), back = `/auth/signin?next=${encodeURIComponent(`/portal/join?token=${token}`)}`;
  const accept = async () => { setBusy(true); setErr(''); const r = await ask<{ accessId: string }>('/api/portal/invite', { method: 'POST', body: { action: 'accept', token } }); if (r.ok) router.replace(`/portal/${r.j.accessId}`); else { setBusy(false); setErr(r.error); } };
  const create = async () => {
    setBusy(true); setErr(''); const r = await ask<{ email: string }>('/api/portal/invite', { method: 'POST', body: { action: 'create', token, ...f } });
    if (!r.ok) { setBusy(false); if (r.code === 'has_account' && look) setLook({ ...look, hasAccount: true }); return setErr(r.error); }
    const s = await signIn('credentials', { email: r.j.email, password: f.password, redirect: false });
    if (s?.ok) router.replace('/portal'); else router.replace('/auth/signin?next=/portal');
  };
  return (
    <main className="portal-card-page"><section className="acq-card acq-card-pad">
      <h1 className="acq-title" style={{ marginBottom: 8, overflowWrap: 'anywhere' }}>{look ? `${look.business} invited you` : 'Your invitation'}</h1>
      {err && <p role="alert" className="crm-err">{err}</p>}
      {!look ? err ? used ? <Link className="acq-btn acq-btn-primary" href="/portal">Open your account</Link> : null : <Skeleton h={120} /> : <>
        <p className="acq-sub" style={{ marginBottom: 16 }}>See what you bought, your invoices, receipts and documents in one private place. This invitation is for <b style={{ overflowWrap: 'anywhere' }}>{look.email}</b>.</p>
        {status === 'loading' ? <Skeleton h={44} /> : me === look.email ? <button type="button" className="acq-btn acq-btn-primary" disabled={busy} onClick={() => void accept()}>{busy ? 'Opening…' : 'Open my account'}</button>
          : me ? <><p style={{ marginBottom: 12 }}>You are signed in as <b style={{ overflowWrap: 'anywhere' }}>{me}</b>. Sign out first to use the invited address.</p><button type="button" className="acq-btn acq-btn-primary" onClick={() => void signOut({ redirect: false }).then(() => setErr(''))}>Sign out</button></>
          : look.hasAccount ? <Link className="acq-btn acq-btn-primary" href={back}>Sign in to continue</Link>
          : <form className="crm-form" onSubmit={(e) => { e.preventDefault(); void create(); }}>
            <label>Your name<input className="acq-input" required maxLength={120} autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
            <label>Choose a password<input className="acq-input" type="password" required minLength={8} maxLength={200} autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></label>
            <label><input type="checkbox" required checked={f.terms} onChange={(e) => setF({ ...f, terms: e.target.checked })} /> I accept the <Link href="/terms" target="_blank" style={{ textDecoration: 'underline' }}>Terms</Link> and <Link href="/privacy" target="_blank" style={{ textDecoration: 'underline' }}>Privacy Policy</Link></label>
            <div><button type="submit" className="acq-btn acq-btn-primary" disabled={busy || !f.terms}>{busy ? 'Opening…' : 'Open my account'}</button></div>
          </form>}</>}
      <p className="acq-faint" style={{ fontSize: 12.5, marginTop: 16 }}>If you do not know this business, you can close this page. Nothing happens.</p>
    </section></main>
  );
}
export default function Page() { return <Suspense><Join /></Suspense>; }
