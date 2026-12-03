import { randomBytes } from 'node:crypto';
import { basename } from 'node:path';
import mongoose from 'mongoose';
import { MockResend } from '../helpers/mockResend';

/**
 * Everything these tests touch is real except the email provider: a real
 * MongoDB, because atomic claims can't be tested against stubs, and a real HTTP
 * mock of Resend. Each test file gets its own throwaway database, so files can
 * run in parallel. CI provides the database, and locally this reads the same
 * variable (`TEST_MONGODB_URI`, default mongodb://127.0.0.1:27017).
 */
export async function setupMailTests(testFile: string) {
  const root = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017';
  const database = `zibara_mail_${basename(testFile).replace(/\W+/g, '_').slice(0, 24)}_${randomBytes(3).toString('hex')}`;
  const mock = new MockResend();
  const base = await mock.start();

  process.env.MONGODB_URI = `${root.replace(/\/$/, '')}/${database}`;
  process.env.RESEND_API_KEY = 'test-key';
  process.env.RESEND_API_BASE = base;
  process.env.EMAIL_FROM = 'ZIBARASTUDIO <studio@zibara.store>';
  process.env.OWNER_ALERT_EMAIL = 'owner@zibara.test';
  process.env.NEXT_PUBLIC_SITE_URL = 'https://zibara.test';

  const { default: connectDB } = await import('../../lib/mongodb');
  const { ensureMailIndexes } = await import('../../lib/mail/worker');
  await connectDB();
  await ensureMailIndexes();
  const { default: Order } = await import('../../models/Order');
  const { default: CustomOrder } = await import('../../models/CustomOrder');
  await Promise.all([Order.init(), CustomOrder.init()]);

  return {
    mock,
    /** Clears all data between tests, keeping the indexes. */
    async reset() {
      const { resetMailWorkerState } = await import('../../lib/mail/worker');
      resetMailWorkerState();
      mock.reset();
      const collections = await mongoose.connection.db!.collections();
      await Promise.all(collections.map((collection) => collection.deleteMany({})));
      const { default: MailSettings } = await import('../../models/MailSettings');
      // Sends as fast as the mock allows, so tests don't wait on real pacing.
      await MailSettings.create({ key: 'default', sendRate: 5000, batchSize: 25 });
    },
    async teardown() {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      await mock.stop();
      (globalThis as any).mongoose = undefined;
    },
  };
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function seedContacts(count: number, overrides: Record<string, unknown> = {}, prefix = 'person') {
  const { default: MailContact, newUnsubscribeToken } = await import('../../models/MailContact');
  const past = new Date(Date.now() - 60_000);
  const docs = Array.from({ length: count }, (_, index) => ({
    email: `${prefix}${index}@example.com`,
    firstName: `First${index}`,
    status: 'subscribed',
    consent: 'opted_in',
    sources: ['newsletter'],
    unsubscribeToken: newUnsubscribeToken(),
    createdAt: past,
    updatedAt: past,
    ...overrides,
  }));
  await MailContact.insertMany(docs);
  return docs;
}

export async function seedOrder(overrides: Record<string, unknown> = {}) {
  const { default: Order } = await import('../../models/Order');
  const suffix = randomBytes(4).toString('hex');
  return (await Order.create({
    orderNumber: `CRL-${suffix}`,
    customer: { firstName: 'Ada', lastName: 'Obi', email: `ada-${suffix}@example.com`, phone: '+2348000000000', address: '12 Yarn Street', city: 'Lagos', state: 'Lagos', country: 'Nigeria' },
    items: [{ name: 'Crochet Top', quantity: 1, price: 5000, size: 'M' }],
    subtotal: 5000,
    total: 5000,
    baseTotal: 10,
    currency: 'NGN',
    currencyDigits: 0,
    paymentMethod: 'paystack',
    paymentStatus: 'paid',
    orderStatus: 'processing',
    paidAt: new Date(),
    ...overrides,
  })).toObject();
}

export const campaignBlocks = [
  { type: 'heading', text: 'Big\nNews' },
  { type: 'text', text: 'Hi {{firstName|there}}, new things are here.' },
  { type: 'button', label: 'Shop', url: '/shop' },
];

/** A campaign started and ready for the worker, through the same code admin uses. */
export async function startedCampaign(audience: Record<string, unknown> = { segments: ['newsletter'] }) {
  const { createCampaign, startCampaign } = await import('../../lib/mail/campaigns');
  const campaign = await createCampaign({ name: 'Test', subject: 'Hello {{firstName|there}}', preheader: 'Preview', blocks: campaignBlocks as any, audience: audience as any });
  await startCampaign(String(campaign._id), {});
  return String(campaign._id);
}

/** Runs the campaign step until the worker has nothing left to do right now. */
export async function driveCampaign(options: { limit?: number } = {}) {
  const { runCampaignStep } = await import('../../lib/mail/worker');
  const { getMailSettings } = await import('../../lib/mail/settings');
  for (let step = 0; step < (options.limit ?? 2000); step += 1) {
    const settings = await getMailSettings();
    const { worked } = await runCampaignStep(settings);
    if (!worked) return step;
  }
  throw new Error('The campaign did not settle within the step limit.');
}

export async function campaignState(id: string) {
  const { recountCampaign } = await import('../../lib/mail/campaigns');
  const { default: MailCampaign } = await import('../../models/MailCampaign');
  const counters = await recountCampaign(id);
  const campaign = await MailCampaign.findById(id).lean() as any;
  return { ...campaign, counters };
}

/**
 * Analytics tests run the real collector and reports against a throwaway
 * database, the same way as the mail tests.
 */
export async function setupAnalyticsTests(testFile: string) {
  const root = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017';
  const database = `zibara_analytics_${basename(testFile).replace(/\W+/g, '_').slice(0, 24)}_${randomBytes(3).toString('hex')}`;
  process.env.MONGODB_URI = `${root.replace(/\/$/, '')}/${database}`;
  process.env.NEXT_PUBLIC_SITE_URL = 'https://zibara.test';

  const { default: connectDB } = await import('../../lib/mongodb');
  const { ensureAnalyticsIndexes } = await import('../../lib/analytics/maintenance');
  await connectDB();
  await ensureAnalyticsIndexes();
  const { default: Order } = await import('../../models/Order');
  const { default: CurrencyRate } = await import('../../models/CurrencyRate');
  await Promise.all([Order.init(), CurrencyRate.init()]);

  return {
    async reset() {
      const { resetAnalyticsState, clearAnalyticsSettingsCache } = await import('../../lib/analytics/settings');
      const { resetIngestLimits } = await import('../../lib/analytics/ingest');
      const { resetStorageCache } = await import('../../lib/analytics/storage');
      resetAnalyticsState();
      clearAnalyticsSettingsCache();
      resetIngestLimits();
      resetStorageCache();
      const collections = await mongoose.connection.db!.collections();
      await Promise.all(collections.map((collection) => collection.deleteMany({})));
      await CurrencyRate.create({ code: 'NGN', name: 'Nigerian Naira', symbol: '₦', rate: 1500, decimalPlaces: 0, isActive: true });
    },
    async teardown() {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      (globalThis as any).mongoose = undefined;
    },
  };
}
