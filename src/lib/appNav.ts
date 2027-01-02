/**
 * The one menu of the signed-in product: three outcomes plus the workspace. Screens that are not in the menu are not gone; they are tabs inside the area
 * they belong to (SectionTabs). `crm` says whether the CRM core is switched on; when it is not, "CRM" and "Appointments" keep opening the earlier screens.
 */
export interface Tab { label: string; href: string; also?: string[]; quiet?: boolean; children?: { label: string; href: string }[] }
export interface Section { id: string; group: string; label: string; href: string; tabs: Tab[]; /** Its pages are a submenu in the sidebar (and tabs on a phone only). */ menu?: boolean; /** Shown indented, under the entry above it. */ child?: boolean; }

const AC = '/client-acquisition';

export function sections(crm: boolean, opts: { career?: boolean; whatsapp?: boolean; /** Products, sales, invoices and the sales team. */ sales?: boolean } = {}): Section[] {
  return [
    { id: 'studio', group: 'Acquire customers', label: 'Campaign Studio', href: `${AC}/campaigns`, menu: true, tabs: [
      { label: 'Create campaign', href: `${AC}/automation` }, { label: 'Campaigns', href: `${AC}/campaigns` }, { label: 'Landing pages', href: `${AC}/campaign-studio` },
      { label: 'Templates', href: `${AC}/templates` }, { label: 'Email activity', href: `${AC}/activity` }, { label: 'Results & revenue', href: `${AC}/results` },
      { label: 'Campaign AI agents', href: `${AC}/campaign-agents`, quiet: true },
    ] },
    { id: 'find', group: 'Acquire customers', label: 'Find Prospects', href: `${AC}/find`, tabs: [] },
    { id: 'lists', group: 'Acquire customers', label: 'Lead Lists', href: `${AC}/leads`, tabs: [{ label: 'Campaign leads', href: `${AC}/leads` }, { label: 'Saved lists', href: `${AC}/lists` }] },
    { id: 'crm', group: 'Convert customers', label: 'CRM', href: crm ? '/crm' : `${AC}/crm`, menu: true, tabs: crm ? [
      { label: 'Overview', href: '/crm' },
      { label: 'Leads', href: '/crm/leads' },
      { label: 'Contacts', href: '/crm/contacts', also: ['/crm/duplicates', `${AC}/crm`], children: [
        { label: 'All contacts', href: '/crm/contacts' }, { label: 'Duplicates', href: '/crm/duplicates' }, { label: 'Campaign contacts & team', href: `${AC}/crm` }] },
      { label: 'Companies', href: '/crm/companies' },
      { label: 'Conversations', href: '/crm/conversations', also: ['/crm/receptionist'], children: [{ label: 'All conversations', href: '/crm/conversations' }, { label: 'Receptionist activity', href: '/crm/receptionist' }] },
      { label: 'Appointments & Calendar', href: '/crm/appointments', also: ['/crm/calendar', '/crm/availability', '/crm/config/services', `${AC}/appointments`], children: [
        { label: 'Appointments', href: '/crm/appointments' }, { label: 'Calendar', href: '/crm/calendar' }, { label: 'Availability & staff', href: '/crm/availability' }, { label: 'Services', href: '/crm/config/services' }, { label: 'Campaign bookings', href: `${AC}/appointments` }] },
      { label: 'Tasks & Follow-ups', href: '/crm/tasks', also: ['/crm/follow-ups', '/crm/automations'], children: [
        { label: 'Tasks', href: '/crm/tasks' }, { label: 'AI follow-ups', href: '/crm/follow-ups' }, { label: 'Email automations', href: '/crm/automations' }] },
      { label: 'Sales Pipeline', href: '/crm/pipeline', also: ['/crm/config/pipelines'] },
      ...(opts.sales ? [
        { label: 'Sales', href: '/crm/sales' },
        { label: 'Products & Services', href: '/crm/products' },
        { label: 'Invoices & Receipts', href: '/crm/invoices', also: ['/crm/payments', '/crm/receipts', '/crm/credit-notes'], children: [{ label: 'Invoices', href: '/crm/invoices' }, { label: 'Payments', href: '/crm/payments' }, { label: 'Receipts', href: '/crm/receipts' }] },
        { label: 'Sales Team', href: '/crm/team', also: ['/crm/commission'], children: [{ label: 'Team & roles', href: '/crm/team' }, { label: 'Commission', href: '/crm/commission' }] },
      ] : []),
      { label: 'Email Activity', href: '/crm/email' },
      { label: 'Reports & Analytics', href: '/crm/reports', ...(opts.sales ? { children: [{ label: 'All reports', href: '/crm/reports' }, { label: 'Sales report', href: '/crm/reports/sales' }] } : {}) },
      { label: 'CRM Settings', href: '/crm/settings', also: ['/crm/config/documents', '/crm/config/fields', '/crm/config/business', '/crm/config/records', '/crm/notifications'] },
    ] : [{ label: 'Contacts & team', href: `${AC}/crm` }, { label: 'Appointments', href: `${AC}/appointments` }] },
    { id: 'inbox', group: 'Convert customers', label: 'Inbox', href: `${AC}/inbox`, tabs: crm ? [{ label: 'Email replies', href: `${AC}/inbox` }, { label: 'Website & chat conversations', href: '/crm/conversations' }] : [] },
    { id: 'workforce', group: 'AI Workforce', label: 'Workforce Overview', href: `${AC}/agents/overview`, tabs: [] },
    { id: 'employees', group: 'AI Workforce', label: 'My AI Employees', href: `${AC}/agents`, tabs: [] },
    { id: 'visibility', group: 'AI Workforce', child: true, label: 'Visibility Agent', href: `${AC}/visibility`, menu: true, tabs: [
      { label: 'Overview', href: `${AC}/visibility` }, { label: 'My Visibility Agents', href: `${AC}/visibility/agents` }, { label: 'Knowledge & Sources', href: `${AC}/visibility/knowledge` },
      { label: 'Content Studio', href: `${AC}/visibility/studio` }, { label: 'Content & Publishing', href: `${AC}/visibility/content` }, { label: 'SEO & GEO Performance', href: `${AC}/visibility/performance` }, { label: 'Settings', href: `${AC}/visibility/settings` },
      ...(opts.career ? [{ label: 'Career Agent (just you)', href: `${AC}/career`, quiet: true }] : []),
    ] },
    { id: 'receptionist', group: 'AI Workforce', child: true, label: 'AI Receptionist', href: `${AC}/receptionist`, menu: true, tabs: [
      { label: 'Overview', href: `${AC}/receptionist`, also: [`${AC}/studio`] }, { label: 'My Receptionists', href: `${AC}/receptionist/agents` }, { label: 'Knowledge Base', href: `${AC}/receptionist/knowledge` },
      { label: 'Deployments', href: `${AC}/receptionist/deployments` }, { label: 'Analytics', href: `${AC}/receptionist/analytics` }, { label: 'Settings', href: `${AC}/receptionist/settings` },
    ] },
    { id: 'hire', group: 'AI Workforce', child: true, label: 'Create AI Employee', href: `${AC}/agents/new`, tabs: [] },
    { id: 'schedule', group: 'AI Workforce', label: 'Work Schedule', href: `${AC}/agents/schedule`, tabs: [] },
    { id: 'reports', group: 'AI Workforce', label: 'Activity & Reports', href: `${AC}/agents/activity`, tabs: [] },
    { id: 'telegram', group: 'Channels & Integrations', label: 'Telegram', href: `${AC}/channels/telegram`, tabs: [] },
    ...(opts.whatsapp ? [{ id: 'whatsapp', group: 'Channels & Integrations', label: 'WhatsApp', href: `${AC}/channels/whatsapp`, tabs: [] }] : []),
    { id: 'integrations', group: 'Channels & Integrations', label: 'Other integrations', href: `${AC}/integrations`, tabs: [] },
    { id: 'settings', group: 'Workspace', label: 'Settings', href: `${AC}/settings`, tabs: [] },
  ];
}

// An overview page is not the parent of its siblings: it matches its own address only, so a longer tab always wins.
const under = (path: string, p: string) => path === p || (p !== '/crm' && p !== `${AC}/studio` && path.startsWith(`${p}/`));

/** The section and tab a path belongs to: the longest matching tab (or section) address wins, so /agents/new beats /agents. */
export function locate(all: Section[], pathname: string): { section: Section; tab?: Tab } | null {
  let best: { section: Section; tab?: Tab; len: number } | null = null;
  const consider = (section: Section, href: string, tab?: Tab) => { if (under(pathname, href) && (!best || href.length > best.len)) best = { section, tab, len: href.length }; };
  for (const s of all) { consider(s, s.href, s.tabs.find((t) => t.href === s.href)); for (const t of s.tabs) for (const h of [t.href, ...(t.also ?? [])]) consider(s, h, t); }
  // Conversations and templates kept their earlier addresses; they belong to the AI Receptionist.
  const found = best as { section: Section; tab?: Tab; len: number } | null;
  if (found) return found;
  const receptionist = all.find((s) => s.id === 'receptionist');
  return receptionist && pathname.startsWith(`${AC}/studio/`) ? { section: receptionist } : null;
}
