/**
 * Analytics through the real storefront and admin: a visit followed from an ad
 * to its paid order, recorded with everything typed hidden, and found again in
 * every report. Also what declining the banner means, and phone layouts.
 */
import { gunzipSync } from 'node:zlib';
import { test, expect, type Page } from '@playwright/test';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';

const ADMIN = { email: 'analytics-admin@zibara.test', password: 'correct-horse-battery' };
const SHOPPER = { firstName: 'Zainab', lastName: 'Recorded', email: 'zainab.analytics@zibara.test', phone: '+2348011112222', address: '7 Hidden Typing Close' };
const INSTAGRAM_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 330.0.0.36.106 (iPhone14,5; iOS 17_5; en_GB)';

const db = () => mongoose.connection.db!;
const collection = (name: string) => db().collection(name);
const state: { productId?: string; productName?: string; sessionId?: string; orderNumber?: string } = {};

async function login(page: Page) {
  await page.goto('/admin/login');
  await page.getByPlaceholder('Email Address').fill(ADMIN.email);
  await page.locator('input[type="password"]').fill(ADMIN.password);
  await page.getByRole('button', { name: /sign in|log in|login/i }).click();
  await expect(page).toHaveURL(/\/admin$/, { timeout: 45_000 });
}

const noPopup = (page: Page) => page.route('**/api/popup', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, popup: { enabled: false } }) }));

test.describe.configure({ mode: 'serial' });
test.setTimeout(180_000);

test.beforeAll(async () => {
  if (!process.env.MONGODB_URI) throw new Error('Set MONGODB_URI to the same database the test server uses.');
  await mongoose.connect(process.env.MONGODB_URI);
  await collection('ratelimitbuckets').deleteMany({});
  await Promise.all(['analyticssessions', 'analyticspageviews', 'analyticsevents', 'analyticsvisitors', 'analyticsrecordings', 'analyticsspends'].map((name) => collection(name).deleteMany({})));
  await collection('analyticssettings').updateOne({ key: 'default' }, { $set: { enabled: true, consentMode: 'ask', countAdmins: false, replayEnabled: true, replaySampleRate: 100, replayStorageMb: 1024 } }, { upsert: true });
  await collection('orders').deleteMany({ 'customer.email': SHOPPER.email });
  await collection('admins').updateOne(
    { email: ADMIN.email },
    { $set: { email: ADMIN.email, password: await bcrypt.hash(ADMIN.password, 4), name: 'Analytics Admin', role: 'admin', isActive: true } },
    { upsert: true },
  );
});

test.afterAll(async () => {
  await collection('analyticssettings').updateOne({ key: 'default' }, { $set: { consentMode: 'ask', countAdmins: false } });
  await mongoose.disconnect();
});

test('an Instagram ad visit is followed to its paid order, and recorded with typing hidden', async ({ browser }) => {
  const shopper = await browser.newContext({ viewport: { width: 390, height: 844 }, userAgent: INSTAGRAM_IPHONE, hasTouch: true, isMobile: true });
  const page = await shopper.newPage();
  await noPopup(page);
  const products = (await (await page.request.get('/api/products')).json()).data as Array<{ _id: string; name: string; price: number; sizes?: string[]; inStock?: boolean }>;
  const product = products.find((item) => item.price > 0 && item.inStock !== false && item.sizes?.length) || products[0];
  state.productId = product._id;
  state.productName = product.name;

  const firstSend = page.waitForResponse((response) => response.url().includes('/api/analytics/collect'));
  await page.goto('/?utm_source=ig&utm_medium=paid&utm_campaign=e2e-drop&fbclid=abc123');
  const banner = page.getByRole('dialog', { name: /help us refine the studio/i });
  await expect(banner).toBeVisible({ timeout: 30_000 });
  // Before anyone chooses, the visit is counted anonymously and nothing is stored.
  const anonymous = await (await firstSend).json();
  expect(anonymous.sid).toBeTruthy();
  expect(await page.evaluate(() => localStorage.getItem('crl_an'))).toBeNull();
  await banner.getByRole('button', { name: 'Accept' }).click();
  await expect(banner).toBeHidden();
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('crl_an') || '{}'));
  expect(stored.vid).toBeTruthy();
  // Accepting keeps the visit that was already counted, rather than starting another.
  expect(stored.sid).toBe(anonymous.sid);
  state.sessionId = stored.sid;

  await page.goto(`/product/${product._id}`);
  await expect(page.getByRole('heading', { name: product.name })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: product.sizes![0], exact: true }).click();
  await page.getByRole('button', { name: /add to bag/i }).click();
  // Long enough for the recorder to load and send what it has.
  await page.mouse.wheel(0, 600);
  await page.waitForTimeout(6_000);

  await page.goto('/checkout');
  await expect(page.getByRole('heading', { name: /checkout/i })).toBeVisible({ timeout: 30_000 });
  await page.locator('input[name="firstName"]').fill(SHOPPER.firstName);
  await page.locator('input[name="lastName"]').fill(SHOPPER.lastName);
  await page.locator('input[name="email"]').fill(SHOPPER.email);
  await page.locator('input[name="phone"]').fill(SHOPPER.phone);
  await page.locator('input[name="address"]').fill(SHOPPER.address);
  await page.locator('select[name="country"]').selectOption('NG');
  await expect(page.locator('select[name="state"] option[value="LA"]')).toHaveCount(1, { timeout: 15_000 });
  await page.locator('select[name="state"]').selectOption('LA');
  await expect(page.locator('select[name="city"] option[value="Lagos"]')).toHaveCount(1, { timeout: 15_000 });
  await page.locator('select[name="city"]').selectOption('Lagos');
  await page.waitForTimeout(6_000);
  await page.getByRole('button', { name: /place order/i }).click();
  await expect(page).toHaveURL(/\/order-confirmation/, { timeout: 45_000 });
  await page.waitForTimeout(7_000);

  const order = await collection('orders').findOne({ 'customer.email': SHOPPER.email }, { sort: { createdAt: -1 } }) as any;
  expect(order?.paymentStatus).toBe('paid');
  state.orderNumber = order.orderNumber;
  expect(order.attribution).toMatchObject({ channel: 'paid_social', source: 'instagram', campaign: 'e2e-drop', sessionId: state.sessionId, inApp: 'instagram', device: 'mobile' });

  await expect.poll(async () => (await collection('analyticssessions').findOne({ _id: state.sessionId as any }))?.orderNumbers ?? [], { timeout: 30_000 }).toContain(order.orderNumber);
  const session = await collection('analyticssessions').findOne({ _id: state.sessionId as any }) as any;
  expect(session).toMatchObject({ consent: 'full', newVisitor: true, channel: 'paid_social', source: 'instagram', campaign: 'e2e-drop', device: 'mobile', inApp: 'instagram', entryPath: '/' });
  const visitor = await collection('analyticsvisitors').findOne({ _id: session.visitorId }) as any;
  expect(visitor).toMatchObject({ sessions: 1, email: SHOPPER.email, name: `${SHOPPER.firstName} ${SHOPPER.lastName}` });
  expect(visitor.firstTouch).toMatchObject({ source: 'instagram', campaign: 'e2e-drop' });
  expect(session.cartAdds).toBeGreaterThanOrEqual(1);
  expect(session.checkoutAt).toBeTruthy();
  const paths = (await collection('analyticspageviews').find({ sessionId: state.sessionId as any }).toArray()).map((view: any) => view.path);
  expect(paths).toEqual(expect.arrayContaining(['/', `/product/${product._id}`, '/checkout', '/order-confirmation']));
  const events = await collection('analyticsevents').find({ sessionId: state.sessionId as any }).toArray() as any[];
  expect(events.map((event) => event.type)).toEqual(expect.arrayContaining(['add_to_cart', 'begin_checkout', 'payment_started', 'form_field']));
  // Which boxes were used, never what went in them.
  const everything = JSON.stringify(events);
  for (const typed of [SHOPPER.email, SHOPPER.phone, SHOPPER.address, SHOPPER.firstName]) expect(everything).not.toContain(typed);

  await expect.poll(() => collection('analyticsrecordings').countDocuments({ sessionId: state.sessionId as any }), { timeout: 45_000 }).toBeGreaterThan(1);
  const pieces = await collection('analyticsrecordings').find({ sessionId: state.sessionId as any }).sort({ recordingId: 1, seq: 1 }).toArray() as any[];
  const recorded = pieces.map((piece) => gunzipSync(Buffer.from(piece.data.buffer)).toString('utf8')).join('');
  expect(recorded).toContain(product.name.slice(0, 10));
  for (const typed of [SHOPPER.email, SHOPPER.phone, SHOPPER.address, SHOPPER.firstName]) expect(recorded, `"${typed}" must never be in a recording`).not.toContain(typed);
  await shopper.close();
});

test('declining the banner stores nothing on the device and is never recorded, but still counts', async ({ browser }) => {
  const shopper = await browser.newContext();
  const page = await shopper.newPage();
  await noPopup(page);
  await page.goto('/shop?utm_source=e2e-decline&utm_medium=social');
  const banner = page.getByRole('dialog', { name: /help us refine the studio/i });
  await expect(banner).toBeVisible({ timeout: 30_000 });
  await banner.getByRole('button', { name: 'No thanks' }).click();
  await expect(banner).toBeHidden();
  await page.goto('/');
  await page.waitForTimeout(3_000);
  expect(await page.evaluate(() => [localStorage.getItem('crl_consent'), localStorage.getItem('crl_an')])).toEqual(['denied', null]);
  await expect.poll(() => collection('analyticssessions').countDocuments({ source: 'e2e-decline' }), { timeout: 20_000 }).toBe(1);
  // The second page joins the same visit, recognised without anything stored in the browser.
  await expect.poll(async () => (await collection('analyticssessions').findOne({ source: 'e2e-decline' }))?.pageviews, { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
  const session = await collection('analyticssessions').findOne({ source: 'e2e-decline' }) as any;
  expect(session.consent).toBe('anonymous');
  expect(session.visitorId).toMatch(/^a_/);
  expect(await collection('analyticsrecordings').countDocuments({ sessionId: session._id })).toBe(0);
  expect(await collection('analyticsvisitors').countDocuments({ _id: session.visitorId })).toBe(0);
  // Changing one's mind later is one click away, on every page.
  await page.getByRole('button', { name: 'Privacy choices' }).click();
  await expect(banner).toBeVisible();
  await shopper.close();
});

test('a signed-in admin sees no banner and sends nothing while browsing the shop', async ({ page }) => {
  await login(page);
  let sent = 0;
  page.on('request', (request) => { if (request.url().includes('/api/analytics/collect')) sent += 1; });
  await page.goto('/shop');
  await page.waitForTimeout(4_000);
  await expect(page.getByRole('dialog', { name: /help us refine the studio/i })).toHaveCount(0);
  expect(sent).toBe(0);
});

test('Live says signed-in visits are left out, and Count admin visits brings them in, even from a visit that began in the admin', async ({ page }) => {
  await login(page);
  await page.goto('/admin/analytics/live');
  await expect(page.getByTestId('admin-not-counted')).toBeVisible({ timeout: 30_000 });
  await page.goto('/admin/analytics/settings');
  await page.getByRole('switch', { name: 'Count admin visits' }).click();
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('Analytics settings saved.')).toBeVisible();

  // Another tab of the same signed-in browser: it starts in the admin, then follows a link to the shop.
  const since = new Date();
  const shop = await page.context().newPage();
  await noPopup(shop);
  await shop.goto('/admin');
  const sent = shop.waitForResponse((response) => response.url().includes('/api/analytics/collect'), { timeout: 30_000 });
  await shop.getByRole('link', { name: /view site/i }).click();
  expect((await (await sent).json()).ignored).toBeUndefined();
  await expect.poll(() => collection('analyticspageviews').countDocuments({ startedAt: { $gte: since }, path: '/' }), { timeout: 20_000 }).toBe(1);
  await shop.close();

  await page.goto('/admin/analytics/live');
  await expect(page.getByTestId('live-count')).not.toHaveText('0', { timeout: 15_000 });
  await expect(page.getByTestId('admin-not-counted')).toHaveCount(0);
  await page.goto('/admin/analytics/settings');
  await page.getByRole('switch', { name: 'Count admin visits' }).click();
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('Analytics settings saved.').first()).toBeVisible();
});

test('the reports show the visit: overview, campaign sales, products, funnel, live and its recording', async ({ page }) => {
  await login(page);
  await page.goto('/admin/analytics?range=today');
  await expect(page.getByTestId('kpi').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: /^Orders/ })).toContainText(/[1-9]/);

  await page.goto('/admin/analytics/sources?range=today');
  await expect(page.getByText('e2e-drop').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/instagram \/ paid/).first()).toBeVisible();

  await page.goto('/admin/analytics/products?range=today');
  await expect(page.getByText(state.productName!).first()).toBeVisible({ timeout: 30_000 });

  await page.goto('/admin/analytics/funnel?range=today');
  await expect(page.getByText(/6\. Paid/)).toBeVisible({ timeout: 30_000 });

  await page.goto('/admin/analytics/visitors?range=today');
  await expect(page.getByText('Instagram app').first()).toBeVisible({ timeout: 30_000 });

  await page.goto('/admin/analytics/sessions?range=today&replay=1');
  const row = page.getByTestId('session-list').getByRole('link').filter({ hasText: `${SHOPPER.firstName} ${SHOPPER.lastName}` });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.click();
  await expect(page).toHaveURL(new RegExp(`/admin/analytics/sessions/${state.sessionId}`));
  await expect(page.getByText(`Went to pay for ${state.orderNumber}`)).toBeVisible({ timeout: 30_000 });
  const replay = page.frameLocator('[data-testid="replay-stage"] iframe');
  await expect(replay.locator('body')).toContainText(state.productName!.slice(0, 10), { timeout: 30_000 });
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
});

test('a page heatmap draws the clicks over the live page', async ({ page }) => {
  await login(page);
  await page.goto(`/admin/analytics/pages/view?range=today&path=${encodeURIComponent(`/product/${state.productId}`)}`);
  await expect(page.locator('[data-heatmap-status]')).toHaveAttribute('data-heatmap-status', 'ready', { timeout: 30_000 });
  const frame = page.frameLocator(`iframe[title="Heatmap of /product/${state.productId}"]`);
  await expect(frame.locator('#crl-analytics-heatmap')).toHaveCount(1, { timeout: 30_000 });
  await expect(page.getByText(/^[1-9]\d* of [1-9]\d* clicks shown/)).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Scroll', exact: true }).click();
  await expect(frame.locator('#crl-analytics-heatmap')).toHaveCount(1);
});

test('ad spend gives a campaign its return on spend', async ({ page }) => {
  await login(page);
  await page.goto('/admin/analytics/sources?range=today');
  await page.getByRole('button', { name: 'Add ad spend' }).click();
  await page.getByLabel(/campaign name/i).fill('e2e-drop');
  await page.getByLabel(/amount spent/i).fill('1000');
  await page.getByRole('button', { name: 'Save spend' }).click();
  await expect(page.getByText('Spend saved.')).toBeVisible();
  await expect(page.getByText(/\d+\.\d\d×/).first()).toBeVisible({ timeout: 20_000 });
});

test('turning the banner off tracks everyone in full without asking', async ({ page, browser }) => {
  await login(page);
  await page.goto('/admin/analytics/settings');
  await page.getByRole('switch', { name: 'Ask visitors first' }).click();
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('Analytics settings saved.')).toBeVisible();

  const shopper = await browser.newContext();
  const shop = await shopper.newPage();
  await noPopup(shop);
  await shop.goto('/');
  await expect.poll(() => shop.evaluate(() => localStorage.getItem('crl_an')), { timeout: 20_000 }).not.toBeNull();
  await expect(shop.getByRole('dialog', { name: /help us refine the studio/i })).toHaveCount(0);
  await shopper.close();

  await page.getByRole('switch', { name: 'Ask visitors first' }).click();
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('Analytics settings saved.').first()).toBeVisible();
});

test('every analytics screen fits a phone, with nothing scrolling sideways', async ({ page }) => {
  await login(page);
  const paths = [
    '/admin/analytics?range=today', '/admin/analytics/live', '/admin/analytics/sources?range=today', '/admin/analytics/products?range=today',
    '/admin/analytics/pages?range=today', `/admin/analytics/pages/view?range=today&path=${encodeURIComponent(`/product/${state.productId}`)}`,
    '/admin/analytics/funnel?range=today', '/admin/analytics/visitors?range=today', '/admin/analytics/sessions?range=today',
    `/admin/analytics/sessions/${state.sessionId}`, '/admin/analytics/settings',
  ];
  for (const width of [320, 375]) {
    await page.setViewportSize({ width, height: 800 });
    for (const path of paths) {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(500);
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

test('no analytics admin route works without a session or from another site', async ({ request }) => {
  for (const path of ['overview', 'live', 'sources', 'products', 'pages', 'funnel', 'audience', 'sessions', 'settings', 'spend']) {
    expect((await request.get(`/api/admin/analytics/${path}`)).status(), path).toBe(401);
  }
  // A browser always sends its own Origin, so a forged one is tried from outside a browser.
  const forged = await request.put('/api/admin/analytics/settings', { headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' }, data: { enabled: false } });
  expect(forged.status()).toBe(403);
  const settings = await collection('analyticssettings').findOne({ key: 'default' });
  expect(settings?.enabled).toBe(true);
});
