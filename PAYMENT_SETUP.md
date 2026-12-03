# Payment Integration Setup Guide

## Overview

zibara.store supports two payment gateways, selectable by the customer at checkout:

- **Paystack** (default) — card payments, bank transfers, USSD
- **Flutterwave** — card payments, bank transfers, USSD

Both use the same secure server-side flow:

1. The checkout page requests a server-priced quote (`/api/checkout/quote`).
2. `/api/checkout/initialize` creates the pending order and asks the chosen gateway for a hosted checkout link. All amounts come from the server-side quote — nothing priced in the browser is trusted.
3. The customer pays on the gateway's hosted page and is redirected to `/order-confirmation`.
4. Settlement happens server-side only, via two idempotent paths that both re-verify the transaction against the gateway's API before touching the order:
   - the signed webhook (`/api/payments/paystack/webhook`, `/api/payments/flutterwave/webhook`)
   - the redirect verification (`/api/payments/paystack/verify`, `/api/payments/flutterwave/verify`)

## Setup Instructions

### 1. Get API keys (secret keys only — no public keys are used)

#### Paystack
1. Sign up at [https://paystack.com](https://paystack.com)
2. Go to Settings > API Keys & Webhooks
3. Copy your **Secret Key** (`sk_test_...` or `sk_live_...`)

#### Flutterwave
1. Sign up at [https://flutterwave.com](https://flutterwave.com)
2. Go to Settings > API Keys
3. Copy your **Secret Key**, and the **Secret Hash** from Settings > Webhooks

### 2. Environment variables

Add to `.env.local` (and to your hosting provider's environment for production):

```env
# Paystack — the secret key also authenticates incoming webhooks
PAYSTACK_SECRET_KEY=sk_test_xxxx

# Flutterwave
FLUTTERWAVE_SECRET_KEY=FLWSECK-xxxx
FLUTTERWAVE_SECRET_HASH=your-webhook-secret-hash
```

At least one gateway must be fully configured in production; the server refuses to start otherwise. **A gateway whose secret key is missing is never shown to customers**, whatever the dashboard says — that is the intended failure mode, so a half-configured gateway can never break checkout.

**Important:** never commit `.env.local`, and never expose secret keys client-side.

### 2b. Choosing which gateways customers see (Admin > Commerce)

The **Payment gateways** panel controls what appears at checkout:

- **Shown at checkout / Hidden** — turn a gateway on or off for customers.
- **Settlement currency** (Paystack only) — the currency the Paystack account itself charges and pays out in.
- Each gateway shows **Live**, **Off**, or **Not configured** so it is obvious why a gateway is not reaching customers.

There is deliberately **no per-gateway currency allowlist**. Which currencies a gateway can charge is the gateway's own setting, not something this dashboard should second-guess — an allowlist could only ever hide a gateway from customers it is in fact able to charge.

A customer is only ever offered a gateway that is switched on and configured. The choice is re-resolved on the server when payment starts, so a stale checkout page can never send someone to a gateway you have just turned off.

### 2c. Paystack and international payments

Paystack is not a multi-currency gateway with a per-checkout choice: it presents **every** transaction in the currency its own account settles in.

- With **international payments** enabled on your Paystack dashboard, a customer anywhere in the world can pay with their card against an **NGN** charge. Their own bank converts it and sets the rate they see — Paystack does not, and neither does this site.
- So Paystack is offered to every customer in every checkout currency. A customer shopping in another currency has their quote converted from its base USD total at that currency's stored rate, and the checkout page shows them the exact naira amount before they leave the site.
- Set **Settlement currency** to **USD** only after switching USD payments on in the Paystack dashboard; Paystack then charges and settles USD instead.
- Paystack's fees for international transactions are 3.9% + ₦100 in NGN and 3.9% in USD. Who pays them is the **Bear transaction charges** setting in the Paystack dashboard: absorb them and the customer is debited exactly the order total; pass them on and Paystack debits the fee on top. Settlement handles both — the order total is matched against Paystack's `requested_amount` (what this site asked for) and the debit is only checked as a floor, so a fee-bearing account settles normally.

Flutterwave is unaffected — it charges each customer in the currency they shopped in.

### 3. Webhook setup (strongly recommended for production)

Webhooks are the primary settlement path — the redirect back to the site is only a fallback.

**Paystack:**
1. Go to Settings > API Keys & Webhooks
2. Set webhook URL: `https://your-domain.com/api/payments/paystack/webhook`
   (signed automatically with your secret key via `x-paystack-signature`)

**Flutterwave:**
1. Go to Settings > Webhooks
2. Set webhook URL: `https://your-domain.com/api/payments/flutterwave/webhook`
3. Set the secret hash to the same value as `FLUTTERWAVE_SECRET_HASH`

### 3b. When a payment does not reflect on the site

Webhooks and the redirect back to the site are both best-effort: a webhook can
be unconfigured, blocked, or retried past its window, and a customer can close
the tab before the redirect completes. When both miss, the money sits at the
gateway with nothing here matched to it.

**Admin > Orders > Re-check payments** is the recovery path. It asks Paystack
and Flutterwave directly what happened to every unpaid order from the last 30
days, and settles the ones that were really paid — including money paid on a
retry attempt under a different reference. It runs through the same verified,
idempotent settlement path as the webhook, so it is always safe to run and a
no-op on orders that are already settled.

### 4. Currencies

Flutterwave charges the customer in the currency of their server-side quote.
Paystack charges in its account's settlement currency (see 2c) and the
customer's bank converts. If a gateway rejects the charge, initialization fails
with the gateway's error message and no order is charged.

#### Naira-priced products

Each product is priced in **NGN** or **USD** (Admin > Products). New products
default to NGN; products created before this setting existed are USD.

- **USD-priced** products convert to every currency at its rate, exactly as before.
- **NGN-priced** products cost customers paying in naira their naira price.
  Customers paying in any other currency are charged the naira price converted
  at the **naira pricing rate** (Admin > Currency > Naira-priced products, in ₦
  per $1), then into their own currency at its rate. A lower rate charges them
  more: at ₦1,000 per $1 a ₦150,000 product costs $150 even while the NGN
  market rate is ₦1,500. Leave it blank to convert at the market rate.
- The pricing rate never changes USD-priced products, shipping, express fees or
  coupons, which stay in USD at the market rate. When Paystack charges a
  customer who shopped in another currency, it converts their total to naira at
  the market rate, so they still pay the marked-up price.

### 5. Test cards

#### Paystack
- **Success:** 4084 0840 8408 4081 — CVV: 408, Expiry: any future date, PIN: 0000, OTP: 123456

#### Flutterwave
- **Success:** 4187 4274 1556 4246 — CVV: 828, Expiry: 09/32, PIN: 3310, OTP: 12345

### 6. Security model

- Prices, discounts, and shipping are computed and stored server-side per quote; the amount the gateway was asked for is recorded on the order and validated against the transaction (exact amount, currency, reference, and customer email) before an order is marked paid. Nothing priced in the browser is trusted, including the converted Paystack amount shown at checkout.
- Webhook signatures are verified (HMAC-SHA512 with the Paystack secret key; HMAC-SHA256/verif-hash with the Flutterwave secret hash).
- Settlement is idempotent — webhook and redirect verification can both run without double-settling, double-consuming coupons, or double-sending receipts.

## Resources

- [Paystack Documentation](https://paystack.com/docs)
- [Flutterwave Documentation](https://developer.flutterwave.com/docs)
