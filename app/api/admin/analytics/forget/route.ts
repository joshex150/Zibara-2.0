import { NextRequest } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { handleApiError, parseJson, success } from '@/lib/api';
import { analyticsForgetSchema } from '@/lib/schemas';
import { forgetVisitor } from '@/lib/analytics/privacy';

export async function POST(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    return success(await forgetVisitor(await parseJson(request, analyticsForgetSchema)));
  } catch (error) { return handleApiError(error, 'admin.analytics.forget_failed'); }
}
