import type { NextRequest } from 'next/server';
import type { Filters } from '@/lib/audit/query';
import type { Surface } from '@/lib/audit/access';

/** Reads only known filter names from the query string; nothing here can name an organization or an actor identity beyond a filter value. */
export const surfaceOf = (req: NextRequest): Surface => (req.nextUrl.searchParams.get('surface') === 'security' ? 'security' : 'activity');
export function filtersOf(req: NextRequest): Filters {
  const g = (k: string) => req.nextUrl.searchParams.get(k)?.slice(0, 80) || undefined;
  return { group: g('group'), agentId: g('agentId'), actorId: g('actor'), category: g('category'), action: g('action'), targetType: g('resource'), outcome: g('outcome'), actorType: g('actorType'), from: g('from'), to: g('to'), q: g('q') };
}
