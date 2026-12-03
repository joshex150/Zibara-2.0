import { NextResponse } from 'next/server';
import { getAnalyticsSettings } from '@/lib/analytics/settings';
import { isAdminBrowser, logIngestFailure } from '@/lib/analytics/ingest';

export const dynamic = 'force-dynamic';

// What the tracking script needs to know before it starts: whether to ask
// first, and whether this visit may be recorded. A signed-in admin is told
// tracking is off, so they see no banner and send nothing, unless Settings
// says to count admins too.
export async function GET(request: Request) {
  try {
    const settings = await getAnalyticsSettings();
    if (isAdminBrowser(request) && !settings.countAdmins) return NextResponse.json({ enabled: false }, { headers: { 'Cache-Control': 'private, no-store' } });
    const enabled = settings.enabled && !settings.storageError;
    return NextResponse.json({
      enabled,
      consentMode: settings.consentMode,
      replay: { enabled: enabled && settings.replayEnabled, sampleRate: settings.replaySampleRate },
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    logIngestFailure('analytics.config_failed', error);
    return NextResponse.json({ enabled: false }, { headers: { 'Cache-Control': 'no-store' } });
  }
}
