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
  { label: 'Keyword Intelligence', phase: 2 },
  { label: 'Search Performance', phase: 2 },
  { label: 'Website Health', phase: 2 },
  { label: 'Competitor Intelligence', phase: 2 },
  { label: 'Content Command Centre', phase: 3 },
  { label: 'Organic Traffic', phase: 3 },
  { label: 'AI Search Visibility', phase: 4 },
  { label: 'Backlink & Authority', phase: 4 },
  { label: 'Social Media Growth', phase: 4 },
  { label: 'Conversion Optimisation', phase: 4 },
  { label: 'Campaign Management', phase: 4 },
  { label: 'Growth Automations', phase: 4 },
  { label: 'Leads & Attribution', phase: 5 },
  { label: 'Growth Reports', phase: 5 },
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
