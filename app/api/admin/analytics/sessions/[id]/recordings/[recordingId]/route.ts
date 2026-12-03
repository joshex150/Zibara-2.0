import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { ApiError, handleApiError } from '@/lib/api';
import { recordingEvents } from '@/lib/analytics/reports';

type Context = { params: Promise<{ id: string; recordingId: string }> };

// The events go out as they're stored, already JSON, so a long recording isn't parsed and re-encoded here.
export async function GET(request: NextRequest, { params }: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const { id, recordingId } = await params;
    const events = await recordingEvents(id, recordingId);
    if (!events) throw new ApiError(404, 'This recording is no longer kept.', 'NOT_FOUND');
    return new NextResponse(`{"success":true,"data":${events}}`, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, max-age=300' } });
  } catch (error) { return handleApiError(error, 'admin.analytics.recording_failed'); }
}
