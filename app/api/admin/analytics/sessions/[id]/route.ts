import { NextRequest } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { ApiError, handleApiError, success } from '@/lib/api';
import { forgetSessions } from '@/lib/analytics/privacy';
import { sessionDetail } from '@/lib/analytics/reports';

type Context = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const detail = await sessionDetail((await params).id);
    if (!detail) throw new ApiError(404, 'This visit is no longer kept. Older visits are removed by the retention set in Settings.', 'NOT_FOUND');
    return success(detail, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return handleApiError(error, 'admin.analytics.session_failed'); }
}

export async function DELETE(request: NextRequest, { params }: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    return success(await forgetSessions([(await params).id]));
  } catch (error) { return handleApiError(error, 'admin.analytics.session_delete_failed'); }
}
