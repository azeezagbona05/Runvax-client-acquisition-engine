/**
 * The one menu of the signed-in product: three outcomes plus the workspace. Screens that are not in the menu are not gone; they are tabs inside the area
 * they belong to (SectionTabs). `crm` says whether the CRM core is switched on; when it is not, "CRM" and "Appointments" keep opening the earlier screens.
 */
export interface Tab { label: string; href: string; also?: string[]; quiet?: boolean; children?: { label: string; href: string }[] }
export interface Section { id: string; group: string; label: string; href: string; tabs: Tab[]; /** Its pages are a submenu in the sidebar (and tabs on a phone only). */ menu?: boolean }

const AC = '/client-acquisition';

export function sections(crm: boolean, opts: { career?: boolean } = {}): Section[] {
  return [
    { id: 'studio', group: 'Acquire customers', label: 'Campaign Studio', href: `${AC}/campaigns`, menu: true, tabs: [
      { label: 'Create campaign', href: `${AC}/automation` }, { label: 'Campaigns', href: `${AC}/campaigns` }, { label: 'Landing pages', href: `${AC}/campaign-studio` },
      { label: 'Templates', href: `${AC}/templates` }, { label: 'Email activity', href: `${AC}/activity` }, { label: 'Results & revenue', href: `${AC}/results` },
      { label: 'Campaign AI agents', href: `${AC}/campaign-agents`, quiet: true },
    ] },
    { id: 'find', group: 'Acquire customers', label: 'Find Prospects', href: `${AC}/find`, tabs: [] },
    { id: 'lists', group: 'Acquire customers', label: 'Lead Lists', href: `${AC}/leads`, tabs: [] },
    { id: 'crm', group: 'Convert customers', label: 'CRM', href: crm ? '/crm' : `${AC}/crm`, menu: true, tabs: crm ? [
      { label: 'Overview', href: '/crm' },
      { label: 'Leads', href: '/crm/leads' },
      { label: 'Contacts', href: '/crm/contacts', also: ['/crm/duplicates', `${AC}/crm`], children: [
        { label: 'All contacts', href: '/crm/contacts' }, { label: 'Duplicates', href: '/crm/duplicates' }, { label: 'Campaign contacts & team', href: `${AC}/crm` }] },
      { label: 'Companies', href: '/crm/companies' },
      { label: 'Conversations', href: '/crm/conversations', also: ['/crm/receptionist'], children: [{ label: 'All conversations', href: '/crm/conversations' }, { label: 'Receptionist activity', href: '/crm/receptionist' }] },
      { label: 'Appointments & Calendar', href: '/crm/appointments', also: ['/crm/calendar', '/crm/availability', '/crm/config/services', `${AC}/appointments`], children: [
        { label: 'List', href: '/crm/appointments' }, { label: 'Calendar', href: '/crm/calendar' }, { label: 'Availability & staff', href: '/crm/availability' }, { label: 'Services', href: '/crm/config/services' }, { label: 'Campaign bookings', href: `${AC}/appointments` }] },
      { label: 'Tasks & Follow-ups', href: '/crm/tasks', also: ['/crm/follow-ups', '/crm/automations'], children: [
        { label: 'Tasks', href: '/crm/tasks' }, { label: 'AI follow-ups', href: '/crm/follow-ups' }, { label: 'Email automations', href: '/crm/automations' }] },
      { label: 'Sales Pipeline', href: '/crm/pipeline', also: ['/crm/config/pipelines'] },
      { label: 'Email Activity', href: '/crm/email' },
      { label: 'Reports & Analytics', href: '/crm/reports' },
      { label: 'CRM Settings', href: '/crm/settings', also: ['/crm/config/fields', '/crm/config/business', '/crm/config/records'] },
    ] : [{ label: 'Contacts & team', href: `${AC}/crm` }, { label: 'Appointments', href: `${AC}/appointments` }] },
    { id: 'inbox', group: 'Convert customers', label: 'Inbox', href: `${AC}/inbox`, tabs: crm ? [{ label: 'Email replies', href: `${AC}/inbox` }, { label: 'Website & chat conversations', href: '/crm/conversations' }] : [] },
    { id: 'visibility', group: 'Increase visibility', label: 'Visibility Agent', href: `${AC}/agents`, tabs: [
      { label: 'My agents', href: `${AC}/agents` }, { label: 'Build an agent', href: `${AC}/agents/new` }, { label: 'Overview', href: `${AC}/studio` },
      { label: 'Knowledge base', href: `${AC}/studio/knowledge` }, { label: 'Deployments', href: `${AC}/studio/deployments` }, { label: 'Agent chats', href: `${AC}/studio/conversations` },
      { label: 'Analytics', href: `${AC}/studio/analytics` }, { label: 'Agent templates', href: `${AC}/studio/templates` },
      ...(opts.career ? [{ label: 'Career Agent (just you)', href: `${AC}/career`, quiet: true }] : []),
    ] },
    { id: 'integrations', group: 'Workspace', label: 'Integrations', href: `${AC}/integrations`, tabs: [] },
    { id: 'settings', group: 'Workspace', label: 'Settings', href: `${AC}/settings`, tabs: [] },
  ];
}

const under = (path: string, p: string) => path === p || (p !== '/crm' && p !== `${AC}/studio` && path.startsWith(`${p}/`));

/** The section and tab a path belongs to: the longest matching tab (or section) address wins, so /agents/new beats /agents. */
export function locate(all: Section[], pathname: string): { section: Section; tab?: Tab } | null {
  let best: { section: Section; tab?: Tab; len: number } | null = null;
  const consider = (section: Section, href: string, tab?: Tab) => { if (under(pathname, href) && (!best || href.length > best.len)) best = { section, tab, len: href.length }; };
  for (const s of all) { consider(s, s.href, s.tabs.find((t) => t.href === s.href)); for (const t of s.tabs) for (const h of [t.href, ...(t.also ?? [])]) consider(s, h, t); }
  // The Agent Studio overview has pages beneath it that are tabs of their own; anything else under it still belongs to the same area.
  const found = best as { section: Section; tab?: Tab; len: number } | null;
  if (found) return found;
  const studio = all.find((s) => s.id === 'visibility');
  return studio && pathname.startsWith(`${AC}/studio/`) ? { section: studio } : null;
}
