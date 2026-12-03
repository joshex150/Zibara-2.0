'use client';

import React, { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Link } from 'next-view-transitions';
import { CheckCircle, Clock3, XCircle } from 'lucide-react';
import { useCurrency } from '@/context/CurrencyContext';
import { useCart } from '@/context/CartContext';
import PageLoadingState from '@/components/PageLoadingState';
import ProductImage from '@/components/ProductImage';

interface OrderDetails {
  orderId?: string;
  _id?: string;
  orderNumber?: string;
  customer: {
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
    address: string;
    city: string;
    state: string;
    country?: string;
    zipCode?: string;
    instagram?: string;
  };
  items: Array<{
    id: string;
    name: string;
    price: number;
    size: string;
    color?: string;
    quantity: number;
    image: string;
  }>;
  total: number;
  subtotal?: number;
  productDiscount?: number;
  couponDiscount?: number;
  expressFee?: number;
  shipping?: number;
  currency: string;
  currencyDigits?: number;
  productionMessage?: string;
  paymentMethod: string;
  paymentStatus?: 'pending' | 'paid' | 'failed' | 'refunded';
}

/** What the server-side verify endpoints report back about a reference. */
type Settlement = { orderNumber?: string; paymentStatus?: 'pending' | 'paid' | 'failed'; verified?: boolean };

type TrackedOrder = Omit<OrderDetails, 'items'> & {
  _id?: string;
  items: Array<OrderDetails['items'][number] & { productId?: { _id?: string } | string }>;
};

const METHOD_LABELS: Record<string, string> = { flutterwave: 'Flutterwave', paystack: 'Paystack', test: 'Test Checkout' };

function normalizeTrackedOrder(order: TrackedOrder): OrderDetails {
  return {
    ...order,
    orderId: order._id,
    items: order.items.map((item) => ({
      id: typeof item.productId === 'string' ? item.productId : item.productId?._id || item.id || '',
      name: item.name,
      price: item.price,
      quantity: item.quantity,
      size: item.size,
      color: item.color,
      image: item.image,
    })),
    currency: order.currency || 'USD',
    paymentMethod: METHOD_LABELS[order.paymentMethod?.toLowerCase?.() || ''] || order.paymentMethod || 'Flutterwave',
  };
}

function OrderConfirmationContent() {
  const [orderDetails, setOrderDetails] = useState<OrderDetails | null>(null);
  // What the server made of the gateway reference, kept separately because it
  // resolves even when this browser cannot identify the customer.
  const [verifiedPayment, setVerifiedPayment] = useState<Settlement | null>(null);
  const [resolvingOrder, setResolvingOrder] = useState(true);
  const [settlementWaitOver, setSettlementWaitOver] = useState(false);
  const [lookupError, setLookupError] = useState('');
  const searchParams = useSearchParams();
  const { clearCart } = useCart();
  // Paystack redirects back with `trxref`/`reference`, which is the order
  // number itself; the transaction is then verified server-side by reference.
  const paystackReference = searchParams.get('trxref') || searchParams.get('reference') || '';
  const orderNumberParam = searchParams.get('orderNumber') || searchParams.get('tx_ref') || paystackReference || '';
  const transactionId = searchParams.get('transaction_id') || '';
  const emailParam = searchParams.get('email') || '';
  // Flutterwave appends `status` when it redirects back. Only an explicit
  // success signal earns the settlement-polling treatment; cancelled, failed,
  // or expired sessions (and plain visits) must never look like a confirmed
  // or in-flight payment. The server-tracked order remains the authority for
  // what is actually shown as paid. A Paystack redirect carrying a reference
  // is treated the same way as a success assertion: the synchronous verify
  // below resolves cancelled/failed transactions to a failed order before the
  // first status check, so they still land on the failure screen immediately.
  const statusParam = (searchParams.get('status') || '').toLowerCase();
  const gatewayAssertedFailure = ['cancelled', 'canceled', 'failed'].includes(statusParam);
  const gatewayAssertedSuccess = !gatewayAssertedFailure
    && (statusParam === 'successful' || statusParam === 'completed' || Boolean(transactionId) || Boolean(paystackReference));

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();

    const fetchOrder = async () => {
      let orderNumber = orderNumberParam;
      let email = emailParam.trim().toLowerCase();
      let cachedOrder: OrderDetails | null = null;

      try {
        const pending = JSON.parse(sessionStorage.getItem('pendingOrderLookup') || 'null') as { orderNumber?: string; paymentReference?: string; email?: string } | null;
        // A retried payment redirects back under its own reference, so the
        // stored lookup matches on either the order number or that reference.
        if (pending && (!orderNumber || pending.orderNumber === orderNumber || pending.paymentReference === orderNumber)) {
          orderNumber = pending.orderNumber || orderNumber;
          email ||= pending.email || '';
        }
      } catch {
        sessionStorage.removeItem('pendingOrderLookup');
      }

      const savedOrder = localStorage.getItem('lastOrder');
      if (savedOrder) {
        try {
          const parsed = JSON.parse(savedOrder) as OrderDetails;
          const parsedNumber = parsed.orderNumber || parsed.orderId || parsed._id;
          if ((!orderNumber || parsedNumber === orderNumber) && (!email || parsed.customer?.email?.toLowerCase() === email)) {
            cachedOrder = parsed;
            orderNumber ||= parsedNumber || '';
            email ||= parsed.customer?.email?.toLowerCase() || '';
          }
          if (!cancelled && cachedOrder && cachedOrder.paymentStatus === 'paid') {
            setOrderDetails(parsed);
            setResolvingOrder(false);
          }
        } catch {
          localStorage.removeItem('lastOrder');
        }
      }

      // Settlement runs before anything that depends on knowing who the
      // customer is. It is finalized server-side from the gateway's own
      // reference, so a browser that lost its checkout session — a different
      // device, a cleared tab, a link opened later — must still be able to
      // trigger it rather than leaving a real payment to the webhook alone.
      let settlement: Settlement | null = null;
      if (!gatewayAssertedFailure && (transactionId || paystackReference)) {
        try {
          const verifyResponse = await fetch(transactionId ? '/api/payments/flutterwave/verify' : '/api/payments/paystack/verify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(transactionId
              ? { transactionId, reference: orderNumber || paystackReference }
              : { reference: paystackReference }),
            signal: controller.signal,
          });
          const verifyPayload = await verifyResponse.json();
          if (verifyPayload?.success && verifyPayload.data) {
            settlement = verifyPayload.data as Settlement;
            // A retried payment carries a suffixed reference, so the order
            // number comes back from the server rather than the redirect URL.
            if (settlement.orderNumber) orderNumber = settlement.orderNumber;
          }
        } catch {
          // The signed webhook remains authoritative; tracking below reports its state.
        }
        if (!cancelled && settlement) setVerifiedPayment(settlement);
      }

      if (!orderNumber || !email) {
        if (!cancelled) {
          // A verified payment still confirms itself without the email: the
          // order is settled and the receipt sent, so the customer is told
          // that rather than that their order could not be found.
          setLookupError(settlement?.paymentStatus === 'paid'
            ? ''
            : 'We could not securely identify this order. Use the tracking page with your order number and email.');
          setResolvingOrder(false);
        }
        return;
      }

      // Settlement polling is reserved for redirects that asserted success;
      // anything else gets a single status check so an unpaid order is shown
      // as such immediately instead of pretending to process for 30 seconds.
      const maxAttempts = gatewayAssertedSuccess ? 16 : 1;
      for (let attempt = 0; attempt < maxAttempts && !cancelled; attempt += 1) {
        try {
          const response = await fetch('/api/orders/track', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ orderNumber, email }),
            cache: 'no-store',
            signal: controller.signal,
          });
          const payload = await response.json();
          if (!response.ok || !payload?.success) throw new Error(payload?.error || 'Unable to load this order.');
          const currentOrder = normalizeTrackedOrder(payload.data as TrackedOrder);
          if (!cancelled) {
            setOrderDetails(currentOrder);
            setLookupError('');
            setResolvingOrder(false);
          }
          if (currentOrder.paymentStatus === 'paid') {
            localStorage.setItem('lastOrder', JSON.stringify(currentOrder));
            sessionStorage.removeItem('pendingOrderLookup');
            clearCart();
            break;
          }
          if (currentOrder.paymentStatus === 'failed') break;
        } catch (error) {
          if (!cancelled && !cachedOrder) setLookupError(error instanceof Error ? error.message : 'Unable to load this order.');
        }
        if (attempt < maxAttempts - 1) await new Promise((resolve) => window.setTimeout(resolve, 2_000));
      }

      if (!cancelled) {
        setSettlementWaitOver(true);
        setResolvingOrder(false);
      }
    };

    fetchOrder();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [clearCart, emailParam, orderNumberParam, transactionId, paystackReference, gatewayAssertedFailure, gatewayAssertedSuccess]);

  const { formatAmount } = useCurrency();

  if (resolvingOrder) {
    return <PageLoadingState label="Loading order confirmation" />;
  }

  const primaryButton = 'px-10 py-3 border border-zibara-cream/35 text-[10px] uppercase tracking-[0.4em] font-mono text-zibara-cream/80 hover:bg-zibara-cream hover:text-zibara-black transition-[background-color,color] duration-300 text-center';
  const secondaryButton = 'px-10 py-3 border border-zibara-cream/15 text-[10px] uppercase tracking-[0.4em] font-mono text-zibara-cream/55 hover:border-zibara-cream/35 hover:text-zibara-cream/80 transition-colors duration-300 text-center';
  const tertiaryButton = 'px-10 py-3 text-[10px] uppercase tracking-[0.4em] font-mono text-zibara-cream/45 hover:text-zibara-cream/65 transition-colors text-center';
  const statusMark = (mark: React.ReactNode) => (
    <div className="mb-8 flex justify-center text-zibara-cream/60">{mark}</div>
  );
  const pageTitle = (text: string) => (
    <h1 className="text-3xl md:text-4xl font-light uppercase tracking-[0.3em] mb-4" style={{ fontFamily: 'var(--font-cormorant), serif' }}>
      {text}
    </h1>
  );

  // The payment is confirmed but this browser cannot open the order itself —
  // it never held the checkout session, or has since lost it. The order is
  // settled server-side regardless, so this says so and points at the two
  // places the full details are: the emailed receipt and order tracking.
  if (!orderDetails && verifiedPayment?.paymentStatus === 'paid') {
    return (
      <div className="min-h-screen bg-zibara-black text-zibara-cream flex items-center justify-center pt-24" data-analytics-mask>
        <div className="max-w-xl px-4 py-16 text-center">
          {statusMark(<CheckCircle size={44} strokeWidth={1} />)}
          {pageTitle('Payment Confirmed')}
          <p className="text-[11px] font-mono leading-relaxed text-zibara-cream/75 mb-3">
            Your payment went through and your order is confirmed. A receipt is on its way to the email address you entered at checkout.
          </p>
          {verifiedPayment.orderNumber && (
            <p className="text-[10px] font-mono text-zibara-cream/65 uppercase tracking-widest mb-10">
              Order: {verifiedPayment.orderNumber}
            </p>
          )}
          <div className="flex flex-col sm:flex-row gap-3 justify-center">
            <Link href={`/order-tracking?orderNumber=${encodeURIComponent(verifiedPayment.orderNumber || '')}`} className={primaryButton}>
              Track Order
            </Link>
            <Link href="/shop" className={secondaryButton}>
              Continue Shopping
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (!orderDetails) {
    return (
      <div className="min-h-screen bg-zibara-black text-zibara-cream flex items-center justify-center pt-24" data-analytics-mask>
        <div className="text-center px-4">
          <p className="mx-auto max-w-lg text-[11px] font-mono text-zibara-cream/60 uppercase tracking-widest leading-relaxed mb-6">
            {lookupError || 'No order found'}
          </p>
          <Link href="/shop" className={`inline-block ${primaryButton}`}>
            Start Shopping
          </Link>
        </div>
      </div>
    );
  }

  // Hard gate: the confirmation layout below only ever renders for a paid
  // order, or while settlement polling is still running after a redirect that
  // asserted success. Every other outcome — cancelled or expired sessions,
  // failed charges, unpaid orders — gets an explicit non-success screen and
  // can never be mistaken for a confirmed purchase.
  const isPaid = orderDetails.paymentStatus === 'paid';
  const isFailure = !isPaid
    && (orderDetails.paymentStatus === 'failed' || gatewayAssertedFailure || !gatewayAssertedSuccess);
  const referenceNumber = orderDetails.orderNumber || orderDetails.orderId || orderDetails._id || orderNumberParam;
  const trackingHref = `/order-tracking?orderNumber=${encodeURIComponent(referenceNumber || '')}&email=${encodeURIComponent(orderDetails.customer?.email || emailParam)}`;

  if (!isPaid && (isFailure || settlementWaitOver)) {
    return (
      <div className="min-h-screen bg-zibara-black text-zibara-cream flex items-center justify-center pt-24" data-analytics-mask>
        <div className="max-w-xl px-4 py-16 text-center">
          {statusMark(<XCircle size={44} strokeWidth={1} />)}
          {pageTitle(isFailure ? 'Payment Not Completed' : 'Payment Not Confirmed')}
          <p className="text-[11px] font-mono leading-relaxed text-zibara-cream/75 mb-3">
            {isFailure
              ? 'This payment was cancelled or did not go through, so this order has not been confirmed.'
              : 'We have not received confirmation for this payment yet. If you completed it, the order will be confirmed automatically within a few minutes — check the tracking page or your email receipt.'}
          </p>
          {isFailure && (
            <p className="text-[10px] font-mono leading-relaxed text-zibara-cream/60 mb-3">
              Your pieces are still in your bag, so you can try the payment again whenever you are ready.
            </p>
          )}
          {referenceNumber && (
            <p className="text-[10px] font-mono text-zibara-cream/65 uppercase tracking-widest mb-10">
              Order: {referenceNumber}
            </p>
          )}
          <div className="flex flex-col sm:flex-row gap-3 justify-center">
            {isFailure && (
              <Link href="/checkout" className={primaryButton}>
                Return to Checkout
              </Link>
            )}
            <Link href={trackingHref} className={isFailure ? secondaryButton : primaryButton}>
              Track Order
            </Link>
            <Link href="/contact" className={tertiaryButton}>
              Contact Us
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const currency = orderDetails.currency || 'USD';

  return (
    <div className="min-h-screen bg-zibara-black text-zibara-cream pt-24 md:pt-28" data-analytics-mask>
      <div className="max-w-[900px] mx-auto px-4 md:px-8 pb-16">

        {/* PAYMENT STATE */}
        <div className="text-center mb-12">
          {statusMark(isPaid
            ? (
              <span className="font-display font-light text-[4rem] leading-none" style={{ fontFamily: 'var(--font-cormorant), serif' }}>✓</span>
            )
            : <Clock3 size={44} strokeWidth={1} className="motion-safe:animate-pulse" />)}
          {pageTitle(isPaid ? 'Order Confirmed' : 'Payment Processing')}
          <p className="text-[11px] font-mono text-zibara-cream/75 mb-1">
            {isPaid
              ? `Thank you, ${orderDetails.customer.firstName}.`
              : `We are waiting for ${orderDetails.paymentMethod} to confirm your payment. This page updates automatically.`}
          </p>
          <p className="text-[10px] font-mono text-zibara-cream/65 uppercase tracking-widest">
            Order: {referenceNumber}
          </p>
        </div>

        {/* ORDER DETAILS */}
        <div className="border-t border-zibara-cream/10 pt-8 mb-14">
          <p className="text-[9px] tracking-[0.5em] font-mono text-zibara-cream/60 uppercase mb-6">Order Details</p>

          <div className="space-y-5 mb-6">
            {orderDetails.items.map((item) => (
              <div key={`${item.id}-${item.size}-${item.color ?? 'default'}`} className="flex gap-4">
                <div className="relative w-20 aspect-[3/4] bg-zibara-espresso overflow-hidden flex-shrink-0">
                  <ProductImage
                    src={item.image}
                    name={item.name}
                    sublabel={item.color || item.size || 'ORDER ITEM'}
                    variant="compact"
                    tone="deep"
                    sizes="80px"
                  />
                </div>
                <div className="flex-1 pt-1">
                  <p className="text-[10px] uppercase tracking-wider font-mono text-zibara-cream/85">{item.name}</p>
                  <p className="text-[9px] font-mono text-zibara-cream/60 mt-1">
                    {item.size ? `Size: ${item.size}` : ''}{item.color ? ` · ${item.color}` : ''} × {item.quantity}
                  </p>
                  <p className="text-[11px] font-mono text-zibara-cream mt-2">{formatAmount(item.price * item.quantity, currency, orderDetails.currencyDigits)}</p>
                </div>
              </div>
            ))}
          </div>

          <div className="pt-5 border-t border-zibara-cream/10 space-y-2">
            {!!orderDetails.productDiscount && (
              <div className="flex justify-between text-[10px] font-mono text-zibara-gold">
                <span className="uppercase tracking-wider">Product discounts</span>
                <span>−{formatAmount(orderDetails.productDiscount, currency, orderDetails.currencyDigits)}</span>
              </div>
            )}
            {!!orderDetails.couponDiscount && (
              <div className="flex justify-between text-[10px] font-mono text-zibara-gold">
                <span className="uppercase tracking-wider">Coupon</span>
                <span>−{formatAmount(orderDetails.couponDiscount, currency, orderDetails.currencyDigits)}</span>
              </div>
            )}
            {!!orderDetails.expressFee && (
              <div className="flex justify-between text-[10px] font-mono text-zibara-cream/70">
                <span className="uppercase tracking-wider">Express production</span>
                <span>{formatAmount(orderDetails.expressFee, currency, orderDetails.currencyDigits)}</span>
              </div>
            )}
            {orderDetails.shipping !== undefined && (
              <div className="flex justify-between text-[10px] font-mono text-zibara-cream/70">
                <span className="uppercase tracking-wider">Shipping</span>
                <span>{orderDetails.shipping ? formatAmount(orderDetails.shipping, currency, orderDetails.currencyDigits) : 'Free'}</span>
              </div>
            )}
            <div className="flex justify-between pt-2">
              <span className="text-[10px] font-mono text-zibara-cream/65 uppercase tracking-wider">{isPaid ? 'Total Paid' : 'Order Total'}</span>
              <span className="text-base font-mono text-zibara-cream">{formatAmount(orderDetails.total, currency, orderDetails.currencyDigits)}</span>
            </div>
            <p className="text-[9px] font-mono text-zibara-cream/65 uppercase tracking-wider">
              Via {orderDetails.paymentMethod}
            </p>
            {orderDetails.productionMessage && (
              <p className="text-[10px] font-mono leading-relaxed text-zibara-cream/60">{orderDetails.productionMessage}</p>
            )}
          </div>
        </div>

        {/* SHIPPING */}
        <div className="border-t border-zibara-cream/10 pt-8 mb-14">
          <p className="text-[9px] tracking-[0.5em] font-mono text-zibara-cream/60 uppercase mb-5">Shipping To</p>
          <div className="text-[11px] font-mono text-zibara-cream/70 space-y-1">
            <p className="text-zibara-cream/90">{orderDetails.customer.firstName} {orderDetails.customer.lastName}</p>
            <p>{orderDetails.customer.address}</p>
            <p>{orderDetails.customer.city}, {orderDetails.customer.state}{orderDetails.customer.zipCode && ` ${orderDetails.customer.zipCode}`}</p>
            {orderDetails.customer.country && <p>{orderDetails.customer.country}</p>}
            <p className="pt-2 text-zibara-cream/65">{orderDetails.customer.phone}</p>
            <p className="text-zibara-cream/65">{orderDetails.customer.email}</p>
            {orderDetails.customer.instagram && <p className="text-zibara-cream/65">@{orderDetails.customer.instagram}</p>}
          </div>
        </div>

        {/* WHAT'S NEXT */}
        {isPaid && (
          <div className="border-t border-zibara-cream/10 pt-8 mb-14">
            <p className="text-[9px] tracking-[0.5em] font-mono text-zibara-cream/60 uppercase mb-6">What&apos;s Next</p>
            <ul className="space-y-5">
              {[
                { n: '01', title: 'Order Confirmation Email', body: `We've sent a confirmation to ${orderDetails.customer.email}` },
                { n: '02', title: 'Production Begins', body: 'Our studio team will begin preparing your pieces within 24 hours' },
                { n: '03', title: 'Shipping & Tracking', body: "You'll receive tracking information once your order ships (7–10 business days)" },
              ].map(({ n, title, body }) => (
                <li key={n} className="flex gap-4">
                  <span className="text-[8px] tracking-widest font-mono text-zibara-cream/60 pt-0.5 flex-shrink-0">{n}</span>
                  <div>
                    <p className="text-[10px] uppercase tracking-wider font-mono text-zibara-cream/80 mb-0.5">{title}</p>
                    <p className="text-[10px] font-mono text-zibara-cream/65">{body}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* ACTIONS */}
        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          <Link href="/shop" className={primaryButton}>
            Continue Shopping
          </Link>
          <Link href={trackingHref} className={secondaryButton}>
            Track Order
          </Link>
          <Link href="/contact" className={tertiaryButton}>
            Contact Us
          </Link>
        </div>

        <div className="text-center mt-10 pt-8 border-t border-zibara-cream/5">
          <p className="text-[10px] font-mono text-zibara-cream/65">
            Need help?{' '}
            <Link href="/contact" className="text-zibara-cream/75 underline hover:text-zibara-cream transition-colors">
              Contact our support team
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}

export default function OrderConfirmationPage() {
  return (
    <Suspense fallback={<PageLoadingState label="Loading order confirmation" />}>
      <OrderConfirmationContent />
    </Suspense>
  );
}
