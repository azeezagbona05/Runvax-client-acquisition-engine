import { z } from 'zod';
import type { Role } from '@/lib/org/roles';
import type { Actor } from '@/lib/crm/core/service';
import type { OrgRef } from './access';
import type { Level } from './scopes';
import type { Session } from './oauth/tokens';

/**
 * How a tool is described. A tool is a thin adapter: it checks the shape of the request, calls the RUNVAX service the app itself uses, and
 * picks which fields go back. Its output schema is an allow-list: a field that is not named there never reaches the assistant.
 */
export interface ToolContext { session: Session; actor: Actor; org: OrgRef; /** When a long job should stop and report what it managed. */ deadline: number; /** Say so when only part of the job was done. */ partial: () => void; /** Records the ids a call touched, for the activity log. */ ref: (kind: string, id: string | null | undefined) => void; /** The audit entry a write leaves in the organization's own activity log. */ audit: (e: { action: string; targetType: string; targetId?: string; /** Only a thing’s name, never a customer’s. */ targetName?: string; description?: string; meta?: Record<string, unknown>; after?: Record<string, unknown> }) => Promise<void> }

export interface ToolDef {
  name: string; version: string; title: string; description: string;
  /** null: needs no permission beyond being connected. */
  scope: string | null; level: Level; minRole: Role;
  /** Creates go through the repeat guard and accept idempotency_key. */
  creates?: boolean;
  /** Changes or replaces something that was there. */
  destructive?: boolean;
  /** Can set off something outside RUNVAX (an automation that emails a customer). */
  openWorld?: boolean;
  /** Reads, but spends an allowance or a paid lookup: refused, like a change, where billing has made the organization read-only. */
  lookup?: boolean;
  /** For work that is slow by nature. Must stay under the route's maxDuration. */
  timeoutMs?: number;
  input: z.ZodObject; output: z.ZodObject;
  /** Tools that work across organizations get no actor. */
  global?: (s: Session) => Promise<object>;
  run?: (args: never, ctx: ToolContext) => Promise<object>;
}

export const orgArg = { organization_id: z.string().max(40).optional().describe('Which organization to use, from list_organizations. Leave out when only one is connected.') };
export const onceArg = { idempotency_key: z.string().min(8).max(100).optional().describe('Any unique text for this one request. Sending it again returns the first result instead of creating a second record.') };
const orgOut = { organization: z.object({ id: z.string(), name: z.string() }) };

/** Ties a tool's argument type to its schema. */
export function defineTool<I extends z.ZodRawShape, O extends z.ZodRawShape>(t: Omit<ToolDef, 'input' | 'output' | 'run' | 'global' | 'version'> & { version?: string; input: I; output: O; run: (args: z.infer<z.ZodObject<I>>, ctx: ToolContext) => Promise<object> }): ToolDef {
  return { ...t, version: t.version ?? '1.0', input: z.strictObject({ ...t.input, ...orgArg, ...(t.creates ? onceArg : {}) }), output: z.object({ ...orgOut, ...t.output, ...(t.creates ? { repeated: z.boolean().describe('True when this was a repeat and nothing new was created.') } : {}) }), run: t.run as ToolDef['run'] };
}

const schemaOf = (s: z.ZodObject, io: 'input' | 'output') => { const j = z.toJSONSchema(s, { io, unrepresentable: 'any' }) as Record<string, unknown>; delete j.$schema; return j; };

/** What tools/list says about a tool. */
export function describe(t: ToolDef) {
  const read = t.level === 'read';
  const security = [t.scope ? { type: 'oauth2', scopes: [t.scope] } : { type: 'oauth2', scopes: [] }];
  return {
    name: t.name, title: t.title, description: t.description, inputSchema: schemaOf(t.input, 'input'), outputSchema: schemaOf(t.output, 'output'),
    annotations: { title: t.title, readOnlyHint: read, destructiveHint: !read && !!t.destructive, idempotentHint: read || !t.creates, openWorldHint: !!t.openWorld },
    securitySchemes: security, _meta: { securitySchemes: security, 'runvax/version': t.version, 'runvax/permission': t.scope, 'runvax/minimumRole': t.minRole },
  };
}
