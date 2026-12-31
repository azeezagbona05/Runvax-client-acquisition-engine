import { z } from 'zod';
import { CONV_VIEWS, getConversation, listConversations, summariseConversation } from '@/lib/crm/core/conversations';
import { getAppUrl } from '@/lib/url';
import { defineTool, type ToolDef } from '../registry';
import { names, NOTICE, person } from './crm';

/** Conversations between customers and the AI receptionist or the team. Reading and summarising only: a reply reaches a real customer, so people write those in RUNVAX. */
const nul = <T extends z.ZodType>(t: T) => t.nullable();
const iso = (d: Date | number | null | undefined) => (d ? new Date(d).toISOString() : null);
const conversationId = z.string().min(1).max(40).describe('conversation_id from search_conversations.');
const day = z.iso.date().optional();
const handledBy = z.enum(['ai', 'staff', 'waiting_for_a_person', 'nobody']).describe('waiting_for_a_person: the customer asked for someone and nobody has answered. nobody: the conversation is closed.');
const FROM = { v: 'customer', a: 'ai_receptionist', s: 'team' } as const;
type Conv = { id: string; status: string; takeoverBy: string | null; handoffAt: Date | null };
const handling = (c: Conv) => (c.status !== 'open' ? 'nobody' : c.takeoverBy ? 'staff' : c.handoffAt ? 'waiting_for_a_person' : 'ai');
const link = (id: string) => `${getAppUrl()}/crm/conversations/${id}`;

export const conversationTools: ToolDef[] = [
  defineTool({
    name: 'search_conversations', title: 'Search conversations', scope: 'conversations:read', level: 'read', minRole: 'viewer',
    description: 'Conversations customers had with the AI receptionist or the team, latest first. Use view needs_person for customers waiting on a reply. query matches the customer’s name, email or phone, not the words in the messages.',
    input: { view: z.enum(CONV_VIEWS).default('all'), query: z.string().max(100).optional(), channel: z.enum(['web', 'telegram', 'whatsapp']).optional(), from: day.describe('Last message on or after this day (YYYY-MM-DD).'), to: day, limit: z.number().int().min(1).max(50).default(20), offset: z.number().int().min(0).max(10_000).default(0) },
    output: { total: z.number(), counts: z.object({ all: z.number(), open: z.number(), needs_person: z.number(), resolved: z.number() }), conversations: z.array(z.object({ conversation_id: z.string(), customer: nul(z.string()), customer_id: nul(z.string()), channel: z.string(), status: z.string(), handled_by: handledBy, waiting_for_reply: z.boolean(), assigned_to: nul(person), messages: z.number(), last_message: z.string(), last_message_at: z.string(), summary: nul(z.string()), open_in_runvax: z.string() })), notice: z.string() },
    async run(a, { actor }) {
      const r = await listConversations(actor, { status: a.view, q: a.query, channel: a.channel, from: a.from, to: a.to, limit: a.limit, offset: a.offset });
      const n = await names(actor.orgId, r.conversations.map((c) => c.assigneeId));
      return { total: r.total, counts: r.counts, notice: NOTICE, conversations: r.conversations.map((c) => ({ conversation_id: c.id, customer: c.visitorLabel, customer_id: c.contactId, channel: c.channel, status: c.status, handled_by: handling(c), waiting_for_reply: c.waiting || handling(c) === 'waiting_for_a_person', assigned_to: n(c.assigneeId), messages: c.messageCount, last_message: c.preview, last_message_at: iso(c.lastMessageAt), summary: c.summary, open_in_runvax: link(c.id) })) };
    },
  }),
  defineTool({
    name: 'get_conversation_details', title: 'Read a conversation', scope: 'conversations:read', level: 'read', minRole: 'viewer',
    description: 'One conversation: the messages in order, who the customer is, the team’s notes, and their appointments and open tasks. Replying is done by a person in RUNVAX.',
    input: { conversation_id: conversationId, limit: z.number().int().min(1).max(100).default(50).describe('How many messages, ending with the latest.'), skip_latest: z.number().int().min(0).max(5000).default(0).describe('Raise this to read further back.') },
    output: {
      conversation_id: z.string(), channel: z.string(), status: z.string(), handled_by: handledBy, assigned_to: nul(person), started_at: z.string(), summary: nul(z.string()), summary_is_out_of_date: z.boolean(),
      customer: nul(z.object({ customer_id: z.string(), name: nul(z.string()), email: nul(z.string()), phone: nul(z.string()) })), lead_id: nul(z.string()), answers: z.array(z.object({ question: z.string(), answer: z.string() })),
      messages: z.array(z.object({ from: z.enum(['customer', 'ai_receptionist', 'team']), text: z.string(), at: nul(z.string()) })), earlier_messages: z.number(),
      team_notes: z.array(z.object({ text: z.string(), at: z.string() })), appointments: z.array(z.object({ appointment_id: z.string(), service: nul(z.string()), starts_at: nul(z.string()), status: z.string() })), open_tasks: z.array(z.object({ task_id: z.string(), title: z.string(), due_at: nul(z.string()) })), open_in_runvax: z.string(), notice: z.string(),
    },
    async run(a, { actor, ref }) {
      const r = await getConversation(actor, a.conversation_id, { all: a.skip_latest + a.limit > 200 }), c = r.conversation; ref('conversation', c.id); ref('customer', r.contact?.id);
      const end = Math.max(0, r.messages.length - a.skip_latest), start = Math.max(0, end - a.limit), n = await names(actor.orgId, [c.assigneeId]);
      return {
        conversation_id: c.id, channel: c.channel, status: c.status, handled_by: handling(c), assigned_to: n(c.assigneeId), started_at: iso(c.createdAt), summary: c.summary, summary_is_out_of_date: r.summaryStale,
        customer: r.contact && { customer_id: r.contact.id, name: r.contact.name, email: r.contact.email, phone: r.contact.phone }, lead_id: r.lead?.id ?? null, answers: r.answers.map((x) => ({ question: x.q, answer: x.a })),
        messages: r.messages.slice(start, end).map((m) => ({ from: FROM[m.r], text: m.t.slice(0, 2000), at: iso(m.at) })), earlier_messages: r.earlierMessages + start,
        team_notes: r.notes.map((x) => ({ text: x.body, at: iso(x.createdAt) })), appointments: r.appointments.map((x) => ({ appointment_id: x.id, service: x.serviceName, starts_at: iso(x.startsAt), status: x.status })), open_tasks: r.tasks.map((t) => ({ task_id: t.id, title: t.title, due_at: iso(t.dueAt) })),
        open_in_runvax: link(c.id), notice: NOTICE,
      };
    },
  }),
  defineTool({
    name: 'summarise_conversation', title: 'Summarise a conversation', scope: 'conversations:update', level: 'update', minRole: 'agent', timeoutMs: 40_000,
    description: 'Have RUNVAX write a short summary and save it on the conversation for the team, replacing the old one. Uses one of the person’s daily AI uses; without AI a plain description is saved instead. To only tell the person what was said, use get_conversation_details.',
    input: { conversation_id: conversationId },
    output: { conversation_id: z.string(), summary: z.string(), written_by: z.enum(['ai', 'plain_description']), notice: z.string() },
    async run(a, ctx) {
      const r = await summariseConversation(ctx.actor, a.conversation_id); ctx.ref('conversation', a.conversation_id);
      await ctx.audit({ action: 'crm.conversation.summarised', targetType: 'conversation', targetId: a.conversation_id });
      return { conversation_id: a.conversation_id, summary: r.summary, written_by: r.source === 'ai' ? 'ai' : 'plain_description', notice: NOTICE };
    },
  }),
];
