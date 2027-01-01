import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { locate, sections } from '@/lib/appNav';

const on = sections(true), off = sections(false);
const at = (p: string, all = on) => locate(all, p)?.section.id;

describe('WhatsApp menu entry', () => {
  it('appears under Channels & Integrations only when switched on, and its page belongs to it', () => {
    expect(sections(true).some((s) => s.id === 'whatsapp')).toBe(false);
    const w = sections(true, { whatsapp: true }); const i = w.findIndex((s) => s.id === 'whatsapp');
    expect(w[i]).toMatchObject({ label: 'WhatsApp', group: 'Channels & Integrations', href: '/client-acquisition/channels/whatsapp' }); expect(w[i - 1].id).toBe('telegram');
    expect(at('/client-acquisition/channels/whatsapp', w)).toBe('whatsapp');
  });
});

describe('one menu, three outcomes', () => {
  it('has exactly the agreed main items', () => {
    expect(on.map((s) => s.label)).toEqual(['Campaign Studio', 'Find Prospects', 'Lead Lists', 'CRM', 'Inbox', 'Workforce Overview', 'My AI Employees', 'Visibility Agent', 'AI Receptionist', 'Create AI Employee', 'Work Schedule', 'Activity & Reports', 'Telegram', 'Other integrations', 'Settings']);
    expect(Array.from(new Set(on.map((s) => s.group)))).toEqual(['Acquire customers', 'Convert customers', 'AI Workforce', 'Channels & Integrations', 'Workspace']);
  });
  it('every screen that left the menu is still reachable, and every address points at a real page', () => {
    const hrefs = on.flatMap((s) => [s.href, ...s.tabs.flatMap((t) => [t.href, ...(t.children ?? []).map((c) => c.href)])]);
    for (const p of ['campaigns', 'automation', 'templates', 'activity', 'results', 'campaign-agents', 'crm', 'appointments', 'visibility', 'visibility/agents', 'visibility/knowledge', 'visibility/content', 'visibility/performance', 'visibility/settings', 'receptionist', 'receptionist/agents', 'receptionist/knowledge', 'receptionist/deployments', 'receptionist/analytics', 'receptionist/settings']) expect(hrefs).toContain(`/client-acquisition/${p}`);
    for (const p of ['agents', 'agents/overview', 'agents/new', 'agents/schedule', 'agents/activity']) expect(hrefs).toContain(`/client-acquisition/${p}`);
    for (const h of hrefs) expect(existsSync(`src/app${h}/page.tsx`), h).toBe(true);
  });
  it('knows which area a page belongs to', () => {
    expect(at('/crm')).toBe('crm'); expect(at('/crm/contacts/abc')).toBe('crm'); expect(at('/crm/tasks')).toBe('crm');
    expect(locate(on, '/crm/calendar')?.tab?.label).toBe('Appointments & Calendar'); expect(locate(on, '/crm/config/fields')?.tab?.label).toBe('CRM Settings');
    expect(locate(on, '/client-acquisition/crm')?.tab?.label).toBe('Contacts'); expect(at('/crm/conversations')).toBe('crm');
    expect(at('/client-acquisition/campaigns/1')).toBe('studio'); expect(at('/client-acquisition/visibility/agents/new')).toBe('visibility'); expect(at('/client-acquisition/studio/templates')).toBe('receptionist');
    expect(locate(on, '/client-acquisition/receptionist/agents/abc')?.tab?.label).toBe('My Receptionists'); expect(locate(on, '/client-acquisition/receptionist')?.tab?.label).toBe('Overview');
    expect(at('/client-acquisition')).toBeUndefined();
  });
  it('with the CRM switched off, CRM and Appointments keep opening the earlier screens', () => {
    expect(off.find((s) => s.id === 'crm')!.href).toBe('/client-acquisition/crm');
    expect(off.find((s) => s.id === 'crm')!.tabs.map((t) => t.href)).toContain('/client-acquisition/appointments');
    expect(off.flatMap((s) => s.tabs).some((t) => t.href.startsWith('/crm'))).toBe(false);
  });
});

describe('the AI Workforce pages', () => {
  it('each page belongs to its own entry, and an agent page to the employees', () => {
    for (const [p, id] of [['agents', 'employees'], ['agents/abc', 'employees'], ['agents/overview', 'workforce'], ['agents/new', 'hire'], ['agents/schedule', 'schedule'], ['agents/activity', 'reports']]) expect(at(`/client-acquisition/${p}`)).toBe(id);
  });
});

describe('the agent submenus', () => {
  it('each category expands to its own pages', () => {
    const menu = (id: string) => { const s = on.find((x) => x.id === id)!; expect(s.menu).toBe(true); return s.tabs.map((t) => t.label); };
    expect(menu('visibility')).toEqual(['Overview', 'My Visibility Agents', 'Knowledge & Sources', 'Content Studio', 'Content & Publishing', 'SEO & GEO Performance', 'Settings']);
    expect(menu('receptionist')).toEqual(['Overview', 'My Receptionists', 'Knowledge Base', 'Deployments', 'Analytics', 'Settings']);
  });
});

describe('the Campaign Studio submenu', () => {
  it('creates campaigns in the automation builder and keeps landing pages separate', () => {
    const studio = on.find((s) => s.id === 'studio')!;
    expect(studio.menu).toBe(true);
    expect(studio.tabs.slice(0, 3).map((t) => [t.label, t.href])).toEqual([['Create campaign', '/client-acquisition/automation'], ['Campaigns', '/client-acquisition/campaigns'], ['Landing pages', '/client-acquisition/campaign-studio']]);
    expect(locate(on, '/client-acquisition/campaign-studio/x/landing')?.tab?.label).toBe('Landing pages');
    expect(locate(on, '/client-acquisition/campaigns/x')?.tab?.label).toBe('Campaigns');
  });
});

describe('the sales menu entries', () => {
  const all = sections(true, { sales: true }), crm = all.find((s) => s.id === 'crm')!;
  it('appear in the CRM only when switched on, and every address points at a real page', () => {
    expect(crm.tabs.map((t) => t.label)).toEqual(['Overview', 'Leads', 'Contacts', 'Companies', 'Conversations', 'Appointments & Calendar', 'Tasks & Follow-ups', 'Sales Pipeline', 'Sales', 'Products & Services', 'Invoices & Receipts', 'Sales Team', 'Email Activity', 'Reports & Analytics', 'CRM Settings']);
    for (const h of crm.tabs.flatMap((t) => [t.href, ...(t.also ?? []), ...(t.children ?? []).map((c) => c.href)])) expect(existsSync(`src/app${h}/page.tsx`), h).toBe(true);
  });
  it('know their own pages', () => {
    for (const [p, l] of [['/crm/sales/abc', 'Sales'], ['/crm/sales/new', 'Sales'], ['/crm/receipts/abc', 'Invoices & Receipts'], ['/crm/payments', 'Invoices & Receipts'], ['/crm/commission', 'Sales Team'], ['/crm/reports/sales', 'Reports & Analytics'], ['/crm/config/documents', 'CRM Settings']]) expect(locate(all, p)?.tab?.label, p).toBe(l);
  });
});

describe('the CRM submenu', () => {
  it('lists the sections that have a working screen, in order', () => {
    expect(on.find((s) => s.id === 'crm')!.tabs.map((t) => t.label)).toEqual(['Overview', 'Leads', 'Contacts', 'Companies', 'Conversations', 'Appointments & Calendar', 'Tasks & Follow-ups', 'Sales Pipeline', 'Email Activity', 'Reports & Analytics', 'CRM Settings']);
  });
});
