import { PrismaClient } from '@prisma/client';
import { tunedDatabaseUrl, withRetry } from './prismaTuning';

const globalForPrisma = globalThis as unknown as { prisma: PrismaClient };

function makeClient() {
  const url = tunedDatabaseUrl(process.env.DATABASE_URL);
  const base = url && url !== process.env.DATABASE_URL ? new PrismaClient({ datasourceUrl: url }) : new PrismaClient();
  // "Couldn't connect" errors mean the query never ran, so it is safe to try again; see prismaTuning.ts.
  // Same API as a plain client (the app never uses $on/$use), so it is exposed as PrismaClient for everything that expects one.
  // Soft-deleted saved prospects (Prospect.deletedAt) are invisible to every ordinary read. A query that mentions `deletedAt` itself (the restore
  // and audit paths) is left alone, so it can still see them.
  const hideDeleted = ({ args, query }: { args: { where?: Record<string, unknown> }; query: (a: never) => Promise<unknown> }) => {
    const where = args.where ?? {};
    return query((('deletedAt' in where) ? args : { ...args, where: { ...where, deletedAt: null } }) as never);
  };
  return base.$extends({
    query: {
      prospect: { findMany: hideDeleted, findFirst: hideDeleted, findFirstOrThrow: hideDeleted, findUnique: hideDeleted, findUniqueOrThrow: hideDeleted, count: hideDeleted, groupBy: hideDeleted, aggregate: hideDeleted } as never,
      $allOperations: ({ operation, args, query }) => withRetry(() => query(args), operation),
    },
  }) as unknown as PrismaClient;
}

export const prisma = globalForPrisma.prisma ?? makeClient();

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;
