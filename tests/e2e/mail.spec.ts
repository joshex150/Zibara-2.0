/**
 * The mail system through the real admin and storefront UI, with a real worker
 * running inside the server. Emails go to the capture file, not out to anyone.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import bcrypt from 'bcryptjs';
import mongoose, { Types } from 'mongoose';

const ADMIN = { email: 'mail-admin@zibara.test', password: 'correct-horse-battery' };
const EMAILS_FILE = join(process.env.E2E_ARTIFACT_DIR ?? join(process.cwd(), '.test-artifacts'), 'emails.jsonl');
const SCREENSHOTS = join(process.cwd(), 'test-results', 'mail-previews');
const ADMIN_SESSION = join(process.cwd(), '.test-artifacts', 'mail-admin-session.json');

type CapturedEmail = { to: string; subject: string; text: string; headers?: Record<string, string> };

const db = () => mongoose.connection.db!;
const contacts = () => db().collection('mailcontacts');
const messages = () => db().collection('mailmessages');
const settings = () => db().collection('mailsettings');
const orders = () => db().collection('orders');
const updateSettings = (fields: Record<string, unknown>) => settings().updateOne({ key: 'default' }, { $set: fields }, { upsert: true });
const unique = (name: string) => `${name}-${randomBytes(4).toString('hex')}@zibara.test`;

function capturedEmails(to?: string): CapturedEmail[] {
  if (!existsSync(EMAILS_FILE)) return [];
  const all = readFileSync(EMAILS_FILE, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as CapturedEmail);
  return to ? all.filter((email) => email.to === to) : all;
}

const waitForEmail = (to: string, subject: RegExp) => expect.poll(() => capturedEmails(to).some((email) => subject.test(email.subject)), { timeout: 45_000, intervals: [500] }).toBe(true);
const emailMatching = (to: string, subject: RegExp) => capturedEmails(to).find((email) => subject.test(email.subject))!;
const pathOf = (url: string) => {
  const parsed = new URL(url);
  return `${parsed.pathname}${parsed.search}`;
};

async function seedContacts(count: number, prefix: string, overrides: Record<string, unknown> = {}) {
  const past = new Date(Date.now() - 60_000);
  await contacts().insertMany(Array.from({ length: count }, (_, index) => ({
    email: `${prefix}${index}@zibara.test`,
    firstName: `First${index}`,
    status: 'subscribed',
    consent: 'opted_in',
    sources: ['newsletter'],
    tags: [],
    unsubscribeToken: randomBytes(24).toString('base64url'),
    paidOrderCount: 0,
    unpaidOrderCount: 0,
    customOrderCount: 0,
    createdAt: past,
    updatedAt: past,
    ...overrides,
  })));
}

async function seedOrder(overrides: Record<string, unknown> = {}) {
  const orderNumber = `CRL-E2E-${randomBytes(4).toString('hex').toUpperCase()}`;
  const email = unique('buyer');
  await orders().insertOne({
    orderNumber,
    customer: { firstName: 'Ada', lastName: 'Obi', email, phone: '+2348000000000', address: '12 Yarn Street', city: 'Lagos', state: 'Lagos', country: 'Nigeria' },
    items: [{ name: 'Crochet Top', quantity: 1, price: 5000, size: 'M', image: '' }],
    subtotal: 5000,
    total: 5000,
    baseTotal: 10,
    currency: 'NGN',
    currencyDigits: 0,
    exchangeRate: 1,
    paymentMethod: 'paystack',
    paymentStatus: 'paid',
    orderStatus: 'processing',
    paidAt: new Date(),
    receiptSentAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  });
  return { orderNumber, email };
}

async function login(page: Page) {
  const authResponses: string[] = [];
  page.on('response', (response) => { if (response.url().includes('/api/auth/')) authResponses.push(`${response.status()} ${new URL(response.url()).pathname}`); });
  page.on('requestfailed', (request) => { if (request.url().includes('/api/auth/')) authResponses.push(`FAILED ${new URL(request.url()).pathname}: ${request.failure()?.errorText}`); });
  await page.goto('/admin/login');
  await page.getByPlaceholder('Email Address').fill(ADMIN.email);
  await page.locator('input[type="password"]').fill(ADMIN.password);
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') pageErrors.push(message.text()); });
  await page.getByRole('button', { name: /sign in|log in|login/i }).click();
  try {
    await expect(page).toHaveURL(/\/admin$/, { timeout: 45_000 });
  } catch (error) {
    throw new Error(`Login failed. Auth calls: ${authResponses.join(', ')}. Page errors: ${pageErrors.join(' | ').slice(0, 1500)}`, { cause: error });
  }
}

test.beforeAll(async () => {
  if (!process.env.MONGODB_URI) throw new Error('Set MONGODB_URI to the same database the test server uses.');
  await mongoose.connect(process.env.MONGODB_URI);
  rmSync(EMAILS_FILE, { force: true });
  // Logging in repeatedly would trip the site's own login rate limit.
  await db().collection('ratelimitbuckets').deleteMany({});
  await Promise.all([contacts().deleteMany({}), messages().deleteMany({}), db().collection('mailcampaigns').deleteMany({}), db().collection('mailtemplates').deleteMany({}), settings().deleteMany({})]);
  await db().collection('admins').updateOne(
    { email: ADMIN.email },
    { $set: { email: ADMIN.email, password: await bcrypt.hash(ADMIN.password, 4), name: 'Mail Admin', role: 'admin', isActive: true } },
    { upsert: true },
  );
});

test.afterAll(async () => {
  await updateSettings({ emergencyStop: false });
  await mongoose.disconnect();
});

test.setTimeout(180_000);

test.describe('storefront', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/popup', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, popup: { enabled: false } }) }));
  });

  test('footer signup, confirm by button, unsubscribe by button, subscribe again', async ({ page }) => {
    const email = unique('footer');
    await page.goto('/about');
    await page.getByLabel('Email address for newsletter').fill(email);
    await page.getByRole('button', { name: /^subscribe$/i }).click();
    await expect(page.getByTestId('newsletter-success')).toBeVisible({ timeout: 30_000 });

    await expect.poll(async () => (await contacts().findOne({ email }))?.status, { timeout: 20_000 }).toBe('pending');
    await waitForEmail(email, /Confirm your/);
    const confirmUrl = /Confirm subscription: (\S+)/.exec(emailMatching(email, /Confirm your/).text)![1];

    // Opening the link is what a mail scanner does, and it must change nothing.
    await page.goto(pathOf(confirmUrl));
    await expect(page.getByRole('button', { name: /confirm my subscription/i })).toBeVisible({ timeout: 30_000 });
    expect((await contacts().findOne({ email }))?.status).toBe('pending');
    await page.getByRole('button', { name: /confirm my subscription/i }).click();
    await expect(page.getByRole('heading', { name: /you're on the list/i })).toBeVisible();
    const confirmed = await contacts().findOne({ email });
    expect(confirmed?.status).toBe('subscribed');
    expect(confirmed?.consent).toBe('opted_in');

    await waitForEmail(email, /Welcome/);
    const welcome = emailMatching(email, /Welcome/);
    expect(welcome.headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    const unsubscribeUrl = /Unsubscribe: (\S+)/.exec(welcome.text)![1];

    await page.goto(pathOf(unsubscribeUrl));
    await expect(page.getByRole('button', { name: /unsubscribe me/i })).toBeVisible({ timeout: 30_000 });
    expect((await contacts().findOne({ email }))?.status).toBe('subscribed');
    await page.getByRole('button', { name: /unsubscribe me/i }).click();
    await expect(page.getByRole('heading', { name: /you're unsubscribed/i })).toBeVisible();
    expect((await contacts().findOne({ email }))?.status).toBe('unsubscribed');

    await page.getByRole('button', { name: /subscribe again/i }).click();
    await expect(page.getByRole('heading', { name: /welcome back/i })).toBeVisible();
    expect((await contacts().findOne({ email }))?.status).toBe('subscribed');
  });

  test('a bad or missing link shows a clear message', async ({ page }) => {
    await page.goto('/newsletter/confirm');
    await expect(page.getByRole('heading', { name: /link not valid/i })).toBeVisible({ timeout: 30_000 });
    await page.goto('/newsletter/unsubscribe?token=this-is-not-a-real-token');
    await page.getByRole('button', { name: /unsubscribe me/i }).click();
    await expect(page.getByRole('heading', { name: /link not valid/i })).toBeVisible();
  });

  test('the checkout opt-in box is off by default and creates the right contact when ticked', async ({ page }) => {
    const productsResponse = await page.request.get('/api/products');
    const products = (await productsResponse.json()).data as any[];
    test.skip(!products?.length, 'No seeded products in this database.');
    const product = products.find((item) => item.price > 0) || products[0];
    await page.addInitScript(({ p }) => {
      localStorage.setItem('zibara_cart', JSON.stringify([{ id: p._id, name: p.name, price: p.price, size: p.sizes?.[0] ?? 'M', color: '', quantity: 1, image: p.images?.[0] ?? '' }]));
    }, { p: product });

    const email = unique('checkout');
    await page.goto('/checkout');
    await expect(page.getByRole('heading', { name: /checkout/i })).toBeVisible({ timeout: 45_000 });
    await page.locator('input[name="firstName"]').fill('Amara');
    await page.locator('input[name="lastName"]').fill('Optin');
    await page.locator('input[name="email"]').fill(email);
    await page.locator('input[name="phone"]').fill('+2348099990000');
    await page.locator('input[name="address"]').fill('12 Crochet Lane');
    const countrySelect = page.locator('select[name="country"]');
    await expect(countrySelect).toBeEnabled({ timeout: 15_000 });
    await countrySelect.selectOption('NG');
    const stateSelect = page.locator('select[name="state"]');
    await expect(stateSelect.locator('option[value="LA"]')).toHaveCount(1, { timeout: 15_000 });
    await stateSelect.selectOption('LA');
    const citySelect = page.locator('select[name="city"]');
    await expect(citySelect.locator('option[value="Lagos"]')).toHaveCount(1, { timeout: 15_000 });
    await citySelect.selectOption('Lagos');

    const box = page.locator('input[name="marketingOptIn"]');
    await expect(box).not.toBeChecked();
    await box.check();
    await page.getByRole('button', { name: /place order/i }).click();
    await expect(page).toHaveURL(/\/order-confirmation/, { timeout: 45_000 });

    // The confirmation and the owner alert both reach the queue and go out.
    await waitForEmail(email, /Your ZIBARASTUDIO order/);
    await expect.poll(() => capturedEmails('owner@zibara.test').some((alert) => alert.text.includes(email)), { timeout: 30_000 }).toBe(true);

    const order = await orders().findOne({ 'customer.email': email });
    expect(order?.customer.marketingOptIn).toBe(true);
    await login(page);
    const sync = await page.request.post('/api/admin/mail/contacts/sync');
    expect(sync.ok()).toBeTruthy();
    const contact = await contacts().findOne({ email });
    expect(contact?.status).toBe('subscribed');
    expect(contact?.consent).toBe('opted_in');
  });

  test('the popup can collect newsletter signups', async ({ page }) => {
    await page.unroute('**/api/popup');
    await page.route('**/api/popup', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, popup: { enabled: true, title: 'JOIN US', message: 'Early access awaits.', showButton: false, buttonText: '', buttonLink: '', showOnce: false, revision: 77, mode: 'newsletter' } }),
    }));
    const email = unique('popup');
    await page.goto('/about');
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText('Early access awaits.')).toBeVisible({ timeout: 30_000 });
    await dialog.getByLabel('Email address for newsletter').fill(email);
    await dialog.getByRole('button', { name: /^subscribe$/i }).click();
    await expect(dialog.getByRole('status')).toContainText(/you're in/i, { timeout: 30_000 });
    expect((await contacts().findOne({ email }))?.sources).toContain('newsletter');
    await waitForEmail(email, /Confirm your/);
  });
});

test.describe('admin', () => {
  test.use({ storageState: ADMIN_SESSION });

  test.beforeAll(async ({ browser }) => {
    mkdirSync(join(process.cwd(), '.test-artifacts'), { recursive: true });
    const context = await browser.newContext({ storageState: undefined });
    const page = await context.newPage();
    await page.route('**/api/popup', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, popup: { enabled: false } }) }));
    await login(page);
    await context.storageState({ path: ADMIN_SESSION });
    await context.close();
  });

  test.beforeEach(async ({ page }) => {
    await page.route('**/api/popup', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, popup: { enabled: false } }) }));
  });

  test('the popup admin page loads and keeps what was saved', async ({ page }) => {
    await page.goto('/admin/popup');
    await page.getByRole('button', { name: 'Newsletter signup mode' }).click();
    await page.getByRole('button', { name: /save/i }).first().click();
    await expect(page.getByText(/saved successfully/i)).toBeVisible({ timeout: 20_000 });
    await page.reload();
    await expect(page.getByRole('button', { name: 'Newsletter signup mode' })).toHaveAttribute('aria-pressed', 'true', { timeout: 30_000 });
    const saved = await (await page.request.get('/api/admin/popup')).json();
    expect(saved.data.mode).toBe('newsletter');
    await page.getByRole('button', { name: 'Newsletter signup mode' }).click();
    await page.getByRole('button', { name: /save/i }).first().click();
    await expect(page.getByText(/saved successfully/i).first()).toBeVisible({ timeout: 20_000 });
  });

  test('changing an order status asks first, then emails with tracking', async ({ page }) => {
    const { orderNumber, email } = await seedOrder();
    await page.goto('/admin/orders');
    await page.getByRole('button', { name: `View order ${orderNumber}` }).locator('visible=true').first().click();
    await expect(page.getByTestId('order-email-history')).toBeVisible({ timeout: 20_000 });

    // Backing out changes nothing and sends nothing.
    await page.getByLabel('Order status').selectOption('cancelled');
    const dialog = page.getByRole('dialog', { name: new RegExp(`Mark ${orderNumber} as Cancelled`) });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: /^cancel$/i }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByLabel('Order status')).toHaveValue('processing');
    expect((await orders().findOne({ orderNumber }))?.orderStatus).toBe('processing');

    await page.getByLabel('Order status').selectOption('shipped');
    const shipped = page.getByRole('dialog', { name: new RegExp(`Mark ${orderNumber} as Shipped`) });
    await expect(shipped.getByLabel('Email the customer')).toBeChecked({ timeout: 20_000 });
    await expect(shipped.getByText(`to ${email}`)).toBeVisible();
    await shipped.getByLabel('Carrier').fill('Carrier X');
    await shipped.getByLabel('Tracking number', { exact: true }).fill('TRK-777');
    await shipped.getByLabel('Tracking link').fill('https://track.example/777');
    await shipped.getByLabel(/note to customer/i).fill('Packed with extra love');

    // The preview is the real email, and it has to load under the site's CSP.
    const cspErrors: string[] = [];
    page.on('console', (message) => { if (/content security policy/i.test(message.text())) cspErrors.push(message.text()); });
    await shipped.getByRole('button', { name: /preview email/i }).click();
    const frame = page.frameLocator('[data-testid="mail-preview-frame"]');
    await expect(frame.getByText('TRK-777')).toBeVisible({ timeout: 20_000 });
    await expect(frame.getByText('Packed with extra love')).toBeVisible();
    expect(cspErrors).toEqual([]);

    await shipped.getByRole('button', { name: /update order/i }).click();
    await expect(shipped).toBeHidden({ timeout: 20_000 });
    await waitForEmail(email, /on its way/);
    const mail = emailMatching(email, /on its way/);
    expect(mail.text).toContain('TRK-777');
    expect(mail.text).toContain('Packed with extra love');
    expect(mail.headers).toBeUndefined();
    const saved = await orders().findOne({ orderNumber });
    expect(saved?.orderStatus).toBe('shipped');
    expect(saved?.tracking?.number).toBe('TRK-777');
    expect(saved?.statusHistory?.[0]?.actor).toBe(ADMIN.email);

    await expect(page.getByTestId('order-email-history').getByText(/on its way/)).toBeVisible({ timeout: 20_000 });

    // Back and forward again: the dialog says it was already sent, and doesn't repeat it.
    await page.getByLabel('Order status').selectOption('processing');
    const back = page.getByRole('dialog', { name: new RegExp(`Mark ${orderNumber} as Processing`) });
    await expect(back.getByRole('checkbox')).toBeVisible({ timeout: 20_000 });
    await back.getByRole('checkbox').uncheck();
    await back.getByRole('button', { name: /update order/i }).click();
    await expect(back).toBeHidden({ timeout: 20_000 });
    await page.getByLabel('Order status').selectOption('shipped');
    const again = page.getByRole('dialog', { name: new RegExp(`Mark ${orderNumber} as Shipped`) });
    await expect(again.getByText(/already emailed on/i)).toBeVisible({ timeout: 20_000 });
    await expect(again.getByLabel('Email the customer')).not.toBeChecked();
    await again.getByRole('button', { name: /update order/i }).click();
    await expect(again).toBeHidden({ timeout: 20_000 });
    await page.waitForTimeout(1500);
    expect(capturedEmails(email).filter((item) => /on its way/.test(item.subject)).length).toBe(1);
  });

  test('a rejected status change shows an error and keeps the dialog open', async ({ page }) => {
    const { orderNumber } = await seedOrder();
    await page.goto('/admin/orders');
    await page.getByRole('button', { name: `View order ${orderNumber}` }).locator('visible=true').first().click();
    await page.getByLabel('Order status').selectOption('shipped');
    const dialog = page.getByRole('dialog', { name: new RegExp(`as Shipped`) });
    await dialog.getByLabel('Tracking link').fill('not-a-link');
    await expect(dialog.getByLabel('Email the customer')).toBeChecked({ timeout: 20_000 });
    await dialog.getByRole('button', { name: /update order/i }).click();
    await expect(page.getByText(/invalid url|tracking link|valid/i).first()).toBeVisible({ timeout: 20_000 });
    await expect(dialog).toBeVisible();
    expect((await orders().findOne({ orderNumber }))?.orderStatus).toBe('processing');
  });

  test('compose, test, send, pause, resume, and retry a campaign', async ({ page }) => {
    await seedContacts(40, 'camp', { tags: ['summer-drop'] });
    await updateSettings({ sendRate: 3, batchSize: 5, postalAddress: '12 Yarn Street, Lagos' });

    await page.goto('/admin/mail/campaigns');
    await page.getByRole('button', { name: /new campaign/i }).click();
    await page.getByRole('dialog').getByRole('button', { name: /offer with coupon/i }).click();
    await expect(page.getByTestId('campaign-wizard')).toBeVisible({ timeout: 30_000 });

    // Content
    await page.getByLabel(/campaign name/i).fill('Summer drop');
    await page.getByLabel(/subject line/i).fill('A treat for you, {{firstName|friend}}');
    await page.getByLabel('Coupon code').fill('SUMMER10');
    await page.getByRole('button', { name: '+ Divider' }).click();
    await expect(page.getByTestId('block-divider')).toBeVisible();
    await page.getByRole('button', { name: 'Remove Divider' }).click();
    await expect(page.getByTestId('block-divider')).toBeHidden();
    await page.getByRole('button', { name: /next: audience/i }).click();

    // Audience: the count updates, and an empty choice can't go on.
    await page.getByText(/narrow it down/i).click();
    await page.getByLabel(/tags \(comma separated\)/i).fill('summer-drop');
    await expect(page.getByTestId('audience-eligible')).toHaveText('40', { timeout: 30_000 });
    await page.getByRole('checkbox', { name: /newsletter subscribers/i }).uncheck();
    await expect(page.getByText(/choose at least one group/i)).toBeVisible();
    await expect(page.getByRole('button', { name: /next: review/i })).toBeDisabled();
    await page.getByRole('checkbox', { name: /newsletter subscribers/i }).check();
    await expect(page.getByTestId('audience-eligible')).toHaveText('40', { timeout: 30_000 });
    await page.getByRole('button', { name: /next: review/i }).click();

    // Review: the real preview, and a test that goes to one address only.
    const frame = page.frameLocator('[data-testid="mail-preview-frame"]');
    await expect(frame.getByText('SUMMER10')).toBeVisible({ timeout: 30_000 });
    await expect(frame.getByText('12 Yarn Street, Lagos')).toBeVisible();
    await page.getByRole('button', { name: 'Mobile preview' }).click();
    await expect(page.getByTestId('mail-preview-frame')).toHaveAttribute('style', /width: 375px/);
    const testAddress = unique('tester');
    await page.getByLabel('Test email address').fill(testAddress);
    await page.getByRole('button', { name: /^test$/i }).click();
    await waitForEmail(testAddress, /\[Test\] A treat for you/);
    expect(capturedEmails().filter((email) => email.to.startsWith('camp')).length).toBe(0);

    // Sending needs the exact count.
    const send = page.getByRole('button', { name: /^send campaign$/i });
    await expect(page.getByTestId('review-count')).toHaveText('40', { timeout: 30_000 });
    await expect(send).toBeDisabled();
    await page.getByLabel(/type 40 to confirm/i).fill('39');
    await expect(send).toBeDisabled();
    await page.getByLabel(/type 40 to confirm/i).fill('40');
    await expect(send).toBeEnabled();
    await send.click();

    // Live: pause partway through and check that it really stops.
    await expect(page.getByTestId('campaign-live')).toBeVisible({ timeout: 30_000 });
    const sentCount = () => capturedEmails().filter((email) => email.to.startsWith('camp')).length;
    await expect.poll(sentCount, { timeout: 60_000, intervals: [200] }).toBeGreaterThan(5);
    await page.getByRole('button', { name: /^pause$/i }).click();
    await expect(page.getByTestId('pause-banner')).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(2500);
    const atPause = sentCount();
    expect(atPause).toBeLessThan(40);
    await page.waitForTimeout(3000);
    expect(sentCount(), 'nothing is sent while paused').toBe(atPause);

    await page.getByRole('button', { name: /^resume$/i }).click();
    await expect.poll(sentCount, { timeout: 90_000, intervals: [500] }).toBe(40);
    await expect(page.getByTestId('progress-text')).toHaveText('40 of 40', { timeout: 30_000 });

    // Everyone got exactly one, personalized.
    const camp = capturedEmails().filter((email) => email.to.startsWith('camp'));
    expect(new Set(camp.map((email) => email.to)).size).toBe(40);
    expect(camp.find((email) => email.to === 'camp7@zibara.test')?.subject).toBe('A treat for you, First7');

    // Retry only what failed.
    const campaign = await db().collection('mailcampaigns').findOne({ name: 'Summer drop' });
    await messages().updateMany({ campaignId: campaign!._id, to: { $in: ['camp1@zibara.test', 'camp2@zibara.test'] } }, { $set: { status: 'failed', lastError: 'Simulated failure' } });
    await page.reload();
    await page.getByRole('button', { name: /retry 2 failed/i }).click({ timeout: 30_000 });
    await expect.poll(sentCount, { timeout: 60_000, intervals: [500] }).toBe(42);
    expect(capturedEmails('camp3@zibara.test').length).toBe(1);
    await expect(page.getByRole('button', { name: /retry \d+ failed/i })).toBeHidden({ timeout: 30_000 });

    await updateSettings({ sendRate: 9, batchSize: 25 });
  });

  test('a campaign can go to just the people picked from a group, plus addresses that aren\'t on the list', async ({ page }) => {
    const prefix = `aband-${randomBytes(3).toString('hex')}-`;
    await seedContacts(5, prefix, { consent: 'none', paidOrderCount: 0, customOrderCount: 0, unpaidOrderCount: 1 });
    await updateSettings({ sendRate: 5, batchSize: 10, postalAddress: '12 Yarn Street, Lagos', emergencyStop: false });
    const [a, b, c, d, e] = [0, 1, 2, 3, 4].map((index) => `${prefix}${index}@zibara.test`);
    const outsider = unique('not-on-the-list');

    await page.goto('/admin/mail/campaigns');
    await page.getByRole('button', { name: /new campaign/i }).click();
    await page.getByRole('dialog').getByRole('button', { name: /offer with coupon/i }).click();
    await expect(page.getByTestId('campaign-wizard')).toBeVisible({ timeout: 30_000 });
    await page.getByLabel(/campaign name/i).fill('Picked by hand');
    await page.getByLabel(/subject line/i).fill('Picked for you');
    await page.getByLabel('Coupon code').fill('COMEBACK');
    await page.getByRole('button', { name: /next: audience/i }).click();

    await page.getByRole('checkbox', { name: /newsletter subscribers/i }).uncheck();
    await page.getByRole('checkbox', { name: /abandoned checkouts/i }).check();
    await page.getByTestId('member-picker').getByText(/choose people/i).click();
    await page.getByRole('button', { name: /untick everyone/i }).click();
    for (const email of [a, b, c]) {
      await page.getByLabel('Search people').fill(email);
      await page.getByRole('checkbox', { name: `Send to ${email}` }).check();
    }
    await expect(page.getByTestId('audience-eligible')).toHaveText('3', { timeout: 30_000 });

    await page.getByTestId('typed-recipients').getByText(/add email addresses/i).click();
    await page.getByLabel(/addresses, one per line/i).fill(`${outsider}\nnot-an-email`);
    await expect(page.getByText(/not valid, so left out: not-an-email/i)).toBeVisible();
    await expect(page.getByTestId('audience-eligible')).toHaveText('4', { timeout: 30_000 });
    await page.getByRole('button', { name: /next: review/i }).click();

    // Nothing goes until admin says the typed-in people expect it.
    await expect(page.getByText(/confirm the people you added by address/i)).toBeVisible({ timeout: 30_000 });
    await page.getByLabel(/type 4 to confirm/i).fill('4');
    await expect(page.getByRole('button', { name: /^send campaign$/i })).toBeDisabled();
    await page.getByRole('button', { name: /^back$/i }).last().click();
    await page.getByRole('checkbox', { name: /asked to hear from us/i }).check();
    await page.getByRole('button', { name: /next: review/i }).click();
    await page.getByLabel(/type 4 to confirm/i).fill('4');
    await page.getByRole('button', { name: /^send campaign$/i }).click();

    for (const email of [a, b, c, outsider]) await waitForEmail(email, /Picked for you/);
    await expect(page.getByText(/completed/i).first()).toBeVisible({ timeout: 60_000 });
    expect(capturedEmails(d).length + capturedEmails(e).length).toBe(0);
    expect(emailMatching(outsider, /Picked for you/).text).toMatch(/newsletter\/unsubscribe\?token=/);
    expect((await contacts().findOne({ email: outsider }))?.consent).toBe('none');
  });

  test('cancelling a campaign stops it for good', async ({ page }) => {
    await seedContacts(30, 'gone');
    await updateSettings({ sendRate: 1, batchSize: 2 });
    const created = await page.request.post('/api/admin/mail/campaigns', { data: { fromTemplate: 'campaign-letter', name: 'To cancel', audience: { segments: ['newsletter'], tags: ['to-cancel'] } } });
    const { data } = await created.json();
    await contacts().updateMany({ email: /^gone/ }, { $set: { tags: ['to-cancel'] } });
    await page.goto(`/admin/mail/campaigns/${data._id}`);
    await page.getByRole('button', { name: /^3\. review$/i }).click();
    await page.getByLabel(/type 30 to confirm/i).fill('30', { timeout: 30_000 });
    await page.getByRole('button', { name: /^send campaign$/i }).click();
    await expect(page.getByTestId('campaign-live')).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: /^cancel$/i }).click();
    await page.getByRole('button', { name: /yes, cancel the rest/i }).click();
    await expect(page.getByText(/^cancelled$/i).first()).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(2500);
    const after = capturedEmails().filter((email) => email.to.startsWith('gone')).length;
    expect(after).toBeLessThan(30);
    await page.waitForTimeout(2500);
    expect(capturedEmails().filter((email) => email.to.startsWith('gone')).length).toBe(after);
    await updateSettings({ sendRate: 9, batchSize: 25 });
  });

  test('audience: search, filter, import, export, and manual unsubscribe', async ({ page }) => {
    await seedContacts(1, 'audience');
    await messages().insertOne({ kind: 'transactional', templateKey: 'order-shipped', to: 'audience0@zibara.test', from: 'a@zibara.test', subject: 'A treat for you', html: 'x', text: 'x', status: 'sent', sentAt: new Date(), createdAt: new Date(), updatedAt: new Date() });
    await page.goto('/admin/mail/audience');
    await page.getByLabel('Search contacts').fill('audience0@');
    await expect(page.getByTestId('contact-row')).toHaveCount(1, { timeout: 20_000 });
    await page.getByTestId('contact-row').click();
    const drawer = page.getByRole('dialog', { name: /contact details/i });
    await expect(drawer.getByRole('heading', { name: 'audience0@zibara.test' })).toBeVisible({ timeout: 20_000 });
    await expect(drawer.getByText(/A treat for you/)).toBeVisible();
    await drawer.getByRole('button', { name: /^unsubscribe$/i }).click();
    await expect.poll(async () => (await contacts().findOne({ email: 'audience0@zibara.test' }))?.status, { timeout: 15_000 }).toBe('unsubscribed');
    await drawer.getByRole('button', { name: /close/i }).click();

    await page.getByLabel('Search contacts').fill('');
    await page.getByRole('button', { name: /^import$/i }).click();
    const importDialog = page.getByRole('dialog', { name: /import contacts/i });
    const csv = join(process.cwd(), 'test-results', 'import.csv');
    mkdirSync(join(process.cwd(), 'test-results'), { recursive: true });
    writeFileSync(csv, 'email,first name,tags\nimported1@zibara.test,Ina,vip;friends\n"imported2@zibara.test","Quote, Comma",\nnot-an-email,Bad,\naudience0@zibara.test,Left,\n');
    await importDialog.getByLabel('CSV file').setInputFiles(csv);
    const importButton = importDialog.getByRole('button', { name: /^import$/i });
    await expect(importButton).toBeDisabled();
    await importDialog.getByRole('checkbox').check();
    await importButton.click();
    await expect(importDialog.getByTestId('import-result')).toContainText('2 added', { timeout: 20_000 });
    await expect(importDialog.getByTestId('import-result')).toContainText('1 left out');
    await expect(importDialog.getByTestId('import-result')).toContainText('1 skipped');
    await importDialog.getByRole('button', { name: /done/i }).click();
    expect((await contacts().findOne({ email: 'imported1@zibara.test' }))?.tags).toEqual(['vip', 'friends']);
    expect((await contacts().findOne({ email: 'audience0@zibara.test' }))?.status).toBe('unsubscribed');

    await contacts().updateOne({ email: 'imported2@zibara.test' }, { $set: { firstName: '=HYPERLINK("http://evil.example")' } });
    const exported = await page.request.get('/api/admin/mail/contacts/export');
    expect(exported.headers()['content-type']).toContain('text/csv');
    const csvBody = await exported.text();
    expect(csvBody).toContain('imported1@zibara.test');
    expect(csvBody).toContain(`"'=HYPERLINK(""http://evil.example"")"`);

    await page.getByLabel('Filter by status').selectOption('unsubscribed');
    await expect(page.getByTestId('contact-row').first()).toContainText('audience0@zibara.test', { timeout: 20_000 });
  });

  test('templates: typos refused, preview live, saved email uses the edit, reset restores it', async ({ page }) => {
    // The old address still gets you there.
    await page.goto('/admin/email-templates');
    await expect(page).toHaveURL(/\/admin\/mail\/templates$/, { timeout: 30_000 });
    await expect(page.getByRole('link', { name: /on its way/i })).toBeVisible({ timeout: 20_000 });
    await page.getByRole('link', { name: /on its way/i }).click();

    const body = page.getByLabel('Message', { exact: true });
    await expect(body).toBeVisible({ timeout: 30_000 });
    const frame = page.frameLocator('[data-testid="mail-preview-frame"]');
    await expect(frame.getByText(/left the studio and are on their way/)).toBeVisible({ timeout: 20_000 });

    await body.fill('Hello {{frstName}}');
    await expect(page.getByRole('alert').filter({ hasText: /Unknown placeholder/ })).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: /^save$/i }).click();
    await expect(page.getByText(/Unknown placeholder/).first()).toBeVisible();

    await body.fill('Hello {{firstName}}, it is on the road!');
    await expect(frame.getByText('Hello Ada, it is on the road!')).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: /^save$/i }).click();
    await expect(page.getByText('Template saved')).toBeVisible({ timeout: 20_000 });

    const { orderNumber, email } = await seedOrder();
    const order = await orders().findOne({ orderNumber });
    const changed = await page.request.put(`/api/admin/orders/${order!._id}`, { data: { orderStatus: 'shipped' } });
    expect(changed.ok()).toBeTruthy();
    await waitForEmail(email, /on its way/);
    expect(emailMatching(email, /on its way/).text).toContain('Hello Ada, it is on the road!');

    await page.getByRole('button', { name: /^reset$/i }).click();
    await page.getByRole('button', { name: /yes, reset/i }).click();
    await expect(body).toHaveValue(/left the studio and are on their way/, { timeout: 20_000 });

    // Switching an automatic email off here reaches the real behaviour.
    await page.getByRole('switch', { name: /send this email automatically/i }).click();
    await expect(page.getByText('This email is off')).toBeVisible({ timeout: 20_000 });
    const second = await seedOrder();
    const secondOrder = await orders().findOne({ orderNumber: second.orderNumber });
    await page.request.put(`/api/admin/orders/${secondOrder!._id}`, { data: { orderStatus: 'shipped' } });
    await page.waitForTimeout(1500);
    expect(capturedEmails(second.email).length).toBe(0);
    await page.getByRole('switch', { name: /send this email automatically/i }).click();
    await expect(page.getByText('This email is on')).toBeVisible({ timeout: 20_000 });
  });

  test('settings save, and emergency stop holds and releases order email', async ({ page }) => {
    await page.goto('/admin/mail/settings');
    await page.getByLabel(/replies go to/i).fill('hello@zibara.test');
    await page.getByLabel(/campaigns from/i).fill('not an address');
    await page.getByRole('button', { name: /save settings/i }).click();
    await expect(page.getByText(/Enter an address like/)).toBeVisible({ timeout: 20_000 });
    await page.getByLabel(/campaigns from/i).fill('ZIBARASTUDIO <news@zibara.test>');
    await page.getByRole('button', { name: /save settings/i }).click();
    await expect(page.getByText('Settings saved')).toBeVisible({ timeout: 20_000 });
    await page.reload();
    await expect(page.getByLabel(/replies go to/i)).toHaveValue('hello@zibara.test', { timeout: 30_000 });

    await page.goto('/admin/mail');
    await expect(page.getByTestId('health-row').first()).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: /stop all sending/i }).click();
    await page.getByRole('button', { name: /yes, stop everything/i }).click();
    await expect(page.getByRole('button', { name: /resume all sending/i })).toBeVisible({ timeout: 20_000 });

    const { orderNumber, email } = await seedOrder();
    const order = await orders().findOne({ orderNumber });
    await page.request.put(`/api/admin/orders/${order!._id}`, { data: { orderStatus: 'delivered' } });
    await page.waitForTimeout(3000);
    expect(capturedEmails(email).length).toBe(0);
    await page.goto('/admin/mail/activity');
    await expect(page.getByRole('alert').filter({ hasText: /emergency stop is on/i })).toBeVisible({ timeout: 30_000 });
    await page.getByLabel('Search by email').fill(email);
    await expect(page.getByTestId('activity-row')).toHaveCount(1, { timeout: 20_000 });
    await expect(page.getByTestId('activity-row')).toContainText(/queued/i);

    await page.goto('/admin/mail');
    await page.getByRole('button', { name: /resume all sending/i }).click();
    await expect(page.getByRole('button', { name: /stop all sending/i })).toBeVisible({ timeout: 20_000 });
    await waitForEmail(email, /has arrived/);
  });

  test('the activity log can discard a waiting email and retry a failed one', async ({ page }) => {
    const email = unique('activity');
    const failed = new Types.ObjectId();
    const waiting = new Types.ObjectId();
    const base = { kind: 'transactional', templateKey: 'order-shipped', to: email, from: 'a@zibara.test', html: '<p>hi</p>', text: 'hi', attempts: 8, createdAt: new Date(), updatedAt: new Date(), keyGeneration: 0 };
    await messages().insertMany([
      { ...base, _id: failed, subject: 'Failed one', status: 'failed', lastError: 'Simulated', nextAttemptAt: new Date() },
      { ...base, _id: waiting, subject: 'Waiting one', status: 'queued', nextAttemptAt: new Date(Date.now() + 3_600_000) },
    ]);
    await page.goto('/admin/mail/activity');
    await page.getByLabel('Search by email').fill(email);
    await expect(page.getByTestId('activity-row')).toHaveCount(2, { timeout: 30_000 });
    await page.getByRole('button', { name: `Discard email to ${email}` }).click();
    await expect.poll(async () => (await messages().findOne({ _id: waiting }))?.status, { timeout: 15_000 }).toBe('cancelled');
    await page.getByRole('button', { name: `Retry email to ${email}` }).click();
    await waitForEmail(email, /Failed one/);
    expect(capturedEmails(email).length).toBe(1);
    expect((await messages().findOne({ _id: failed }))?.keyGeneration).toBe(1);
  });

  test('a draft can be scheduled, and the schedule can be cancelled', async ({ page }) => {
    const created = await page.request.post('/api/admin/mail/campaigns', { data: { fromTemplate: 'campaign-announcement', name: 'Later', audience: { segments: ['newsletter'] } } });
    const { data } = await created.json();
    await page.goto(`/admin/mail/campaigns/${data._id}`);
    await page.getByRole('button', { name: /^3\. review$/i }).click();
    await expect(page.getByTestId('review-count')).toBeVisible({ timeout: 30_000 });
    const count = await page.getByTestId('review-count').textContent();
    await page.getByRole('checkbox', { name: /schedule for later/i }).check();
    const inAnHour = new Date(Date.now() + 3_600_000 - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
    await page.getByLabel('Send date and time').fill(inAnHour);
    await page.getByLabel(/to confirm/i).fill(String(count).replace(/\D/g, ''));
    await page.getByRole('button', { name: /schedule campaign/i }).click();
    await expect(page.getByRole('status').filter({ hasText: /scheduled to send/i })).toBeVisible({ timeout: 20_000 });
    const before = capturedEmails().length;
    await page.getByRole('button', { name: /cancel the schedule/i }).click();
    await expect(page.getByRole('status').filter({ hasText: /scheduled to send/i })).toBeHidden({ timeout: 20_000 });
    expect((await db().collection('mailcampaigns').findOne({ name: 'Later' }))?.status).toBe('draft');
    expect(capturedEmails().length).toBe(before);
  });

  test('every mail screen fits a phone, with nothing scrolling sideways', async ({ page }) => {
    // Long text is what pushes a layout wider than the screen, so the data has some.
    const campaign = await db().collection('mailcampaigns').insertOne({
      name: 'A campaign name long enough to wrap several times on any phone screen at all',
      subject: 'Hello',
      status: 'paused',
      pauseReason: 'manual',
      blocks: [{ type: 'text', text: 'Hi' }],
      audience: { segments: ['newsletter'] },
      counters: { total: 2, queued: 1, sent: 1 },
      events: [],
      round: 1,
      startedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await seedContacts(1, `a.very.long.address.that.does.not.stop.${'x'.repeat(40)}`);
    const paths = ['/admin', '/admin/mail', '/admin/mail/campaigns', `/admin/mail/campaigns/${campaign.insertedId}`, '/admin/mail/audience', '/admin/mail/templates', '/admin/mail/templates/order-shipped', '/admin/mail/activity', '/admin/mail/settings'];
    for (const width of [320, 375]) {
      await page.setViewportSize({ width, height: 800 });
      for (const path of paths) {
        await page.goto(path);
        await page.waitForLoadState('networkidle');
        const sideways = await page.evaluate(() => ({
          page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          inner: [...document.querySelectorAll('main *')]
            .filter((el) => ['auto', 'scroll'].includes(getComputedStyle(el).overflowX) && el.scrollWidth > el.clientWidth + 1)
            .map((el) => `${el.tagName.toLowerCase()}${el.getAttribute('aria-label') ? `[${el.getAttribute('aria-label')}]` : ''}`),
        }));
        expect(sideways.page, `${path} at ${width}px overflows by ${sideways.page}px`).toBeLessThanOrEqual(1);
        expect(sideways.inner, `${path} at ${width}px has something scrolling sideways`).toEqual([]);
      }
    }
  });

  test('a stat card left alone on the last row of the dashboard fills that row', async ({ page }) => {
    for (const width of [375, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/admin');
      const cards = page.getByTestId('stat-card');
      await expect(cards.last()).toContainText('Subscribers', { timeout: 30_000 });
      const boxes = await cards.evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().width));
      // The grid's inner width: a bordered grid's box is wider than the row its cards fill.
      const grid = await cards.first().evaluate((element) => element.parentElement!.clientWidth);
      const columns = width < 1024 ? 2 : 4;
      if (boxes.length % columns === 1) expect(Math.round(boxes.at(-1)!), `${width}px`).toBe(Math.round(grid));
      expect(boxes.at(-1)! > boxes[0], `${width}px`).toBe(boxes.length % columns === 1);
    }
  });

  test('every template renders cleanly at phone and desktop widths', async ({ page }) => {
    const list = await (await page.request.get('/api/admin/mail/templates')).json();
    mkdirSync(SCREENSHOTS, { recursive: true });
    expect(list.data.length).toBeGreaterThanOrEqual(18);
    for (const template of list.data as Array<{ key: string }>) {
      const response = await page.request.post(`/api/admin/mail/templates/${template.key}/preview`, { data: {} });
      expect(response.ok(), template.key).toBeTruthy();
      const { data } = await response.json();
      for (const width of [375, 600]) {
        await page.setViewportSize({ width, height: 900 });
        await page.setContent(data.html);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow, `${template.key} at ${width}px overflows by ${overflow}px`).toBeLessThanOrEqual(0);
        await page.screenshot({ path: join(SCREENSHOTS, `${template.key}-${width}.png`), fullPage: true });
      }
    }
  });
});

test.describe('security', () => {
  function adminRoutes(directory: string): string[] {
    return readdirSync(directory).flatMap((entry) => {
      const full = join(directory, entry);
      return statSync(full).isDirectory() ? adminRoutes(full) : entry === 'route.ts' ? [full] : [];
    });
  }

  const id = '507f1f77bcf86cd799439011';
  const urls = adminRoutes(join(process.cwd(), 'app/api/admin/mail')).map((file) => ({
    url: `/${relative(join(process.cwd(), 'app'), file).split(sep).slice(0, -1).join('/')}`
      .replace('[id]/[action]', `${id}/pause`)
      .replace('[id]', id)
      .replace('[key]', 'order-shipped'),
    methods: [...readFileSync(file, 'utf8').matchAll(/export async function (GET|POST|PUT|DELETE)/g)].map((match) => match[1]),
  }));

  test('no admin mail route works without a session or from another site', async ({ request }) => {
    expect(urls.length).toBeGreaterThanOrEqual(15);
    for (const { url, methods } of urls) {
      for (const method of methods) {
        const anonymous = await request.fetch(url, { method, data: method === 'GET' ? undefined : {} });
        expect(anonymous.status(), `${method} ${url} without a session`).toBe(401);
        if (method !== 'GET') {
          const crossSite = await request.fetch(url, { method, data: {}, headers: { origin: 'https://attacker.example' } });
          expect(crossSite.status(), `${method} ${url} from another site`).toBe(403);
        }
      }
    }
  });

  test('the mail pages send a logged-out visitor to the login page', async ({ page }) => {
    await page.goto('/admin/mail');
    await expect(page).toHaveURL(/\/admin\/login/, { timeout: 30_000 });
  });

  test('confirm and unsubscribe links are only acted on by POST', async ({ request }) => {
    for (const path of ['/api/newsletter/confirm', '/api/newsletter/unsubscribe', '/api/newsletter/resubscribe', '/api/newsletter/subscribe']) {
      const response = await request.get(`${path}?token=${'x'.repeat(30)}`);
      expect(response.status(), path).toBe(405);
    }
  });

  test('the newsletter pages are hidden from search engines', async ({ page, request }) => {
    await page.goto('/newsletter/confirm');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/, { timeout: 30_000 });
    const robots = await (await request.get('/robots.txt')).text();
    expect(robots).toContain('/newsletter/');
  });
});
