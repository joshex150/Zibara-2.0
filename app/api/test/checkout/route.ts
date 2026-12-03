import { NextRequest } from 'next/server';
import connectDB from '@/lib/mongodb';
import CheckoutQuote from '@/models/CheckoutQuote';
import Order from '@/models/Order';
import Coupon from '@/models/Coupon';
import { deliverReceipt } from '@/lib/orderSettlement';
import { ApiError, handleApiError, parseJson, success } from '@/lib/api';
import { testCheckoutSchema } from '@/lib/schemas';
import { enforceRateLimit } from '@/lib/rateLimit';

export async function POST(request: NextRequest) {
  if (process.env.NODE_ENV === 'production' || process.env.E2E_TEST_MODE !== '1') {
    return handleApiError(new ApiError(404, 'Not found.', 'NOT_FOUND'), 'test.checkout_disabled');
  }
  try {
    await enforceRateLimit(request, 'test-checkout', 20, 10 * 60_000);
    const { quoteId } = await parseJson(request, testCheckoutSchema);
    await connectDB();
    const quote: any = await CheckoutQuote.findById(quoteId);
    const order: any = quote ? await Order.findOne({ orderNumber: quote.reference }) : null;
    if (!quote || !order || quote.status !== 'initialized') throw new ApiError(400, 'Initialized quote required.', 'QUOTE_NOT_INITIALIZED');
    if (order.paymentStatus !== 'paid') {
      order.paymentStatus = 'paid'; order.orderStatus = 'processing'; order.transactionId = `TEST-${quote.reference}`;
      quote.status = 'paid'; quote.couponConsumed = Boolean(quote.couponReserved);
      if (quote.couponId && quote.couponReserved) await Coupon.updateOne({ _id: quote.couponId, reservedCount: { $gt: 0 } }, { $inc: { reservedCount: -1, usedCount: 1 } });
      await Promise.all([order.save(), quote.save()]);
      await deliverReceipt(order._id);
    }
    return success(order);
  } catch (error) {
    return handleApiError(error, 'test.checkout_failed');
  }
}
