'use client';

import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { Activity, Bell, CreditCard, Globe, KeyRound, Landmark, MailCheck, Palette, Plug, Receipt, Send, Shield, ShieldCheck, Sparkles, Target, User, Users, Webhook } from 'lucide-react';
import type { ComponentType } from 'react';
import { SETTINGS_NAV, itemHref, visibleTo } from '@/lib/settingsNav';
import type { Role } from '@/lib/org/roles';

type Icon = ComponentType<{ className?: string }>;
export interface RailItem { id: string; label: string; icon: Icon; subtitle?: string; href?: string; onSelect?: () => void }
export interface RailGroup { label: string; items: RailItem[] }

/** Settings that open as a tab of the main Settings page (the rest are their own pages). */
const TAB_ITEMS: Record<string, { label: string; icon: Icon }> = {
  profile: { label: 'Profile', icon: User }, security: { label: 'Security', icon: Shield }, goals: { label: 'Goals & Analytics', icon: Target },
  ratecard: { label: 'Rate Card', icon: Receipt }, portfolio: { label: 'Portfolio', icon: Globe }, payment: { label: 'Bank & Payment', icon: Landmark },
};

const ORG_ICON: Record<string, Icon> = {
  appearance: Palette, notifications: Bell, team: Users, activity: Activity, 'security-audit': ShieldCheck, billing: CreditCard,
  ai: Sparkles, outreach: Send, 'api-keys': KeyRound, mcp: Plug, webhooks: Webhook, domains: Globe, 'email-infrastructure': MailCheck,
};

/**
 * The whole settings menu, one list. Tabs of the main Settings page use `onTab` when given (the page switches tab in place) and a link otherwise.
 * Rate Card, Portfolio and Bank & Payment are what RUNVAX uses when it helps write a proposal, so they sit together under Proposals.
 * Email and WhatsApp Business are connected from Integrations, so they are not here.
 */
export function settingsRailGroups(role: Role | null, o: { onTab?: (id: string) => void; subtitles?: Record<string, string> } = {}): RailGroup[] {
  const tab = (id: string): RailItem => ({ id, ...TAB_ITEMS[id], subtitle: o.subtitles?.[id] || undefined, ...(o.onTab ? { onSelect: () => o.onTab!(id) } : { href: `/client-acquisition/settings?tab=${id}` }) });
  const groups: RailGroup[] = SETTINGS_NAV.map((g) => ({
    label: g.label === 'General' ? 'Account' : g.label,
    items: g.items.filter((i) => (i.built || i.href) && visibleTo(i, role)).map((i) => (TAB_ITEMS[i.id] ? tab(i.id) : { id: i.id, label: i.label, icon: ORG_ICON[i.id] ?? Globe, href: itemHref(i) })),
  })).filter((g) => g.items.length);
  const account = groups.find((g) => g.label === 'Account');
  account?.items.push(tab('goals'));
  const proposals: RailGroup = { label: 'Proposals', items: ['ratecard', 'portfolio', 'payment'].map(tab) };
  const at = account ? groups.indexOf(account) + 1 : 0;
  groups.splice(at, 0, proposals);
  return groups;
}

/** One menu for every settings screen: the same look whether it opens a tab of the main page or an organization section. */
export default function SettingsRail({ groups, active }: { groups: RailGroup[]; active: string }) {
  const { data: session } = useSession();
  const all = groups.flatMap((g) => g.items);
  return (
    <aside className="mb-4 lg:mb-0 lg:sticky lg:top-20">
      <div className="hidden lg:flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 mb-4">
        <div className="w-11 h-11 rounded-xl bg-purple-600 flex items-center justify-center text-white font-bold flex-shrink-0">
          {(session?.user?.name?.[0] ?? session?.user?.email?.[0] ?? '?').toUpperCase()}
        </div>
        <div className="min-w-0">
          <p className="text-sm font-bold text-slate-900 truncate">{session?.user?.name ?? 'Your Account'}</p>
          <p className="text-xs text-slate-500 truncate">{session?.user?.email}</p>
          <span className="inline-block mt-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-50 text-purple-700 border border-purple-200 uppercase tracking-wider">{(session?.user as { plan?: string })?.plan ?? 'free'} plan</span>
        </div>
      </div>

      <nav aria-label="Settings sections" className="hidden lg:block rounded-2xl border border-slate-200 bg-white p-2 space-y-3">
        {groups.map((g) => (
          <div key={g.label}>
            <p className="text-[11px] font-bold text-slate-400 uppercase tracking-widest px-3 pt-2 pb-1.5">{g.label}</p>
            <div className="space-y-0.5">
              {g.items.map((t) => {
                const on = active === t.id;
                const cls = `relative w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-left transition-colors ${on ? 'bg-purple-50 text-purple-800' : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}`;
                const body = (
                  <>
                    {on && <span className="absolute left-0 top-2 bottom-2 w-0.5 rounded-full bg-purple-600" />}
                    <t.icon className={`w-4 h-4 flex-shrink-0 ${on ? 'text-purple-700' : 'text-slate-400'}`} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold truncate">{t.label}</span>
                      {t.subtitle && <span className="block text-[11px] text-slate-500 truncate">{t.subtitle}</span>}
                    </span>
                  </>
                );
                return t.onSelect
                  ? <button key={t.id} type="button" onClick={t.onSelect} aria-current={on ? 'page' : undefined} className={cls}>{body}</button>
                  : <Link key={t.id} href={t.href ?? '#'} aria-current={on ? 'page' : undefined} className={cls}>{body}</Link>;
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="lg:hidden flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Settings sections">
        {all.map((t) => {
          const on = active === t.id;
          const cls = `flex-none flex items-center gap-2 rounded-full border px-3.5 py-2 text-sm font-semibold whitespace-nowrap transition-colors ${on ? 'border-purple-600 bg-purple-600 text-white' : 'border-slate-200 bg-white text-slate-600'}`;
          return t.onSelect
            ? <button key={t.id} type="button" role="tab" aria-selected={on} onClick={t.onSelect} className={cls}><t.icon className="w-4 h-4" /> {t.label}</button>
            : <Link key={t.id} href={t.href ?? '#'} role="tab" aria-selected={on} className={cls}><t.icon className="w-4 h-4" /> {t.label}</Link>;
        })}
      </div>
    </aside>
  );
}
