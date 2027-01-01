'use client';
import Link from 'next/link';
import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { signOut, useSession } from 'next-auth/react';
import { Skeleton } from '@/components/acq/ui';
import { ask } from '@/components/portal/client';

/** Opened from a team invitation. Joining is a button, never something that happens by opening the link. */
function Join() {
  const token = useSearchParams().get('token') ?? '', { data: session, status } = useSession(), [err, setErr] = useState(''), [wrong, setWrong] = useState(false), [busy, setBusy] = useState(false);
  const next = encodeURIComponent(`/join?token=${token}`), signedIn = status === 'authenticated';
  // A full page load, so every screen starts again in the organization just joined.
  const join = async () => { setBusy(true); setErr(''); const r = await ask('/api/orgs/invitations/accept', { method: 'POST', body: { token } }); if (r.ok) { window.location.href = '/crm'; return; } setBusy(false); setErr(r.error); setWrong(r.code === 'EMAIL_MISMATCH'); };
  return (
    <main className="portal-card-page"><section className="acq-card acq-card-pad">
      <h1 className="acq-title" style={{ marginBottom: 8 }}>Join your team on RUNVAX</h1>
      {err && <p role="alert" className="crm-err">{err}</p>}
      {!token ? <p className="acq-sub">This link is not complete. Open it again from the invitation email.</p> : status === 'loading' ? <Skeleton h={60} /> : signedIn ? <>
        <p className="acq-sub" style={{ marginBottom: 16 }}>You are signed in as <b style={{ overflowWrap: 'anywhere' }}>{session?.user?.email}</b>.</p>
        <div className="crm-actions"><button type="button" className="acq-btn acq-btn-primary" disabled={busy} onClick={() => void join()}>{busy ? 'Joining…' : 'Join the team'}</button>{wrong && <button type="button" className="acq-btn" onClick={() => void signOut({ callbackUrl: `/auth/signin?next=${next}` })}>Use another account</button>}</div></> : <>
        <p className="acq-sub" style={{ marginBottom: 16 }}>Sign in with the email address that was invited. New to RUNVAX? Create an account with that address, confirm it from the email we send, then open this link again.</p>
        <div className="crm-actions"><Link className="acq-btn acq-btn-primary" href={`/auth/signin?next=${next}`}>Sign in</Link><Link className="acq-btn" href="/auth/signup">Create an account</Link></div></>}
    </section></main>
  );
}
export default function Page() { return <Suspense><Join /></Suspense>; }
