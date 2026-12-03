import { NextRequest } from 'next/server';
import { z } from 'zod';
import connectDB from '@/lib/mongodb';
import { requireAdmin } from '@/lib/adminAuth';
import { handleApiError, success } from '@/lib/api';
import { reconcilePendingPayments } from '@/lib/paymentReconciliation';

const reconcileSchema = z.object({ orderNumber: z.string().trim().min(4).max(100).optional() });

// Each order costs at least one round trip to its gateway, so a batch needs
// more headroom than the platform's default request budget.
export const maxDuration = 60;

// Asks Paystack and Flutterwave what actually happened to unpaid orders, and
// settles the ones whose money went through. This is the recovery path for a
// payment the gateway confirmed but neither the webhook nor the customer's
// redirect ever managed to report back.
export async function POST(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    // An empty body means "reconcile everything recent", so the request is
    // parsed leniently rather than through parseJson's strict path.
    const body = await request.json().catch(() => ({}));
    const { orderNumber } = reconcileSchema.parse(body ?? {});
    await connectDB();
    const result = await reconcilePendingPayments({ orderNumber });
    return success(result);
  } catch (error) { return handleApiError(error, 'admin.orders.reconcile_failed'); }
}
