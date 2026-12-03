import { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { uploadImageFromRequest } from '@/lib/imageUpload';
import { handleApiError } from '@/lib/api';
import { enforceRateLimit } from '@/lib/rateLimit';

export async function POST(request: NextRequest) {
  try {
    await enforceRateLimit(request, 'custom-order-upload', 20, 10 * 60_000);
    return NextResponse.json(await uploadImageFromRequest(request, 'zibara/custom-orders'));
  } catch (error) { return handleApiError(error, 'custom_orders.upload_failed'); }
}
