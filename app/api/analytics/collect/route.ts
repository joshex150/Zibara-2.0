import { NextResponse } from 'next/server';
import { ingestBatch, logIngestFailure } from '@/lib/analytics/ingest';

export const dynamic = 'force-dynamic';

// Whatever happens here, the shopper's page never notices: the answer is small
// and the browser only uses it to learn its session id.
export async function POST(request: Request) {
  try {
    const { status, body } = await ingestBatch(request);
    return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    logIngestFailure('analytics.collect_failed', error);
    return NextResponse.json({ ok: false }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
