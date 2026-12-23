import { NextRequest, NextResponse } from 'next/server';
import { guardCron } from '@/lib/cron';
import { sweep } from '@/lib/telegram/inbox';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Retries Telegram deliveries a webhook could not finish. Idempotent: safe to call as often as an external scheduler likes.
export async function GET(req: NextRequest) {
  if (!guardCron(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json(await sweep());
}
