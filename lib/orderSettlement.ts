import CheckoutQuote from '@/models/CheckoutQuote';
import Coupon from '@/models/Coupon';
import Order from '@/models/Order';
import { logger } from '@/lib/logger';
import { enqueueOrderReceipt } from '@/lib/mail/orderMail';

/**
 * Queues the order confirmation and owner alert. It only writes to the queue,
 * so a payment request never waits on email or fails because of it. If even
 * this fails, the worker's sweep finds the paid order and queues it later.
 */
export async function deliverReceipt(orderId: unknown) {
  try {
    const order = await Order.findOne({ _id: orderId, paymentStatus: 'paid' }).lean();
    if (order) await enqueueOrderReceipt(order);
  } catch (error) {
    logger.error('order.receipt_failed', { orderId: String(orderId), error: error instanceof Error ? error.message : String(error) });
  }
}

export async function settleVerifiedPayment({ order, quote, transactionId, gatewayStatus, logEvent }: {
  order: { _id: unknown; orderNumber: string };
  quote: { _id: unknown; reference: string; couponId?: unknown; couponReserved?: boolean };
  transactionId: string;
  gatewayStatus: string;
  logEvent: string;
}) {
  const settleQuoteAndCoupon = async () => {
    const settledQuote = await CheckoutQuote.findOneAndUpdate(
      // A quote already written off as failed is corrected here for the same
      // reason its order is: the payment turned out to be real. Its coupon
      // reservation was released on failure, so this cannot double-consume.
      { _id: quote._id, status: { $in: ['initialized', 'failed'] } },
      { $set: { status: 'paid', couponConsumed: Boolean(quote.couponReserved) } },
      { returnDocument: 'after' },
    );
    if (settledQuote?.couponId && settledQuote.couponReserved) {
      await Coupon.updateOne(
        { _id: settledQuote.couponId, reservedCount: { $gt: 0 } },
        { $inc: { reservedCount: -1, usedCount: 1 } },
      );
    }
  };
  const existingPaid = await Order.findOne({ orderNumber: order.orderNumber, paymentStatus: 'paid' });
  if (existingPaid) {
    if (existingPaid.transactionId && existingPaid.transactionId !== transactionId) {
      throw new Error('This order is already linked to a different transaction.');
    }
    await settleQuoteAndCoupon();
    await deliverReceipt(existingPaid._id);
    return existingPaid;
  }

  const paidOrder = await Order.findOneAndUpdate(
    // 'failed' is settleable too: the money has already been verified against
    // the gateway's own API by the time this runs, so a real success outranks
    // a failure recorded locally from an abandoned earlier attempt.
    { _id: order._id, paymentStatus: { $in: ['pending', 'failed'] }, orderNumber: quote.reference },
    { $set: {
      paymentStatus: 'paid',
      orderStatus: 'processing',
      transactionId,
      gatewayStatus,
      paidAt: new Date(),
      updatedAt: new Date(),
    } },
    { returnDocument: 'after', runValidators: true },
  );
  if (!paidOrder) throw new Error('Order payment state changed before settlement.');

  await settleQuoteAndCoupon();
  logger.info(logEvent, { orderNumber: paidOrder.orderNumber, transactionId, currency: paidOrder.currency, amount: paidOrder.total });
  await deliverReceipt(paidOrder._id);
  return paidOrder;
}

/**
 * Releases what an unpaid order is holding, so removing it cannot leak a
 * coupon reservation — reservations are only ever decremented when an order
 * settles or fails, and a deleted order would do neither, slowly eating the
 * coupon's usage limit until it stopped working for everyone.
 */
export async function releaseOrderHolds(order: { quoteId?: unknown }) {
  if (!order.quoteId) return;
  const quote = await CheckoutQuote.findOneAndUpdate(
    { _id: order.quoteId, status: { $ne: 'paid' } },
    { $set: { status: 'expired', couponReserved: false } },
    { returnDocument: 'before' },
  );
  if (quote?.couponId && quote.couponReserved) {
    await Coupon.updateOne({ _id: quote.couponId, reservedCount: { $gt: 0 } }, { $inc: { reservedCount: -1 } });
  }
}

export async function failPendingPayment(reference: string, gatewayStatus: string, logEvent: string) {
  const order = await Order.findOneAndUpdate(
    { orderNumber: reference, paymentStatus: 'pending' },
    { $set: { paymentStatus: 'failed', gatewayStatus, updatedAt: new Date() } },
    { returnDocument: 'after' },
  );
  const quote = await CheckoutQuote.findOneAndUpdate(
    { reference, status: 'initialized' },
    { $set: { status: 'failed', couponReserved: false } },
    { returnDocument: 'before' },
  );
  if (quote?.couponId && quote.couponReserved) {
    await Coupon.updateOne({ _id: quote.couponId, reservedCount: { $gt: 0 } }, { $inc: { reservedCount: -1 } });
  }
  logger.info(logEvent, { orderNumber: reference, gatewayStatus, orderFound: Boolean(order) });
  return order;
}
