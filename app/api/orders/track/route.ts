import { NextRequest } from 'next/server';
import connectDB from '@/lib/mongodb';
import Order from '@/models/Order';
import { ApiError, handleApiError, parseJson, success } from '@/lib/api';
import { enforceRateLimit } from '@/lib/rateLimit';
import { trackingSchema } from '@/lib/schemas';

export async function POST(request: NextRequest) {
  try {
    await enforceRateLimit(request, 'order-tracking', 30, 10 * 60_000);
    const { orderNumber, email } = await parseJson(request, trackingSchema);
    await connectDB();

    const order = await Order.findOne({
      orderNumber,
      'customer.email': email,
    }).select('orderNumber orderStatus paymentStatus customer items subtotal productDiscount couponDiscount expressFee shipping total currency currencyDigits exchangeRate couponCode express productionMessage shippingRegion paymentMethod tracking createdAt');

    if (!order) throw new ApiError(404, 'Order not found.', 'ORDER_NOT_FOUND');
    return success(order);
  } catch (error) {
    return handleApiError(error, 'orders.tracking_failed');
  }
}
