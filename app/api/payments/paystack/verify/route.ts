import { NextRequest } from 'next/server';
import connectDB from '@/lib/mongodb';
import Order from '@/models/Order';
import { settlePaystackPayment } from '@/lib/paystack';
import { ApiError, handleApiError, parseJson, success } from '@/lib/api';
import { paystackVerifySchema } from '@/lib/schemas';
import { enforceRateLimit } from '@/lib/rateLimit';

export async function POST(request: NextRequest) {
  try {
    await enforceRateLimit(request, 'payment-verify', 12, 10 * 60_000);
    const { reference } = await parseJson(request, paystackVerifySchema);
    await connectDB();
    // The signed webhook is the primary settlement path, but finalizing here
    // too — idempotent and backed by the same server-side verification against
    // Paystack — settles the order and delivers the receipt even when the
    // webhook is delayed or misconfigured.
    try {
      const result = await settlePaystackPayment(reference);
      // orderNumber is echoed back because Paystack's redirect only carries the
      // payment reference, which differs from the order number on retries.
      return success({ verified: result.paymentStatus === 'paid', reference, orderNumber: result.orderNumber, paymentStatus: result.paymentStatus, gatewayStatus: result.gatewayStatus });
    } catch (error) {
      // A concurrent webhook may have settled the order mid-flight; report the
      // stored state instead of failing the confirmation page.
      const order = await Order.findOne({ $or: [{ paymentReference: reference }, { orderNumber: reference }], paymentStatus: 'paid' });
      if (order) return success({ verified: true, reference, orderNumber: order.orderNumber, paymentStatus: order.paymentStatus });
      throw error;
    }
  } catch (error) {
    return handleApiError(error instanceof ApiError ? error : new ApiError(400, error instanceof Error ? error.message : 'Payment verification failed.', 'PAYMENT_VERIFICATION_FAILED'), 'payment.browser_verification_failed');
  }
}
