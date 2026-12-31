/**
 * "Get your first customer": the four things a new business has to do before customers can reach it and be answered. Each is ticked from what is really
 * set up, never from a click, and the guide goes when all four are done or a manager hides it.
 */
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { atLeast, can } from '@/lib/org/roles';
import { bookable } from '../scheduling/bookingPage';
import { changeCapabilities } from './capabilities';
import { CrmError, type Actor } from './service';

export type StepId = 'email' | 'door' | 'hours' | 'people';
export interface Step { id: StepId; done: boolean; /** What was found, when it is done. */ found: string | null; /** False when this person's role cannot do it. */ mine: boolean }
export interface Guide { show: boolean; hidden: boolean; done: number; steps: Step[] }

/** The ways in that are open now, in the customer's words. */
async function doors(orgId: string): Promise<string[]> {
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { legacyOwnerUserId: true } });
  const [agents, form, page, booking] = await Promise.all([
    // Older agents carry no organization: they belong to their owner's personal one, as they do when a chat reaches the CRM.
    prisma.customAgent.findMany({ where: { kind: 'assistant', status: 'active', OR: [{ orgId }, ...(org?.legacyOwnerUserId ? [{ orgId: null, userId: org.legacyOwnerUserId }] : [])] }, select: { config: true }, take: 50 }),
    prisma.campaignForm.count({ where: { orgId, status: 'published', pageId: null } }),
    prisma.campaignPage.count({ where: { orgId, status: 'published' } }),
    prisma.crmSchedulingSettings.count({ where: { orgId, bookingOn: true } }),
  ]);
  // An Internal Knowledge Agent answers the team, not customers.
  const open = agents.some((a) => (a.config as { template?: unknown } | null)?.template !== 'internal');
  return [open && 'AI Receptionist', form > 0 && 'website form', page > 0 && 'campaign page', booking > 0 && 'booking page'].filter((x): x is string => !!x);
}

export async function firstCustomerGuide(a: Actor): Promise<Guide> {
  // Only those who can act on it see it.
  if (!atLeast(a.role, 'manager')) return { show: false, hidden: false, done: 0, steps: [] };
  const [profile, mailbox, open, services, people] = await Promise.all([
    prisma.crmProfile.findUnique({ where: { orgId: a.orgId }, select: { capabilities: true } }),
    prisma.orgIntegration.findUnique({ where: { orgId_provider: { orgId: a.orgId, provider: 'mailbox' } }, select: { status: true } }),
    doors(a.orgId),
    prisma.crmService.count({ where: bookable(a.orgId, false) }),
    prisma.crmContact.count({ where: { orgId: a.orgId, deletedAt: null, mergedIntoId: null } }),
  ]);
  const hidden = !!(profile?.capabilities as { guideHidden?: unknown } | null)?.guideHidden;
  const steps: Step[] = [
    { id: 'email', done: mailbox?.status === 'connected', found: mailbox?.status === 'connected' ? 'Connected' : mailbox ? 'Needs reconnecting' : null, mine: can(a.role, 'integration.manage') },
    { id: 'door', done: open.length > 0, found: open.length ? `On: ${open.join(', ')}` : null, mine: true },
    { id: 'hours', done: services > 0, found: services ? `${services} ${services === 1 ? 'service' : 'services'} can be booked` : null, mine: true },
    { id: 'people', done: people > 0, found: people ? `${people} ${people === 1 ? 'person' : 'people'} in your CRM` : null, mine: true },
  ];
  const done = steps.filter((s) => s.done).length;
  return { show: !hidden && done < steps.length, hidden, done, steps };
}

export async function hideGuide(a: Actor, hidden: boolean): Promise<Guide> {
  if (!atLeast(a.role, 'manager')) throw new CrmError(403, 'Only managers and above can change this.');
  await changeCapabilities(a.orgId, ({ guideHidden: _, ...rest }) => (hidden ? { ...rest, guideHidden: new Date().toISOString() } : rest) as Prisma.InputJsonObject);
  return firstCustomerGuide(a);
}
