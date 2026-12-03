/**
 * The reports against a small, fully known week of visits and sales, so every
 * number can be checked by hand: Lagos day boundaries, revenue in naira from
 * orders in two currencies, ad spend shared across days, filters, the funnel,
 * products, recordings, retention and forgetting a visitor.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { setupAnalyticsTests } from './helpers';

let env: Awaited<ReturnType<typeof setupAnalyticsTests>>;
let reports: typeof import('../../lib/analytics/reports');
let query: typeof import('../../lib/analytics/query');
let maintenance: typeof import('../../lib/analytics/maintenance');
let privacy: typeof import('../../lib/analytics/privacy');
let settingsLib: typeof import('../../lib/analytics/settings');
let models: Record<string, any>;

const P1 = '64b7f0c2a1b2c3d4e5f60001';
const P2 = '64b7f0c2a1b2c3d4e5f60002';
const at = (iso: string) => new Date(iso);
const range = (extra = '') => new Request(`https://zibara.test/api/admin/analytics/overview?range=custom&from=2026-10-01&to=2026-10-07${extra}`);

before(async () => {
  env = await setupAnalyticsTests(__filename);
  await env.reset();
  reports = await import('../../lib/analytics/reports');
  query = await import('../../lib/analytics/query');
  maintenance = await import('../../lib/analytics/maintenance');
  privacy = await import('../../lib/analytics/privacy');
  settingsLib = await import('../../lib/analytics/settings');
  models = {
    Session: (await import('../../models/AnalyticsSession')).default,
    Pageview: (await import('../../models/AnalyticsPageview')).default,
    Event: (await import('../../models/AnalyticsEvent')).default,
    Visitor: (await import('../../models/AnalyticsVisitor')).default,
    Recording: (await import('../../models/AnalyticsRecording')).default,
    Spend: (await import('../../models/AnalyticsSpend')).default,
    Settings: (await import('../../models/AnalyticsSettings')).default,
    Order: (await import('../../models/Order')).default,
    Product: (await import('../../models/Product')).default,
  };
  await seed();
});
after(() => env.teardown());

const instagram = { channel: 'paid_social', source: 'instagram', medium: 'paid', campaign: 'summer drop', device: 'mobile', browser: 'Instagram', os: 'iOS', country: 'NG' };

async function seed() {
  const { Session, Pageview, Event, Visitor, Order, Product, Spend } = models;
  await Product.insertMany([
    { _id: P1, name: 'Crochet Top', price: 20, description: 'Top', images: ['https://res.cloudinary.com/x/top.jpg'], category: 'tops' },
    { _id: P2, name: 'Beach Bag', price: 5, description: 'Bag', images: ['https://res.cloudinary.com/x/bag.jpg'], category: 'bags' },
  ]);
  await Visitor.create({ _id: 'visitor0001', firstSeenAt: at('2026-10-02T10:00:00Z'), lastSeenAt: at('2026-10-06T23:40:00Z'), sessions: 2, firstTouch: { channel: 'paid_social', source: 'instagram', campaign: 'summer drop' } });
  await Session.insertMany([
    // An Instagram ad visit that bought.
    { _id: 'S1-session', visitorId: 'visitor0001', consent: 'full', newVisitor: true, startedAt: at('2026-10-02T10:00:00Z'), lastSeenAt: at('2026-10-02T10:05:00Z'), pageviews: 3, activeMs: 120_000, cartAdds: 1, checkoutAt: at('2026-10-02T10:03:00Z'), orderNumbers: ['CRL-A'], entryPath: '/', exitPath: '/checkout', ...instagram, region: 'Lagos', city: 'Lagos', hasReplay: true },
    // A Google visitor who left at once.
    { _id: 'S2-session', visitorId: 'a_anon00002', consent: 'anonymous', startedAt: at('2026-10-03T12:00:00Z'), lastSeenAt: at('2026-10-03T12:00:03Z'), pageviews: 1, activeMs: 3_000, entryPath: '/', exitPath: '/', channel: 'organic_search', source: 'google', medium: 'organic', device: 'desktop', browser: 'Chrome', os: 'Windows', country: 'GB' },
    // 00:30 on 7 October in Lagos, though still the 6th in UTC. Added to cart, never paid.
    { _id: 'S3-session', visitorId: 'visitor0001', consent: 'full', newVisitor: false, startedAt: at('2026-10-06T23:30:00Z'), lastSeenAt: at('2026-10-06T23:40:00Z'), pageviews: 2, activeMs: 40_000, cartAdds: 1, checkoutAt: at('2026-10-06T23:35:00Z'), entryPath: `/product/${P2}`, exitPath: '/checkout', channel: 'direct', source: '(direct)', medium: '(none)', device: 'mobile', browser: 'Safari', os: 'iOS', country: 'NG' },
    // 00:30 on 1 October in Lagos: inside the range.
    { _id: 'S4-session', visitorId: 'a_anon00004', consent: 'anonymous', startedAt: at('2026-09-30T23:30:00Z'), lastSeenAt: at('2026-09-30T23:30:15Z'), pageviews: 1, activeMs: 15_000, entryPath: `/product/${P1}`, exitPath: `/product/${P1}`, channel: 'email', source: 'newsletter', medium: 'email', campaign: 'july', device: 'mobile', browser: 'Chrome', os: 'Android', country: 'NG' },
    // 23:30 on 30 September in Lagos: outside it.
    { _id: 'S5-session', visitorId: 'a_anon00005', consent: 'anonymous', startedAt: at('2026-09-30T22:30:00Z'), lastSeenAt: at('2026-09-30T22:31:00Z'), pageviews: 1, activeMs: 50_000, entryPath: '/', exitPath: '/', channel: 'direct', source: '(direct)', medium: '(none)', device: 'mobile', country: 'NG' },
  ]);
  const view = (id: string, sessionId: string, path: string, startedAt: string, extra: Record<string, unknown> = {}) => {
    const session = { 'S1-session': instagram, 'S2-session': { channel: 'organic_search', source: 'google', device: 'desktop', country: 'GB' }, 'S3-session': { channel: 'direct', source: '(direct)', device: 'mobile', country: 'NG' }, 'S4-session': { channel: 'email', source: 'newsletter', campaign: 'july', device: 'mobile', country: 'NG' }, 'S5-session': { channel: 'direct', device: 'mobile', country: 'NG' } }[sessionId];
    return { _id: id, sessionId, visitorId: sessionId === 'S1-session' || sessionId === 'S3-session' ? 'visitor0001' : `a_${sessionId}`, path, startedAt: at(startedAt), ...(path.startsWith('/product/') ? { productId: path.slice(9) } : {}), ...session, ...extra };
  };
  await Pageview.insertMany([
    view('pv-s1-0001', 'S1-session', '/', '2026-10-02T10:00:00Z', { entry: true, activeMs: 20_000, scrollPct: 100 }),
    view('pv-s1-0002', 'S1-session', `/product/${P1}`, '2026-10-02T10:01:00Z', { prevPath: '/', activeMs: 60_000, scrollPct: 80, vitals: { lcp: 1800, cls: 0.02 } }),
    view('pv-s1-0003', 'S1-session', '/checkout', '2026-10-02T10:03:00Z', { prevPath: `/product/${P1}`, activeMs: 40_000, scrollPct: 50 }),
    view('pv-s2-0001', 'S2-session', '/', '2026-10-03T12:00:00Z', { entry: true, activeMs: 3_000, scrollPct: 20, vitals: { lcp: 5200, cls: 0.3 } }),
    view('pv-s3-0001', 'S3-session', `/product/${P2}`, '2026-10-06T23:30:00Z', { entry: true, activeMs: 25_000, scrollPct: 90 }),
    view('pv-s3-0002', 'S3-session', '/checkout', '2026-10-06T23:35:00Z', { prevPath: `/product/${P2}`, activeMs: 15_000, scrollPct: 40 }),
    view('pv-s4-0001', 'S4-session', `/product/${P1}`, '2026-09-30T23:30:00Z', { entry: true, activeMs: 15_000, scrollPct: 30 }),
    view('pv-s5-0001', 'S5-session', '/', '2026-09-30T22:30:00Z', { entry: true, activeMs: 50_000 }),
  ]);
  const event = (id: string, sessionId: string, type: string, iso: string, path: string, props: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
    ({ _id: id, sessionId, visitorId: 'visitor0001', type, at: at(iso), path, props, ...(props.productId ? { productId: props.productId } : {}), ...(sessionId === 'S1-session' ? instagram : { channel: 'direct', device: 'mobile', country: 'NG' }), ...extra });
  await Event.insertMany([
    event('ev-0000001', 'S1-session', 'add_to_cart', '2026-10-02T10:02:00Z', `/product/${P1}`, { productId: P1, name: 'Crochet Top', qty: 1 }),
    event('ev-0000002', 'S3-session', 'add_to_cart', '2026-10-06T23:31:00Z', `/product/${P2}`, { productId: P2, name: 'Beach Bag', qty: 1 }),
    event('ev-0000003', 'S1-session', 'click', '2026-10-02T10:01:30Z', `/product/${P1}`, { label: 'Add to cart', tag: 'button', sel: 'body>main>button', rx: 0.5, ry: 0.5, x: 100, y: 900, vw: 390, dh: 2400 }),
    event('ev-0000004', 'S1-session', 'click', '2026-10-02T10:01:40Z', `/product/${P1}`, { label: 'Add to cart', tag: 'button', sel: 'body>main>button', rx: 0.4, ry: 0.6, x: 98, y: 902, vw: 390, dh: 2400 }),
    event('ev-0000005', 'S1-session', 'click', '2026-10-02T10:01:50Z', `/product/${P1}`, { label: 'Size M', tag: 'button', sel: 'body>main>div>button', x: 50, y: 700, vw: 1280, dh: 1800 }),
    event('ev-0000006', 'S3-session', 'form_field', '2026-10-06T23:36:00Z', '/checkout', { form: '/checkout', field: 'email', filled: true, ms: 4_000 }),
    event('ev-0000007', 'S3-session', 'form_field', '2026-10-06T23:37:00Z', '/checkout', { form: '/checkout', field: 'phone', filled: false, ms: 9_000 }),
    event('ev-0000008', 'S3-session', 'error', '2026-10-06T23:37:30Z', '/checkout', { msg: 'Cannot read properties of undefined', src: 'zibara.store/_next/static/chunk.js' }),
  ]);
  const attribution = { sessionId: 'S1-session', visitorId: 'visitor0001', consent: 'full', ...instagram, landingPath: '/', sessionStartedAt: at('2026-10-02T10:00:00Z'), visitorSessions: 1 };
  const order = (orderNumber: string, overrides: Record<string, unknown>) => ({
    orderNumber, customer: { firstName: 'Ada', lastName: 'Obi', email: `${orderNumber.toLowerCase()}@example.com` },
    subtotal: 0, total: 0, paymentMethod: 'paystack', paymentStatus: 'paid', orderStatus: 'processing', createdAt: at('2026-10-01T00:00:00Z'), ...overrides,
  });
  await Order.insertMany([
    order('CRL-A', { currency: 'NGN', total: 30_000, baseTotal: 20, exchangeRate: 1500, paidAt: at('2026-10-02T10:04:00Z'), attribution, items: [{ productId: P1, name: 'Crochet Top', price: 30_000, basePrice: 20, quantity: 1 }] }),
    // Paid in dollars and never tracked: still revenue, converted at today's naira rate.
    order('CRL-B', { currency: 'USD', total: 10, baseTotal: 10, exchangeRate: 1, paidAt: at('2026-10-04T08:00:00Z'), items: [{ productId: P2, name: 'Beach Bag', price: 5, basePrice: 5, quantity: 2 }] }),
    order('CRL-C', { currency: 'NGN', total: 9_000, paymentStatus: 'pending', createdAt: at('2026-10-05T08:00:00Z') }),
    order('CRL-D', { currency: 'NGN', total: 7_000, paidAt: at('2026-09-30T22:00:00Z') }),
  ]);
  await Spend.insertMany([
    // Six days, three of them in the range: half the money counts.
    { campaign: 'summer drop', platform: 'Instagram', amount: 10_000, currency: 'NGN', from: query.lagosMidnight(2026, 9, 28), to: query.lagosMidnight(2026, 10, 3) },
    { campaign: 'winter', platform: 'TikTok', amount: 2_000, currency: 'NGN', from: query.lagosMidnight(2026, 10, 2), to: query.lagosMidnight(2026, 10, 2) },
  ]);
}

test('the overview counts visits by when they started in Lagos, and sales in naira', async () => {
  const data = await reports.overviewReport(query.parseReportQuery(range()));
  assert.equal(data.currency, 'NGN');
  const t = data.totals;
  assert.equal(t.sessions, 4);
  assert.equal(t.visitors, 3);
  assert.equal(t.pageviews, 7);
  assert.equal(t.bounceRate, 25);
  assert.equal(t.avgEngagedMs, 44_500);
  assert.equal(t.orders, 2);
  assert.equal(t.revenue, 45_000, '₦30,000 charged in naira plus $10 at ₦1,500');
  assert.equal(t.avgOrderValue, 22_500);
  assert.equal(t.conversionRate, 50);
  assert.equal(data.previous.orders, 1, 'the week before has the late-September sale');

  assert.equal(data.series.length, 7);
  assert.equal(data.series[0].sessions, 1, '1 October starts at 23:00 UTC the day before');
  assert.equal(data.series[6].sessions, 1, 'the visit at 23:30 UTC on the 6th is the 7th in Lagos');
  assert.equal(data.series.reduce((sum, day) => sum + day.revenue, 0), 45_000);
  assert.equal(data.products[0].name, 'Crochet Top');
  assert.equal(data.products[0].views, 2);
});

test('a filter narrows visits and sales alike', async () => {
  const data = await reports.overviewReport(query.parseReportQuery(range('&channel=paid_social')));
  assert.equal(data.totals.sessions, 1);
  assert.equal(data.totals.orders, 1);
  assert.equal(data.totals.revenue, 30_000);
  const returning = await reports.overviewReport(query.parseReportQuery(range('&visitor=returning')));
  assert.equal(returning.totals.sessions, 1);
  assert.equal(returning.totals.orders, 0);
});

test('campaigns show their sales against the share of spend that falls in the period', async () => {
  const data = await reports.sourcesReport(query.parseReportQuery(range()));
  const summer = data.campaigns.find((row) => row.key === 'summer drop')!;
  assert.equal(summer.sessions, 1);
  assert.equal(summer.orders, 1);
  assert.equal(summer.revenue, 30_000);
  assert.equal(summer.spend, 5_000);
  assert.equal(summer.roas, 6);
  assert.equal(summer.costPerOrder, 5_000);
  const winter = data.campaigns.find((row) => row.key === 'winter')!;
  assert.equal(winter.sessions, 0, 'paid for with no visits yet still shows');
  assert.equal(winter.spend, 2_000);
  assert.equal(winter.roas, 0);
  const notTracked = data.channels.find((row) => row.key === '(not tracked)')!;
  assert.equal(notTracked.orders, 1, 'a sale the tracker never saw is still counted');
  assert.equal(notTracked.revenue, 15_000);
  const instagramRow = data.sourceMedium.find((row) => row.source === 'instagram')!;
  assert.equal(instagramRow.revenue, 30_000);
});

test('products bring together views, cart adds and sales', async () => {
  const data = await reports.productsReport(query.parseReportQuery(range()));
  const top = data.products.find((row) => row.id === P1)!;
  assert.equal(top.name, 'Crochet Top');
  assert.equal(top.views, 2);
  assert.equal(top.viewers, 2);
  assert.equal(top.cartAdds, 1);
  assert.equal(top.unitsSold, 1);
  assert.equal(top.revenue, 30_000);
  assert.equal(top.cartRate, 50);
  assert.equal(top.purchaseRate, 50);
  const bag = data.products.find((row) => row.id === P2)!;
  assert.equal(bag.unitsSold, 2);
  assert.equal(bag.revenue, 15_000);
  assert.equal(data.products[0].id, P1, 'sorted by revenue');
});

test('the funnel follows visits from arriving to paying', async () => {
  const data = await reports.funnelReport(query.parseReportQuery(range()));
  assert.deepEqual(data.steps.map((step) => step.sessions), [4, 3, 2, 2, 1, 1]);
  assert.deepEqual(data.steps.map((step) => step.ofVisits), [100, 75, 50, 50, 25, 25]);
  assert.equal(data.cartAbandonment, 50);
  assert.deepEqual(data.abandoned.lastField, [{ field: 'phone', sessions: 1 }]);
  const phone = data.checkoutFields.find((row) => row.field === 'phone')!;
  assert.equal(phone.filled, 0);
  assert.equal(data.devices.find((row) => row.key === 'mobile')!.paid, 1);
});

test('pages and one page in depth: scroll reach, clicks for the heatmap, speed and errors', async () => {
  const pages = await reports.pagesReport(query.parseReportQuery(range()));
  const home = pages.pages.find((row) => row.key === '/')!;
  assert.equal(home.views, 2);
  assert.equal(home.entries, 2);
  assert.equal(home.bounceRate, 50);
  assert.equal(pages.errors[0].message, 'Cannot read properties of undefined');
  assert.equal(pages.vitals.lcp.samples, 2);
  assert.equal(pages.vitals.lcp.p75, 5200);

  const detail = await reports.pageDetailReport(query.parseReportQuery(range()), `/product/${P1}`, 'mobile');
  assert.equal(detail.views, 2);
  assert.equal(detail.reach.find((row) => row.depth === 50)!.percent, 50);
  assert.equal(detail.reach.find((row) => row.depth === 30)!.percent, 100);
  assert.equal(detail.points.length, 2, 'only phone-width clicks for the phone heatmap');
  assert.deepEqual(detail.clickTargets.map((row) => [row.label, row.clicks]), [['Add to cart', 2], ['Size M', 1]]);
  assert.equal(detail.next[0].key, '/checkout');
  assert.equal(detail.previous[0].key, '/');
});

test('audience: places, devices, new and returning, and the busiest hours in Lagos', async () => {
  const data = await reports.audienceReport(query.parseReportQuery(range()));
  assert.equal(data.countries.find((row) => row.key === 'NG')!.sessions, 3);
  assert.equal(data.countries.find((row) => row.key === 'NG')!.revenue, 30_000);
  assert.deepEqual(data.cities.map((row) => row.key), ['Lagos']);
  const types = Object.fromEntries(data.visitorTypes.map((row) => [row.key, row.sessions]));
  assert.deepEqual(types, { anonymous: 2, new: 1, returning: 1 });
  // 7 October 2026 is a Wednesday, and 23:30 UTC is half past midnight in Lagos.
  assert.ok(data.hours.some((row) => row.day === 3 && row.hour === 0 && row.sessions === 1));
});

test('sessions can be listed by what happened in them, and opened with their recording', async () => {
  const q = query.parseReportQuery(range());
  const converted = await reports.sessionList(q, { page: 1, limit: 25, converted: true });
  assert.deepEqual(converted.sessions.map((row) => row.id), ['S1-session']);
  assert.deepEqual(converted.sessions[0].paidOrders, ['CRL-A']);
  const byPage = await reports.sessionList(q, { page: 1, limit: 25, path: '/checkout' });
  assert.deepEqual(byPage.sessions.map((row) => row.id).sort(), ['S1-session', 'S3-session']);
  const withErrors = await reports.sessionList(q, { page: 1, limit: 25, errors: true });
  assert.equal(withErrors.total, 0, 'the seeded visits carry no error count');

  const piece = (events: unknown[]) => gzipSync(Buffer.from(JSON.stringify(events)));
  await models.Recording.insertMany([
    { sessionId: 'S1-session', recordingId: 'rec-000001', seq: 1, startedAt: at('2026-10-02T10:01:00Z'), endedAt: at('2026-10-02T10:02:00Z'), size: 10, events: 1, data: piece([{ type: 3, timestamp: 3 }]) },
    { sessionId: 'S1-session', recordingId: 'rec-000001', seq: 0, startedAt: at('2026-10-02T10:00:00Z'), endedAt: at('2026-10-02T10:01:00Z'), size: 10, events: 2, data: piece([{ type: 4, timestamp: 1 }, { type: 2, timestamp: 2 }]) },
  ]);
  const events = JSON.parse((await reports.recordingEvents('S1-session', 'rec-000001'))!);
  assert.deepEqual(events.map((event: { timestamp: number }) => event.timestamp), [1, 2, 3], 'pieces join in order');
  const detail = (await reports.sessionDetail('S1-session'))!;
  assert.equal(detail.pageviews.length, 3);
  assert.equal(detail.recordings[0].pieces, 2);
  assert.equal(detail.otherSessions[0].id, 'S3-session');
  assert.equal(detail.orders[0].orderNumber, 'CRL-A');
});

test('cleanup keeps data only as long as Settings say, and recordings within their space', async () => {
  const { Event, Recording, Session, Settings } = models;
  await Settings.updateOne({ key: 'default' }, { $set: { eventsDays: 7, replayStorageMb: 50 } }, { upsert: true });
  settingsLib.clearAnalyticsSettingsCache();
  await Event.create({ _id: 'ev-old-0001', sessionId: 'S1-session', visitorId: 'visitor0001', type: 'click', at: new Date(Date.now() - 30 * 24 * 60 * 60_000) });
  await Session.create({ _id: 'S9-session', visitorId: 'visitor0001', consent: 'full', startedAt: new Date(), lastSeenAt: new Date(), hasReplay: true });
  await Recording.create({ sessionId: 'S9-session', recordingId: 'rec-000009', seq: 0, startedAt: new Date(), endedAt: new Date(), size: 40 * 1024 * 1024, data: Buffer.from('x') });
  await Recording.updateMany({ sessionId: 'S1-session' }, { $set: { size: 20 * 1024 * 1024 } });

  const removed = await maintenance.runAnalyticsCleanup();
  assert.equal(await Event.countDocuments({ _id: 'ev-old-0001' }), 0);
  assert.ok(removed.events >= 1);
  // 80 MB of recordings against 50 MB: the oldest visit's go first.
  assert.equal(await Recording.countDocuments({ sessionId: 'S1-session' }), 0);
  assert.equal(await Recording.countDocuments({ sessionId: 'S9-session' }), 1);
  assert.equal((await Session.findById('S1-session').lean()).hasReplay, false);
});

test('a visitor can be forgotten by the email they ordered with', async () => {
  await models.Visitor.updateOne({ _id: 'visitor0001' }, { $set: { email: 'ada@example.com' } });
  const removed = await privacy.forgetVisitor({ email: 'ada@example.com' });
  assert.equal(removed.visitors, 1);
  assert.equal(removed.sessions, 3);
  assert.equal(await models.Session.countDocuments({ visitorId: 'visitor0001' }), 0);
  assert.equal(await models.Pageview.countDocuments({ visitorId: 'visitor0001' }), 0);
  assert.equal(await models.Event.countDocuments({ visitorId: 'visitor0001' }), 0);
  const order = await models.Order.findOne({ orderNumber: 'CRL-A' }).lean();
  assert.equal(order.attribution.sessionId, undefined);
  assert.equal(order.attribution.channel, 'paid_social', 'the sale still counts for the ad, without saying who');
});
