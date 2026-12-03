import { NextRequest } from 'next/server';
import { revalidateTag } from 'next/cache';
import connectDB from '@/lib/mongodb';
import { requireAdmin } from '@/lib/adminAuth';
import { getCommerceConfig } from '@/lib/commerce';
import { handleApiError, parseJson, success } from '@/lib/api';
import { commerceConfigSchema } from '@/lib/schemas';
import { describeGateways } from '@/lib/paymentGateways';

export async function GET(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    await connectDB();
    const config = await getCommerceConfig();
    // gatewayStatus reports whether each gateway's secret is present on the
    // server so the dashboard can explain why a gateway is not reaching
    // customers. Secrets themselves are never sent to the browser.
    return success({ ...config.toObject(), gatewayStatus: describeGateways(config) });
  } catch (error) { return handleApiError(error, 'admin.commerce.read_failed'); }
}

export async function PUT(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const body = await parseJson(request, commerceConfigSchema);
    await connectDB();
    const config = await getCommerceConfig();
    config.set({ ...body, updatedAt: new Date() });
    await config.save();
    revalidateTag('commerce-config', { expire: 0 });
    return success(config);
  } catch (error) { return handleApiError(error, 'admin.commerce.update_failed'); }
}
