/** CRM automation: one engine, two presets. "followup" = nurture a lead until they reply or book; "email" = something done because something happened (a booking, a visit, a sale). A step either emails the customer or acts inside the CRM. */
export const KINDS = ['followup', 'email'] as const;
export type Kind = (typeof KINDS)[number];

export const TRIGGERS: Record<string, { label: string; appointment: boolean; kinds: readonly Kind[] }> = {
  lead_created: { label: 'A new lead is created', appointment: false, kinds: ['followup', 'email'] },
  lead_inactive: { label: 'A lead has gone quiet', appointment: false, kinds: ['followup'] },
  appointment_booked: { label: 'An appointment is booked or requested', appointment: true, kinds: ['email', 'followup'] },
  appointment_confirmed: { label: 'An appointment is confirmed', appointment: true, kinds: ['email'] },
  appointment_cancelled: { label: 'An appointment is cancelled', appointment: true, kinds: ['email', 'followup'] },
  appointment_completed: { label: 'An appointment is marked completed', appointment: true, kinds: ['email', 'followup'] },
  appointment_no_show: { label: 'A customer did not show up', appointment: true, kinds: ['email', 'followup'] },
  lead_qualified: { label: 'An enquiry is marked qualified', appointment: false, kinds: ['followup', 'email'] },
  deal_stage_changed: { label: 'An opportunity is added in, or moved to, another stage', appointment: false, kinds: ['followup', 'email'] },
  deal_won: { label: 'An opportunity is won', appointment: false, kinds: ['followup', 'email'] },
  deal_lost: { label: 'An opportunity is lost', appointment: false, kinds: ['followup', 'email'] },
  sale_confirmed: { label: 'A sale is confirmed', appointment: false, kinds: ['followup', 'email'] },
  payment_received: { label: 'A payment is confirmed', appointment: false, kinds: ['followup', 'email'] },
  invoice_overdue: { label: 'An invoice is overdue', appointment: false, kinds: ['followup', 'email'] },
  manual: { label: 'Started by hand on a contact', appointment: false, kinds: ['followup', 'email'] },
};
export const isTrigger = (v: unknown): v is string => typeof v === 'string' && v in TRIGGERS;

/** Things that end a run on top of the ones that always do (the customer unsubscribed, no email address, the contact was deleted or merged). */
export const STOP_RULES = ['replied', 'booked', 'converted', 'lost'] as const;
export const PRESET_STOP: Record<Kind, readonly string[]> = { followup: STOP_RULES, email: ['replied'] };

/** Steps that message the customer where they already wrote to the business. */
export const MESSAGE_MODES = ['whatsapp', 'telegram'] as const;
/** WhatsApp only: an approved template, with a value ({{variables}} allowed) for each of its blanks. Without one the step is the text in its body. */
export interface MessageConfig { templateId?: string; params?: string[] }

/** Steps that act inside the CRM. Everything else (template, ai) is an email. */
export const ACTION_MODES = ['task', 'assign', 'notify'] as const;
/** to: a member's id, 'owner' (whoever has the customer) or, for assign, 'rule' (the organization's assignment rule). */
export interface ActionConfig { to?: string; dueDays?: number | null; priority?: string }

export const VARS = ['firstName', 'name', 'business', 'service', 'staffName', 'appointmentTime'] as const;

export const LIMITS = { maxSteps: 8, maxDelayDays: 90, dailyCap: 100, contactGapHours: 24, approvalExpiryDays: 7, deliverExpiryDays: 3, maxAttempts: 3, perTickRuns: 100, perTickSends: 50, subject: 200, body: 4000, message: 1000 } as const;

export const OPEN_RUN = ['active', 'paused'] as const;
