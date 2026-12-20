/** CRM automation: one engine, two presets. "followup" = nurture a lead until they reply or book; "email" = a message sent because something happened (a booking, a visit, a no-show). Email only. */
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
  manual: { label: 'Started by hand on a contact', appointment: false, kinds: ['followup', 'email'] },
};
export const isTrigger = (v: unknown): v is string => typeof v === 'string' && v in TRIGGERS;

/** Things that end a run on top of the ones that always do (the customer unsubscribed, no email address, the contact was deleted or merged). */
export const STOP_RULES = ['replied', 'booked', 'converted', 'lost'] as const;
export const PRESET_STOP: Record<Kind, readonly string[]> = { followup: STOP_RULES, email: ['replied'] };

export const VARS = ['firstName', 'name', 'business', 'service', 'staffName', 'appointmentTime'] as const;

export const LIMITS = { maxSteps: 8, maxDelayDays: 90, dailyCap: 100, contactGapHours: 24, approvalExpiryDays: 7, deliverExpiryDays: 3, maxAttempts: 3, perTickRuns: 100, perTickSends: 50, subject: 200, body: 4000 } as const;

export const OPEN_RUN = ['active', 'paused'] as const;
