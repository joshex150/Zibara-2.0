import { NextRequest, NextResponse } from 'next/server';
import { handleApiError, success } from '@/lib/api';
import { cronAuthorized } from '@/lib/cron';
import { isServerless } from '@/lib/env';
import { drainMail, runMailTick, startMailWorker } from '@/lib/mail/worker';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

// A trigger for an external scheduler. On a long-running server the worker
// inside it does this anyway, so this only matters if that worker has
// stopped. On serverless hosts there is no worker: this sends what is queued
// and returns. With no secret set, the route doesn't exist as far as callers
// can tell.
async function handle(request: NextRequest) {
  if (!cronAuthorized(request)) {
    return NextResponse.json({ success: false, error: 'Not found.' }, { status: 404 });
  }
  try {
    if (isServerless()) return success(await drainMail(200_000));
    startMailWorker();
    return success(await runMailTick());
  } catch (error) { return handleApiError(error, 'mail.cron_tick_failed'); }
}

export const GET = handle;
export const POST = handle;
