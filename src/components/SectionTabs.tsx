'use client';

import { useAppPathname } from '@/lib/useAppPathname';
import Link from 'next/link';
import { locate, type Section } from '@/lib/appNav';

/** The tabs of the current area: how everything that is not in the main menu is reached. */
export default function SectionTabs({ all }: { all: Section[] }) {
  const path = useAppPathname();
  const at = locate(all, path);
  if (!at || at.section.tabs.length === 0) return null;
  const children = at.tab?.children;
  const childOn = (href: string) => path === href || path.startsWith(`${href}/`);
  return (
    <div style={{ marginBottom: 18 }} className={at.section.menu ? `app-section-menu${children ? ' has-views' : ''}` : undefined}>
      <nav className="app-tabs" aria-label={`${at.section.label} pages`}>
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
