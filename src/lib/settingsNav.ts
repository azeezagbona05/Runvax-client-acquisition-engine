import type { Role } from '@/lib/org/roles';
import { atLeast } from '@/lib/org/roles';

/**
 * The settings map. `href` items open an existing screen (nothing is rebuilt); `built` items have their own page under /settings/<id>;
 * everything else is listed honestly as "Soon" and opens a short page saying what it will cover and where to go meanwhile.
 * `min` is only a hint for hiding what a role cannot use: every API route enforces the role again on the server.
 */
export interface SettingsItem { id: string; label: string; blurb: string; scope: 'personal' | 'org'; built?: boolean; href?: string; min?: Role; meanwhile?: { label: string; href: string } }
export interface SettingsGroup { label: string; items: SettingsItem[] }

export const SETTINGS_NAV: SettingsGroup[] = [
  { label: 'General', items: [
    { id: 'profile', label: 'Profile', blurb: 'Your name, agency details and sender identity.', scope: 'personal', href: '/client-acquisition/settings?tab=profile' },
    { id: 'appearance', label: 'Appearance', blurb: 'Light, dark, or match your device.', scope: 'personal', built: true },
    { id: 'notifications', label: 'Notifications', blurb: 'Whether you get tips and offers by email.', scope: 'personal', built: true },
    { id: 'security', label: 'Security', blurb: 'Face ID, fingerprint and PIN sign-in.', scope: 'personal', href: '/client-acquisition/settings?tab=security' },
  ] },
  { label: 'Organization', items: [
    { id: 'team', label: 'Team', blurb: 'Members, roles and invitations.', scope: 'org', built: true },
    { id: 'activity', label: 'Activity', blurb: 'What has happened across your organization: team members, AI agents, automations and connected apps.', scope: 'org', built: true, min: 'manager' },
    { id: 'security-audit', label: 'Security & Audit', blurb: 'Who accessed the organization, which sensitive actions occurred and what changed.', scope: 'org', built: true, min: 'admin' },
    { id: 'billing', label: 'Billing & Plans', blurb: 'Your plan and payments.', scope: 'org', built: true },
  ] },
  { label: 'AI & Automation', items: [
    { id: 'ai', label: 'AI Settings', blurb: 'What each AI agent in the organization may do: tone, approval and autopilot.', scope: 'org', built: true, min: 'admin' },
    { id: 'outreach', label: 'Outreach', blurb: 'Shared sending accounts, sending windows and the rules every campaign follows.', scope: 'org', built: true, min: 'admin' },
  ] },
  { label: 'Developer & Integrations', items: [
    // Only listed once the switch is on (next.config.mjs passes it to the browser).
    ...(process.env.NEXT_PUBLIC_MCP_CONNECTIONS === '1' ? [{ id: 'mcp', label: 'MCP Connections', blurb: 'Use RUNVAX from ChatGPT, Claude and other AI assistants, and see what they do.', scope: 'org' as const, built: true }] : []),
    { id: 'api-keys', label: 'API Keys', blurb: 'Keys that let your own apps read your RUNVAX data.', scope: 'org', built: true, min: 'admin' },
    { id: 'webhooks', label: 'Webhooks', blurb: 'Signed notifications sent to your server when published content changes.', scope: 'org', built: true, min: 'admin' },
  ] },
  { label: 'Infrastructure', items: [
    { id: 'domains', label: 'Domains & DNS', blurb: 'Connect domains you own, keep the DNS records you need, and check them with real lookups.', scope: 'org', built: true, min: 'admin' },
    { id: 'email-infrastructure', label: 'Email Infrastructure', blurb: 'Prepare SPF, DKIM, DMARC and mail-route records for Google Workspace, Microsoft 365 or another sender.', scope: 'org', built: true, min: 'admin' },
  ] },
];

export const findItem = (id: string) => SETTINGS_NAV.flatMap((g) => g.items).find((i) => i.id === id) ?? null;
export const itemHref = (i: SettingsItem) => i.href ?? `/client-acquisition/settings/${i.id}`;
export const visibleTo = (i: SettingsItem, role: Role | null) => !i.min || (!!role && atLeast(role, i.min));
