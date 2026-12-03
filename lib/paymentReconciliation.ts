import Order from '@/models/Order';
import { logger } from '@/lib/logger';
import { type GatewayId, isGatewayConfigured } from '@/lib/paymentGateways';
import { findFlutterwaveTransactionId, finalizeFlutterwaveWebhook } from '@/lib/flutterwave';
import { PaystackUnknownReferenceError, paystackReferenceForAttempt, settlePaystackPayment } from '@/lib/paystack';

export type ReconciliationOutcome = {
  orderNumber: string;
  gateway: string;
  status: 'settled' | 'unpaid' | 'error';
  detail?: string;
};

export type ReconciliationResult = {
  checked: number;
  /** Unpaid orders left over beyond this run's batch. */
  remaining: number;
  settled: string[];
  outcomes: ReconciliationOutcome[];
};

const RECONCILE_WINDOW_DAYS = 30;
// Every reference costs a round trip to the gateway, and this runs inside one
// request, so a run is deliberately a bounded batch rather than a full sweep.
const RECONCILE_LIMIT = 25;
const MAX_REFERENCES_PER_ORDER = 3;
const CONCURRENCY = 4;

type PendingOrder = {
  orderNumber: string;
  paymentMethod?: string;
  paymentReference?: string;
  paymentAttempts?: number;
};

/**
 * Every gateway reference an order's money could be sitting under, most recent
 * attempt first. Paystack refuses a reused reference, so each retry was
 * initialized under its own — and a customer who paid on an earlier attempt is
 * exactly the case a reconciliation run exists to catch.
 */
function candidateReferences(order: PendingOrder): string[] {
  const references = new Set<string>();
  if (order.paymentReference) references.add(order.paymentReference);
  if (order.paymentMethod === 'paystack') {
    for (let attempt = Number(order.paymentAttempts || 1); attempt >= 1; attempt -= 1) {
      references.add(paystackReferenceForAttempt(order.orderNumber, attempt));
    }
  }
  references.add(order.orderNumber);
  return [...references].slice(0, MAX_REFERENCES_PER_ORDER);
}

async function settleByReference(gateway: GatewayId, reference: string): Promise<boolean> {
  if (gateway === 'paystack') {
    const result = await settlePaystackPayment(reference);
    return result.paymentStatus === 'paid';
  }
  const transactionId = await findFlutterwaveTransactionId(reference);
  if (!transactionId) return false;
  await finalizeFlutterwaveWebhook(transactionId, reference);
  return true;
}

async function reconcileOrder(order: PendingOrder): Promise<ReconciliationOutcome> {
  const gateway = order.paymentMethod as GatewayId;
  if (!isGatewayConfigured(gateway)) {
    return { orderNumber: order.orderNumber, gateway, status: 'error', detail: 'Gateway is not configured on this server.' };
  }
  let settled = false;
  // Whether the gateway gave a verdict on any reference at all, as opposed to
  // every one of them erroring out.
  let answered = false;
  let lastError = '';
  for (const reference of candidateReferences(order)) {
    try {
      settled = await settleByReference(gateway, reference);
      answered = true;
    } catch (error) {
      // "No such reference" is the normal outcome for an attempt the customer
      // abandoned, and it is a verdict from the gateway rather than a failure
      // to reach it — so it counts as an answer. Anything else means the
      // order's true state is still unknown.
      if (error instanceof PaystackUnknownReferenceError) answered = true;
      else lastError = error instanceof Error ? error.message : String(error);
    }
    if (settled) break;
  }
  if (settled) {
    logger.info('payment.reconciled', { orderNumber: order.orderNumber, gateway });
    return { orderNumber: order.orderNumber, gateway, status: 'settled' };
  }
  if (answered) return { orderNumber: order.orderNumber, gateway, status: 'unpaid' };
  return { orderNumber: order.orderNumber, gateway, status: 'error', detail: lastError || 'The gateway did not recognise this payment.' };
}

/**
 * Re-verifies unpaid orders against the gateway that took the payment and
 * settles any whose money actually went through.
 *
 * Both live settlement paths can miss: a webhook that was never configured,
 * blocked, or retried past its window, and a redirect the customer never
 * completed. Neither failure is visible from inside the site — the money is
 * simply sitting in the gateway with nothing here to match it — so this asks
 * the gateway directly. It settles through the same verified, idempotent path
 * as the webhook, and re-running it on an already-settled order is a no-op.
 */
export async function reconcilePendingPayments(options: { orderNumber?: string } = {}): Promise<ReconciliationResult> {
  const query: Record<string, unknown> = {
    paymentStatus: { $in: ['pending', 'failed'] },
    paymentMethod: { $in: ['paystack', 'flutterwave'] },
  };
  if (options.orderNumber) query.orderNumber = options.orderNumber;
  else query.createdAt = { $gte: new Date(Date.now() - RECONCILE_WINDOW_DAYS * 24 * 60 * 60 * 1_000) };

  const [orders, total] = await Promise.all([
    Order.find(query)
      .select('orderNumber paymentMethod paymentReference paymentAttempts')
      .sort({ createdAt: -1 })
      .limit(RECONCILE_LIMIT)
      .lean() as unknown as Promise<PendingOrder[]>,
    Order.countDocuments(query),
  ]);

  const outcomes: ReconciliationOutcome[] = [];
  for (let index = 0; index < orders.length; index += CONCURRENCY) {
    outcomes.push(...await Promise.all(orders.slice(index, index + CONCURRENCY).map(reconcileOrder)));
  }

  return {
    checked: orders.length,
    remaining: Math.max(0, total - orders.length),
    settled: outcomes.filter((outcome) => outcome.status === 'settled').map((outcome) => outcome.orderNumber),
    outcomes,
  };
}
