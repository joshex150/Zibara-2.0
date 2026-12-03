import { NextRequest } from 'next/server';
import connectDB from '@/lib/mongodb';
import { createCheckoutQuote, getCommerceConfig, releaseExpiredCouponReservations, resolvePaystackCharge, serializeQuote } from '@/lib/commerce';
import { ApiError, handleApiError, parseJson, success } from '@/lib/api';
import { quoteSchema } from '@/lib/schemas';
import { enforceRateLimit } from '@/lib/rateLimit';
import { availableGateways } from '@/lib/paymentGateways';

export async function POST(request: NextRequest) {
  try {
    await enforceRateLimit(request, 'checkout-quote', 30, 10 * 60_000);
    const body = await parseJson(request, quoteSchema);
    await connectDB();
    await releaseExpiredCouponReservations();
    try {
      const quote = await createCheckoutQuote(body);
      const config = await getCommerceConfig();
      // Gateways are resolved per quote so the customer is only ever offered a
      // gateway that is switched on, configured on the server, and able to
      // price this quote. Each option carries the charge it will present, so
      // the customer sees the converted amount before leaving the site.
      const paystackCharge = await resolvePaystackCharge(quote, config);
      return success({ ...serializeQuote(quote), gateways: availableGateways(config, { paystackCharge }) });
    } catch (error) {
      throw new ApiError(400, error instanceof Error ? error.message : 'Unable to calculate checkout.', 'QUOTE_REJECTED');
    }
  } catch (error) {
    return handleApiError(error, 'checkout.quote_failed');
  }
}
