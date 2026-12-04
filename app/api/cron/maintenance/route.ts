import { NextResponse } from 'next/server';
import { logger } from '@/lib/logger';
import { cronAuthorized } from '@/lib/cron';
import { drainMail } from '@/lib/mail/worker';
import { ensureAnalyticsIndexes, runAnalyticsCleanup } from '@/lib/analytics/maintenance';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

// Vercel Cron calls this daily (vercel.json). It does what a long-running
// server's background loops do: sends whatever mail is still queued (retries,
// scheduled campaigns), and prunes analytics past its retention.
export async function GET(request: Request) {
  if (!cronAuthorized(request)) return NextResponse.json({ success: false, error: 'Not found.' }, { status: 404 });
  const result: Record<string, unknown> = {};
  try {
    result.mail = await drainMail(200_000);
  } catch (error) {
    result.mail = { error: error instanceof Error ? error.message : String(error) };
  }
  try {
    await ensureAnalyticsIndexes();
    result.analytics = await runAnalyticsCleanup();
  } catch (error) {
    result.analytics = { error: error instanceof Error ? error.message : String(error) };
  }
  logger.info('cron.maintenance', result);
  return NextResponse.json({ success: true, data: result }, { headers: { 'Cache-Control': 'no-store' } });
}
