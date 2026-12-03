# Operations runbook

## Environments

Maintain separate development, staging, and production MongoDB databases, Flutterwave accounts/keys, Cloudinary folders, Resend API keys, and deployment secrets. Staging should mirror production configuration but must use Flutterwave test keys and a non-production hostname. Never copy production customer or payment data into staging.

Run this deployment sequence against staging first:

```bash
npm ci
npm run migrate-commerce
npm run verify
```

Promote the same tested commit and lockfile to production. Run `npm run migrate-commerce` once before switching traffic; the migration is idempotent and non-destructive.

## Monitoring and logging

- Poll `GET /api/health` from an external uptime service.
- Collect stdout/stderr as structured JSON. Alert on `payment.flutterwave_webhook_failed`, `payment.flutterwave_failed`, `order.receipt_failed`, `mail.campaign_auto_paused`, `mail.worker_tick_failed`, `mail.webhook_failed`, `analytics.collect_failed`, `analytics.cleanup_failed`, repeated `INTERNAL_ERROR` references, elevated 429/5xx rates, and health-check failures.
- Monitor pending orders older than 45 minutes, paid orders without `receiptSentAt`, coupon reservation drift, and Flutterwave webhook retry activity.
- Do not log request bodies, payment secrets, password hashes, full addresses, or gateway credentials.

## Mail system

Admin controls everything at `/admin/mail`. Its Overview tab shows whether the key, sender, worker and webhook are healthy, so start there when something looks wrong.

**How it works.** Every email is saved as a `MailMessage` record first, and a worker inside the server sends them. The worker starts from `instrumentation.ts` when the server boots. No cron is needed. It runs on Railway because Railway keeps a server running. On a platform that freezes idle functions, it would need `/api/cron/mail` called every minute.

**First deploy.** Run `npm run migrate-mail` once. It builds the queue's indexes, carries over receipt wording saved on the old templates page, and builds the contact list from existing orders. It sends nothing and is safe to repeat. The first worker run only sends receipts owed for orders paid in the last 48 hours.

**Setup that has to happen outside the code:**
1. In Resend, verify the sending domain and add a DMARC record.
2. Add a webhook pointing at `/api/webhooks/resend`, and set `RESEND_WEBHOOK_SECRET`. Without it, bounces and spam complaints aren't tracked, and sending to those addresses again hurts your sending reputation.
3. Enter a postal address in Mail > Settings.
4. If Railway's Serverless sleep is on for this service, expect it to stay awake. The worker's database checks count as outbound traffic, which sending needs.

**When a campaign pauses itself.** The reason is on its page. The two daily limits and an outage resume on their own. For anything else, fix the cause and press Resume. Nothing already sent goes out again.

| Pause reason | What to do |
|---|---|
| `provider_config` | Bad API key, or an unverified domain or From address. Fix it in Resend or Mail > Settings, then resume. |
| `provider_outage` | Resend failed 10 times in a row. It retries by itself after 15 minutes. |
| `too_many_rejections` | Resend refused 10 emails in a row, which usually points at the email or settings. Read the message, fix it, then resume and use Retry failed. |
| `daily_quota`, `daily_cap` | Resumes by itself at midnight UTC (1:00 am Lagos). |
| `monthly_quota` | Upgrade the Resend plan or wait for the new month, then resume. |

**Emails marked "unconfirmed".** The status is `unknown`. The server stopped or lost its connection while sending, and we couldn't confirm delivery within Resend's 24-hour deduplication window. These are never re-sent automatically. Sending anyway from the campaign page or Activity tab may produce a duplicate. Check the Resend dashboard first if it matters.

**Emergency stop.** Mail > Overview holds all email, including order emails, without losing any. Lifting it sends what was held. Review the Activity tab first if it was on for long, since old order updates can be discarded there.

**"Mail storage" is red on the Overview tab.** The database won't create the mail system's 5 collections. Atlas Free and Flex clusters allow 500 collections in total across every database on the cluster, and a full one refuses new collections while existing ones keep working. Remove unused collections or move this database to a cluster with room. The worker carries on by itself, with no restart. Order status changes keep working in the meantime. Once it's fixed, receipts from the last 48 hours and status emails from the last 7 days go out. Anything older has to be re-sent by hand.

**Testing it.** `npm run test:integration` needs a MongoDB (`TEST_MONGODB_URI`, default `mongodb://127.0.0.1:27017`). `npm run test:mail-chaos` needs `mongod` installed and a build from `npm run build:verify`. It kills servers and the database mid-send, against a local mock of Resend, and fails if anyone gets a duplicate.

Do not set `RESEND_API_BASE` in production. It only accepts a local address, so it would stop mail going out rather than redirect it.

## Analytics

Admin sees everything at `/admin/analytics`: visitors, where they came from, campaigns with their ad spend and return, products, pages with heatmaps and scroll depth, the checkout funnel, places and devices, live visitors, and recordings of visits. No outside analytics service is involved. The browser sends to `/api/analytics/collect` and `/api/analytics/replay` on this site, and it all lives in this database.

**Consent.** By default a banner asks first. Until someone accepts, they're counted anonymously: nothing is stored on their device, their visitor id is a hash that changes every day, and they're never recorded. Accepting remembers the browser and turns on recording. Settings can switch the banner off, which tracks everyone in full; only do that if your legal advice allows it. Signed-in admins are never tracked. The privacy policy's analytics section is editable in Site Content.

**What's never recorded.** Recordings mask every input, so nothing anyone types is stored, and they hide all text on the order confirmation, order tracking and newsletter pages (`data-analytics-mask`). Form analytics keep which box was used and whether it was filled, never its contents. URLs lose their query strings except UTM tags and ad click ids. IP addresses are used for the location lookup and not stored.

**Ad results.** Tag links with the link builder on the Sources tab, and paste its templates into Meta, TikTok and Google Ads once. Enter spend per campaign there to see its return (ROAS) and cost per order. Each order keeps the visit that placed it, so a sale stays credited after the visit data expires. Campaign emails tag their links to the shop automatically, as `utm_source=newsletter&utm_medium=email`.

**Locations.** The live server downloads DB-IP's free city database (about 60 MB, CC BY 4.0) on boot and refreshes it monthly. It's read from disk, so it adds little memory. Until it's ready, and for unknown addresses, countries come from the browser's time zone. Settings shows its status. Railway's disk is reset on each deploy, so the download repeats then unless `ANALYTICS_GEO_DIR` points at a volume.

**Space.** Recordings are by far the largest. They're kept for 30 days and within 1 GB by default, and the oldest visits' recordings are removed first to stay within that. Visits and page views are kept for two years, clicks and actions for 90 days. Settings shows how much each takes, and old data is removed hourly. Make sure the database volume has room: Settings also shows the whole database's size.

**Requests to be forgotten.** Settings > "Delete someone's data" removes every visit, page view and recording for an email address (from their order) or a visitor ID. Orders stay, without the link to the visits.

**Seven new collections.** `analyticssessions`, `analyticspageviews`, `analyticsevents`, `analyticsvisitors`, `analyticsrecordings`, `analyticsspends` and `analyticssettings`. On a cluster at its collection limit (see Mail storage above) they can't be created, analytics records nothing, and the shop carries on unaffected.

**Testing it.** `npm run test:integration` covers the collector and every report against a known week of data. `tests/e2e/analytics.spec.ts` follows a visit from an Instagram ad to a paid order and checks that nothing typed reaches a recording.

## Backups

Enable encrypted MongoDB Atlas continuous backups with point-in-time recovery. Retain daily snapshots for at least 35 days and monthly snapshots according to the business retention policy. Test a restore into an isolated database every quarter and record recovery time and integrity checks. Cloudinary originals should use account-level backup/versioning where available.

Before a destructive operational change, take an on-demand snapshot. Application code intentionally prevents deletion of commerce orders so payment records retain an audit trail.

## Payment incident checklist

1. Keep the signed webhook endpoint available; Flutterwave retries non-200 responses.
2. Compare the stored order reference, amount, currency, and customer email with the verified Flutterwave transaction.
3. Never mark an order paid from a browser callback or dashboard screenshot.
4. Replay the original signed webhook or let Flutterwave retry after fixing the fault; settlement and receipt claims are idempotent.
5. Reconcile coupon reservation counters and pending orders after the incident.

## Secret rotation

Rotate `NEXTAUTH_SECRET`, Flutterwave keys/hash, Cloudinary secret, Resend API key, Resend webhook secret, and database credentials through the hosting secret manager. Rotating `NEXTAUTH_SECRET` doesn't break unsubscribe links in old emails, because those use a separate per-contact token. A Flutterwave hash rotation must be coordinated with the dashboard. Restart all instances after rotation and confirm `/api/health`, admin login, a staging payment, webhook settlement, and receipt delivery.
