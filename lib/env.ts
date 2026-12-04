const BUILD_PHASE = 'phase-production-build';

export function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Required server environment variable ${name} is not configured.`);
  return value;
}

export function publicSiteUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL || process.env.NEXTAUTH_URL || 'http://localhost:3000').replace(/\/$/, '');
}

export function validateProductionEnvironment(): void {
  if (process.env.NODE_ENV !== 'production' || process.env.NEXT_PHASE === BUILD_PHASE) return;
  const required = [
    'MONGODB_URI',
    'NEXTAUTH_SECRET',
    'NEXTAUTH_URL',
    'CLOUDINARY_NAME',
    'CLOUDINARY_API_KEY',
    'CLOUDINARY_API_SECRET',
  ];
  const missing = required.filter((name) => !process.env[name]?.trim());
  if (missing.length) throw new Error(`Missing production secrets: ${missing.join(', ')}`);
  // Email is queued, never sent inline, so a missing mail provider must not
  // take the storefront down: orders still settle and every message waits in
  // the queue until the key is added (Admin → Mail shows the problem).
  const missingMail = ['RESEND_API_KEY', 'EMAIL_FROM'].filter((name) => !process.env[name]?.trim());
  if (missingMail.length) {
    console.error(JSON.stringify({ level: 'error', event: 'mail.provider_not_configured', missing: missingMail, message: 'Emails are queued but will not send until these are set.' }));
  }
  // At least one payment gateway must be fully configured.
  const paystackConfigured = Boolean(process.env.PAYSTACK_SECRET_KEY?.trim());
  const flutterwaveConfigured = ['FLUTTERWAVE_SECRET_KEY', 'FLUTTERWAVE_SECRET_HASH'].every((name) => process.env[name]?.trim());
  if (!paystackConfigured && !flutterwaveConfigured) {
    throw new Error('Missing production secrets: configure PAYSTACK_SECRET_KEY and/or FLUTTERWAVE_SECRET_KEY + FLUTTERWAVE_SECRET_HASH.');
  }
  for (const name of ['NEXTAUTH_URL', 'NEXT_PUBLIC_SITE_URL']) {
    const value = process.env[name]?.trim();
    if (value && new URL(value).protocol !== 'https:') throw new Error(`${name} must use HTTPS in production.`);
  }
  if (process.env.E2E_TEST_MODE === '1' || process.env.NEXT_PUBLIC_E2E_TEST_MODE === '1') {
    throw new Error('E2E test mode must never be enabled in production.');
  }
}

/**
 * True on hosts that run the app as short-lived functions (Vercel), where an
 * instance only lives for the requests it serves. Long-running background
 * loops (the mail worker, analytics maintenance) must not run there: every
 * warm instance would keep them going and bill the CPU. Work that has to
 * happen is done after the request that needs it, and by the daily cron.
 */
export function isServerless(): boolean {
  if (process.env.SERVERLESS === '0') return false;
  return process.env.SERVERLESS === '1' || Boolean(process.env.VERCEL);
}
