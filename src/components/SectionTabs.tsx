'use client';

import { useAppPathname } from '@/lib/useAppPathname';
import Link from 'next/link';
import { useShowCurrent } from '@/lib/useShowCurrent';
import { locate, type Section } from '@/lib/appNav';

/** The tabs of the current area: how everything that is not in the main menu is reached. */
export default function SectionTabs({ all }: { all: Section[] }) {
  const path = useAppPathname();
  const at = locate(all, path), row = useShowCurrent<HTMLElement>(path);
  if (!at || at.section.tabs.length === 0) return null;
  const children = at.tab?.children;
  // The closest address only: /crm/reports/sales is not also /crm/reports.
  const nearest = (children ?? []).filter((c) => path === c.href || path.startsWith(`${c.href}/`)).sort((x, y) => y.href.length - x.href.length)[0]?.href;
  const childOn = (href: string) => href === nearest;
  return (
    <div style={{ marginBottom: 18 }} className={at.section.menu ? `app-section-menu${children ? ' has-views' : ''}` : undefined}>
      <nav ref={row} className="app-tabs" aria-label={`${at.section.label} pages`}>
        {at.section.tabs.map((t) => <Link key={t.href} href={t.href} className={`app-tab${t.quiet ? ' quiet' : ''}`} aria-current={at.tab?.href === t.href ? 'page' : undefined}>{t.label}</Link>)}
      </nav>
      {children && (
        <nav className="app-subtabs" aria-label={`${at.tab!.label} views`}>
          {children.map((c) => <Link key={c.href} href={c.href} className="app-subtab" aria-current={childOn(c.href) ? 'page' : undefined}>{c.label}</Link>)}
        </nav>
      )}
    </div>
  );
}
