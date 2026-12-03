# ZIBARASTUDIO

The zibara.store storefront and studio admin: a Next.js 16 app with MongoDB/Mongoose, NextAuth credentials sign-in, server-authoritative multi-currency checkout (Paystack and Flutterwave), Cloudinary media, a Resend-backed mail system (order emails, newsletter, campaigns) and first-party analytics with session recordings.

## Requirements

- Node.js 22 LTS and npm 10+
- MongoDB 7+ (Atlas or local)
- Cloudinary, Resend, and Paystack and/or Flutterwave credentials for production

## Local setup

```bash
cp .env.example .env.local
npm ci
npm run seed-storefront   # products, categories, collections, size guide, popup, admin
npm run seed-currency
npm run migrate-commerce  # site content registry, commerce settings, quote indexes
npm run migrate-mail      # mail queue indexes and contacts from past orders (sends nothing)
npm run dev
```

Open `http://localhost:3000`. The admin is at `/admin/login`; `seed-admin` creates another admin from `ADMIN_NAME`, `ADMIN_EMAIL` and `ADMIN_PASSWORD`.

Every seed and migration is non-destructive and safe to repeat: existing content is kept and only missing records are added. `npm run seed-content -- --force` resets site copy to the defaults in `lib/siteContentRegistry.ts`.

## Checkout and payments

Totals are quoted by the server (`/api/checkout/quote`) for the delivery country and currency, then the payment is created from that exact quote (`/api/checkout/initialize`) and the customer pays on the gateway's hosted page. Orders are settled only by signed webhooks or the server-side verify endpoints — never by the browser. Admin → Commerce controls shipping, express production, coupons and which gateway customers see.

Configure these webhooks with retries enabled:

```text
https://zibara.store/api/payments/paystack/webhook
https://zibara.store/api/payments/flutterwave/webhook
https://zibara.store/api/webhooks/resend
```

## Verification

```bash
npm run typecheck
npm run lint
npm run test:unit
npm run test:integration   # needs MongoDB (TEST_MONGODB_URI, default mongodb://127.0.0.1:27017)
npm run test:e2e           # seeds and uses mongodb://127.0.0.1:27017/zibara_e2e (E2E_MONGODB_URI)
npm run build
```

`npm run verify` runs type checking, lint, unit tests and the production build.

## Production

Startup fails if the database, auth, Cloudinary or payment secrets are missing; a missing Resend key is logged loudly and email waits in the queue until it is set. Use HTTPS for `NEXTAUTH_URL` and `NEXT_PUBLIC_SITE_URL`, and never enable the E2E flags in production. See [docs/OPERATIONS.md](docs/OPERATIONS.md) for the mail system, analytics, monitoring, backups and incident checklists.
