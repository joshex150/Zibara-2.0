import { createHash, timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { handleApiError, success } from '@/lib/api';
import { runMailTick, startMailWorker } from '@/lib/mail/worker';

export const dynamic = 'force-dynamic';

const digest = (value: string) => createHash('sha256').update(value).digest();

function authorized(request: NextRequest, secret: string): boolean {
  const provided = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') || request.headers.get('x-cron-secret') || '';
  return timingSafeEqual(digest(provided), digest(secret));
}

// An optional backup trigger for an external scheduler. The worker inside the
// server does this anyway, so this only matters if that worker has stopped. With
// no secret set, the route doesn't exist as far as callers can tell.
async function handle(request: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || !authorized(request, secret)) {
    return NextResponse.json({ success: false, error: 'Not found.' }, { status: 404 });
  }
  try {
    startMailWorker();
    return success(await runMailTick());
  } catch (error) { return handleApiError(error, 'mail.cron_tick_failed'); }
}

export const GET = handle;
export const POST = handle;
