import { NextResponse } from 'next/server';
import { ingestReplay, logIngestFailure } from '@/lib/analytics/ingest';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const { status, body } = await ingestReplay(request);
    return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    logIngestFailure('analytics.replay_failed', error);
    return NextResponse.json({ ok: false }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
