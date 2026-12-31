import { prisma } from '@/lib/prisma';
import { recordAuditSafe, newRequestId } from '@/lib/audit/service';
import { CrmError } from '@/lib/crm/core/service';
import { sharedRateLimit } from '@/lib/sharedLimit';
import { resolveActor } from './access';
import { CALLS_PER_MINUTE, LOG_KEEP_DAYS, TOOL_TIMEOUT_MS } from './config';
import { fromStatus, ToolError, type ErrorCategory } from './errors';
import { once } from './idempotency';
import type { Session } from './oauth/tokens';
import type { ToolContext, ToolDef } from './registry';

export interface ToolResult { content: { type: 'text'; text: string }[]; structuredContent?: unknown; isError?: boolean; _meta?: Record<string, unknown> }
const TIMED_OUT = Symbol('timeout');

const failure = (category: ErrorCategory, message: string): ToolResult => ({ content: [{ type: 'text', text: `${message}\n(${category})` }], isError: true, _meta: { 'runvax/error': category } });

/** Runs one tool for one connection: limit, check the request, resolve the organization, run, trim the answer, write the log. */
export async function runTool(s: Session, tool: ToolDef, rawArgs: unknown, o: { timeoutMs?: number } = {}): Promise<ToolResult> {
  const started = Date.now(), requestId = newRequestId(), timeoutMs = o.timeoutMs ?? tool.timeoutMs ?? TOOL_TIMEOUT_MS;
  const refs: Record<string, string[]> = {}; let orgId: string | null = null, partial = false;
  const log = async (status: string, error: ErrorCategory | null) => {
    await prisma.mcpCallLog.create({ data: { connectionId: s.connectionId, userId: s.userId, orgId, accountId: s.accountId, clientName: s.clientName, tool: tool.name, action: tool.level, status, error, ms: Date.now() - started, refs: Object.keys(refs).length ? refs : undefined, requestId } })
      .catch((e) => console.error('[mcp] activity not recorded', tool.name, requestId, e instanceof Error ? e.message.slice(0, 120) : 'error'));
    if (Math.random() < 0.005) void prisma.mcpCallLog.deleteMany({ where: { at: { lt: new Date(Date.now() - LOG_KEEP_DAYS * 86_400_000) } } }).catch(() => {});
  };

  try {
    const limit = await sharedRateLimit(`mcp:${s.connectionId}`, { maxRequests: CALLS_PER_MINUTE, windowMs: 60_000 });
    if (!limit.ok) throw new ToolError('rate_limited', `Too many requests. Wait ${limit.retryAfter} seconds, then continue.`);
    const parsed = tool.input.safeParse(rawArgs ?? {});
    if (!parsed.success) throw new ToolError('invalid_input', `The request was not valid. ${parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.') || 'arguments'}: ${i.message}`).join('; ')}`);
    const { organization_id, idempotency_key, ...args } = parsed.data as Record<string, unknown> & { organization_id?: string; idempotency_key?: string };

    const work = async (): Promise<object> => {
      if (tool.global) return tool.global(s);
      const { actor, org } = await resolveActor(s, organization_id, { minRole: tool.minRole, write: tool.level !== 'read' || !!tool.lookup });
      orgId = org.id;
      const ctx: ToolContext = {
        session: s, actor, org, deadline: started + timeoutMs * 0.7, partial: () => { partial = true; },
        ref: (kind, id) => { if (id && (refs[kind] ??= []).length < 50) refs[kind].push(id); },
        audit: async (e) => { await recordAuditSafe(prisma, { ...e, orgId: org.id, actorType: 'user', actorId: s.userId, actorLabel: `via ${s.clientName}`, requestId, meta: { ...e.meta, via: 'mcp', connection: s.connectionId } }); },
      };
      const where = { organization: { id: org.id, name: org.name } };
      if (!tool.creates) return { ...where, ...(await tool.run!(args as never, ctx)) };
      const r = await once({ connectionId: s.connectionId, orgId: org.id, tool: tool.name, key: idempotency_key, args, keep: () => !partial }, () => tool.run!(args as never, ctx));
      return { ...where, ...r.result, repeated: r.repeated };
    };

    let timer: NodeJS.Timeout | undefined;
    const job = work(); job.catch(() => undefined); // a late failure after a timeout is already reported
    const out = await Promise.race([job, new Promise<typeof TIMED_OUT>((r) => { timer = setTimeout(() => r(TIMED_OUT), timeoutMs); })]).finally(() => clearTimeout(timer));
    if (out === TIMED_OUT) throw new ToolError('timeout', tool.level === 'read' ? 'That took too long. Try again, or ask for less at once.' : 'That took too long, and it may still have been saved. Search for the record before trying again.');

    // Only fields named in the output schema leave the building.
    const data = tool.output.parse(JSON.parse(JSON.stringify(out)));
    await log(partial ? 'partial' : 'success', null);
    return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data };
  } catch (e) {
    const err = e instanceof ToolError ? e : e instanceof CrmError ? fromStatus(e.status, e.message) : null;
    if (!err || err.category === 'internal') console.error('[mcp]', tool.name, requestId, e instanceof Error ? e.message.slice(0, 200) : 'error');
    const category = err?.category ?? 'internal';
    await log(category === 'forbidden' || category === 'org_unavailable' || category === 'plan_restricted' ? 'denied' : 'error', category);
    return failure(category, err ? err.message : `RUNVAX could not complete that request. Try again in a moment. If it keeps happening, quote ${requestId} to support.`);
  }
}

/** A tool the person did not allow. Logged, so an owner can see an app reaching for more than it was given. */
export async function logDenied(s: Session, tool: ToolDef) {
  await prisma.mcpCallLog.create({ data: { connectionId: s.connectionId, userId: s.userId, accountId: s.accountId, clientName: s.clientName, tool: tool.name, action: tool.level, status: 'denied', error: 'permission', ms: 0, requestId: newRequestId() } }).catch(() => undefined);
}
