import { NextRequest } from 'next/server';
import connectDB from '@/lib/mongodb';
import CheckoutQuote from '@/models/CheckoutQuote';
import Coupon from '@/models/Coupon';
import Order from '@/models/Order';
import Product from '@/models/Product';
import { ApiError, handleApiError, parseJson, success } from '@/lib/api';
import { checkoutInitializeSchema } from '@/lib/schemas';
import { enforceRateLimit } from '@/lib/rateLimit';
import { FLUTTERWAVE_SESSION_MINUTES, initializeFlutterwavePayment } from '@/lib/flutterwave';
import { PAYSTACK_SESSION_MINUTES, initializePaystackPayment, paystackReferenceForAttempt } from '@/lib/paystack';
import { getCommerceConfig, resolvePaystackCharge } from '@/lib/commerce';
import { PAYMENT_GATEWAYS, availableGateways, gatewayLabel } from '@/lib/paymentGateways';
import { logger } from '@/lib/logger';
import { attributeOrder } from '@/lib/analytics/attribution';

type QuoteLine = {
  productId: unknown; name: string; chargedUnitPrice: number; baseUnitPrice: number;
  chargedDiscount: number; discountLabel?: string; quantity: number; size?: string;
  color?: string; image?: string;
  baseCouponDiscount?: number; chargedCouponDiscount?: number;
};

export async function POST(request: NextRequest) {
  try {
    await enforceRateLimit(request, 'checkout-initialize', 8, 10 * 60_000);
    const { quoteId, customer, gateway: requestedGateway, analytics } = await parseJson(request, checkoutInitializeSchema);
    await connectDB();
    const quote = await CheckoutQuote.findById(quoteId);
    if (!quote || quote.expiresAt <= new Date() || !['quoted', 'initialized'].includes(quote.status)) {
      throw new ApiError(409, 'Your checkout quote expired. Please refresh it.', 'QUOTE_EXPIRED');
    }
    if (customer.country.toLowerCase() !== quote.country.trim().toLowerCase()) {
      throw new ApiError(409, 'Delivery country changed. Refresh the quote.', 'QUOTE_CHANGED');
    }

    // The gateway is resolved server-side: the browser's choice is only
    // honoured when that gateway is switched on, configured, and able to
    // price this quote. A stale page never strands a customer on a gateway an
    // admin has just turned off.
    const config = await getCommerceConfig();
    const paystackCharge = await resolvePaystackCharge(quote, config);
    const gatewayOptions = availableGateways(config, { paystackCharge });
    if (!gatewayOptions.length) {
      throw new ApiError(503, `No payment method is available for ${quote.currency} right now. Please try another currency or contact us.`, 'NO_PAYMENT_GATEWAY');
    }
    const gateway = requestedGateway && gatewayOptions.some((option) => option.id === requestedGateway)
      ? requestedGateway
      : gatewayOptions[0].id;
    if (requestedGateway && requestedGateway !== gateway) {
      logger.info('checkout.gateway_substituted', { reference: quote.reference, requested: requestedGateway, used: gateway, currency: quote.currency });
    }

    const stock = await Product.find({ _id: { $in: quote.items.map((item: QuoteLine) => item.productId) } }).select('_id name inStock').lean();
    const stockMap = new Map(stock.map((product) => [String(product._id), product]));
    for (const item of quote.items as QuoteLine[]) {
      const product = stockMap.get(String(item.productId));
      if (!product || !product.inStock) throw new ApiError(409, `${item.name} is no longer in stock.`, 'OUT_OF_STOCK');
    }

    if (quote.couponId && !quote.couponReserved) {
      const coupon = await Coupon.findOneAndUpdate({
        _id: quote.couponId,
        active: true,
        $expr: { $or: [
          { $eq: [{ $ifNull: ['$usageLimit', null] }, null] },
          { $lt: [{ $add: ['$usedCount', '$reservedCount'] }, '$usageLimit'] },
        ] },
      }, { $inc: { reservedCount: 1 } }, { returnDocument: 'after' });
      if (!coupon) throw new ApiError(409, 'This coupon is no longer available.', 'COUPON_UNAVAILABLE');
      quote.couponReserved = true;
    }

    const order = await Order.findOneAndUpdate(
      { orderNumber: quote.reference },
      { $setOnInsert: {
        orderNumber: quote.reference,
        quoteId: quote._id,
        customer: { ...customer, country: quote.country },
        items: quote.items.map((item: QuoteLine) => ({
          productId: item.productId,
          name: item.name,
          price: item.chargedUnitPrice,
          basePrice: item.baseUnitPrice,
          discount: item.chargedDiscount,
          discountLabel: item.discountLabel,
          couponDiscount: item.chargedCouponDiscount || 0,
          baseCouponDiscount: item.baseCouponDiscount || 0,
          quantity: item.quantity,
          size: item.size,
          color: item.color,
          image: item.image,
        })),
        subtotal: quote.subtotal,
        baseSubtotal: quote.baseSubtotal,
        productDiscount: quote.productDiscount,
        couponDiscount: quote.couponDiscount,
        expressFee: quote.expressFee,
        shipping: quote.shipping,
        baseShipping: quote.baseShipping,
        total: quote.total,
        baseTotal: quote.baseTotal,
        currency: quote.currency,
        exchangeRate: quote.exchangeRate,
        currencyDigits: quote.currencyDigits,
        couponCode: quote.couponCode,
        express: quote.express,
        productionMessage: quote.productionMessage,
        shippingRegion: quote.shippingRegion,
        paymentMethod: gateway,
        paymentStatus: 'pending',
        orderStatus: 'pending',
      } },
      { returnDocument: 'after', upsert: true, setDefaultsOnInsert: true, runValidators: true },
    );
    if (order.paymentStatus !== 'pending') throw new ApiError(409, 'This order has already been processed.', 'ORDER_ALREADY_PROCESSED');
    // A retry reuses the order, so a box ticked or an Instagram name added on
    // the second try still counts.
    const added: Record<string, unknown> = {};
    if (customer.marketingOptIn && !order.customer?.marketingOptIn) added['customer.marketingOptIn'] = true;
    if (customer.instagram && customer.instagram !== order.customer?.instagram) added['customer.instagram'] = customer.instagram;
    if (Object.keys(added).length) {
      await Order.updateOne({ _id: order._id }, { $set: { ...added, updatedAt: new Date() } });
    }
    await attributeOrder(order._id, order.orderNumber, analytics, customer);

    const sessionMinutes = gateway === 'paystack' ? PAYSTACK_SESSION_MINUTES : FLUTTERWAVE_SESSION_MINUTES;
    quote.customer = customer;
    quote.status = 'initialized';
    quote.expiresAt = new Date(Date.now() + (sessionMinutes + 5) * 60_000);
    await quote.save();

    const testMode = process.env.NODE_ENV !== 'production' && process.env.E2E_TEST_MODE === '1';
    let paymentLink = order.paymentLink as string | undefined;
    // A stored checkout link is only reused briefly, to absorb double-submits
    // and duplicate tabs. Beyond that a fresh link is minted: gateway checkout
    // sessions expire (and cancelled ones are burned), and sending a customer
    // into a dead session bounces them straight back to the redirect URL as an
    // unpaid attempt. A link is also never reused across gateways.
    const linkAgeMs = order.paymentInitializedAt
      ? Date.now() - new Date(order.paymentInitializedAt).getTime()
      : Number.POSITIVE_INFINITY;
    const linkIsFresh = Boolean(paymentLink) && order.paymentMethod === gateway && linkAgeMs < 2 * 60_000;
    if (!testMode && !linkIsFresh) {
      // Paystack refuses a reference it has already seen, so every fresh
      // attempt on this order is initialized under its own reference.
      const attempt = Number(order.paymentAttempts || 0) + 1;
      const gatewayReference = gateway === 'paystack'
        ? paystackReferenceForAttempt(order.orderNumber, attempt)
        : order.orderNumber;
      // Flutterwave charges the quote currency directly; Paystack charges the
      // currency its account settles in, which the customer's bank converts.
      const charge = gateway === 'paystack' && paystackCharge
        ? paystackCharge
        : { currency: String(quote.currency), amount: Number(quote.total), digits: Number(quote.currencyDigits ?? 2) };
      try {
        paymentLink = gateway === 'paystack'
          ? await initializePaystackPayment(order, gatewayReference, charge)
          : await initializeFlutterwavePayment(order);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Payment initialization failed.';
        if (message.includes('not configured')) {
          const missingKey = PAYMENT_GATEWAYS.find((option) => option.id === gateway)?.secretEnv || 'the gateway secret key';
          throw new ApiError(503, `Payments are not configured on this server: ${missingKey} is missing.`, 'PAYMENTS_NOT_CONFIGURED');
        }
        throw new ApiError(502, `${gatewayLabel(gateway)} could not start this payment: ${message}`, 'PAYMENT_INIT_FAILED');
      }
      order.paymentMethod = gateway;
      order.paymentReference = gatewayReference;
      order.paymentAttempts = attempt;
      order.gatewayCurrency = charge.currency;
      order.gatewayAmount = charge.amount;
      order.paymentLink = paymentLink;
      order.paymentInitializedAt = new Date();
      await order.save();
    }

    return success({
      quoteId: String(quote._id),
      orderId: String(order._id),
      reference: quote.reference,
      amount: quote.total,
      currency: quote.currency,
      gateway,
      // What the gateway will actually put on the card, which differs from the
      // quote currency when Paystack settles in another currency.
      gatewayAmount: order.gatewayAmount ?? quote.total,
      gatewayCurrency: order.gatewayCurrency || quote.currency,
      // Differs from `reference` once a payment has been retried, and is what
      // the gateway sends back on redirect.
      paymentReference: order.paymentReference || quote.reference,
      paymentLink: paymentLink || null,
      testMode,
    });
  } catch (error) {
    return handleApiError(error, 'checkout.initialize_failed');
  }
}
