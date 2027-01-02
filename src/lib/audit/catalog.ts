/**
 * The vocabulary of the activity log: every action name the platform records, the category it files under, and a plain-English label.
 * Pure (no database) so the service, the API, the UI and the tests read one table. Unknown actions still work: they fall back to a
 * category guessed from the prefix and a label made from the action name, so a new call site can never fail to log.
 */
export const CATEGORIES = {
  team: 'Team',
  security: 'Security',
  prospecting: 'Prospecting',
  crm: 'CRM',
  campaigns: 'Campaigns & outreach',
  agents: 'AI Workforce',
  visibility: 'Visibility agent',
  developer: 'Developer',
  infrastructure: 'Infrastructure',
  billing: 'Billing',
  organization: 'Organization',
} as const;
export type Category = keyof typeof CATEGORIES;
export const isCategory = (c: unknown): c is Category => typeof c === 'string' && c in CATEGORIES;

/** Categories a Manager may read ("operational" activity). Security, team, billing, developer and infrastructure are admin-only. */
export const OPERATIONAL: readonly Category[] = ['prospecting', 'crm', 'campaigns', 'agents', 'visibility'];

export const ACTORS = ['user', 'agent', 'automation', 'api', 'system', 'admin', 'customer'] as const;
export type ActorType = (typeof ACTORS)[number];
export const ACTOR_LABEL: Record<ActorType, string> = { user: 'Team member', agent: 'AI agent', automation: 'Automation', api: 'API / integration', system: 'RUNVAX system', admin: 'RUNVAX support', customer: 'Customer' };

interface Def { category: Category; label: string }
const d = (category: Category, label: string): Def => ({ category, label });

export const ACTIONS_CATALOG: Record<string, Def> = {
  // Team
  'org.created': d('organization', 'Organization created'), 'org.personal_created': d('organization', 'Personal workspace created'),
  'invitation.created': d('team', 'Invited a member'), 'invitation.revoked': d('team', 'Cancelled an invitation'),
  'invitation.accepted': d('team', 'Accepted an invitation'), 'invitation.accepted_by_verified_email': d('team', 'Accepted an invitation'),
  'member.role_changed': d('team', 'Changed a member’s role'), 'member.removed': d('team', 'Removed a member'), 'member.left': d('team', 'Left the organization'),
  'member.suspended': d('team', 'Suspended a member'), 'member.reactivated': d('team', 'Reactivated a member'), 'member.migrated_from_team_crm': d('team', 'Member carried over from the old team list'),
  // Security
  'auth.login': d('security', 'Signed in'), 'auth.login_failed': d('security', 'Failed sign-in attempt'), 'auth.logout': d('security', 'Signed out'),
  'auth.password_changed': d('security', 'Changed password'), 'auth.password_reset': d('security', 'Reset password'),
  'auth.security_updated': d('security', 'Updated security settings'), 'auth.sessions_revoked': d('security', 'Signed out all other sessions'),
  'auth.mfa_changed': d('security', 'Changed sign-in method (passkey / PIN)'),
  // Prospecting
  'prospect.discovered': d('prospecting', 'Discovered prospects'), 'prospect.saved': d('prospecting', 'Saved a prospect'), 'prospect.updated': d('prospecting', 'Edited a prospect'),
  'prospect.deleted': d('prospecting', 'Deleted a prospect'), 'prospect.restored': d('prospecting', 'Restored a prospect'), 'prospect.imported': d('prospecting', 'Imported prospects'),
  'prospect.exported': d('prospecting', 'Exported prospects'), 'prospect.enrich_started': d('prospecting', 'Started bulk enrichment'), 'prospect.verify_started': d('prospecting', 'Started email verification'),
  // CRM
  'crm.lead.created': d('crm', 'Created a lead'), 'crm.lead.updated': d('crm', 'Updated a lead'), 'crm.lead.assigned': d('crm', 'Assigned a lead'),
  'crm.contact.created': d('crm', 'Created a contact'), 'crm.contact.updated': d('crm', 'Updated a contact'),
  'crm.company.created': d('crm', 'Created a company'), 'crm.company.updated': d('crm', 'Updated a company'), 'crm.company.merged': d('crm', 'Merged two companies'), 'crm.filter.shared': d('crm', 'Shared a saved filter'),
  'crm.conversation.assigned': d('crm', 'Assigned a conversation'), 'crm.conversation.summarised': d('crm', 'Summarised a conversation'), 'crm.appointment.created': d('crm', 'Created an appointment'), 'crm.appointment.updated': d('crm', 'Changed an appointment'),
  'crm.task.created': d('crm', 'Created a task'), 'crm.task.completed': d('crm', 'Completed a task'), 'crm.task.updated': d('crm', 'Updated a task'), 'crm.exported': d('crm', 'Exported customer records'),
  'crm.contact.merged': d('crm', 'Merged duplicate contacts'), 'crm.contact.identity_added': d('crm', 'Added an email or phone to a contact'), 'crm.contact.identity_removed': d('crm', 'Removed an email or phone from a contact'),
  'crm.contact.erased': d('crm', 'Erased a customer for good'), 'crm.auto_erase.changed': d('crm', 'Changed automatic erasing of archived customers'),
  'crm.contact.company_changed': d('crm', 'Changed a contact’s company'), 'crm.duplicate.dismissed': d('crm', 'Marked contacts as not duplicates'),
  'crm.consent.opted_out': d('crm', 'Recorded an unsubscribe'), 'crm.consent.opted_in': d('crm', 'Switched automated email back on for a contact'),
  'crm.deal.created': d('crm', 'Added an opportunity'), 'crm.deal.updated': d('crm', 'Changed an opportunity'), 'crm.deal.moved': d('crm', 'Moved an opportunity'), 'crm.deal.removed': d('crm', 'Removed an opportunity'),
  'crm.pipeline.changed': d('crm', 'Changed a sales pipeline'), 'crm.imported': d('crm', 'Imported customer records'), 'crm.settings': d('crm', 'Changed CRM settings'),
  'crm.fields.changed': d('crm', 'Changed custom fields'), 'crm.tags.changed': d('crm', 'Renamed or removed a tag'), 'crm.reports.settings': d('crm', 'Changed report settings'), 'crm.scheduling.changed': d('crm', 'Changed scheduling settings'),
  'crm.automation.saved': d('crm', 'Saved an automation'), 'crm.automation.status': d('crm', 'Switched an automation on, off or archived it'), 'crm.automation.deleted': d('crm', 'Deleted an automation'), 'crm.automation.enrolled': d('crm', 'Added a contact to an automation'),
  'crm.automation.run_changed': d('crm', 'Paused, resumed or ended an automation for a contact'), 'crm.message.approved': d('crm', 'Approved an automated message'), 'crm.message.rejected': d('crm', 'Skipped an automated message'),
  'crm.suggestion.accepted': d('crm', 'Accepted a suggested next step'), 'crm.suggestion.dismissed': d('crm', 'Dismissed a suggested next step'), 'automation.action': d('crm', 'Automation did a step in the CRM'),
  // CRM: products, sales, money, team roles and the customer portal
  'crm.sales.settings': d('crm', 'Changed sales and document settings'), 'crm.unit.saved': d('crm', 'Saved a unit'), 'crm.product.created': d('crm', 'Added a product or service'), 'crm.product.updated': d('crm', 'Changed a product or service'),
  'crm.file.added': d('crm', 'Added a file'), 'crm.file.shared': d('crm', 'Shared a file with a customer'), 'crm.file.unshared': d('crm', 'Stopped sharing a file'), 'crm.file.removed': d('crm', 'Removed a file'),
  'crm.sale.created': d('crm', 'Recorded a sale'), 'crm.sale.updated': d('crm', 'Changed a sale'), 'crm.sale.status': d('crm', 'Changed the status of a sale'), 'crm.sale.cancelled': d('crm', 'Cancelled a sale'),
  'crm.payment.recorded': d('crm', 'Recorded a payment'), 'crm.payment.confirmed': d('crm', 'Confirmed a payment'), 'crm.payment.rejected': d('crm', 'Rejected a payment'), 'crm.payment.refunded': d('crm', 'Refunded a payment'), 'crm.payment.reversed': d('crm', 'Reversed a payment'),
  'crm.invoice.created': d('crm', 'Drafted an invoice'), 'crm.invoice.issued': d('crm', 'Issued an invoice'), 'crm.invoice.sent': d('crm', 'Sent an invoice'), 'crm.invoice.reminded': d('crm', 'Sent a payment reminder'), 'crm.invoice.due_changed': d('crm', 'Changed an invoice’s due date'), 'crm.invoice.cancelled': d('crm', 'Cancelled an invoice'), 'crm.invoice.revised': d('crm', 'Replaced an invoice with a corrected one'),
  'crm.credit.issued': d('crm', 'Issued a credit note'), 'crm.credit.cancelled': d('crm', 'Cancelled a credit note'), 'crm.credit.sent': d('crm', 'Sent a credit note'), 'crm.notice.sent': d('crm', 'Told a customer about a sale'),
  'crm.receipt.issued': d('crm', 'Issued a receipt'), 'crm.receipt.sent': d('crm', 'Sent a receipt'), 'crm.sales.exported': d('crm', 'Exported sales figures'),
  'crm.commission.rule': d('crm', 'Saved a commission rule'), 'crm.commission.approved': d('crm', 'Approved commission'), 'crm.commission.unapproved': d('crm', 'Undid a commission approval'), 'crm.commission.paid': d('crm', 'Marked commission as paid'),
  'crm.role.saved': d('team', 'Saved a sales role'), 'crm.role.removed': d('team', 'Removed a sales role'), 'crm.team.reports_to': d('team', 'Changed who a team member reports to'),
  'crm.portal.invited': d('crm', 'Invited a customer to the portal'), 'crm.portal.accepted': d('crm', 'Customer opened their portal account'), 'crm.portal.revoked': d('crm', 'Removed a customer’s portal access'), 'crm.portal.document_opened': d('crm', 'Customer opened a document in the portal'),
  // Campaigns & outreach
  'campaign.created': d('campaigns', 'Created a campaign'), 'campaign.updated': d('campaigns', 'Edited a campaign'), 'campaign.approved': d('campaigns', 'Approved a campaign'),
  'campaign.launched': d('campaigns', 'Launched a campaign'), 'campaign.deleted': d('campaigns', 'Deleted a campaign'), 'campaign.paused': d('campaigns', 'Paused a campaign'), 'campaign.resumed': d('campaigns', 'Resumed a campaign'), 'campaign.stopped': d('campaigns', 'Stopped a campaign'),
  'campaign.sender_changed': d('campaigns', 'Changed the sending identity'),
  'integration.connected': d('campaigns', 'Connected an integration'), 'integration.disconnected': d('campaigns', 'Disconnected an integration'),
  'integration.replaced': d('campaigns', 'Replaced an integration'), 'integration.tested': d('campaigns', 'Tested an integration'),
  'outreach.settings': d('campaigns', 'Changed outreach settings'),
  // AI agents
  'agent.created': d('agents', 'Created an agent'), 'agent.deployed': d('agents', 'Deployed an agent'), 'agent.paused': d('agents', 'Paused an agent'), 'agent.activated': d('agents', 'Activated an agent'),
  'agent.updated': d('agents', 'Changed an agent’s configuration'), 'agent.permissions_changed': d('agents', 'Changed an agent’s permissions'),
  'agent.knowledge_added': d('agents', 'Added a knowledge source'), 'agent.knowledge_removed': d('agents', 'Removed a knowledge source'),
  'agent.run': d('agents', 'Started an agent run'), 'agent.deleted': d('agents', 'Deleted an agent'), 'agent.acted': d('agents', 'AI agent took an action'),
  'ai.settings': d('agents', 'Changed AI settings'),
  // Visibility agent
  'seo.audit.start': d('visibility', 'Started a website scan'), 'seo.audit.done': d('visibility', 'Website scan finished'), 'seo.settings': d('visibility', 'Changed SEO settings'),
  'content.post.create': d('visibility', 'Created an article'), 'content.post.submit_review': d('visibility', 'Submitted an article for approval'), 'content.post.request_changes': d('visibility', 'Asked for changes to an article'), 'content.post.unschedule': d('visibility', 'Unscheduled an article'), 'content.post.queued': d('visibility', 'Asked for an article'), 'content.topic.added': d('visibility', 'Added an article topic'), 'content.post.generate': d('visibility', 'Article generated'), 'content.post.update': d('visibility', 'Edited an article'),
  'content.post.review': d('visibility', 'Article quality-checked'), 'content.post.approve': d('visibility', 'Approved an article'), 'content.post.publish': d('visibility', 'Published an article'),
  'content.post.archive': d('visibility', 'Archived an article'), 'content.post.unpublish': d('visibility', 'Unpublished an article'), 'content.post.schedule': d('visibility', 'Scheduled an article'),
  'content.post.failed': d('visibility', 'Scheduled article could not publish'), 'content.settings': d('visibility', 'Changed publishing automation'),
  // Developer
  'content.key.create': d('developer', 'Created an API key'), 'content.key.revoke': d('developer', 'Revoked an API key'), 'content.key.rotate': d('developer', 'Rotated an API key'),
  'apikey.permissions_changed': d('developer', 'Changed API key permissions'),
  'content.webhook.create': d('developer', 'Created a webhook'), 'content.webhook.update': d('developer', 'Changed a webhook'), 'content.webhook.delete': d('developer', 'Deleted a webhook'),
  'content.site.disconnect': d('developer', 'Disconnected a website'),
  'content.webhook.rotate': d('developer', 'Rotated a webhook secret'), 'content.webhook.disabled': d('developer', 'Webhook disabled after repeated failures'),
  'content.webhook.retry': d('developer', 'Retried a webhook delivery'), 'content.webhook.test': d('developer', 'Sent a test webhook'),
  'prospecting.list.created': d('crm', 'Created a lead list'), 'prospecting.list.updated': d('crm', 'Added prospects to a lead list'),
  'mcp.connected': d('developer', 'Connected an AI assistant'), 'mcp.revoked': d('developer', 'Disconnected an AI assistant'), 'mcp.org_withdrawn': d('developer', 'Removed an AI assistant’s access to the organization'),
  // Infrastructure
  'domain.add': d('infrastructure', 'Added a domain'), 'domain.remove': d('infrastructure', 'Removed a domain'), 'domain.verify': d('infrastructure', 'Verified a domain'),
  'domain.settings': d('infrastructure', 'Changed domain settings'),
  'dns.record.add': d('infrastructure', 'Added a DNS record'), 'dns.record.update': d('infrastructure', 'Changed a DNS record'), 'dns.record.delete': d('infrastructure', 'Deleted a DNS record'),
  'email.infra.changed': d('infrastructure', 'Changed email infrastructure'),
  // Billing
  'billing.plan_changed': d('billing', 'Plan changed'), 'billing.subscription_changed': d('billing', 'Subscription status changed'), 'billing.settings': d('billing', 'Changed billing settings'),
  'billing.payment': d('billing', 'Payment event'), 'billing.credits_adjusted': d('billing', 'Credits adjusted by an administrator'),
  // AI agents (actorType agent; actorId = the agent id, actorLabel = its name)
  'agent.task.completed': d('agents', 'Agent completed a task'), 'agent.task.failed': d('agents', 'Agent task failed'),
  'agent.lead.qualified': d('agents', 'Lead qualified'), 'agent.conversation.handled': d('agents', 'Customer conversation handled'), 'agent.handover': d('agents', 'Handed the conversation to a person'),
  'agent.enquiry.received': d('agents', 'New enquiry received'), 'agent.lead.captured': d('agents', 'Lead information captured'),
  'agent.appointment.requested': d('agents', 'Appointment requested'), 'agent.appointment.booked': d('agents', 'Appointment booked'), 'agent.appointment.moved': d('agents', 'Appointment moved'), 'agent.appointment.cancelled': d('agents', 'Appointment cancelled'),
  'agent.followup.scheduled': d('agents', 'Follow-up scheduled'), 'agent.followup.sent': d('agents', 'Follow-up sent'), 'agent.followup.stopped': d('agents', 'Follow-up stopped'), 'agent.customer.replied': d('agents', 'Customer replied'),
  'agent.search.started': d('agents', 'Prospect search started'), 'agent.companies.discovered': d('agents', 'Companies discovered'), 'agent.decision_makers.found': d('agents', 'Decision-makers identified'),
  'agent.enrichment.completed': d('agents', 'Email enrichment completed'), 'agent.verification.completed': d('agents', 'Email verification completed'), 'agent.prospects.saved': d('agents', 'Prospects saved'),
  'seo.issue.found': d('visibility', 'SEO issue discovered'),
  // Automations (actorType automation; actorId = workflow or job id)
  'automation.executed': d('crm', 'Workflow executed'), 'automation.completed': d('crm', 'Automation completed'), 'automation.failed': d('crm', 'Automation failed'),
  'automation.email_sent': d('crm', 'Scheduled email sent'), 'automation.message_sent': d('crm', 'Automatic WhatsApp or Telegram message sent'), 'crm.messages.opted_out': d('crm', 'Customer asked for no automatic messages'), 'crm.messages.opted_in': d('crm', 'Customer asked to get messages again'), 'automation.followup_triggered': d('crm', 'Follow-up triggered'), 'automation.retry': d('crm', 'Retry initiated'),
  // External applications (actorType api; actorId = the API key record id)
  'api.key.used': d('developer', 'API key used'), 'api.lead.submitted': d('developer', 'Lead submitted through the API'), 'api.content.retrieved': d('developer', 'Content retrieved through the API'),
  'webhook.delivered': d('developer', 'Webhook delivered'), 'webhook.failed': d('developer', 'Webhook delivery failed'),
  // Channels: Telegram Bot Studio (integration.* are security-stream events; telegram.* are operational)
  'integration.telegram.connected': d('agents', 'Connected a Telegram bot'), 'integration.telegram.activated': d('agents', 'Activated a Telegram bot'),
  'integration.telegram.disconnected': d('agents', 'Disconnected a Telegram bot'), 'integration.telegram.token_replaced': d('agents', 'Replaced a Telegram bot token'),
  'integration.telegram.agent_assigned': d('agents', 'Assigned an agent to a Telegram bot'), 'integration.telegram.updated': d('agents', 'Changed a Telegram bot’s settings'),
  'telegram.conversation.started': d('agents', 'New Telegram conversation'), 'telegram.lead.captured': d('agents', 'Lead captured on Telegram'),
  'telegram.takeover': d('agents', 'Team member took over a Telegram conversation'), 'telegram.released': d('agents', 'Telegram conversation handed back to the AI'),
  'telegram.webhook_failed': d('agents', 'Telegram webhook problem'), 'telegram.delivery_failed': d('agents', 'Telegram message could not be delivered'),
  // Channels: WhatsApp Bot Studio (integration.* are security-stream events; whatsapp.* are operational)
  'integration.whatsapp.connected': d('agents', 'Connected a WhatsApp Business Account'), 'integration.whatsapp.reconnected': d('agents', 'Reconnected a WhatsApp Business Account'),
  'integration.whatsapp.disconnected': d('agents', 'Disconnected a WhatsApp Business Account'),
  'integration.whatsapp.deployment_created': d('agents', 'Created a WhatsApp agent deployment'), 'integration.whatsapp.deployment_updated': d('agents', 'Changed a WhatsApp agent deployment'),
  'integration.whatsapp.deployment_activated': d('agents', 'Activated a WhatsApp agent deployment'), 'integration.whatsapp.deployment_paused': d('agents', 'Paused a WhatsApp agent deployment'),
  'integration.whatsapp.deployment_deleted': d('agents', 'Removed a WhatsApp agent deployment'), 'integration.whatsapp.agent_assigned': d('agents', 'Assigned an agent to a WhatsApp number'),
  'whatsapp.takeover': d('agents', 'Team member took over a WhatsApp conversation'), 'whatsapp.released': d('agents', 'WhatsApp conversation handed back to the AI'),
  'integration.whatsapp.templates_synced': d('agents', 'Synced WhatsApp message templates'), 'whatsapp.template.status_changed': d('agents', 'A WhatsApp template changed approval status'), 'whatsapp.template.sent': d('agents', 'Team member sent a WhatsApp template'), 'whatsapp.offboarded': d('agents', 'WhatsApp account was disconnected from RUNVAX on Meta’s side'), 'whatsapp.media.sent': d('agents', 'Team member sent a WhatsApp file'),
  'whatsapp.reauth_required': d('agents', 'WhatsApp needs to be authorized again'),
  'whatsapp.conversation.started': d('agents', 'New WhatsApp conversation'), 'whatsapp.delivery_failed': d('agents', 'WhatsApp message could not be delivered'),
  // Interventions by RUNVAX staff from the admin panel: security stream, so owners see who stepped in and why
  'org.suspended_by_admin': d('security', 'RUNVAX suspended the organization'), 'org.reactivated_by_admin': d('security', 'RUNVAX reactivated the organization'),
  'admin.webhook_disabled': d('security', 'RUNVAX switched off a webhook'), 'whatsapp.deployment_paused_by_admin': d('security', 'RUNVAX paused a WhatsApp deployment'),
  // Audit itself
  'audit.exported': d('organization', 'Exported the activity log'),
};

const PREFIX: Array<[string, Category]> = [
  ['member.', 'team'], ['invitation.', 'team'], ['auth.', 'security'], ['prospect.', 'prospecting'], ['crm.', 'crm'], ['campaign.', 'campaigns'], ['outreach.', 'campaigns'], ['integration.', 'campaigns'],
  ['agent.', 'agents'], ['ai.', 'agents'], ['seo.', 'visibility'], ['content.key', 'developer'], ['mcp.', 'developer'], ['prospecting.', 'crm'], ['content.webhook', 'developer'], ['content.site', 'developer'], ['content.', 'visibility'], ['apikey.', 'developer'], ['webhook.', 'developer'],
  ['domain.', 'infrastructure'], ['dns.', 'infrastructure'], ['email.', 'infrastructure'], ['billing.', 'billing'], ['org.', 'organization'],
];

export function categoryOf(action: string): Category {
  const hit = ACTIONS_CATALOG[action]; if (hit) return hit.category;
  return PREFIX.find(([p]) => action.startsWith(p))?.[1] ?? 'organization';
}
export function labelOf(action: string): string {
  const hit = ACTIONS_CATALOG[action]; if (hit) return hit.label;
  const t = action.replace(/[._]+/g, ' ').trim(); return t.charAt(0).toUpperCase() + t.slice(1);
}
/** Actions that belong to a category: used to build the action filter. */
export const actionsIn = (c: Category) => Object.entries(ACTIONS_CATALOG).filter(([, v]) => v.category === c).map(([k]) => k);

/**
 * Two streams share one store but not one audience: "activity" is business events (managers and above can read the operational part),
 * "security" is who got in, who exported, what keys, domains, billing and permissions changed (admins and owners only, longer retention).
 */
export type Stream = 'activity' | 'security';
const SECURITY_CATEGORIES: readonly Category[] = ['security', 'developer', 'infrastructure', 'billing'];
const SECURITY_ACTIONS = new Set(['prospect.deleted', 'prospect.exported', 'crm.exported', 'crm.contact.erased', 'crm.auto_erase.changed', 'campaign.sender_changed', 'agent.permissions_changed', 'content.settings', 'audit.exported', 'org.created']);
export function streamOf(action: string): Stream {
  const c = categoryOf(action);
  if (SECURITY_CATEGORIES.includes(c) && !action.startsWith('webhook.') && !action.startsWith('api.')) return 'security';
  return SECURITY_ACTIONS.has(action) || action.startsWith('integration.') || action.startsWith('member.') || action.startsWith('invitation.') ? 'security' : 'activity';
}
