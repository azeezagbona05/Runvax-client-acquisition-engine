import { NextRequest, NextResponse } from 'next/server';
import { requireContentAccess } from '@/lib/content/access';
import { drain } from '@/lib/content/engine';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** POST : "do my waiting jobs now". Works only on THIS organization's jobs, with a time limit. Call it from the page without waiting for the answer. */
export async function POST(req: NextRequest) {
  const a = await requireContentAccess(req, 'content.edit'); if (!a.ok) return a.response;
  return NextResponse.json(await drain({ orgId: a.orgId, budgetMs: 50_000 }));
}
