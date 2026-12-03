import { NextRequest, NextResponse } from 'next/server';
import { signDirectUpload } from '@/lib/imageUpload';
import { handleApiError } from '@/lib/api';
import { enforceRateLimit } from '@/lib/rateLimit';

export async function POST(request: NextRequest) {
  try {
    await enforceRateLimit(request, 'custom-order-upload-sign', 30, 10 * 60_000);
    return NextResponse.json({ success: true, data: signDirectUpload('zibara/custom-orders') });
  } catch (error) { return handleApiError(error, 'custom_orders.upload_sign_failed'); }
}
