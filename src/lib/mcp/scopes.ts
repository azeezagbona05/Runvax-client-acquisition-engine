/**
 * What a person can allow an AI app to do. A permission is `<area>:<level>`. A tool names the one permission it needs, and the person's
 * own role in the organization still applies on top. Only permissions that a finished tool uses are listed, so nobody is asked for
 * something that does nothing. Pure (no database): the server, the consent screen and the docs read this one table.
 */
export const LEVELS = ['read', 'create', 'update', 'execute', 'manage'] as const;
export type Level = (typeof LEVELS)[number];
export interface ScopeInfo { id: string; area: string; level: Level; label: string; description: string }

const s = (area: string, level: Level, label: string, description: string): ScopeInfo => ({ id: `${area}:${level}`, area, level, label, description });
export const SCOPES: ScopeInfo[] = [
  s('prospecting', 'read', 'Find prospects', 'Search for businesses and the people who run them, check email addresses, and view lead lists. New searches count towards your daily limit.'),
  s('prospecting', 'create', 'Save to lead lists', 'Make lead lists and add prospects to them.'),
  s('crm', 'read', 'View your CRM', 'Leads, customers, the sales pipeline, tasks, customer history and team member names.'),
  s('crm', 'create', 'Add to your CRM', 'New leads, companies, opportunities and tasks.'),
  s('crm', 'update', 'Change your CRM', 'Edit and assign leads, and move opportunities. Changing a status can start an automation your team has switched on.'),
  s('campaigns', 'read', 'View campaigns', 'Campaign wording, results, and replies with the sender’s name and email address.'),
  s('campaigns', 'create', 'Write campaign drafts', 'New drafts for you to check. Nothing is sent or published. Uses your daily AI allowance.'),
  s('campaigns', 'update', 'Edit drafts and pause campaigns', 'Change campaigns that have never been started, and pause ones that are sending.'),
  s('campaigns', 'execute', 'Resume paused campaigns', 'Sends real emails: a campaign you started and paused can start sending again.'),
  s('workforce', 'read', 'View your AI Workforce', 'What your AI employees are doing, their schedule and results, including names visitors gave them.'),
  s('workforce', 'update', 'Pause AI employees', 'Switch off a receptionist or visibility agent. Switching one on is only done in RUNVAX.'),
  s('visibility', 'read', 'View visibility and SEO', 'Website check results, keywords, and how your articles are being read by your site.'),
  s('content', 'read', 'View articles', 'Articles in every state, including drafts, plus topics and publishing history.'),
  s('content', 'create', 'Write article drafts', 'New briefs and drafts for you to check. Uses your daily AI allowance.'),
  s('content', 'update', 'Edit drafts and submit them', 'Change unapproved drafts and send them for approval. Approving is only done in RUNVAX.'),
  s('content', 'execute', 'Publish approved articles', 'Puts articles that a person has approved on your website, now or at a set time.'),
  s('conversations', 'read', 'View conversations', 'What customers wrote to your AI receptionist and team, with their contact details.'),
  s('conversations', 'update', 'Summarise conversations', 'Saves a short summary on the conversation for your team. Uses your daily AI allowance.'),
  s('appointments', 'read', 'View appointments', 'Your team’s diary, services and free times, with customer names.'),
  s('appointments', 'create', 'Book appointments', 'Books a customer in. RUNVAX emails them a confirmation.'),
  s('appointments', 'update', 'Change and cancel appointments', 'Confirm, move or cancel bookings. RUNVAX emails the customer about it.'),
  s('automations', 'read', 'View automations', 'Your CRM automations and follow-ups, their wording, and what they did for which customers.'),
  s('automations', 'create', 'Write automation drafts', 'New drafts for you to check. They stay off.'),
  s('automations', 'update', 'Edit drafts and pause automations', 'Change automations that have never been on, and pause ones that are.'),
  s('automations', 'execute', 'Switch automations on', 'They then run by themselves. A person still approves each message to a customer.'),
];
const KNOWN = new Set(SCOPES.map((x) => x.id));
export const allScopes = () => SCOPES.map((x) => x.id);

/** Unknown names are dropped, so an old row or a made-up scope can never widen access. */
export const cleanScopes = (v: unknown): string[] => {
  const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/\s+/) : [];
  return SCOPES.map((x) => x.id).filter((id) => list.includes(id) && KNOWN.has(id));
};
export const scopeInfo = (id: string) => SCOPES.find((x) => x.id === id);
