'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { Building2, User } from 'lucide-react';
import { SETTINGS_NAV, findItem, itemHref, visibleTo } from '@/lib/settingsNav';
import { ROLE_LABEL, useOrg } from '@/context/OrgContext';

/** Left navigation + content frame for the settings sections. The organization shown is the one selected in the switcher; the server re-checks it on every call. */
export default function SettingsShell({ current, children }: { current: string; children: ReactNode }) {
  const { active } = useOrg();
  const role = active?.role ?? null;
  const item = findItem(current);
  return (
    // The app body is dark; these screens are drawn on their own light surface so every colour below is legible whatever the theme.
    <div style={{ background: '#f9fafb', color: '#1f2937', minHeight: '100dvh' }}>
    <div style={{ maxWidth: 1100, margin: '0 auto', padding: '24px 16px 64px' }}>
      <h1 style={{ fontSize: 22, fontWeight: 700, margin: 0 }}>Settings</h1>
      <p style={{ color: '#6b7280', fontSize: 13, margin: '4px 0 20px' }}>
        {active ? <>Working in <strong>{active.name}</strong> as {ROLE_LABEL[active.role]}. Organization settings apply to this organization only.</> : 'Loading your organization…'}
      </p>
      <div style={{ display: 'flex', gap: 28, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <nav aria-label="Settings" style={{ flex: '0 0 220px', minWidth: 200 }}>
          {SETTINGS_NAV.map((g) => (
            <div key={g.label} style={{ marginBottom: 16 }}>
              <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: '#9ca3af', padding: '0 10px 6px' }}>{g.label}</div>
              {g.items.filter((i) => visibleTo(i, role)).map((i) => {
                const on = i.id === current;
                const soon = !i.built && !i.href;
                return (
                  <Link key={i.id} href={itemHref(i)} aria-current={on ? 'page' : undefined}
                    style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 10px', borderRadius: 8, fontSize: 14, textDecoration: 'none', color: on ? '#6d28d9' : '#374151', background: on ? '#f5f3ff' : 'transparent', fontWeight: on ? 600 : 500 }}>
                    {i.scope === 'org' ? <Building2 size={14} aria-label="Organization setting" /> : <User size={14} aria-label="Personal setting" />}
                    <span style={{ flex: 1 }}>{i.label}</span>
                    {soon && <span style={{ fontSize: 10, color: '#9ca3af', border: '1px solid #e5e7eb', borderRadius: 999, padding: '0 6px' }}>Soon</span>}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>
        <main style={{ flex: '1 1 520px', minWidth: 0 }}>
          {item && <header style={{ marginBottom: 16 }}>
            <h2 style={{ fontSize: 18, fontWeight: 700, margin: 0 }}>{item.label}</h2>
            <p style={{ color: '#6b7280', fontSize: 13, margin: '4px 0 0' }}>{item.blurb}</p>
          </header>}
          {children}
        </main>
      </div>
    </div>
    </div>
  );
}
