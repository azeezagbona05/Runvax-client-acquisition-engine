'use client';
import Link from 'next/link';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Skeleton } from '@/components/acq/ui';
import { SignIn } from '@/components/portal/parts';
import { useAsk } from '@/components/portal/client';

/** The businesses this person is a customer of. With only one, it opens straight away. */
export default function PortalHome() {
  const router = useRouter(), { data, error, status } = useAsk<{ accounts: { id: string; business: string; unread: number }[] }>('/api/portal/accounts'), one = data?.accounts.length === 1 ? data.accounts[0].id : null;
  useEffect(() => { if (one) router.replace(`/portal/${one}`); }, [one, router]);
  if (status === 401) return <SignIn next="/portal" />;
  return (
    <main className="portal-card-page"><section className="acq-card acq-card-pad">
      <h1 className="acq-title" style={{ marginBottom: 12 }}>Your accounts</h1>
      {error ? <p role="alert" className="crm-err">{error}</p> : !data || one ? <Skeleton h={80} /> : data.accounts.length === 0 ? <p className="acq-sub">You have no customer accounts yet. A business you buy from can invite you; the invitation comes by email.</p>
        : <ul className="crm-list">{data.accounts.map((a) => <li key={a.id} className="crm-row"><div className="grow"><b>{a.business}</b>{a.unread > 0 && <div className="acq-sub" style={{ fontSize: 13 }}>{a.unread} new {a.unread === 1 ? 'message' : 'messages'}</div>}</div><Link className="acq-btn acq-btn-sm" href={`/portal/${a.id}`}>Open</Link></li>)}</ul>}
    </section></main>
  );
}
