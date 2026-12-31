import { z } from 'zod';
import { automationDetail, automationSummary, listAutomations, listRuns, messageOptions, saveAutomation, setAutomationStatus } from '@/lib/crm/automation/service';
import { isAction } from '@/lib/crm/automation/actions';
import { type ActionConfig, LIMITS, type MessageConfig, STOP_RULES, TRIGGERS, VARS } from '@/lib/crm/automation/constants';
import { LEAD_SOURCES, PRIORITIES } from '@/lib/crm/core/normalize';
import { listPipelines } from '@/lib/crm/core/pipeline';
import { listServices } from '@/lib/crm/scheduling/config';
import { getSettings } from '@/lib/crm/scheduling/service';
import { prisma } from '@/lib/prisma';
import { visibleContacts } from '@/lib/crm/core/service';
import { getAppUrl } from '@/lib/url';
import { ToolError } from '../errors';
import { defineTool, type ToolContext, type ToolDef } from '../registry';
import { NOTICE } from './crm';

/**
 * The CRM's own automations and follow-ups. An assistant writes drafts, and can switch one on only as it was last read and only where a person
 * still approves every message to a customer. Turning that approval off, approving a message, archiving and deleting stay in RUNVAX.
 */
const nul = <T extends z.ZodType>(t: T) => t.nullable();
const iso = (d: Date | null | undefined) => d?.toISOString() ?? null;
const id = z.string().min(1).max(40);
const automationId = id.describe('automation_id from list_automations.');
const version = z.iso.datetime().describe('version from get_automation_details, unchanged. If the automation was changed since, nothing is done.');
const TRIGGER_IDS = Object.keys(TRIGGERS) as [string, ...string[]], TYPES = ['email', 'ai_email', 'whatsapp', 'telegram', 'task', 'assign', 'notify'] as const;
type StepType = (typeof TYPES)[number];
const STATUS = ['draft', 'active', 'paused', 'archived'] as const;

const stepIn = z.strictObject({
  type: z.enum(TYPES).describe('email: your wording. ai_email: RUNVAX writes it for each customer from instructions. whatsapp, telegram: only reaches customers who already wrote to the business there. task: add a task. assign: give the customer to a colleague, if nobody has them. notify: tell a colleague.'),
  wait_minutes: z.number().int().min(0).max(LIMITS.maxDelayDays * 1440).default(0).describe('Wait after the step before, or after the start for the first step. A day is 1440.'),
  subject: z.string().min(1).max(LIMITS.subject).optional().describe('email: the subject. task: the task. notify: what to tell them.'),
  message: z.string().min(1).max(LIMITS.body).optional().describe(`email, whatsapp, telegram: the wording; ${LIMITS.message} characters at most in a chat. task: details. ai_email: wording, with a subject, to use if the AI is unavailable. May use ${VARS.map((v) => `{{${v}}}`).join(', ')}; a message with one that is unknown for a customer is skipped.`),
  instructions: z.string().min(1).max(600).optional().describe('ai_email: what the message should achieve.'),
  person_id: id.optional().describe('task, assign, notify: user_id from list_team_members. Leave out for whoever has the customer, or for assign, the team’s own assignment rule.'),
  due_in_days: z.number().int().min(0).max(365).optional().describe('task. Default 1.'),
  priority: z.enum(PRIORITIES).optional().describe('task. Default normal.'),
  whatsapp_template_id: id.optional().describe('whatsapp: an approved template from list_automations with show_choices, in place of message. Needed to reach someone who has not written in the last 24 hours.'),
  template_values: z.array(z.string().min(1).max(300)).max(20).optional().describe('One value for each blank in the template, in order.'),
});
type StepIn = z.infer<typeof stepIn>;
const ALLOWED: Record<StepType, (keyof StepIn)[]> = { email: ['subject', 'message'], ai_email: ['subject', 'message', 'instructions'], whatsapp: ['message', 'whatsapp_template_id', 'template_values'], telegram: ['message'], task: ['subject', 'message', 'person_id', 'due_in_days', 'priority'], assign: ['person_id'], notify: ['subject', 'person_id'] };
/** What the automation service takes. A field that would do nothing is refused, so nobody believes it was saved. */
function toStep(s: StepIn, i: number) {
  const extra = (Object.keys(s) as (keyof StepIn)[]).filter((k) => s[k] !== undefined && k !== 'type' && k !== 'wait_minutes' && !ALLOWED[s.type].includes(k));
  if (extra.length) throw new ToolError('invalid_input', `Step ${i + 1}: ${s.type} does not use ${extra.join(', ')}.`);
  if (s.whatsapp_template_id && s.message) throw new ToolError('invalid_input', `Step ${i + 1}: send message or whatsapp_template_id, not both.`);
  if (s.type === 'ai_email' && !!s.message !== !!s.subject) throw new ToolError('invalid_input', `Step ${i + 1}: wording for when the AI is unavailable needs both subject and message.`);
  if (s.template_values && !s.whatsapp_template_id) throw new ToolError('invalid_input', `Step ${i + 1}: template_values needs whatsapp_template_id.`);
  const mode = s.type === 'email' ? 'template' : s.type === 'ai_email' ? 'ai' : s.type;
  const config = s.whatsapp_template_id ? { templateId: s.whatsapp_template_id, params: s.template_values ?? [] } : isAction(mode) ? { to: s.person_id, ...(s.type === 'task' ? { dueDays: s.due_in_days, priority: s.priority } : {}) } : undefined;
  return { delayMinutes: s.wait_minutes, mode, subject: s.subject, body: s.message, instructions: s.instructions, config };
}

const settingsIn = {
  only_sources: z.array(z.enum(LEAD_SOURCES)).max(12).optional().describe('lead_created, lead_inactive and lead_qualified: only leads from these sources. An empty list means all.'),
  only_service_ids: z.array(id).max(30).optional().describe('appointment triggers: only these services. An empty list means all.'),
  only_stage_ids: z.array(id).max(30).optional().describe('deal_stage_changed: only these stages. An empty list means all.'),
  quiet_days: z.number().int().min(1).max(90).optional().describe('lead_inactive: days without contact before it starts. Default 3.'),
  stop_when: z.array(z.enum(STOP_RULES)).max(4).optional().describe('End it for a customer when they reply, book, buy (converted) or are lost. Leave out for the usual ones. An opt-out always ends the messages.'),
  send_from_hour: z.number().int().min(0).max(23).optional().describe('Messages go out from this hour, in the organization’s time zone. Default 9.'),
  send_until_hour: z.number().int().min(1).max(24).optional().describe('Default 17.'),
  weekdays_only: z.boolean().optional().describe('Default true.'),
};
type SettingsIn = z.infer<z.ZodObject<typeof settingsIn>>;
interface Conditions { sources?: string[]; serviceIds?: string[]; stageIds?: string[] }
/** Conditions a trigger cannot check would stop it ever starting, so they are refused, and dropped when the trigger changes. */
function toSettings(trigger: string, a: SettingsIn, was: Conditions = {}) {
  const can = { sources: trigger.startsWith('lead_'), serviceIds: !!TRIGGERS[trigger].appointment, stageIds: trigger === 'deal_stage_changed' };
  const no = (name: string) => { throw new ToolError('invalid_input', `${name} does not apply to the trigger ${trigger}.`); };
  if (a.only_sources?.length && !can.sources) no('only_sources'); if (a.only_service_ids?.length && !can.serviceIds) no('only_service_ids');
  if (a.only_stage_ids?.length && !can.stageIds) no('only_stage_ids'); if (a.quiet_days && trigger !== 'lead_inactive') no('quiet_days');
  return {
    conditions: { ...(can.sources ? { sources: a.only_sources ?? was.sources } : {}), ...(can.serviceIds ? { serviceIds: a.only_service_ids && Array.from(new Set(a.only_service_ids)) || was.serviceIds } : {}), ...(can.stageIds ? { stageIds: a.only_stage_ids ?? was.stageIds } : {}) },
    ...(a.quiet_days ? { inactiveDays: a.quiet_days } : {}), ...(a.stop_when ? { stopOn: a.stop_when } : {}), ...(a.weekdays_only !== undefined ? { weekdaysOnly: a.weekdays_only } : {}),
    ...(a.send_from_hour !== undefined ? { windowStart: a.send_from_hour } : {}), ...(a.send_until_hour !== undefined ? { windowEnd: a.send_until_hour } : {}),
  };
}

const stepOut = z.object({ number: z.number(), type: z.enum(TYPES), wait_minutes: z.number(), subject: nul(z.string()), message: nul(z.string()), instructions: nul(z.string()), person: nul(z.string()).describe('Who the task, customer or notice goes to.'), person_id: nul(z.string()), due_in_days: nul(z.number()), priority: nul(z.string()), whatsapp_template_id: nul(z.string()), template_values: z.array(z.string()) });
const briefShape = { automation_id: z.string(), name: z.string(), status: z.enum(STATUS).describe('Only active ones run.'), starts_when: z.string(), messages_customers: z.boolean(), person_approves_messages: z.boolean().describe('False: messages go to customers without anyone looking first, except those written by AI.'), customers_in_progress: z.number(), messages_sent_last_30_days: z.number(), open_in_runvax: z.string() };
const detailShape = {
  ...briefShape, version: z.string(), trigger: z.string(), only_sources: z.array(z.string()), only_service_ids: z.array(z.string()), only_stage_ids: z.array(z.string()), quiet_days: nul(z.number()), stop_when: z.array(z.string()), steps: z.array(stepOut),
  sending_hours: z.object({ from_hour: z.number(), until_hour: z.number(), weekdays_only: z.boolean(), time_zone: z.string() }), created_at: nul(z.string()), first_switched_on_at: nul(z.string()),
  switching_on: nul(z.object({ possible_here: z.boolean(), problem: nul(z.string()), existing_leads_that_start: z.number().describe('Leads already quiet long enough, taken in over the first passes. Some may be left out, such as people who opted out.'), customers_who_continue: z.number().describe('Part way through when it was paused.'), approved_messages_waiting: z.number().describe('Already approved, so they go out once it is on, in sending hours.') })).describe('What activate_automation would set going. Null when it is already on, or archived.'),
};
const ask = 'This automation sends messages without a person approving them. An assistant can’t change it or switch it on, only a person in RUNVAX can.';
const messages = (steps: { mode: string }[]) => steps.some((s) => !isAction(s.mode));
const linkTo = (kind: string) => `${getAppUrl()}/crm/${kind === 'followup' ? 'follow-ups' : 'automations'}`;
type Row = Awaited<ReturnType<typeof listAutomations>>[number];
const brief = (r: Row) => ({ automation_id: r.id, name: r.name, status: r.status as (typeof STATUS)[number], starts_when: TRIGGERS[r.trigger]?.label ?? r.trigger, messages_customers: messages(r.steps), person_approves_messages: r.requireApproval, customers_in_progress: r.activeRuns, messages_sent_last_30_days: r.sentLast30d, open_in_runvax: linkTo(r.kind) });

async function show({ actor }: ToolContext, automation_id: string) {
  const r = await automationDetail(actor.orgId, automation_id), c = (r.conditions ?? {}) as Conditions;
  const cfgs = r.steps.map((s) => (s.config ?? {}) as ActionConfig & MessageConfig), people = cfgs.map((x) => x.to).filter((x): x is string => !!x && x !== 'owner' && x !== 'rule');
  const [team, { timezone }, templates] = await Promise.all([
    people.length ? prisma.membership.findMany({ where: { orgId: actor.orgId, status: 'active', userId: { in: people } }, select: { userId: true, user: { select: { name: true, email: true } } } }) : [],
    getSettings(actor.orgId), cfgs.some((x) => x.templateId) ? messageOptions(actor.orgId).then((m) => m.templates) : [],
  ]);
  const who = (to: string | undefined, mode: string) => (!isAction(mode) ? null : !to || to === 'owner' ? 'Whoever has the customer' : to === 'rule' ? 'The team’s assignment rule' : (team.find((m) => m.userId === to)?.user.name || team.find((m) => m.userId === to)?.user.email || 'Someone no longer on the team'));
  const blocked = !r.requireApproval && messages(r.steps), w = r.switchOn;
  return {
    ...brief(r), version: r.updatedAt.toISOString(), trigger: r.trigger, only_sources: c.sources ?? [], only_service_ids: c.serviceIds ?? [], only_stage_ids: c.stageIds ?? [], quiet_days: r.inactiveDays, stop_when: (r.stopOn as string[]) ?? [],
    steps: r.steps.map((s, i) => {
      const x = cfgs[i], type = (s.mode === 'template' ? 'email' : s.mode === 'ai' ? 'ai_email' : s.mode) as StepType, own = !!x.to && people.includes(x.to);
      return { number: i + 1, type, wait_minutes: s.delayMinutes, subject: type === 'assign' || type === 'telegram' || (type === 'whatsapp' && !x.templateId) || (type === 'ai_email' && !s.body) ? null : s.subject, message: x.templateId ? (templates.find((t) => t.id === x.templateId)?.body ?? null) : s.body || null, instructions: s.instructions, person: who(x.to, s.mode), person_id: own ? x.to! : null, due_in_days: x.dueDays ?? null, priority: x.priority ?? null, whatsapp_template_id: x.templateId ?? null, template_values: x.params ?? [] };
    }),
    sending_hours: { from_hour: r.windowStart, until_hour: r.windowEnd, weekdays_only: r.weekdaysOnly, time_zone: timezone }, created_at: iso(r.createdAt), first_switched_on_at: iso(r.activatedAt),
    switching_on: w && { possible_here: !blocked && !w.problem, problem: blocked ? ask : w.problem, existing_leads_that_start: w.existingLeads, customers_who_continue: w.continuing, approved_messages_waiting: w.approved },
  };
}
const saved = (ctx: ToolContext, r: Awaited<ReturnType<typeof saveAutomation>>) => { ctx.ref('automation', r.id); return ctx.audit({ action: 'crm.automation.saved', targetType: 'crm_automation', targetId: r.id, targetName: r.name, after: { trigger: r.trigger, requireApproval: r.requireApproval, steps: r.steps.length } }); };
const switched = (ctx: ToolContext, r: { id: string; name: string; status: string }) => ctx.audit({ action: 'crm.automation.status', targetType: 'crm_automation', targetId: r.id, targetName: r.name, after: { status: r.status } });
const RUN = { running: 'active', paused: 'paused', completed: 'completed', stopped: 'stopped' } as const;
const words = (s: string | null) => s?.replace(/_/g, ' ') ?? null;

export const automationTools: ToolDef[] = [
  defineTool({
    name: 'list_automations', title: 'List automations', scope: 'automations:read', level: 'read', minRole: 'viewer',
    description: 'The CRM’s automations and follow-ups: what starts each one, whether it is on, and how many customers are in it. Use show_choices before writing one, to see the triggers, services, stages, WhatsApp templates and which channels are connected. Campaign email sequences are not here; use list_campaigns.',
    input: { status: z.enum(['draft', 'active', 'paused']).optional(), show_choices: z.boolean().default(false) },
    output: {
      total: z.number(), automations: z.array(z.object(briefShape)), messages_waiting_for_approval: z.number().describe('Across all of them. A person approves them in RUNVAX.'),
      choices: nul(z.object({ triggers: z.array(z.object({ trigger: z.string(), starts_when: z.string() })), services: z.array(z.object({ service_id: z.string(), name: z.string() })), stages: z.array(z.object({ stage_id: z.string(), name: z.string(), pipeline: z.string() })), connected: z.object({ email: z.boolean(), whatsapp: z.boolean(), telegram: z.boolean() }), whatsapp_templates: z.array(z.object({ whatsapp_template_id: z.string(), name: z.string(), language: z.string(), text: z.string(), blanks: z.number() })) })),
    },
    async run(a, { actor }) {
      const [all, sum] = await Promise.all([listAutomations(actor.orgId), automationSummary(actor.orgId)]), rows = a.status ? all.filter((r) => r.status === a.status) : all;
      const base = { total: rows.length, automations: rows.slice(0, 100).map(brief), messages_waiting_for_approval: sum.pendingApprovals };
      if (!a.show_choices) return { ...base, choices: null };
      // listPipelines makes the first pipeline when there is none, and looking must change nothing.
      const piped = await prisma.crmPipeline.count({ where: { orgId: actor.orgId, archivedAt: null } });
      const [services, pipelines, m] = await Promise.all([listServices(actor.orgId), piped ? listPipelines(actor) : [], messageOptions(actor.orgId)]);
      return { ...base, choices: {
        triggers: Object.entries(TRIGGERS).map(([trigger, t]) => ({ trigger, starts_when: t.label })), services: services.filter((s) => s.active).map((s) => ({ service_id: s.id, name: s.name })), stages: pipelines.flatMap((p) => p.stages.map((s) => ({ stage_id: s.id, name: s.name, pipeline: p.name }))),
        connected: { email: sum.mailboxConnected, whatsapp: m.whatsapp, telegram: m.telegram }, whatsapp_templates: m.templates.map((t) => ({ whatsapp_template_id: t.id, name: t.name, language: t.language, text: t.body, blanks: t.variableCount })),
      } };
    },
  }),
  defineTool({
    name: 'get_automation_details', title: 'Read an automation', scope: 'automations:read', level: 'read', minRole: 'viewer',
    description: 'One automation in full: trigger, conditions, every step with its wording, sending hours, and what switching it on would set going. Read it before update_automation_draft or activate_automation, which need its version.',
    input: { automation_id: automationId }, output: detailShape,
    async run(a, ctx) { ctx.ref('automation', a.automation_id); return show(ctx, a.automation_id); },
  }),
  defineTool({
    name: 'create_automation_draft', title: 'Write an automation draft', scope: 'automations:create', level: 'create', minRole: 'manager', creates: true,
    description: 'Save a new automation as a draft. It stays off, and a person will approve each message before it reaches a customer. Agree the trigger, steps and wording with the person first. Do not invent prices, offers or promises. For a one-off reminder use create_crm_task.',
    input: { name: z.string().min(2).max(120), trigger: z.enum(TRIGGER_IDS).describe(`What starts it. ${Object.entries(TRIGGERS).map(([k, t]) => `${k}: ${t.label.toLowerCase()}`).join('. ')}.`), steps: z.array(stepIn).min(1).max(LIMITS.maxSteps).describe('In order.'), ...settingsIn },
    output: { ...detailShape, next_step: z.string() },
    async run(a, ctx) {
      const r = await saveAutomation(ctx.actor, null, { kind: TRIGGERS[a.trigger].kinds[0], name: a.name, trigger: a.trigger, requireApproval: true, steps: a.steps.map(toStep), ...toSettings(a.trigger, a) });
      await saved(ctx, r);
      return { ...(await show(ctx, r.id)), next_step: 'This is a draft and does nothing yet. Show the person the steps and wording. They can switch it on in RUNVAX, or ask you to with activate_automation.' };
    },
  }),
  defineTool({
    name: 'update_automation_draft', title: 'Edit an automation draft', scope: 'automations:update', level: 'update', minRole: 'manager', destructive: true,
    description: 'Change a draft that has never been switched on. Send only what changes; steps replaces the whole list, so include the ones to keep. Once an automation has been on, it is changed in RUNVAX. Show the person the change and get their agreement first.',
    input: { automation_id: automationId, version, name: z.string().min(2).max(120).optional(), trigger: z.enum(TRIGGER_IDS).optional(), steps: z.array(stepIn).min(1).max(LIMITS.maxSteps).optional().describe('The complete list, in order.'), ...settingsIn },
    output: detailShape,
    async run(a, ctx) {
      const { actor } = ctx, { automation_id, version: seen, ...change } = a; ctx.ref('automation', automation_id);
      if (!Object.values(change).some((v) => v !== undefined)) throw new ToolError('invalid_input', 'Say what to change.');
      const was = await automationDetail(actor.orgId, automation_id);
      if (was.status !== 'draft') throw new ToolError('conflict', 'This automation has already been switched on, so it can only be changed in RUNVAX. A new draft can be made with create_automation_draft.');
      if (!was.requireApproval) throw new ToolError('conflict', ask);
      const trigger = a.trigger ?? was.trigger; if (!TRIGGERS[trigger].kinds.includes(was.kind as 'email')) throw new ToolError('conflict', `This one can’t use the trigger ${trigger}. Make a new draft with create_automation_draft.`);
      await saved(ctx, await saveAutomation(actor, automation_id, { name: a.name, trigger, ...(a.steps ? { steps: a.steps.map(toStep) } : {}), ...toSettings(trigger, a, (was.conditions ?? {}) as Conditions) }, { draft: new Date(seen) }));
      return show(ctx, automation_id);
    },
  }),
  defineTool({
    name: 'activate_automation', title: 'Switch an automation on', scope: 'automations:execute', level: 'execute', minRole: 'manager', destructive: true, openWorld: true,
    description: 'Switch on a draft or paused automation. From then on it runs by itself: tasks, assignments and notices happen at once, and messages to customers wait for a person to approve them in RUNVAX. First call get_automation_details, tell the person what it does and what switching_on says will start, and get a clear yes. One that sends without approval can only be switched on in RUNVAX.',
    input: { automation_id: automationId, version },
    output: { automation_id: z.string(), name: z.string(), status: z.string(), existing_leads_that_start: z.number(), customers_who_continue: z.number(), approved_messages_waiting: z.number(), note: z.string() },
    async run(a, ctx) {
      const { actor } = ctx; ctx.ref('automation', a.automation_id);
      const was = await automationDetail(actor.orgId, a.automation_id), w = was.switchOn;
      if (!w) throw new ToolError('conflict', was.status === 'active' ? 'This automation is already on.' : 'This automation is archived. It can only be brought back in RUNVAX.');
      const talks = messages(was.steps); if (talks && !was.requireApproval) throw new ToolError('conflict', ask);
      const r = await setAutomationStatus(actor, was.id, 'activate', { seen: new Date(a.version) }); await switched(ctx, r);
      return { automation_id: r.id, name: r.name, status: r.status, existing_leads_that_start: w.existingLeads, customers_who_continue: w.continuing, approved_messages_waiting: w.approved, note: `It is on. ${talks ? `A person approves each message at ${linkTo(r.kind)} before it is sent${w.approved ? ', apart from the ones already approved' : ''}.` : 'It only does work inside the CRM and messages no customers.'}${r.trigger === 'manual' ? ' It starts only when someone adds a customer to it in RUNVAX.' : ''}` };
    },
  }),
  defineTool({
    name: 'pause_automation', title: 'Pause an automation', scope: 'automations:update', level: 'update', minRole: 'manager',
    description: 'Switch off a running automation at once. Nobody new starts and nothing more is sent; a message already on its way may still arrive. Customers part way through wait where they are and continue if it is switched on again.',
    input: { automation_id: automationId }, output: { automation_id: z.string(), name: z.string(), status: z.string(), customers_waiting: z.number() },
    async run(a, ctx) {
      const { actor } = ctx; ctx.ref('automation', a.automation_id);
      const was = await automationDetail(actor.orgId, a.automation_id); if (was.status !== 'active' && was.status !== 'paused') throw new ToolError('conflict', 'This automation is not on.');
      if (was.status === 'active') await switched(ctx, await setAutomationStatus(actor, was.id, 'pause'));
      return { automation_id: was.id, name: was.name, status: 'paused', customers_waiting: was.activeRuns };
    },
  }),
  defineTool({
    name: 'get_automation_execution_history', title: 'See what automations did', scope: 'automations:read', level: 'read', minRole: 'viewer',
    description: 'What automations did for each customer, latest first: where they are, each step’s result, and why one ended. Use it to answer “did the follow-up go out?”. Only customers this person may see are included.',
    input: { automation_id: automationId.optional(), customer_id: id.optional(), status: z.enum(['running', 'paused', 'completed', 'stopped']).optional(), limit: z.number().int().min(1).max(100).default(25) },
    output: {
      runs: z.array(z.object({
        run_id: z.string(), automation_id: z.string(), automation: z.string(), customer_id: z.string(), customer: nul(z.string()), status: z.enum(['running', 'paused', 'completed', 'stopped']), started_at: nul(z.string()), next_step_at: nul(z.string()), ended_at: nul(z.string()), ended_because: nul(z.string()),
        steps: z.array(z.object({ number: z.number(), subject: z.string(), result: z.enum(['waiting_for_approval', 'waiting_to_send', 'sent', 'done', 'in_progress', 'skipped', 'failed']).describe('sent: a message went out. done: work inside the CRM.'), written_by_ai: z.boolean(), sent_at: nul(z.string()), skipped_because: nul(z.string()) })),
      })), more: z.boolean(), notice: z.string(),
    },
    async run(a, ctx) {
      if (a.automation_id) { await automationDetail(ctx.actor.orgId, a.automation_id); ctx.ref('automation', a.automation_id); }
      if (a.customer_id && !(await prisma.crmContact.count({ where: { AND: [{ id: a.customer_id, orgId: ctx.actor.orgId, deletedAt: null }, visibleContacts(ctx.actor)] } }))) throw new ToolError('not_found', 'That customer was not found.');
      const rows = await listRuns(ctx.actor, { automationId: a.automation_id, contactId: a.customer_id, status: a.status && RUN[a.status], limit: a.limit + 1 });
      const RESULT = { pending_approval: 'waiting_for_approval', scheduled: 'waiting_to_send', sending: 'in_progress', working: 'in_progress', sent: 'sent', done: 'done', skipped: 'skipped', failed: 'failed' } as Record<string, string>;
      return {
        runs: rows.slice(0, a.limit).map((r) => ({
          run_id: r.id, automation_id: r.automationId, automation: r.automation.name, customer_id: r.contactId, customer: r.contact?.name || r.contact?.email || null, status: r.status === 'active' ? 'running' : r.status, started_at: iso(r.enrolledAt), next_step_at: iso(r.nextAt), ended_at: iso(r.endedAt), ended_because: words(r.stopReason),
          steps: r.sends.map((s) => ({ number: s.stepPosition + 1, subject: s.subject, result: RESULT[s.status] ?? 'in_progress', written_by_ai: s.aiDrafted, sent_at: iso(s.sentAt), skipped_because: words(s.skipReason) })),
        })), more: rows.length > a.limit, notice: NOTICE,
      };
    },
  }),
];
