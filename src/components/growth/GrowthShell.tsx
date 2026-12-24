'use client';

import Link from 'next/link';
import { useState } from 'react';
import { usePathname } from 'next/navigation';

// Sections with a page are links. The rest say which phase brings them, so nothing looks working when it is not.
const NAV: Array<{ label: string; href?: string; phase?: number }> = [
  { label: 'Growth Overview', href: '/growth' },
  { label: 'SEO Intelligence', href: '/growth/seo' },
  { label: 'AI Content Agents', href: '/growth/studio' },
  { label: 'AI Growth Settings', href: '/growth/settings' },
  { label: 'Keyword Intelligence', href: '/growth/keywords' },
  { label: 'Search Performance', href: '/growth/search' },
  { label: 'Website Health', href: '/growth/health' },
  { label: 'Competitor Intelligence', href: '/growth/competitors' },
  { label: 'Content Command Centre', href: '/growth/content' },
  { label: 'Organic Traffic', href: '/growth/traffic' },
  { label: 'AI Search Visibility', href: '/growth/visibility' },
  { label: 'Backlink & Authority', href: '/growth/authority' },
  { label: 'Social Media Growth', href: '/growth/social' },
  { label: 'Conversion Optimisation', href: '/growth/conversion' },
  { label: 'Campaign Management', href: '/growth/campaigns' },
  { label: 'Growth Automations', href: '/growth/automations' },
  { label: 'Leads & Attribution', href: '/growth/leads' },
  { label: 'Growth Reports', href: '/growth/reports' },
];

export default function GrowthShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  return (
    <div className="gc">
      <aside className="gc-side">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', gap: 8 }}>
          <div>
            <div className="gc-brand">Growth Command Centre</div>
            <div className="gc-sub">RUNVAX internal · admins only</div>
          </div>
          <button type="button" className="gc-btn gc-menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>Menu</button>
        </div>
        <nav className="gc-links" data-open={open} aria-label="Growth sections">
          {NAV.map((n) => n.href ? (
            <Link key={n.label} href={n.href} className="gc-nav" aria-current={pathname === n.href ? 'page' : undefined} onClick={() => setOpen(false)}>{n.label}</Link>
          ) : (
            <span key={n.label} className="gc-nav gc-later">{n.label}<span className="gc-tag">Phase {n.phase}</span></span>
          ))}
          <Link href="/admin" className="gc-nav" style={{ marginTop: 12 }}>← Admin panel</Link>
        </nav>
      </aside>
      <main className="gc-main">{children}</main>
    </div>
  );
}
