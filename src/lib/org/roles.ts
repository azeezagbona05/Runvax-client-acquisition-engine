/**
 * Organization roles and what each may do. Pure (no database) so routes, UI and tests read one table.
 * Order matters: a higher role can do everything a lower one can.
 */
export const ROLES = ['viewer', 'agent', 'manager', 'admin', 'owner'] as const;
export type Role = (typeof ROLES)[number];
export const isRole = (r: unknown): r is Role => typeof r === 'string' && (ROLES as readonly string[]).includes(r);
export const rank = (r: Role): number => ROLES.indexOf(r);
export const atLeast = (have: Role, need: Role): boolean => rank(have) >= rank(need);

/** The lowest role allowed to perform each org-level action. Data actions (contacts, campaigns...) are added with their phases. */
export const ACTIONS = {
  'org.read': 'viewer',
  'org.update': 'admin',
  'org.close': 'owner',
  'billing.manage': 'owner',
  'member.list': 'agent',
  'member.invite': 'admin',
  'member.remove': 'admin',
  'member.change_role': 'admin',
  'invitation.revoke': 'admin',
  'audit.read': 'admin',          // the full activity log
  'audit.read_operational': 'manager', // prospecting, CRM, campaign, agent and content activity only (no security, team, billing, developer or infrastructure)
  'audit.export': 'admin',        // download the activity log
  'integration.read': 'agent',    // see which organization integrations are connected (never the secrets)
  'integration.use': 'agent',     // send from the shared mailbox, book on the organization calendar
  'integration.manage': 'admin',  // connect, replace, test or remove an organization integration
  'knowledge.read': 'viewer',     // see the organization's knowledge sources and what was learned
  'knowledge.rescan': 'manager',  // ask for a website to be read again, retry failed pages
  'knowledge.manage': 'admin',    // add / remove websites, exclude pages, change scan settings, resolve conflicts
  'content.read': 'viewer',       // see articles, API keys' labels and activity in the Visibility Agent
  'content.edit': 'manager',      // create, edit, approve, schedule and archive articles
  'content.publish': 'manager',   // approve, schedule, publish and unpublish articles
  'content.settings': 'admin',    // publishing mode, pause or resume autopilot
  'content.keys': 'admin',        // create, rotate and revoke content API keys; configure webhooks
  'apikey.read': 'admin',         // see API keys (prefix, scopes, usage) and their request log
  'apikey.manage': 'admin',       // create, rotate and revoke API keys
  'webhook.manage': 'admin',      // register, test, retry and delete webhook endpoints
  'domain.read': 'admin',         // see domains, DNS records and verification status
  'dns.manage': 'admin',          // add a domain, edit its DNS records, run verification and checks
  'channel.read': 'manager',      // see connected Telegram bots and WhatsApp accounts, their health and activity (never a token)
  'channel.manage': 'admin',      // connect, configure, assign an agent, activate, repair, replace the token of, or disconnect a channel bot or WhatsApp account
  'domain.manage': 'owner',       // buy domains, change DNS: it can spend money and change where a site points
} as const satisfies Record<string, Role>;
export type Action = keyof typeof ACTIONS;
export const can = (role: Role, action: Action): boolean => atLeast(role, ACTIONS[action]);

/** Roles an actor may hand out: never above their own, and only an owner can create another owner. */
export function grantableRoles(actor: Role): Role[] {
  if (actor === 'owner') return [...ROLES];
  if (actor === 'admin') return ROLES.filter((r) => r !== 'owner' && r !== 'admin');
  return [];
}
