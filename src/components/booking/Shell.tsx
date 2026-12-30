import type { ReactNode } from 'react';

export default function Shell({ business, logoUrl, title, intro, children }: { business: string; logoUrl: string | null; title: string; intro?: string | null; children: ReactNode }) {
  return (
    <main className="bk">
      <div className="bk-card">
        <header>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {logoUrl ? <img src={logoUrl} alt={business} className="bk-logo" /> : <p className="bk-biz">{business}</p>}
          <h1>{title}</h1>{intro && <p className="bk-intro">{intro}</p>}
        </header>
        {children}
      </div>
      <p className="bk-foot">Booking by <a href="https://runvax.com">RUNVAX</a></p>
    </main>
  );
}
