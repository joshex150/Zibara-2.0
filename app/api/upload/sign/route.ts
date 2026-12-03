import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { signDirectUpload } from '@/lib/imageUpload';
import { handleApiError } from '@/lib/api';
import { enforceRateLimit } from '@/lib/rateLimit';

export async function POST(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    await enforceRateLimit(request, 'admin-upload-sign', 200, 10 * 60_000);
    return NextResponse.json({ success: true, data: signDirectUpload('zibara/admin') });
  } catch (error) {
    return handleApiError(error, 'admin.upload_sign_failed');
  }
}
