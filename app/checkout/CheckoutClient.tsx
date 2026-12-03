"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { useCart } from "@/context/CartContext";
import { useCurrency } from "@/context/CurrencyContext";
import CheckoutLocationFields from "@/components/CheckoutLocationFields";
import ProductImage from "@/components/ProductImage";
import { productPriceCurrency } from "@/lib/productPricing";
import { analyticsIds, flushAnalytics, track } from "@/lib/analytics/client/tracker";

const inputClass =
  "w-full px-0 py-3 bg-transparent border-b border-zibara-cream/40 text-zibara-cream text-[11px] font-mono placeholder:text-zibara-cream/40 focus:outline-none focus:border-zibara-cream/70 transition-colors";
const labelClass =
  "block text-[8px] uppercase tracking-[0.4em] font-mono text-zibara-cream/60 mb-2";
const sectionTitleClass =
  "text-[9px] tracking-[0.5em] font-mono text-zibara-cream/60 uppercase mb-8";

type GatewayCharge = { currency: string; amount: number; digits: number };
type Gateway = { id: "paystack" | "flutterwave"; label: string; description: string; charge?: GatewayCharge };
type Quote = {
  id: string; reference: string; currency: string; currencyDigits: number; country: string;
  items: Array<{ productId: string; name: string; image: string; size: string; color: string; quantity: number; chargedUnitPrice: number; chargedDiscount: number; discountLabel?: string }>;
  couponCode?: string; express: boolean; productionMessage: string; subtotal: number; productDiscount: number;
  couponDiscount: number; expressFee: number; shipping: number; total: number; expiresAt: string;
  gateways?: Gateway[];
};
type DisplayItem = Quote["items"][number] & { price: number; priceCurrency?: string };

const REQUIRED_FIELDS = ["firstName", "lastName", "email", "phone", "address", "city", "state", "country"] as const;

export default function CheckoutClient() {
  const router = useRouter();
  const { cart, ready: cartReady, clearCart, express } = useCart();
  const { selectedCurrency, formatPrice, formatAmount, isReady } = useCurrency();

  const [formData, setFormData] = useState({
    firstName: "",
    lastName: "",
    email: "",
    phone: "",
    instagram: "",
    address: "",
    city: "",
    state: "",
    country: "",
    zipCode: "",
  });
  const [marketingOptIn, setMarketingOptIn] = useState(false);
  const [coupon, setCoupon] = useState("");
  const [appliedCoupon, setAppliedCoupon] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteError, setQuoteError] = useState("");
  const [processing, setProcessing] = useState(false);
  const [gateway, setGateway] = useState<Gateway["id"] | "">("");

  // Which gateways a customer may use is decided by the server per quote, so a
  // gateway the admin has switched off (or that cannot charge this currency)
  // never appears here.
  const gateways = useMemo(() => quote?.gateways || [], [quote]);
  const selectedGateway = gateways.find((option) => option.id === gateway) || gateways[0];
  const gatewayLabel = selectedGateway?.label || "the payment gateway";
  // Set only when the gateway charges in a currency other than the quote's.
  const charge = selectedGateway?.charge;
  const convertedCharge = charge && charge.currency !== quote?.currency ? charge : null;
  const isE2E = process.env.NEXT_PUBLIC_E2E_TEST_MODE === "1";
  const cartPayload = useMemo(() => cart.map(({ id, quantity, size, color }) => ({ id, quantity, size, color })), [cart]);

  // The cart loads after the first render, so this waits until there's something in it.
  const checkoutTracked = useRef(false);
  useEffect(() => {
    if (checkoutTracked.current || !cart.length) return;
    checkoutTracked.current = true;
    track("begin_checkout", { items: cart.length, units: cart.reduce((total, item) => total + item.quantity, 0), express });
  }, [cart, express]);

  // Every total shown here comes from the server: prices, discounts, coupon,
  // express production and shipping are quoted for the delivery country and
  // currency, and the payment is created from that exact quote.
  useEffect(() => {
    if (!isReady || !formData.country || !cartPayload.length) { setQuote(null); return; }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setQuoteLoading(true); setQuoteError("");
      try {
        const response = await fetch("/api/checkout/quote", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({ items: cartPayload, currency: selectedCurrency, country: formData.country, couponCode: appliedCoupon, express }),
        });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.error || "Unable to calculate checkout.");
        setQuote(data.data);
      } catch (error) {
        if ((error as Error).name !== "AbortError") { setQuote(null); setQuoteError((error as Error).message); }
      } finally { setQuoteLoading(false); }
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [appliedCoupon, cartPayload, express, formData.country, isReady, selectedCurrency]);

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFormData((current) => ({ ...current, [e.target.name]: e.target.value }));
  };

  const handleLocationChange = (patch: Partial<Pick<typeof formData, "country" | "state" | "city">>) => {
    setFormData((current) => ({ ...current, ...patch }));
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (REQUIRED_FIELDS.some((field) => !formData[field].trim())) {
      toast.error("Please fill in all required fields");
      return;
    }
    if (!quote || quoteLoading) {
      toast.error(quoteError || "Please wait for the order total to update.");
      return;
    }
    if (!isE2E && !selectedGateway) {
      toast.error(`No payment method is available for ${selectedCurrency} right now. Please try another currency.`);
      return;
    }
    setProcessing(true);
    try {
      const response = await fetch("/api/checkout/initialize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ quoteId: quote.id, customer: { ...formData, marketingOptIn }, gateway: selectedGateway?.id, analytics: analyticsIds() }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || "Unable to initialize payment.");
      track("payment_started", { orderNumber: data.data.reference, gateway: data.data.gateway, currency: quote.currency, total: quote.total });
      if (isE2E) {
        const testResponse = await fetch("/api/test/checkout", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ quoteId: quote.id }),
        });
        const testData = await testResponse.json();
        if (!testResponse.ok || !testData.success) throw new Error(testData.error || "Test checkout failed.");
        localStorage.setItem("lastOrder", JSON.stringify(testData.data));
        clearCart();
        router.push(`/order-confirmation?orderNumber=${encodeURIComponent(testData.data.orderNumber)}&email=${encodeURIComponent(formData.email)}`);
      } else {
        if (!data.data.paymentLink) throw new Error(`${gatewayLabel} could not create a secure payment session.`);
        sessionStorage.setItem("pendingOrderLookup", JSON.stringify({
          orderNumber: data.data.reference,
          paymentReference: data.data.paymentReference,
          email: formData.email.trim().toLowerCase(),
        }));
        flushAnalytics();
        window.location.assign(data.data.paymentLink);
      }
    } catch (error) {
      toast.error((error as Error).message);
      setProcessing(false);
    }
  };

  const pageTitle = (
    <div className="mb-12 pb-8 border-b border-zibara-cream/5">
      <h1
        className="text-3xl md:text-4xl font-light uppercase tracking-[0.3em] text-center"
        style={{ fontFamily: "var(--font-cormorant), serif" }}
      >
        Checkout
      </h1>
    </div>
  );

  // The saved bag lives in this browser and is read just after the first
  // paint. Until then only the title shows, so the page never flashes a form
  // that then turns into "your bag is empty" (or the other way round).
  if (!cartReady) {
    return (
      <div className="bg-zibara-black text-zibara-cream min-h-screen" aria-busy="true">
        <div className="max-w-[1200px] mx-auto px-4 md:px-8 py-12 md:py-16 pt-28 md:pt-32">
          {pageTitle}
        </div>
      </div>
    );
  }

  if (cart.length === 0 && !processing) {
    // Same shell as the loading state above, so the title stays exactly where
    // it was and the message simply appears beneath it.
    return (
      <div className="bg-zibara-black text-zibara-cream min-h-screen">
        <div className="max-w-[1200px] mx-auto px-4 md:px-8 py-12 md:py-16 pt-28 md:pt-32">
          {pageTitle}
          <div className="flex flex-col items-center justify-center py-24 text-center">
            <p className="text-[11px] font-mono text-zibara-cream/70 uppercase tracking-widest mb-6">
              Your bag is empty
            </p>
            <button
              onClick={() => router.push("/shop")}
              className="px-10 py-3 border border-zibara-cream/35 text-[10px] uppercase tracking-[0.4em] font-mono text-zibara-cream/80 hover:bg-zibara-cream hover:text-zibara-black transition-[background-color,color] duration-300"
            >
              Start Shopping
            </button>
          </div>
        </div>
      </div>
    );
  }

  const displayItems: DisplayItem[] = quote
    ? quote.items.map((item) => ({ ...item, price: item.chargedUnitPrice }))
    : cart.map((item) => ({ ...item, productId: item.id, color: item.color || "", chargedUnitPrice: item.price, chargedDiscount: 0, discountLabel: "" }));
  const money = (amount: number) => (quote ? formatAmount(amount, quote.currency, quote.currencyDigits) : "");

  return (
    <div className="bg-zibara-black text-zibara-cream min-h-screen">
      {processing && !isE2E && (
        <div className="fixed inset-0 bg-zibara-black/80 backdrop-blur-sm z-[9999] flex items-center justify-center animate-fadeIn">
          <div className="bg-zibara-deep border border-zibara-cream/10 p-10 flex flex-col items-center gap-5">
            <div className="animate-spin w-10 h-10 border border-zibara-cream/20 border-t-zibara-cream rounded-full" />
            <p className="text-[10px] font-mono text-zibara-cream/70 uppercase tracking-widest">
              Opening secure {gatewayLabel} checkout
            </p>
            <p className="text-[9px] font-mono text-zibara-cream/60 uppercase tracking-wider">
              Do not close this window
            </p>
          </div>
        </div>
      )}

      <div className="max-w-[1200px] mx-auto px-4 md:px-8 py-12 md:py-16 pt-28 md:pt-32">
        {pageTitle}

        <form onSubmit={handleSubmit}>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-16 lg:gap-24">
            {/* LEFT: DETAILS */}
            <div className="space-y-14">
              <section>
                <p className={sectionTitleClass}>Contact</p>
                <div className="space-y-6">
                  <div className="grid grid-cols-2 gap-6">
                    <div>
                      <label htmlFor="checkout-first-name" className={labelClass}>First Name *</label>
                      <input id="checkout-first-name" type="text" name="firstName" autoComplete="given-name" value={formData.firstName} onChange={handleInputChange} required className={inputClass} />
                    </div>
                    <div>
                      <label htmlFor="checkout-last-name" className={labelClass}>Last Name *</label>
                      <input id="checkout-last-name" type="text" name="lastName" autoComplete="family-name" value={formData.lastName} onChange={handleInputChange} required className={inputClass} />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="checkout-email" className={labelClass}>Email *</label>
                    <input id="checkout-email" type="email" name="email" autoComplete="email" value={formData.email} onChange={handleInputChange} required className={inputClass} />
                  </div>

                  <div>
                    <label htmlFor="checkout-phone" className={labelClass}>Phone *</label>
                    <input id="checkout-phone" type="tel" name="phone" autoComplete="tel" value={formData.phone} onChange={handleInputChange} required placeholder="+234 XXX XXX XXXX" className={inputClass} />
                  </div>

                  <div>
                    <label htmlFor="checkout-instagram" className={labelClass}>Instagram (optional)</label>
                    <input
                      id="checkout-instagram"
                      type="text"
                      name="instagram"
                      placeholder="@username"
                      autoComplete="off"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      maxLength={100}
                      value={formData.instagram}
                      onChange={handleInputChange}
                      className={inputClass}
                    />
                  </div>

                  <label className="flex items-start gap-3 cursor-pointer">
                    <input
                      name="marketingOptIn"
                      type="checkbox"
                      checked={marketingOptIn}
                      onChange={(e) => setMarketingOptIn(e.target.checked)}
                      className="zibara-check mt-0.5"
                    />
                    <span className="text-[10px] font-mono leading-relaxed text-zibara-cream/65">
                      Email me about new collections and private events. You can unsubscribe at any time.
                    </span>
                  </label>
                </div>
              </section>

              <section>
                <p className={sectionTitleClass}>Delivery Address</p>
                <div className="space-y-6">
                  <div>
                    <label htmlFor="checkout-address" className={labelClass}>Address *</label>
                    <input id="checkout-address" type="text" name="address" autoComplete="street-address" value={formData.address} onChange={handleInputChange} required className={inputClass} />
                  </div>

                  <CheckoutLocationFields
                    value={{ country: formData.country, state: formData.state, city: formData.city }}
                    onChange={handleLocationChange}
                  />

                  <div>
                    <label htmlFor="checkout-zip" className={labelClass}>Zip / Postal Code</label>
                    <input id="checkout-zip" type="text" name="zipCode" value={formData.zipCode} onChange={handleInputChange} autoComplete="postal-code" placeholder="12345" className={inputClass} />
                  </div>
                </div>
              </section>

              <section>
                <p className={sectionTitleClass}>Discount Code</p>
                <div className="flex items-end gap-4">
                  <div className="flex-1">
                    <label htmlFor="checkout-coupon" className="sr-only">Coupon code</label>
                    <input
                      id="checkout-coupon"
                      value={coupon}
                      onChange={(e) => setCoupon(e.target.value.toUpperCase())}
                      onKeyDown={(e) => {
                        if (e.key !== "Enter") return;
                        e.preventDefault();
                        setAppliedCoupon(coupon.trim());
                      }}
                      placeholder="Coupon code"
                      className={`${inputClass} uppercase tracking-[0.2em]`}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setAppliedCoupon(coupon.trim())}
                    className="shrink-0 px-6 py-3 border border-zibara-cream/35 text-[10px] uppercase tracking-[0.35em] font-mono text-zibara-cream/80 hover:bg-zibara-cream hover:text-zibara-black transition-[background-color,color] duration-300"
                  >
                    Apply
                  </button>
                </div>
                {appliedCoupon && (
                  <button
                    type="button"
                    onClick={() => { setAppliedCoupon(""); setCoupon(""); }}
                    className="mt-3 text-[9px] font-mono uppercase tracking-[0.3em] text-zibara-cream/55 underline underline-offset-4 hover:text-zibara-cream"
                  >
                    Remove {appliedCoupon}
                  </button>
                )}
              </section>

              <section className="pt-8 border-t border-zibara-cream/5">
                <p className={sectionTitleClass}>Payment Method</p>
                {!quote ? (
                  <p className="text-[10px] font-mono leading-relaxed text-zibara-cream/60">
                    Select your delivery country to see the available payment methods.
                  </p>
                ) : !gateways.length ? (
                  <p role="alert" className="text-[10px] font-mono leading-relaxed text-zibara-gold">
                    No payment method is available for {quote.currency} right now. Please switch currency or contact us and we will take your order manually.
                  </p>
                ) : (
                  <>
                    <div className="space-y-3">
                      {gateways.map((option) => (
                        <label
                          key={option.id}
                          className={`flex items-center gap-4 p-4 border cursor-pointer transition-colors ${selectedGateway?.id === option.id ? "border-zibara-cream/40 bg-zibara-cream/5" : "border-zibara-cream/10 hover:border-zibara-cream/25"}`}
                        >
                          <input
                            type="radio"
                            name="gateway"
                            value={option.id}
                            checked={selectedGateway?.id === option.id}
                            onChange={() => setGateway(option.id)}
                            className="w-4 h-4 accent-zibara-cream"
                          />
                          <span className="text-[11px] font-mono text-zibara-cream/80">
                            {option.label} — {option.description}
                          </span>
                        </label>
                      ))}
                    </div>
                    {/* A gateway may settle in its own account currency, so an
                        international customer is charged that amount and their
                        bank sets the rate. Saying so here means the gateway's
                        screen is never a surprise. */}
                    <p className="mt-4 text-[10px] font-mono leading-relaxed text-zibara-cream/60">
                      {convertedCharge ? (
                        <>
                          {gatewayLabel} will charge <strong className="text-zibara-cream">{formatAmount(convertedCharge.amount, convertedCharge.currency, convertedCharge.digits)}</strong> — the {convertedCharge.currency} equivalent of your {formatAmount(quote.total, quote.currency, quote.currencyDigits)} total. Your bank converts that charge and sets the final rate you pay in {quote.currency}.
                        </>
                      ) : (
                        <>You will be charged by {gatewayLabel} in <strong className="text-zibara-cream">{quote.currency}</strong>. The currency will not change during payment.</>
                      )}
                    </p>
                  </>
                )}
                {isE2E && (
                  <label className="mt-4 flex items-center gap-3 text-[10px] font-mono text-zibara-cream/70">
                    <input type="checkbox" checked readOnly aria-label="E2E Test Checkout" className="zibara-check" />
                    E2E Test Checkout
                  </label>
                )}
              </section>
            </div>

            {/* RIGHT: ORDER SUMMARY */}
            <div>
              <div className="lg:sticky lg:top-32">
                <p className={sectionTitleClass}>Order Summary</p>

                <div className="space-y-5 mb-8 min-h-[6.5rem]">
                  {displayItems.map((item) => (
                    <div key={`${item.productId}-${item.size}-${item.color || "default"}`} className="flex gap-4">
                      <div className="relative w-20 aspect-[3/4] bg-zibara-espresso overflow-hidden flex-shrink-0">
                        <ProductImage
                          src={item.image}
                          name={item.name}
                          sublabel={item.color || item.size || "ORDER ITEM"}
                          variant="compact"
                          tone="espresso"
                          sizes="80px"
                        />
                      </div>
                      <div className="flex-1 pt-1">
                        <p className="text-[10px] uppercase tracking-wider font-mono text-zibara-cream/85">
                          {item.name}
                        </p>
                        <p className="text-[9px] font-mono text-zibara-cream/60 mt-1">
                          {item.size ? `Size: ${item.size}` : ""}
                          {item.color ? ` · ${item.color}` : ""} × {item.quantity}
                        </p>
                        <p className="text-[11px] font-mono text-zibara-cream mt-2">
                          {quote
                            ? money(item.chargedUnitPrice * item.quantity)
                            : formatPrice(item.price * item.quantity, productPriceCurrency(item)) || " "}
                        </p>
                        {item.discountLabel && (
                          <p className="text-[9px] font-mono uppercase tracking-wider text-zibara-gold mt-1">{item.discountLabel}</p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="space-y-3 py-6 border-y border-zibara-cream/10 text-[11px] font-mono">
                  <div className="flex justify-between">
                    <span className="text-zibara-cream/65">Subtotal</span>
                    <span className="text-zibara-cream/80">{quote ? money(quote.subtotal) : "Select a country"}</span>
                  </div>
                  {!!quote?.productDiscount && (
                    <div className="flex justify-between text-zibara-gold">
                      <span>Product discounts</span>
                      <span>−{money(quote.productDiscount)}</span>
                    </div>
                  )}
                  {!!quote?.couponDiscount && (
                    <div className="flex justify-between text-zibara-gold">
                      <span>Coupon {quote.couponCode}</span>
                      <span>−{money(quote.couponDiscount)}</span>
                    </div>
                  )}
                  {!!quote?.expressFee && (
                    <div className="flex justify-between">
                      <span className="text-zibara-cream/65">Express production</span>
                      <span className="text-zibara-cream/80">{money(quote.expressFee)}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span className="text-zibara-cream/65">Shipping</span>
                    <span className="text-zibara-cream/80">{quote ? (quote.shipping ? money(quote.shipping) : "FREE") : "—"}</span>
                  </div>
                </div>

                {quote?.productionMessage && (
                  <p className="pt-4 text-[10px] font-mono leading-relaxed text-zibara-cream/60">{quote.productionMessage}</p>
                )}

                <div className="flex justify-between py-5">
                  <span className="text-[11px] font-mono text-zibara-cream/70 uppercase tracking-wider">
                    Total
                  </span>
                  <span className="text-base font-mono text-zibara-cream">
                    {quote ? money(quote.total) : "—"}
                  </span>
                </div>

                {/* One reserved line for status, so messages never push the
                    button around while the total updates. */}
                <p
                  role={quoteError ? "alert" : "status"}
                  className={`min-h-[1.25rem] mb-4 text-[9px] uppercase tracking-wider font-mono ${quoteError ? "text-zibara-gold" : "text-zibara-cream/55"}`}
                >
                  {quoteError || (quoteLoading ? "Updating secure total…" : "")}
                </p>

                <button
                  type="submit"
                  disabled={processing || quoteLoading || !quote}
                  className="w-full py-4 border text-[10px] uppercase tracking-[0.4em] font-mono bg-zibara-crimson border-zibara-crimson text-zibara-cream hover:bg-zibara-cream hover:text-zibara-black hover:border-zibara-cream transition-[background-color,color,border-color,opacity] duration-300 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-zibara-crimson disabled:hover:text-zibara-cream disabled:hover:border-zibara-crimson"
                >
                  {processing ? "Processing…" : "Place Order"}
                </button>
              </div>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
