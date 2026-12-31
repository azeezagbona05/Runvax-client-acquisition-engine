import crypto from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { ToolError } from './errors';

/**
 * Assistants repeat calls: a lost answer, a retry, a second pass over the same plan. A create with the same key returns the first answer.
 * Without a key, the very same request within two minutes is treated as a repeat too.
 */
const KEYED_MS = 86_400_000, REPEAT_MS = 120_000;
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const stable = (v: unknown): string => (Array.isArray(v) ? `[${v.map(stable).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(',')}}` : JSON.stringify(v) ?? 'null');

export async function once<T extends object>(p: { connectionId: string; orgId: string; tool: string; key?: string; args: unknown; /** False when only part was done: the same request may then be sent again. */ keep?: () => boolean }, run: () => Promise<T>): Promise<{ result: T; repeated: boolean }> {
  const argsHash = sha(stable(p.args));
  const id = sha([p.connectionId, p.orgId, p.tool, p.key ? `k:${p.key}` : `a:${argsHash}`].join('|'));
  const expiresAt = new Date(Date.now() + (p.key ? KEYED_MS : REPEAT_MS));
  await prisma.mcpIdempotency.deleteMany({ where: { key: id, expiresAt: { lt: new Date() } } });
  try { await prisma.mcpIdempotency.create({ data: { key: id, connectionId: p.connectionId, argsHash, expiresAt } }); }
  catch (e) {
    if ((e as { code?: string }).code !== 'P2002') throw e;
    const had = await prisma.mcpIdempotency.findUnique({ where: { key: id } });
    if (had && had.argsHash !== argsHash) throw new ToolError('conflict', 'That idempotency_key was already used for a different request. Use a new key.');
    if (!had || had.result === null) throw new ToolError('conflict', 'This request was already received, but its answer is not available: it is still being processed, or a customer was erased since. Check whether the record exists before trying again.');
    return { result: had.result as T, repeated: true };
  }
  try {
    const result = await run();
    if (p.keep && !p.keep()) await prisma.mcpIdempotency.deleteMany({ where: { key: id } });
    else await prisma.mcpIdempotency.updateMany({ where: { key: id }, data: { result: result as Prisma.InputJsonValue } });
    if (Math.random() < 0.02) void prisma.mcpIdempotency.deleteMany({ where: { expiresAt: { lt: new Date() } } }).catch(() => {});
    return { result, repeated: false };
  } catch (e) {
    await prisma.mcpIdempotency.deleteMany({ where: { key: id } }).catch(() => undefined); // it did not happen, so it may be tried again
    throw e;
  }
}

/** A stored answer can hold a customer's details. When someone is erased, the answers of every connection that has reached this organization are blanked; the row stays, so the request still cannot run twice. */
export async function forgetAnswers(db: Prisma.TransactionClient, orgId: string): Promise<void> {
  await db.mcpIdempotency.updateMany({ where: { connection: { orgs: { some: { orgId } } }, result: { not: Prisma.DbNull } }, data: { result: Prisma.DbNull } })
    .catch((e) => { if ((e as { code?: string }).code !== 'P2021') throw e; }); // migration 71 not applied: nothing was ever stored
}
/** Answers past their time, removed by the scheduled job. */
export const sweepAnswers = async (now = new Date()) => (await prisma.mcpIdempotency.deleteMany({ where: { expiresAt: { lt: now } } })).count;
