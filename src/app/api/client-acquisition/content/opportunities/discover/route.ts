import { NextRequest, NextResponse } from 'next/server';
import { requireContentAccess } from '@/lib/content/access';
import { enqueue } from '@/lib/content/jobs';
import { presentJob } from '@/lib/content/present-admin';

export const dynamic = 'force-dynamic';

/** POST : asks the agent to look for new topics. The work runs in the background; ask /jobs to see how it went. */
export async function POST(req: NextRequest) {
  const a = await requireContentAccess(req, 'content.edit'); if (!a.ok) return a.response;
  const { job, created } = await enqueue(a.orgId, 'discover', 'manual', {});
  return NextResponse.json({ job: presentJob(job), alreadyQueued: !created }, { status: created ? 202 : 200 });
}
