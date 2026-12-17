import type { Prisma, PrismaClient } from '@prisma/client';

type Db = PrismaClient | Prisma.TransactionClient;

export function slugify(input: string): string {
  const s = input.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
  return s || 'org';
}

/** A slug nobody holds yet: the base, then base-2, base-3 ... The unique index is still the final arbiter (callers retry on P2002). */
export async function freeSlug(db: Db, base: string): Promise<string> {
  const root = slugify(base);
  for (let i = 1; i <= 50; i++) {
    const candidate = i === 1 ? root : `${root}-${i}`;
    if (!(await db.organization.findUnique({ where: { slug: candidate }, select: { id: true } }))) return candidate;
  }
  return `${root}-${Math.random().toString(36).slice(2, 8)}`;
}
