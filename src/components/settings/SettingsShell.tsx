'use client';

import type { ReactNode } from 'react';
import { findItem } from '@/lib/settingsNav';
import { ROLE_LABEL, useOrg } from '@/context/OrgContext';
import SettingsRail, { LEGACY_GROUPS, orgRailGroups } from '@/components/settings/SettingsRail';

/** Menu + content frame for the organization sections. It is the same frame and the same menu as the main Settings page; the server re-checks the organization on every call. */
export default function SettingsShell({ current, children }: { current: string; children: ReactNode }) {
  const { active } = useOrg();
  const role = active?.role ?? null;
  const item = findItem(current);
  const groups = [
    ...orgRailGroups(role),
    ...LEGACY_GROUPS.map((g) => ({ label: g.label, items: g.items.map((i) => ({ ...i, href: `/client-acquisition/settings?tab=${i.id}` })) })),
  ];
  return (
    <div className="acq-stack">
      <div className="w-full">
        <div className="mb-5">
          <h1 className="acq-page-title">Settings</h1>
          <p className="acq-sub" style={{ marginTop: 2 }}>
            {active ? <>Working in <strong>{active.name}</strong> as {ROLE_LABEL[active.role]}. Organization settings apply to this organization only.</> : 'Loading your organization…'}
          </p>
        </div>
        <div className="lg:grid lg:grid-cols-[290px_minmax(0,1fr)] lg:gap-6 lg:items-start">
          <SettingsRail active={current} groups={groups} />
          {/* The sections are drawn for a light surface, so they sit on their own light card whatever the theme. */}
          <div className="min-w-0 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6" style={{ color: '#1f2937' }}>
            {item && <header style={{ marginBottom: 16 }}>
              <h2 style={{ fontSize: 18, fontWeight: 700, margin: 0 }}>{item.label}</h2>
              <p style={{ color: '#6b7280', fontSize: 13, margin: '4px 0 0' }}>{item.blurb}</p>
            </header>}
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}
