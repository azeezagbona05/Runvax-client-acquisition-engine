/**
 * Request limits that hold across every server instance (the in-memory limiter only counts within one).
 * One atomic statement per check. If the database can't answer, the in-memory limiter is used instead,
 * so a database problem never locks everybody out.
 */
import crypto from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { rateLimit } from '@/lib/rateLimiter';

export async function sharedRateLimit(key: string, opts: { maxRequests: number; windowMs: number }): Promise<{ ok: true } | { ok: false; retryAfter: number }> {
  // Keys hold email and IP addresses: store only a digest.
  const id = crypto.createHash('sha256').update(key).digest('hex');
  try {
    const now = new Date();
    const resetAt = new Date(now.getTime() + opts.windowMs);
    const [, rows] = await prisma.$transaction([
      // `count` is assigned first: MySQL applies these left to right, so it must see the old resetAt.
      prisma.$executeRaw`INSERT INTO RateLimitBucket (\`key\`, \`count\`, resetAt) VALUES (${id}, 1, ${resetAt})
        ON DUPLICATE KEY UPDATE \`count\` = IF(resetAt <= ${now}, 1, \`count\` + 1), resetAt = IF(resetAt <= ${now}, ${resetAt}, resetAt)`,
      prisma.rateLimitBucket.findUnique({ where: { key: id } }),
    ]);
    if (Math.random() < 0.01) void prisma.rateLimitBucket.deleteMany({ where: { resetAt: { lt: now } } }).catch(() => {});
    if (!rows || rows.count <= opts.maxRequests) return { ok: true };
    return { ok: false, retryAfter: Math.max(1, Math.ceil((rows.resetAt.getTime() - now.getTime()) / 1000)) };
  } catch {
    return rateLimit(key, opts);
  }
}
