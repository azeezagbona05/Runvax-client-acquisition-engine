import type { Prisma, PrismaClient } from '@prisma/client';
import { recordAudit, type AuditEvent } from '@/lib/audit/service';

type Db = PrismaClient | Prisma.TransactionClient;
export interface AuditInput {
  orgId: string; actorType: 'user' | 'agent' | 'system' | 'admin' | 'api' | 'automation' | 'customer'; actorId?: string | null; action: string; targetType?: string; targetId?: string; meta?: Prisma.InputJsonValue; ip?: string | null;
  actorLabel?: string | null; targetName?: string | null; description?: string; before?: unknown; after?: unknown; outcome?: 'success' | 'failure'; userAgent?: string | null; requestId?: string | null; dedupeKey?: string; run?: AuditEvent['run'];
}

/**
 * Appends one row to the org's activity log (the original entry point, kept so every existing call site keeps working).
 * New code can pass the richer fields (before / after, outcome, request id). Secrets are stripped centrally in recordAudit.
 */
export async function auditOrg(db: Db, a: AuditInput): Promise<void> {
  const e: AuditEvent = { ...a };
  await recordAudit(db, e);
}
