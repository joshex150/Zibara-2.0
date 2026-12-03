import CheckoutQuote from '@/models/CheckoutQuote';
import Order from '@/models/Order';
import { publicSiteUrl, requiredEnv } from '@/lib/env';
import { logger } from '@/lib/logger';
import { assertPaymentMatches } from '@/lib/paymentValidation';
import { failPendingPayment, settleVerifiedPayment } from '@/lib/orderSettlement';

type VerifiedTransaction = {
  id: string | number;
  tx_ref?: string;
  status?: string;
  charged_amount?: number;
  amount?: number;
  currency?: string;
  customer?: { email?: string };
};

export const FLUTTERWAVE_SESSION_MINUTES = 30;

export async function initializeFlutterwavePayment(order: {
  _id: unknown;
  orderNumber: string;
  total: number;
  currency: string;
  customer: { firstName: string; lastName: string; email: string; phone: string };
}) {
  const response = await fetch('https://api.flutterwave.com/v3/payments', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${requiredEnv('FLUTTERWAVE_SECRET_KEY')}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      tx_ref: order.orderNumber,
      amount: order.total,
      currency: order.currency,
      redirect_url: `${publicSiteUrl()}/order-confirmation?orderNumber=${encodeURIComponent(order.orderNumber)}`,
      payment_options: 'card,banktransfer,ussd',
      customer: {
        email: order.customer.email,
        phonenumber: order.customer.phone,
        name: `${order.customer.firstName} ${order.customer.lastName}`,
      },
      customizations: {
        title: 'ZIBARASTUDIO',
        description: `Payment for order ${order.orderNumber}`,
        logo: `${publicSiteUrl()}/android-chrome-512x512.png`,
      },
      meta: { order_id: String(order._id) },
      configurations: {
        session_duration: FLUTTERWAVE_SESSION_MINUTES,
        max_retry_attempt: 5,
      },
    }),
    cache: 'no-store',
    signal: AbortSignal.timeout(20_000),
  });
  const payload = await response.json() as { status?: string; message?: string; data?: { link?: string } };
  const link = payload.data?.link;
  if (!response.ok || payload.status !== 'success' || !link) {
    throw new Error(payload.message || 'Flutterwave could not initialize this payment.');
  }
  const url = new URL(link);
  // Live checkout links live on *.flutterwave.com; test-mode keys return
  // links on Flutterwave's sandbox hosts (*.dev-flutterwave.com and the
  // legacy Heroku host), which must also be accepted.
  const trustedCheckoutHost = url.hostname === 'flutterwave.com'
    || url.hostname.endsWith('.flutterwave.com')
    || url.hostname.endsWith('.flutterwave.cloud')
    || url.hostname === 'dev-flutterwave.com'
    || url.hostname.endsWith('.dev-flutterwave.com')
    || url.hostname === 'ravemodal-dev.herokuapp.com';
  if (url.protocol !== 'https:' || !trustedCheckoutHost) {
    logger.warn('flutterwave.unexpected_checkout_host', { hostname: url.hostname });
    throw new Error(`Flutterwave returned a checkout address on an unexpected host (${url.hostname}).`);
  }
  return url.toString();
}

async function fetchVerifiedTransaction(transactionId: string): Promise<VerifiedTransaction> {
  const response = await fetch(`https://api.flutterwave.com/v3/transactions/${encodeURIComponent(transactionId)}/verify`, {
    headers: { Authorization: `Bearer ${requiredEnv('FLUTTERWAVE_SECRET_KEY')}`, 'Content-Type': 'application/json' },
    cache: 'no-store',
    signal: AbortSignal.timeout(20_000),
  });
  const payload = await response.json() as { status?: string; data?: VerifiedTransaction };
  if (!response.ok || payload.status !== 'success' || payload.data?.status !== 'successful') {
    throw new Error('Payment verification failed.');
  }
  return payload.data;
}

/**
 * Resolves a Flutterwave transaction id from the reference the order was
 * initialized under. Used when settling after the fact, where the redirect
 * that would have carried `transaction_id` never arrived.
 */
export async function findFlutterwaveTransactionId(reference: string): Promise<string | null> {
  const response = await fetch(`https://api.flutterwave.com/v3/transactions/verify_by_reference?tx_ref=${encodeURIComponent(reference)}`, {
    headers: { Authorization: `Bearer ${requiredEnv('FLUTTERWAVE_SECRET_KEY')}`, 'Content-Type': 'application/json' },
    cache: 'no-store',
    signal: AbortSignal.timeout(20_000),
  });
  const payload = await response.json() as { status?: string; data?: { id?: string | number; status?: string } };
  if (!response.ok || payload.status !== 'success' || payload.data?.status !== 'successful' || !payload.data?.id) return null;
  return String(payload.data.id);
}

export async function verifyFlutterwaveTransaction(transactionId: string, expectedReference?: string) {
  const data = await fetchVerifiedTransaction(transactionId);
  const reference = String(data.tx_ref || '');
  if (!reference || (expectedReference && reference !== expectedReference)) {
    throw new Error('Payment reference does not match this order.');
  }
  const [order, quote] = await Promise.all([
    Order.findOne({ orderNumber: reference }),
    CheckoutQuote.findOne({ reference }),
  ]);
  if (!order || !quote || String(order.quoteId) !== String(quote._id)) {
    throw new Error('No initialized order matches this payment.');
  }
  assertPaymentMatches(data, {
    reference,
    total: Number(quote.total),
    currency: String(quote.currency),
    currencyDigits: Number(quote.currencyDigits || 2),
    customerEmail: String(order.customer.email),
  });
  return { data, order, quote };
}

export async function finalizeFlutterwaveWebhook(transactionId: string, expectedReference?: string) {
  const { data, order, quote } = await verifyFlutterwaveTransaction(transactionId, expectedReference);
  return settleVerifiedPayment({
    order,
    quote,
    transactionId: String(data.id),
    gatewayStatus: String(data.status || 'successful'),
    logEvent: 'payment.flutterwave_settled',
  });
}

export async function failFlutterwavePayment(reference: string, gatewayStatus: string) {
  return failPendingPayment(reference, gatewayStatus, 'payment.flutterwave_failed');
}
