import CheckoutQuote from '@/models/CheckoutQuote';
import Order from '@/models/Order';
import { publicSiteUrl, requiredEnv } from '@/lib/env';
import { logger } from '@/lib/logger';
import type { GatewayCharge } from '@/lib/paymentGateways';
import { assertPaymentMatches } from '@/lib/paymentValidation';
import { failPendingPayment, settleVerifiedPayment } from '@/lib/orderSettlement';

type PaystackTransaction = {
  id: string | number;
  reference?: string;
  status?: string;
  // What the customer was actually debited. Paystack adds its own fee on top
  // of the initialized amount when the account passes transaction charges on
  // to the customer, so this is not necessarily what was asked for.
  amount?: number;
  // What the merchant asked for at initialization. Paystack reports it
  // separately precisely because `amount` moves when the customer bears fees.
  requested_amount?: number;
  fees?: number;
  currency?: string;
  gateway_response?: string;
  customer?: { email?: string };
};

export const PAYSTACK_SESSION_MINUTES = 30;

// Paystack amounts always travel in the currency subunit (kobo, cents,
// pesewas) — a factor of 100 for every currency Paystack supports. This is
// independent of the store's display digits (NGN is displayed with 0 digits
// here but is still charged in kobo).
const PAYSTACK_SUBUNIT_FACTOR = 100;

// Statuses Paystack reports for a checkout the customer will not complete.
// 'abandoned' is what a cancelled hosted checkout settles to.
const TERMINAL_FAILURE_STATUSES = ['failed', 'abandoned', 'reversed'];

// Paystack rejects an initialization whose reference it has already seen, so a
// second attempt on the same order must use a fresh reference. The first
// attempt keeps the order number, which keeps references readable and matches
// what Flutterwave sends.
export function paystackReferenceForAttempt(orderNumber: string, attempt: number) {
  return attempt > 1 ? `${orderNumber}-R${attempt}` : orderNumber;
}

/**
 * Splits a verified transaction into the two amounts settlement cares about,
 * in major units.
 *
 * `requested` is what this site asked Paystack to charge and must match the
 * order exactly. `debited` is what left the customer's account, which is
 * larger whenever the Paystack account passes its transaction charges on to
 * the customer — 3.9% + ₦100 on an international payment — and is only ever
 * checked as a floor. Reading both off `amount` would fail every payment on a
 * fee-bearing account, because `amount` is the debit, not the ask.
 */
export function paystackAmounts(data: { amount?: number; requested_amount?: number }) {
  return {
    requested: Number(data.requested_amount ?? data.amount) / PAYSTACK_SUBUNIT_FACTOR,
    debited: Number(data.amount ?? data.requested_amount) / PAYSTACK_SUBUNIT_FACTOR,
  };
}

export async function initializePaystackPayment(
  order: {
    _id: unknown;
    orderNumber: string;
    total: number;
    currency: string;
    customer: { firstName: string; lastName: string; email: string; phone: string };
  },
  reference: string,
  // Paystack charges in the currency its account settles in, which is not
  // necessarily the currency the customer shopped in.
  charge: GatewayCharge,
) {
  // The callback URL deliberately carries no query string: Paystack appends
  // its own `?trxref=…&reference=…`, and the confirmation page resolves the
  // order number from that reference via the verify endpoint.
  const response = await fetch('https://api.paystack.co/transaction/initialize', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${requiredEnv('PAYSTACK_SECRET_KEY')}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      reference,
      amount: Math.round(charge.amount * PAYSTACK_SUBUNIT_FACTOR),
      currency: charge.currency,
      email: order.customer.email,
      callback_url: `${publicSiteUrl()}/order-confirmation`,
      metadata: {
        order_id: String(order._id),
        order_number: order.orderNumber,
        customer_name: `${order.customer.firstName} ${order.customer.lastName}`,
        // What the customer saw at checkout, so a converted charge can still
        // be reconciled against the order from the Paystack dashboard.
        quoted_currency: order.currency,
        quoted_total: order.total,
        custom_fields: [
          { display_name: 'Order', variable_name: 'order_number', value: order.orderNumber },
        ],
      },
    }),
    cache: 'no-store',
    signal: AbortSignal.timeout(20_000),
  });
  const payload = await response.json() as { status?: boolean; message?: string; data?: { authorization_url?: string } };
  const link = payload.data?.authorization_url;
  if (!response.ok || payload.status !== true || !link) {
    // Paystack's own message is the useful part ("Currency not supported by
    // merchant", "Invalid key", "Duplicate Transaction Reference"), so it is
    // logged and surfaced rather than replaced with a generic failure.
    logger.warn('paystack.initialize_rejected', { reference, currency: charge.currency, status: response.status, message: payload.message });
    throw new Error(payload.message || 'Paystack could not initialize this payment.');
  }
  const url = new URL(link);
  const trustedCheckoutHost = url.hostname === 'paystack.com' || url.hostname.endsWith('.paystack.com');
  if (url.protocol !== 'https:' || !trustedCheckoutHost) {
    logger.warn('paystack.unexpected_checkout_host', { hostname: url.hostname });
    throw new Error(`Paystack returned a checkout address on an unexpected host (${url.hostname}).`);
  }
  return url.toString();
}

/**
 * Paystack has never seen this reference. A definite answer from the gateway,
 * unlike a network or credentials failure, so callers that need to know an
 * order is genuinely unpaid can rely on it.
 */
export class PaystackUnknownReferenceError extends Error {}

async function fetchPaystackTransaction(reference: string): Promise<PaystackTransaction> {
  const response = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
    headers: { Authorization: `Bearer ${requiredEnv('PAYSTACK_SECRET_KEY')}`, 'Content-Type': 'application/json' },
    cache: 'no-store',
    signal: AbortSignal.timeout(20_000),
  });
  const payload = await response.json().catch(() => ({})) as { status?: boolean; message?: string; data?: PaystackTransaction };
  if (response.status === 404) throw new PaystackUnknownReferenceError(payload.message || 'Transaction reference not found.');
  if (!response.ok || payload.status !== true || !payload.data) {
    throw new Error(payload.message || 'Payment verification failed.');
  }
  return payload.data;
}

// Retries are initialized under a suffixed reference, so an order is located by
// the reference the gateway used, falling back to the order number for first
// attempts and for orders created before retry references existed.
async function findOrderByGatewayReference(reference: string) {
  const direct = await Order.findOne({ $or: [{ paymentReference: reference }, { orderNumber: reference }] });
  if (direct) return direct;
  // Nothing points at this reference any more, but a retry was initialized
  // under `<orderNumber>-R<attempt>`: an attempt the order has since moved
  // past is still traceable back to it, which is how money paid on an earlier
  // attempt gets found. Checked only after the direct lookup, so an order
  // number that happens to end that way can never be shadowed by it.
  const retry = /^(.+)-R\d+$/.exec(reference);
  return retry ? Order.findOne({ orderNumber: retry[1] }) : null;
}

export type PaystackSettlement = {
  paymentStatus: 'paid' | 'failed' | 'pending';
  gatewayStatus: string;
  orderNumber?: string;
};

// Verifies the transaction against Paystack's API (never trusting browser or
// webhook payloads) and settles the order. Idempotent: safe to run from both
// the signed webhook and the confirmation-page redirect.
export async function settlePaystackPayment(reference: string): Promise<PaystackSettlement> {
  const data = await fetchPaystackTransaction(reference);
  const status = String(data.status || '').toLowerCase();
  const order = await findOrderByGatewayReference(reference);
  if (!order) throw new Error('No initialized order matches this payment.');

  if (status !== 'success') {
    // Only the attempt the order is currently waiting on may fail it. An
    // abandoned earlier attempt is reported by Paystack long after the
    // customer has moved on to a retry, and failing the order on its account
    // would leave the retry's own success unable to settle.
    const isCurrentAttempt = String(order.paymentReference || order.orderNumber) === reference;
    if (TERMINAL_FAILURE_STATUSES.includes(status) && isCurrentAttempt) {
      await failPendingPayment(order.orderNumber, status, 'payment.paystack_failed');
      return { paymentStatus: 'failed', gatewayStatus: status, orderNumber: order.orderNumber };
    }
    if (!isCurrentAttempt) logger.info('paystack.stale_attempt_ignored', { reference, orderNumber: order.orderNumber, status });
    return { paymentStatus: 'pending', gatewayStatus: status, orderNumber: order.orderNumber };
  }

  const quote = await CheckoutQuote.findById(order.quoteId);
  if (!quote) throw new Error('No initialized order matches this payment.');
  const { requested, debited } = paystackAmounts(data);
  const expected = {
    reference,
    // The charge is validated against what Paystack was actually asked for,
    // which is the quote total only when the quote was already priced in the
    // account's settlement currency. Orders initialized before the charge
    // was recorded fall back to the quote.
    total: Number.isFinite(Number(order.gatewayAmount)) ? Number(order.gatewayAmount) : Number(quote.total),
    currency: String(order.gatewayCurrency || quote.currency),
    // Paystack quotes every currency in its 1/100 subunit, so kobo/cents are
    // the exact unit to compare in, whatever digits the store displays.
    currencyDigits: 2,
    customerEmail: String(order.customer.email),
  };
  try {
    assertPaymentMatches(
      {
        id: data.id,
        tx_ref: data.reference,
        amount: requested,
        charged_amount: debited,
        currency: data.currency,
        customer: { email: data.customer?.email },
      },
      expected,
    );
  } catch (error) {
    // A rejected match stops a real payment from settling, so the log has to
    // name the values that disagreed rather than only that they did.
    logger.warn('paystack.transaction_mismatch', {
      reference,
      orderNumber: order.orderNumber,
      expectedTotal: expected.total,
      expectedCurrency: expected.currency,
      requestedAmount: requested,
      debitedAmount: debited,
      fees: data.fees,
      paidCurrency: data.currency,
      reason: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
  await settleVerifiedPayment({
    order,
    quote,
    // Prefixed so a Paystack transaction id can never collide with a
    // Flutterwave id in the unique transactionId index.
    transactionId: `ps_${data.id}`,
    gatewayStatus: status,
    logEvent: 'payment.paystack_settled',
  });
  return { paymentStatus: 'paid', gatewayStatus: status, orderNumber: order.orderNumber };
}

export async function failPaystackPayment(orderNumber: string, gatewayStatus: string) {
  return failPendingPayment(orderNumber, gatewayStatus, 'payment.paystack_failed');
}
