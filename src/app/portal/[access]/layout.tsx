'use client';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { useParams, usePathname } from 'next/navigation';
import { signOut } from 'next-auth/react';
import { useShowCurrent } from '@/lib/useShowCurrent';
import { Skeleton } from '@/components/acq/ui';
import { useAsk } from '@/components/portal/client';
import { Portal, SignIn, type Home } from '@/components/portal/parts';

const TABS: [string, string][] = [['', 'Home'], ['products', 'Products'], ['sales', 'Purchases'], ['invoices', 'Invoices'], ['payments', 'Payments'], ['receipts', 'Receipts'], ['documents', 'Documents'], ['appointments', 'Appointments'], ['messages', 'Messages']];
export default function AccountLayout({ children }: { children: ReactNode }) {
  const { access } = useParams<{ access: string }>(), path = usePathname() ?? '', base = `/portal/${access}`, here = path.slice(base.length + 1).split('/')[0], row = useShowCurrent<HTMLElement>(here);
  const { data: home, error, status, reload } = useAsk<Home>(`/api/portal/${encodeURIComponent(access)}`), accounts = useAsk<{ accounts: { id: string }[] }>('/api/portal/accounts');
  if (status === 401) return <SignIn next={base} />;
  if (error) return <main className="portal-card-page"><section className="acq-card acq-card-pad"><h1 className="acq-title">This account cannot be opened</h1><p className="acq-sub" style={{ margin: '8px 0 16px' }}>{status === 404 ? 'It may have been closed by the business, or belong to another sign-in.' : error}</p><Link className="acq-btn" href="/portal">Your accounts</Link></section></main>;
  return (
    <>
      <header className="portal-top"><div className="portal-in">
        <div className="portal-head">
          {home?.business.hasLogo && /* eslint-disable-next-line @next/next/no-img-element */ <img className="portal-logo" src={`/api/portal/${access}/logo`} alt="" />}
          <b>{home?.business.name ?? ' '}</b>
          {(accounts.data?.accounts.length ?? 0) > 1 && <Link className="acq-btn acq-btn-sm" href="/portal">Other accounts</Link>}
          <button type="button" className="acq-btn acq-btn-sm" onClick={() => void signOut({ callbackUrl: '/auth/signin?next=/portal' })}>Sign out</button>
        </div>
        <nav ref={row} className="portal-tabs" aria-label="Your account">{TABS.filter(([k]) => k !== 'products' || home?.catalogue).map(([k, l]) => <Link key={k} href={k ? `${base}/${k}` : base} aria-current={here === k ? 'page' : undefined}>{l}{k === 'messages' && !!home?.unread && here !== 'messages' && <i>{home.unread}</i>}</Link>)}</nav>
      </div></header>
      <main className="portal-in portal-main">{home ? <Portal.Provider value={{ id: access, home, reload }}>{children}</Portal.Provider> : <Skeleton h={260} />}</main>
    </>
  );
}
