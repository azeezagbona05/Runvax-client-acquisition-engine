import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { categoryOf, labelOf, streamOf, type ActorType } from './catalog';
import { redact } from './redact';

type Db = PrismaClient | Prisma.TransactionClient;

export interface AuditEvent {
  orgId: string;
  actorType: ActorType;
  /** The signed-in user (for `user`), a safe key id (for `api`), or null. Always derived on the server, never taken from the browser. */
  actorId?: string | null;
  /** Safe label for non-human actors: an API key prefix, an agent or job name. Never a secret. */
  actorLabel?: string | null;
  action: string;
  targetType?: string; targetId?: string; targetName?: string | null;
  description?: string;
  meta?: unknown; before?: unknown; after?: unknown;
  outcome?: 'success' | 'failure';
  /** Makes the event idempotent: a second event with the same key (a retry, a duplicate delivery) is ignored. */
  dedupeKey?: string;
  /** For AI agents: the task / execution id, whether a person had to approve, whether they did, and whether a person started it. Stored with the event. */
  run?: { id?: string; approval?: 'not_required' | 'required' | 'granted' | 'denied' | 'pending'; initiated?: 'automated' | 'manual' };
  ip?: string | null; userAgent?: string | null; requestId?: string | null;
}

export const newRequestId = () => `req_${randomUUID().replace(/-/g, '').slice(0, 24)}`;

/** Where a request came from, for the audit row. Only the first forwarded address is kept. */
export function reqMeta(req: { headers: { get(n: string): string | null } }): { ip: string | null; userAgent: string | null; requestId: string } {
  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || req.headers.get('x-real-ip') || null;
  const rid = req.headers.get('x-request-id');
  return { ip, userAgent: req.headers.get('user-agent')?.slice(0, 160) ?? null, requestId: rid && /^[\w-]{6,40}$/.test(rid) ? rid : newRequestId() };
}

/** The member's role right now, stored with the row so "Admin at the time" stays true after a later role change. */
async function roleAt(db: Db, orgId: string, userId: string): Promise<string | null> {
  try { return (await db.membership.findUnique({ where: { orgId_userId: { orgId, userId } }, select: { role: true } }))?.role ?? null; } catch { return null; }
}

/**
 * Appends one row to the organization's activity log. Pass the open transaction (`tx`) from the business write so the action and its
 * record commit or roll back together; a failure here then fails the action, so an important change can never go unrecorded.
 * Secrets are stripped from meta / before / after on the way in.
 */
export async function recordAudit(db: Db, e: AuditEvent): Promise<void> {
  const b = redact(e.before), a = redact(e.after), m = redact(e.meta);
  const role = e.actorType === 'user' && e.actorId ? await roleAt(db, e.orgId, e.actorId) : null;
  const meta = e.run ? { ...(m ?? {}), run: e.run } : m;
  // A duplicate key means this event was already recorded: that is success, not an error (and inside a transaction, we must not poison it).
  if (e.dedupeKey && (await db.orgAuditLog.findUnique({ where: { dedupeKey: e.dedupeKey.slice(0, 120) }, select: { id: true } }))) return;
  await db.orgAuditLog.create({
    data: {
      stream: streamOf(e.action), dedupeKey: e.dedupeKey?.slice(0, 120) ?? null,
      orgId: e.orgId, actorType: e.actorType, actorId: e.actorId?.slice(0, 40) ?? null, actorRole: role, actorLabel: e.actorLabel?.slice(0, 80) ?? null,
      action: e.action.slice(0, 48), category: categoryOf(e.action),
      targetType: e.targetType?.slice(0, 24), targetId: e.targetId?.slice(0, 40), targetName: e.targetName?.slice(0, 120) ?? null,
      description: (e.description ?? labelOf(e.action)).slice(0, 240),
      meta: meta as Prisma.InputJsonValue | undefined, beforeState: b as Prisma.InputJsonValue | undefined, afterState: a as Prisma.InputJsonValue | undefined,
      outcome: e.outcome ?? 'success', requestId: e.requestId?.slice(0, 40) ?? null, userAgent: e.userAgent?.slice(0, 160) ?? null, ip: e.ip?.slice(0, 45) ?? null,
    },
  });
}

/**
 * For events with no business transaction to join (a sign-in, a failed attempt, a read-only export, a webhook-driven change).
 * Retries once, then writes a structured line to the server log rather than throwing, so a logging fault never breaks the user's action.
 * Use `recordAudit(tx, …)` instead for anything where the change and the record must succeed together.
 */
export async function recordAuditSafe(db: Db, e: AuditEvent): Promise<boolean> {
  for (let i = 0; i < 2; i++) {
    try { await recordAudit(db, e); return true; } catch (err) {
      if (i === 1) console.error('[audit] event lost', JSON.stringify({ orgId: e.orgId, action: e.action, actorType: e.actorType, targetId: e.targetId, error: (err as Error).message?.slice(0, 160) }));
    }
  }
  return false;
}

/**
 * An AI agent did something. The agent is the actor (its id and name are stored), never the person who built or owns it.
 * `run.initiated` says whether a person started it or it ran by itself, and `run.approval` whether a person had to approve it.
 */
export async function recordAgentAudit(db: Db, agent: { id: string; orgId: string | null; name: string }, e: Omit<AuditEvent, 'orgId' | 'actorType' | 'actorId' | 'actorLabel'>): Promise<boolean> {
  if (!agent.orgId) return false;
  return recordAuditSafe(db, { ...e, orgId: agent.orgId, actorType: 'agent', actorId: agent.id, actorLabel: agent.name });
}
