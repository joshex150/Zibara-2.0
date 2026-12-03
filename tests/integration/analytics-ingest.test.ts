/**
 * The collector against a real database: what a browser sends becomes visits,
 * pages and events, counted once however often it's resent, and nothing from
 * bots, admins or other sites gets in.
 */
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { seedOrder, setupAnalyticsTests } from './helpers';

let env: Awaited<ReturnType<typeof setupAnalyticsTests>>;
let ingest: typeof import('../../lib/analytics/ingest');
let attribution: typeof import('../../lib/analytics/attribution');
let settingsLib: typeof import('../../lib/analytics/settings');
let AnalyticsSession: any;
let AnalyticsPageview: any;
let AnalyticsEvent: any;
let AnalyticsVisitor: any;
let AnalyticsRecording: any;
let AnalyticsSettings: any;
let Order: any;

before(async () => {
  env = await setupAnalyticsTests(__filename);
  ingest = await import('../../lib/analytics/ingest');
  attribution = await import('../../lib/analytics/attribution');
  settingsLib = await import('../../lib/analytics/settings');
  AnalyticsSession = (await import('../../models/AnalyticsSession')).default;
  AnalyticsPageview = (await import('../../models/AnalyticsPageview')).default;
  AnalyticsEvent = (await import('../../models/AnalyticsEvent')).default;
  AnalyticsVisitor = (await import('../../models/AnalyticsVisitor')).default;
  AnalyticsRecording = (await import('../../models/AnalyticsRecording')).default;
  AnalyticsSettings = (await import('../../models/AnalyticsSettings')).default;
  Order = (await import('../../models/Order')).default;
});
beforeEach(() => env.reset());
after(() => env.teardown());

const ingestBatch = (request: Request) => ingest.ingestBatch(request);
const ingestReplay = (request: Request) => ingest.ingestReplay(request);
const attributeOrder = (...args: Parameters<typeof import('../../lib/analytics/attribution').attributeOrder>) => attribution.attributeOrder(...args);
const clearAnalyticsSettingsCache = () => settingsLib.clearAnalyticsSettingsCache();

const INSTAGRAM_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 330.0.0.36.106 (iPhone14,5; iOS 17_5; en_GB)';
const ANDROID_CHROME = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';
const PRODUCT = '64b7f0c2a1b2c3d4e5f60718';

let counter = 0;
const id = (prefix = 'id') => `${prefix}${String(counter += 1).padStart(10, '0')}`;

function post(body: unknown, options: { ua?: string; ip?: string; headers?: Record<string, string>; url?: string; raw?: BodyInit } = {}) {
  return new Request(options.url || 'https://zibara.test/api/analytics/collect', {
    method: 'POST',
    headers: { 'user-agent': options.ua ?? ANDROID_CHROME, 'x-forwarded-for': options.ip ?? '41.58.1.1', 'content-type': 'application/json', ...options.headers },
    body: options.raw ?? JSON.stringify(body),
  });
}

function batch(overrides: Record<string, unknown> = {}) {
  const now = Date.now();
  return { v: 1, at: now, mode: 'full', sid: 'session0001', vid: 'visitor0001', ctx: { sw: 390, sh: 844, vw: 390, tz: 'Africa/Lagos', lang: 'en-NG', touch: true }, pages: [], events: [], ...overrides };
}

test('a first visit from an Instagram ad becomes a session with its source, device and place', async () => {
  const start = Date.now() - 20_000;
  const result = await ingestBatch(post(batch({
    pages: [{ id: 'page000001', path: `/product/${PRODUCT}`, query: 'utm_source=ig&utm_medium=paid&utm_campaign=Summer+Drop&fbclid=abc', ref: 'https://l.instagram.com/', start, active: 12_000, scroll: 64, scrollMs: 3_000, clicks: 2, height: 2400, vw: 390 }],
    events: [{ id: 'event00001', type: 'add_to_cart', t: start + 10_000, pv: 'page000001', path: `/product/${PRODUCT}`, p: { productId: PRODUCT, name: 'Crochet Top', qty: 1, price: 25000, currency: 'NGN' } }],
  }), { ua: INSTAGRAM_IPHONE }));
  assert.equal(result.status, 200);

  const session: any = await AnalyticsSession.findById('session0001').lean();
  assert.equal(session.channel, 'paid_social');
  assert.equal(session.source, 'instagram');
  assert.equal(session.campaign, 'summer drop');
  assert.deepEqual(session.clickIds, ['fbclid']);
  assert.equal(session.device, 'mobile');
  assert.equal(session.inApp, 'instagram');
  assert.equal(session.country, 'NG', 'placed by time zone while no IP database is loaded');
  assert.equal(session.entryPath, `/product/${PRODUCT}`);
  assert.equal(session.newVisitor, true);
  assert.equal(session.pageviews, 1);
  assert.equal(session.activeMs, 12_000);
  assert.equal(session.cartAdds, 1);
  assert.equal(session.landingQuery, 'utm_source=ig&utm_medium=paid&utm_campaign=Summer+Drop&fbclid=abc');

  const page: any = await AnalyticsPageview.findById('page000001').lean();
  assert.equal(page.productId, PRODUCT);
  assert.equal(page.entry, true);
  assert.equal(page.channel, 'paid_social', 'where the visit came from is copied on for filtering');
  const event: any = await AnalyticsEvent.findById('event00001').lean();
  assert.equal(event.productId, PRODUCT);
  assert.equal(event.campaign, 'summer drop');

  const visitor: any = await AnalyticsVisitor.findById('visitor0001').lean();
  assert.equal(visitor.sessions, 1);
  assert.equal(visitor.firstTouch.source, 'instagram');
});

test('a batch sent twice, or totals sent again, are never counted twice', async () => {
  const start = Date.now() - 60_000;
  const first = batch({
    pages: [{ id: 'page000001', path: '/shop', start, active: 5_000, scroll: 30, clicks: 1 }],
    events: [{ id: 'event00001', type: 'click', t: start + 1_000, p: { label: 'Shop now' } }, { id: 'event00002', type: 'rage_click', t: start + 2_000, p: { label: 'Size M', count: 3 } }],
  });
  await ingestBatch(post(first));
  await ingestBatch(post(first));
  // Later totals for the same page add only the difference.
  await ingestBatch(post(batch({ pages: [{ id: 'page000001', path: '/shop', start, active: 9_000, scroll: 80, clicks: 3 }] })));
  // An older, lower total arriving late changes nothing.
  await ingestBatch(post(batch({ pages: [{ id: 'page000001', path: '/shop', start, active: 4_000, scroll: 10, clicks: 1 }] })));

  const session: any = await AnalyticsSession.findById('session0001').lean();
  assert.equal(session.pageviews, 1);
  assert.equal(session.activeMs, 9_000);
  assert.equal(session.clicks, 3);
  assert.equal(session.events, 2);
  assert.equal(session.rageClicks, 1);
  const page: any = await AnalyticsPageview.findById('page000001').lean();
  assert.equal(page.scrollPct, 80);
  assert.equal(await AnalyticsEvent.countDocuments(), 2);
  assert.equal((await AnalyticsVisitor.findById('visitor0001').lean() as any).sessions, 1);
});

test('anonymous visitors get a server-made session that carries on for 30 minutes and no longer', async () => {
  const start = Date.now();
  const anonymous = (overrides: Record<string, unknown> = {}) => batch({ mode: 'anonymous', sid: null, vid: null, pages: [{ id: id('page'), path: '/', start }], ...overrides });
  const first = await ingestBatch(post(anonymous()));
  const sid = first.body.sid as string;
  assert.match(sid, /^[\w-]{20,}$/);
  // A reload in the same browser, before the page learned its id.
  const second = await ingestBatch(post(anonymous()));
  assert.equal(second.body.sid, sid);
  // Someone else on another phone is someone else.
  const other = await ingestBatch(post(anonymous(), { ua: INSTAGRAM_IPHONE, ip: '102.89.32.10' }));
  assert.notEqual(other.body.sid, sid);
  // So is someone on the same mobile network with the same browser but another phone.
  const neighbour = await ingestBatch(post(anonymous({ ctx: { sw: 412, sh: 915, vw: 412, tz: 'Africa/Lagos', lang: 'en-NG', touch: true } })));
  assert.notEqual(neighbour.body.sid, sid);
  // A new ad click mid-visit starts a new visit.
  const fresh = await ingestBatch(post(anonymous({ fresh: true })));
  assert.notEqual(fresh.body.sid, sid);

  const session: any = await AnalyticsSession.findById(sid).lean();
  assert.equal(session.consent, 'anonymous');
  assert.match(session.visitorId, /^a_/);
  assert.equal(session.newVisitor, undefined, 'anonymous visitors are neither new nor returning');
  assert.equal(await AnalyticsVisitor.countDocuments(), 0, 'nothing is kept about an anonymous visitor');

  // Half an hour of nothing ends it.
  await AnalyticsSession.updateMany({ _id: { $in: [sid, fresh.body.sid] } }, { $set: { lastSeenAt: new Date(Date.now() - 31 * 60_000) } });
  const later = await ingestBatch(post(anonymous({ sid })));
  assert.notEqual(later.body.sid, sid);
});

test('accepting the banner mid-visit turns the anonymous visit into a remembered one', async () => {
  const start = Date.now();
  const first = await ingestBatch(post(batch({ mode: 'anonymous', sid: null, vid: null, pages: [{ id: 'page000001', path: '/', start }], events: [{ id: 'event00001', type: 'click', t: start }] })));
  const sid = first.body.sid as string;
  await ingestBatch(post(batch({ mode: 'full', sid, vid: 'visitor0009', upgrade: true, pages: [{ id: 'page000002', path: '/shop', start: start + 5_000 }] })));
  const session: any = await AnalyticsSession.findById(sid).lean();
  assert.equal(session.consent, 'full');
  assert.equal(session.visitorId, 'visitor0009');
  assert.equal(session.pageviews, 2);
  assert.equal((await AnalyticsPageview.findById('page000001').lean() as any).visitorId, 'visitor0009');
  assert.equal((await AnalyticsEvent.findById('event00001').lean() as any).visitorId, 'visitor0009');
  // A first visit stays a first visit, and the visitor is remembered from where they came in.
  assert.equal(session.newVisitor, true);
  assert.equal((await AnalyticsPageview.findById('page000001').lean() as any).newVisitor, true);
  const visitor: any = await AnalyticsVisitor.findById('visitor0009').lean();
  assert.equal(visitor.sessions, 1);
  assert.equal(visitor.firstTouch.landingPath, '/');
});

test('bots, signed-in admins, other websites and switched-off tracking record nothing', async () => {
  const pages = [{ id: 'page000001', path: '/', start: Date.now() }];
  assert.equal((await ingestBatch(post(batch({ pages }), { ua: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' }))).body.ignored, 'bot');
  assert.equal((await ingestBatch(post(batch({ pages }), { headers: { cookie: 'theme=pink; __Secure-next-auth.session-token=abc' } }))).body.ignored, 'admin');
  assert.equal((await ingestBatch(post(batch({ pages }), { headers: { origin: 'https://evil.example', host: 'zibara.test' } }))).body.ignored, 'cross-site');
  await AnalyticsSettings.updateOne({ key: 'default' }, { $set: { enabled: false } }, { upsert: true });
  clearAnalyticsSettingsCache();
  assert.equal((await ingestBatch(post(batch({ pages })))).body.stop, true);
  assert.equal(await AnalyticsSession.countDocuments(), 0);
  assert.equal(await AnalyticsPageview.countDocuments(), 0);
});

test('an admin browser is counted once Settings says to count admins', async () => {
  const pages = [{ id: 'page000001', path: '/shop', start: Date.now() }];
  const admin = { headers: { cookie: '__Secure-next-auth.session-token=abc' } };
  assert.equal((await ingestBatch(post(batch({ pages }), admin))).body.ignored, 'admin');
  await AnalyticsSettings.updateOne({ key: 'default' }, { $set: { countAdmins: true } }, { upsert: true });
  clearAnalyticsSettingsCache();
  assert.equal((await ingestBatch(post(batch({ pages }), admin))).body.ignored, undefined);
  assert.equal(await AnalyticsSession.countDocuments(), 1);
  // Bots stay out whatever the setting.
  assert.equal((await ingestBatch(post(batch({ pages }), { ...admin, ua: 'Googlebot/2.1 (+http://www.google.com/bot.html)' }))).body.ignored, 'bot');
});

test('a session id belonging to another visitor is ignored', async () => {
  await ingestBatch(post(batch({ pages: [{ id: 'page000001', path: '/', start: Date.now() }] })));
  const result = await ingestBatch(post(batch({ vid: 'intruder001', pages: [{ id: 'page000002', path: '/cart', start: Date.now() }] })));
  assert.equal(result.body.ignored, 'session');
  assert.equal(await AnalyticsPageview.countDocuments(), 1);
});

test('malformed parts of a batch are dropped and the rest is kept', async () => {
  const result = await ingestBatch(post(batch({
    pages: [{ id: 'page000001', path: '/', start: Date.now() }, { id: 'x', path: '/bad' }],
    events: [{ id: 'event00001', type: 'click', t: Date.now() }, { id: 'event00002', type: 'drop_tables', t: Date.now() }, { nonsense: true }],
  })));
  assert.equal(result.status, 200);
  assert.equal(await AnalyticsPageview.countDocuments(), 1);
  assert.equal(await AnalyticsEvent.countDocuments(), 1);
  assert.equal((await ingestBatch(post(null, { raw: 'not json' }))).status, 400);
  assert.equal((await ingestBatch(post(null, { raw: 'x'.repeat(70_000) }))).status, 413);
});

test('links in events keep their host and path, never their query string', async () => {
  await ingestBatch(post(batch({
    pages: [{ id: 'page000001', path: '/order-tracking?orderNumber=CRL-1&email=ada@example.com', start: Date.now() }],
    events: [
      { id: 'event00001', type: 'outbound', t: Date.now(), p: { href: 'https://wa.me/2348000000000?text=Hi+I+am+Ada', label: 'WhatsApp' } },
      { id: 'event00002', type: 'error', t: Date.now(), p: { msg: 'x'.repeat(400), src: 'https://zibara.test/_next/static/chunk.js?v=1', line: 3 } },
    ],
  })));
  const page: any = await AnalyticsPageview.findById('page000001').lean();
  assert.equal(page.path, '/order-tracking');
  const outbound: any = await AnalyticsEvent.findById('event00001').lean();
  assert.equal(outbound.props.href, 'wa.me/2348000000000');
  const error: any = await AnalyticsEvent.findById('event00002').lean();
  assert.equal(error.props.msg.length, 300);
  assert.equal(error.props.src, 'zibara.test/_next/static/chunk.js');
});

test('a browser clock that is hours off is corrected by how far off it is', async () => {
  const ahead = 3 * 60 * 60_000;
  await ingestBatch(post(batch({ at: Date.now() + ahead, pages: [{ id: 'page000001', path: '/', start: Date.now() + ahead - 10_000 }] })));
  const page: any = await AnalyticsPageview.findById('page000001').lean();
  const drift = Math.abs(Date.now() - 10_000 - new Date(page.startedAt).getTime());
  assert.ok(drift < 5_000, `started ${drift} ms from when it really did`);
});

function chunk(events: unknown[]) {
  return gzipSync(Buffer.from(JSON.stringify(events)));
}

function replayRequest(query: Record<string, string>, body: Buffer, ua = ANDROID_CHROME) {
  return new Request(`https://zibara.test/api/analytics/replay?${new URLSearchParams(query)}`, {
    method: 'POST', headers: { 'user-agent': ua, 'x-forwarded-for': '41.58.1.1', 'content-type': 'application/octet-stream' }, body: new Uint8Array(body),
  });
}

test('recordings are kept only for visitors who agreed, and only as real rrweb events', async () => {
  await ingestBatch(post(batch({ pages: [{ id: 'page000001', path: '/', start: Date.now() }] })));
  const ok = await ingestReplay(replayRequest({ sid: 'session0001', vid: 'visitor0001', rid: 'recording01', seq: '0' }, chunk([{ type: 4, timestamp: 1_000, data: { href: 'https://zibara.test/', width: 390, height: 844 } }, { type: 2, timestamp: 1_010, data: {} }])));
  assert.equal(ok.body.ok, true);
  // The same piece again is stored once.
  await ingestReplay(replayRequest({ sid: 'session0001', vid: 'visitor0001', rid: 'recording01', seq: '0' }, chunk([{ type: 3, timestamp: 2_000, data: {} }])));
  assert.equal(await AnalyticsRecording.countDocuments(), 1);
  const session: any = await AnalyticsSession.findById('session0001').lean();
  assert.equal(session.hasReplay, true);
  assert.ok(session.replayBytes > 0);

  assert.equal((await ingestReplay(replayRequest({ sid: 'session0001', vid: 'visitor0001', rid: 'recording01', seq: '1' }, Buffer.from('not gzip')))).status, 400);
  assert.equal((await ingestReplay(replayRequest({ sid: 'session0001', vid: 'visitor0001', rid: 'recording01', seq: '1' }, chunk([{ hello: 'world' }])))).status, 400);
  assert.equal((await ingestReplay(replayRequest({ sid: 'session0001', vid: 'someoneelse', rid: 'recording01', seq: '1' }, chunk([{ type: 3, timestamp: 1 }])))).body.stop, true);

  const anonymous = await ingestBatch(post(batch({ mode: 'anonymous', sid: null, vid: null, pages: [{ id: 'page000009', path: '/', start: Date.now() }] }), { ip: '197.210.64.1' }));
  const refused = await ingestReplay(replayRequest({ sid: anonymous.body.sid as string, vid: 'visitor0001', rid: 'recording02', seq: '0' }, chunk([{ type: 3, timestamp: 1 }])));
  assert.equal(refused.body.stop, true, 'an anonymous visit is never recorded');
  assert.equal(await AnalyticsRecording.countDocuments(), 1);
});

test('recording stops once its space is used up', async () => {
  await ingestBatch(post(batch({ pages: [{ id: 'page000001', path: '/', start: Date.now() }] })));
  await AnalyticsRecording.create({ sessionId: 'old', recordingId: 'oldrecording', seq: 0, startedAt: new Date(), endedAt: new Date(), size: 60 * 1024 * 1024, data: Buffer.from('x') });
  await AnalyticsSettings.updateOne({ key: 'default' }, { $set: { replayStorageMb: 50 } }, { upsert: true });
  clearAnalyticsSettingsCache();
  const result = await ingestReplay(replayRequest({ sid: 'session0001', vid: 'visitor0001', rid: 'recording01', seq: '0' }, chunk([{ type: 3, timestamp: 1 }])));
  assert.equal(result.body.stop, true);
  assert.equal(result.body.reason, 'storage');
});

test('an order is credited to the visit that placed it, once', async () => {
  await ingestBatch(post(batch({ pages: [{ id: 'page000001', path: '/', query: 'utm_source=newsletter&utm_medium=email&utm_campaign=july', start: Date.now() }] })));
  const order = await seedOrder({ paymentStatus: 'pending', orderStatus: 'pending' });
  await attributeOrder(order._id, order.orderNumber, { visitorId: 'visitor0001', sessionId: 'session0001' }, { email: 'Ada@Example.com', firstName: 'Ada', lastName: 'Obi' });
  // A retry from another visit doesn't take the credit away.
  await ingestBatch(post(batch({ sid: 'session0002', pages: [{ id: 'page000002', path: '/', start: Date.now() }] })));
  await attributeOrder(order._id, order.orderNumber, { visitorId: 'visitor0001', sessionId: 'session0002' });

  const saved: any = await Order.findById(order._id).lean();
  assert.equal(saved.attribution.sessionId, 'session0001');
  assert.equal(saved.attribution.channel, 'email');
  assert.equal(saved.attribution.campaign, 'july');
  assert.equal(saved.attribution.firstTouch.campaign, 'july');
  assert.deepEqual((await AnalyticsSession.findById('session0001').lean() as any).orderNumbers, [order.orderNumber]);
  const visitor: any = await AnalyticsVisitor.findById('visitor0001').lean();
  assert.equal(visitor.email, 'ada@example.com');
  assert.equal(visitor.name, 'Ada Obi');

  // Someone else's ids are refused.
  const other = await seedOrder({ paymentStatus: 'pending' });
  await attributeOrder(other._id, other.orderNumber, { visitorId: 'notthisone', sessionId: 'session0001' });
  assert.equal((await Order.findById(other._id).lean() as any).attribution, undefined);
});
