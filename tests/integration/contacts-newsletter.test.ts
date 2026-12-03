import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { driveCampaign, seedContacts, seedOrder, setupMailTests, startedCampaign, campaignState } from './helpers';

let env: Awaited<ReturnType<typeof setupMailTests>>;
let MailContact: any;
let MailMessage: any;
let MailSettings: any;
let CustomOrder: any;
let Order: any;
let contacts: typeof import('../../lib/mail/contacts');
let worker: typeof import('../../lib/mail/worker');
let settingsLib: typeof import('../../lib/mail/settings');
let webhook: typeof import('../../lib/mail/webhook');
let subscribeRoute: typeof import('../../app/api/newsletter/subscribe/route');
let confirmRoute: typeof import('../../app/api/newsletter/confirm/route');
let unsubscribeRoute: typeof import('../../app/api/newsletter/unsubscribe/route');
let resubscribeRoute: typeof import('../../app/api/newsletter/resubscribe/route');
let webhookRoute: typeof import('../../app/api/webhooks/resend/route');
let cronRoute: typeof import('../../app/api/cron/mail/route');

before(async () => {
  env = await setupMailTests(__filename);
  MailContact = (await import('../../models/MailContact')).default;
  MailMessage = (await import('../../models/MailMessage')).default;
  MailSettings = (await import('../../models/MailSettings')).default;
  CustomOrder = (await import('../../models/CustomOrder')).default;
  Order = (await import('../../models/Order')).default;
  contacts = await import('../../lib/mail/contacts');
  worker = await import('../../lib/mail/worker');
  settingsLib = await import('../../lib/mail/settings');
  webhook = await import('../../lib/mail/webhook');
  subscribeRoute = await import('../../app/api/newsletter/subscribe/route');
  confirmRoute = await import('../../app/api/newsletter/confirm/route');
  unsubscribeRoute = await import('../../app/api/newsletter/unsubscribe/route');
  resubscribeRoute = await import('../../app/api/newsletter/resubscribe/route');
  webhookRoute = await import('../../app/api/webhooks/resend/route');
  cronRoute = await import('../../app/api/cron/mail/route');
});
beforeEach(() => env.reset());
after(() => env.teardown());

const contactFor = (email: string) => MailContact.findOne({ email }).lean();
const drain = async () => worker.drainOrderMail(await settingsLib.getMailSettings());
const ip = () => `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
const post = (url: string, body: unknown, headers: Record<string, string> = {}) => new Request(`https://zibara.test${url}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-real-ip': ip(), ...headers },
  body: typeof body === 'string' ? body : JSON.stringify(body),
}) as any;
const subscribe = (body: Record<string, unknown>, headers?: Record<string, string>) => subscribeRoute.POST(post('/api/newsletter/subscribe', body, headers));
const tokenFromConfirmEmail = (to: string) => {
  const email = env.mock.acceptedFor(to).at(-1)!;
  return decodeURIComponent(/confirm\?token=([^"&\s]+)/.exec(email.html)![1]);
};
const unsubscribeTokenFrom = (html: string) => decodeURIComponent(/unsubscribe\?token=([^"&\s]+)/.exec(html)![1]);

// ---------- picking up addresses from orders ----------

test('a paid order becomes a subscribed buyer, and the sync sends nothing', async () => {
  const order = await seedOrder({ customer: { firstName: 'Ada', lastName: 'Obi', email: 'ada@example.com', country: 'Nigeria' } });
  const result = await contacts.syncContactsFromOrders();
  assert.equal(result.created, 1);
  const contact = await contactFor('ada@example.com');
  assert.equal(contact.status, 'subscribed');
  assert.equal(contact.consent, 'buyer_only');
  assert.equal(contact.firstName, 'Ada');
  assert.equal(contact.country, 'Nigeria');
  assert.equal(contact.paidOrderCount, 1);
  assert.equal(contact.totalSpentBase, order.baseTotal);
  assert.ok(contact.unsubscribeToken);
  assert.equal(env.mock.requests.length, 0);
  assert.equal(await MailMessage.countDocuments({}), 0);
});

test('running the sync again changes nothing', async () => {
  await seedOrder({ customer: { firstName: 'Ada', email: 'ada@example.com' } });
  await contacts.syncContactsFromOrders({ full: true });
  const first = await contactFor('ada@example.com');
  await contacts.syncContactsFromOrders({ full: true });
  await contacts.syncContactsFromOrders();
  const second = await contactFor('ada@example.com');
  assert.equal(await MailContact.countDocuments({}), 1);
  assert.equal(second.paidOrderCount, 1);
  assert.equal(second.unsubscribeToken, first.unsubscribeToken);
  assert.deepEqual(second.sources, ['order']);
});

test('a repeat buyer is one contact with correct totals, and mixed-case addresses merge', async () => {
  await seedOrder({ customer: { firstName: 'Ada', email: 'Ada@Example.com' }, baseTotal: 10, createdAt: new Date('2026-01-01') });
  await seedOrder({ customer: { firstName: 'Adaeze', email: ' ada@example.com ' }, baseTotal: 25, createdAt: new Date('2026-03-01') });
  await seedOrder({ customer: { firstName: 'Ada', email: 'ADA@EXAMPLE.COM' }, paymentStatus: 'pending', baseTotal: 99, createdAt: new Date('2026-02-01') });
  await contacts.syncContactsFromOrders();
  assert.equal(await MailContact.countDocuments({}), 1);
  const contact = await contactFor('ada@example.com');
  assert.equal(contact.paidOrderCount, 2);
  assert.equal(contact.unpaidOrderCount, 1);
  assert.equal(contact.totalSpentBase, 35);
  assert.equal(new Date(contact.firstOrderAt).toISOString().slice(0, 10), '2026-01-01');
  assert.equal(new Date(contact.lastOrderAt).toISOString().slice(0, 10), '2026-03-01');
});

test('unsubscribed, bounced and complained contacts stay that way after a new order', async () => {
  for (const status of ['unsubscribed', 'bounced', 'complained', 'invalid']) {
    await seedContacts(1, { email: `${status}@example.com`, status, consent: 'buyer_only', unsubscribedAt: new Date() });
    await seedOrder({ customer: { firstName: 'Back', email: `${status}@example.com` } });
  }
  await contacts.syncContactsFromOrders();
  for (const status of ['unsubscribed', 'bounced', 'complained', 'invalid']) {
    const contact = await contactFor(`${status}@example.com`);
    assert.equal(contact.status, status);
    assert.equal(contact.paidOrderCount, 1, 'the stats are still kept up to date');
  }
});

test('an abandoned checkout is stored but kept apart from buyers', async () => {
  await seedOrder({ customer: { firstName: 'Maybe', email: 'maybe@example.com' }, paymentStatus: 'pending', orderStatus: 'pending', paidAt: undefined });
  await seedOrder({ customer: { firstName: 'Failed', email: 'failed@example.com' }, paymentStatus: 'failed', orderStatus: 'pending', paidAt: undefined });
  await contacts.syncContactsFromOrders();
  assert.equal((await contactFor('maybe@example.com')).consent, 'none');
  assert.equal((await contactFor('failed@example.com')).consent, 'none');

  await seedContacts(2, { consent: 'buyer_only', paidOrderCount: 1 }, 'buyer');
  const id = await startedCampaign({ segments: ['buyers'] });
  await driveCampaign();
  assert.equal(env.mock.acceptedFor('maybe@example.com').length, 0);
  assert.equal((await campaignState(id)).counters.sent, 2);

  const abandoned = await startedCampaign({ segments: ['abandoned'] });
  await driveCampaign();
  assert.equal((await campaignState(abandoned)).counters.sent, 2);
  assert.equal(env.mock.acceptedFor('maybe@example.com').length, 1, 'but only when admin picks that segment');
});

test('test orders and malformed addresses are skipped', async () => {
  await seedOrder({ paymentMethod: 'test', customer: { firstName: 'Test', email: 'test-order@example.com' } });
  await seedOrder({ customer: { firstName: 'Bad', email: 'not an email' } });
  await seedOrder({ customer: { firstName: 'None', email: '' } });
  await seedOrder({ customer: { firstName: 'Good', email: 'good@example.com' } });
  const result = await contacts.syncContactsFromOrders();
  assert.equal(await contactFor('test-order@example.com'), null);
  assert.equal(await MailContact.countDocuments({}), 1);
  assert.ok(result.invalid >= 1);
});

test('one record with an unreadable address does not stop the rest of the list', async () => {
  // Written past the schema, as old or hand-edited records can be.
  await Order.collection.insertOne({ orderNumber: 'CRL-ODD', customer: { email: ['odd@example.com'] }, paymentStatus: 'paid', createdAt: new Date() });
  await CustomOrder.collection.insertOne({ email: ['odd@example.com'], createdAt: new Date() });
  await seedOrder({ customer: { firstName: 'Good', email: 'good@example.com' } });
  await contacts.syncContactsFromOrders({ full: true });
  assert.ok(await contactFor('good@example.com'));

  // The regular sync looks only at what changed, which is a separate query.
  await seedOrder({ customer: { firstName: 'Later', email: 'later@example.com' } });
  await contacts.syncContactsFromOrders();
  assert.ok(await contactFor('later@example.com'));
  assert.equal(await MailContact.countDocuments({}), 2);
});

test('a checkout opt-in upgrades consent, and a newer one re-subscribes someone who left', async () => {
  await seedOrder({ customer: { firstName: 'Opted', email: 'opted@example.com', marketingOptIn: true } });
  await contacts.syncContactsFromOrders();
  assert.equal((await contactFor('opted@example.com')).consent, 'opted_in');

  await seedContacts(1, { email: 'left@example.com', status: 'unsubscribed', consent: 'buyer_only', unsubscribedAt: new Date('2026-01-01') });
  await seedOrder({ customer: { firstName: 'Older', email: 'left@example.com', marketingOptIn: true }, createdAt: new Date('2025-06-01') });
  await contacts.syncContactsFromOrders({ full: true });
  assert.equal((await contactFor('left@example.com')).status, 'unsubscribed', 'an opt-in from before they left does not count');

  await seedOrder({ customer: { firstName: 'Newer', email: 'left@example.com', marketingOptIn: true }, createdAt: new Date('2026-06-01') });
  await contacts.syncContactsFromOrders({ full: true });
  const contact = await contactFor('left@example.com');
  assert.equal(contact.status, 'subscribed');
  assert.equal(contact.consent, 'opted_in');
});

test('custom orders are included, and merged with regular orders', async () => {
  await CustomOrder.create({ firstName: 'Cus', lastName: 'Tom', email: 'Custom@Example.com', phone: '1', itemType: 'Top', description: 'x' });
  await CustomOrder.create({ firstName: 'Both', lastName: 'Ways', email: 'both@example.com', phone: '1', itemType: 'Top', description: 'x' });
  await seedOrder({ customer: { firstName: 'Both', email: 'both@example.com' } });
  await contacts.syncContactsFromOrders();
  const custom = await contactFor('custom@example.com');
  assert.equal(custom.customOrderCount, 1);
  assert.equal(custom.consent, 'buyer_only');
  assert.deepEqual(custom.sources, ['custom-order']);
  const both = await contactFor('both@example.com');
  assert.equal(both.paidOrderCount, 1);
  assert.equal(both.customOrderCount, 1);
  assert.deepEqual([...both.sources].sort(), ['custom-order', 'order']);
});

test('an incremental sync picks up only what changed, and a later payment upgrades a contact', async () => {
  const order = await seedOrder({ customer: { firstName: 'Later', email: 'later@example.com' }, paymentStatus: 'pending', paidAt: undefined });
  await contacts.syncContactsFromOrders();
  assert.equal((await contactFor('later@example.com')).consent, 'none');
  assert.equal((await contacts.syncContactsFromOrders()).scanned, 1, 'still inside the safety overlap');

  await MailSettings.updateOne({ key: 'default' }, { lastSyncAt: new Date(Date.now() + 120_000) });
  assert.equal((await contacts.syncContactsFromOrders()).scanned, 0, 'nothing has changed since');

  await MailSettings.updateOne({ key: 'default' }, { lastSyncAt: new Date(Date.now() - 60_000) });
  await Order.updateOne({ _id: order._id }, { paymentStatus: 'paid', updatedAt: new Date() });
  await contacts.syncContactsFromOrders();
  const contact = await contactFor('later@example.com');
  assert.equal(contact.consent, 'buyer_only');
  assert.equal(contact.paidOrderCount, 1);
});

test('turning buyer marketing off keeps buyers out of campaigns, even mid-send', async () => {
  await seedContacts(3, { consent: 'buyer_only', paidOrderCount: 1 }, 'buyer');
  await seedContacts(2, { consent: 'opted_in' }, 'fan');
  const id = await startedCampaign({ segments: ['all'] });
  const settings = await settingsLib.getMailSettings();
  await worker.runCampaignStep(settings);
  await worker.runCampaignStep(settings);
  await MailSettings.updateOne({ key: 'default' }, { buyerMarketing: false });
  await driveCampaign();
  const state = await campaignState(id);
  assert.equal(state.counters.sent, 2);
  assert.equal(state.counters.skipped, 3);

  const { countAudience } = await import('../../lib/mail/audience');
  const count = await countAudience({ segments: ['all'] }, await settingsLib.getMailSettings());
  assert.equal(count.eligible, 2);
});

// ---------- newsletter signup ----------

test('a new signup with double opt-in only counts once it is confirmed', async () => {
  const response = await subscribe({ email: 'New@Example.com', source: 'footer' });
  assert.equal(response.status, 200);
  const pending = await contactFor('new@example.com');
  assert.equal(pending.status, 'pending');
  assert.equal(pending.consent, 'none');
  await drain();
  const emails = env.mock.acceptedFor('new@example.com');
  assert.equal(emails.length, 1);
  assert.match(emails[0].subject, /Confirm your/);
  assert.equal(emails[0].headers, undefined);

  // Not eligible for campaigns while unconfirmed.
  const { countAudience } = await import('../../lib/mail/audience');
  assert.equal((await countAudience({ segments: ['newsletter'] }, await settingsLib.getMailSettings())).eligible, 0);

  const token = tokenFromConfirmEmail('new@example.com');
  const confirm = await confirmRoute.POST(post('/api/newsletter/confirm', { token }));
  assert.equal(confirm.status, 200);
  const confirmed = await contactFor('new@example.com');
  assert.equal(confirmed.status, 'subscribed');
  assert.equal(confirmed.consent, 'opted_in');
  assert.equal(confirmed.consentSource, 'footer');
  assert.ok(confirmed.consentAt);
  await drain();
  const welcome = env.mock.acceptedFor('new@example.com')[1];
  assert.match(welcome.subject, /Welcome/);
  assert.equal(welcome.headers!['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
  assert.match(welcome.html, /unsubscribe\?token=/);
});

test('with double opt-in off a signup is immediate and gets a welcome', async () => {
  await MailSettings.updateOne({ key: 'default' }, { doubleOptIn: false });
  await subscribe({ email: 'quick@example.com' });
  const contact = await contactFor('quick@example.com');
  assert.equal(contact.status, 'subscribed');
  assert.equal(contact.consent, 'opted_in');
  await drain();
  assert.match(env.mock.acceptedFor('quick@example.com')[0].subject, /Welcome/);
});

test('the response is identical whatever state the address is in', async () => {
  const states: Array<[string, Record<string, unknown>]> = [
    ['opted@example.com', { status: 'subscribed', consent: 'opted_in' }],
    ['buyer@example.com', { status: 'subscribed', consent: 'buyer_only' }],
    ['pending@example.com', { status: 'pending', consent: 'none' }],
    ['left@example.com', { status: 'unsubscribed', consent: 'buyer_only' }],
    ['bounced@example.com', { status: 'bounced', consent: 'buyer_only' }],
    ['spam@example.com', { status: 'complained', consent: 'buyer_only' }],
  ];
  for (const [email, overrides] of states) await seedContacts(1, { email, ...overrides });
  const reference = await (await subscribe({ email: 'brand-new@example.com' })).json();
  for (const [email] of states) {
    const response = await subscribe({ email });
    assert.equal(response.status, 200, email);
    assert.deepEqual(await response.json(), reference, email);
  }
  const bot = await subscribe({ email: 'bot@example.com', website: 'https://spam.example' });
  assert.deepEqual(await bot.json(), reference);
});

test('existing contacts are handled correctly behind that identical answer', async () => {
  await seedContacts(1, { email: 'opted@example.com', status: 'subscribed', consent: 'opted_in' });
  await seedContacts(1, { email: 'bounced@example.com', status: 'bounced', consent: 'none' });
  await seedContacts(1, { email: 'spam@example.com', status: 'complained', consent: 'none' });
  await seedContacts(1, { email: 'left@example.com', status: 'unsubscribed', consent: 'buyer_only' });
  await seedContacts(1, { email: 'buyer@example.com', status: 'subscribed', consent: 'buyer_only' });
  for (const email of ['opted', 'bounced', 'spam', 'left', 'buyer']) await subscribe({ email: `${email}@example.com` });
  await drain();
  assert.equal(env.mock.acceptedFor('opted@example.com').length, 0, 'already on the list: quiet');
  assert.equal(env.mock.acceptedFor('bounced@example.com').length, 0);
  assert.equal(env.mock.acceptedFor('spam@example.com').length, 0);
  assert.equal(env.mock.acceptedFor('left@example.com').length, 1, 'has to confirm');
  assert.equal((await contactFor('left@example.com')).status, 'unsubscribed', 'not back until they confirm');
  assert.equal(env.mock.acceptedFor('buyer@example.com').length, 1);
  assert.equal((await contactFor('buyer@example.com')).consent, 'buyer_only');
  await confirmRoute.POST(post('/api/newsletter/confirm', { token: tokenFromConfirmEmail('buyer@example.com') }));
  assert.equal((await contactFor('buyer@example.com')).consent, 'opted_in');
});

test('someone who unsubscribed always has to confirm, even with double opt-in off', async () => {
  await MailSettings.updateOne({ key: 'default' }, { doubleOptIn: false });
  await seedContacts(1, { email: 'left@example.com', status: 'unsubscribed', consent: 'opted_in' });
  await subscribe({ email: 'left@example.com' });
  assert.equal((await contactFor('left@example.com')).status, 'unsubscribed');
  await drain();
  assert.match(env.mock.acceptedFor('left@example.com')[0].subject, /Confirm/);
});

test('the spam-trap field stops bots', async () => {
  await subscribe({ email: 'bot@example.com', website: 'https://spam.example' });
  assert.equal(await contactFor('bot@example.com'), null);
});

test('the form is rate limited per visitor', async () => {
  const headers = { 'x-real-ip': '203.0.113.9' };
  for (let attempt = 0; attempt < 5; attempt += 1) assert.equal((await subscribe({ email: `r${attempt}@example.com` }, headers)).status, 200);
  const blocked = await subscribe({ email: 'r6@example.com' }, headers);
  assert.equal(blocked.status, 429);
  assert.equal(await contactFor('r6@example.com'), null);
});

test('the form cannot be used to flood someone with confirmation emails', async () => {
  for (let attempt = 0; attempt < 6; attempt += 1) await subscribe({ email: 'victim@example.com' });
  await drain();
  assert.equal(env.mock.acceptedFor('victim@example.com').length, 1);
  await MailContact.updateOne({ email: 'victim@example.com' }, { confirmSentAt: new Date(Date.now() - 11 * 60_000) });
  await subscribe({ email: 'victim@example.com' });
  await drain();
  assert.equal(env.mock.acceptedFor('victim@example.com').length, 2);
});

test('a bad email address is refused', async () => {
  assert.equal((await subscribe({ email: 'nope' })).status, 400);
  assert.equal(await MailContact.countDocuments({}), 0);
});

test('expired, tampered and already-used confirmation links do nothing', async () => {
  await subscribe({ email: 'token@example.com' });
  await drain();
  const token = tokenFromConfirmEmail('token@example.com');

  const tampered = await confirmRoute.POST(post('/api/newsletter/confirm', { token: `${token}x` }));
  assert.equal(tampered.status, 404);
  assert.equal((await contactFor('token@example.com')).status, 'pending');

  await MailContact.updateOne({ email: 'token@example.com' }, { confirmExpiresAt: new Date(Date.now() - 1000) });
  assert.equal((await confirmRoute.POST(post('/api/newsletter/confirm', { token }))).status, 404);
  assert.equal((await contactFor('token@example.com')).status, 'pending');

  await MailContact.updateOne({ email: 'token@example.com' }, { confirmExpiresAt: new Date(Date.now() + 60_000) });
  assert.equal((await confirmRoute.POST(post('/api/newsletter/confirm', { token }))).status, 200);
  assert.equal((await confirmRoute.POST(post('/api/newsletter/confirm', { token }))).status, 404, 'single use');
});

test('the confirmation token is not stored in the clear', async () => {
  await subscribe({ email: 'hash@example.com' });
  await drain();
  const token = tokenFromConfirmEmail('hash@example.com');
  const contact = await contactFor('hash@example.com');
  assert.notEqual(contact.confirmTokenHash, token);
  assert.equal(contact.confirmTokenHash, contacts.hashConfirmToken(token));
});

// ---------- unsubscribe ----------

test('every campaign email unsubscribes its own recipient with one click, and it sticks', async () => {
  await seedContacts(3);
  const first = await startedCampaign();
  await driveCampaign();
  const email = env.mock.acceptedFor('person1@example.com')[0];
  const oneClick = /<(.+)>/.exec(email.headers!['List-Unsubscribe'])![1];
  assert.match(oneClick, /^https:\/\/zibara\.test\/api\/newsletter\/unsubscribe\?token=/);

  // Exactly what a mail provider sends for RFC 8058: a form post, no session.
  const response = await unsubscribeRoute.POST(new Request(oneClick, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-real-ip': ip() },
    body: 'List-Unsubscribe=One-Click',
  }) as any);
  assert.equal(response.status, 200);
  assert.equal((await contactFor('person1@example.com')).status, 'unsubscribed');
  assert.equal((await contactFor('person0@example.com')).status, 'subscribed', 'nobody else is affected');
  assert.equal((await campaignState(first)).counters.sent, 3);

  env.mock.reset();
  const second = await startedCampaign();
  await driveCampaign();
  assert.equal(env.mock.acceptedFor('person1@example.com').length, 0);
  assert.equal((await campaignState(second)).counters.sent, 2);
});

test('someone who unsubscribes mid-send is skipped', async () => {
  await seedContacts(10);
  await MailSettings.updateOne({ key: 'default' }, { batchSize: 2 });
  const id = await startedCampaign();
  const settings = await settingsLib.getMailSettings();
  await worker.runCampaignStep(settings);
  await worker.runCampaignStep(settings);
  const contact = await contactFor('person9@example.com');
  await contacts.unsubscribeByToken(contact.unsubscribeToken);
  await driveCampaign();
  const state = await campaignState(id);
  assert.equal(state.counters.sent, 9);
  assert.equal(state.counters.skipped, 1);
  assert.equal(env.mock.acceptedFor('person9@example.com').length, 0);
  const row = await MailMessage.findOne({ campaignId: id, to: 'person9@example.com' }).lean();
  assert.match(row.skipReason, /unsubscribed/);
});

test('unsubscribing twice is fine, a bad token is refused, and re-subscribing works', async () => {
  await seedContacts(1, { email: 'loop@example.com' });
  const { unsubscribeToken: token } = await contactFor('loop@example.com');
  const send = (route: any, path: string, body: unknown) => route.POST(post(path, body));

  assert.equal((await send(unsubscribeRoute, '/api/newsletter/unsubscribe', { token })).status, 200);
  assert.equal((await send(unsubscribeRoute, '/api/newsletter/unsubscribe', { token })).status, 200);
  assert.equal((await send(unsubscribeRoute, '/api/newsletter/unsubscribe', { token: 'x'.repeat(30) })).status, 404);
  assert.equal((await contactFor('loop@example.com')).status, 'unsubscribed');

  assert.equal((await send(resubscribeRoute, '/api/newsletter/resubscribe', { token })).status, 200);
  const back = await contactFor('loop@example.com');
  assert.equal(back.status, 'subscribed');
  assert.equal(back.consent, 'opted_in');
  assert.equal(back.unsubscribedAt, undefined);
  assert.equal((await send(resubscribeRoute, '/api/newsletter/resubscribe', { token })).status, 404, 'nothing to undo');
});

test('order emails still reach someone who unsubscribed from marketing', async () => {
  const order = await seedOrder({ customer: { firstName: 'Left', email: 'left@example.com' } });
  await seedContacts(1, { email: 'left@example.com', status: 'unsubscribed' });
  const orderMail = await import('../../lib/mail/orderMail');
  await orderMail.enqueueOrderReceipt(order);
  await drain();
  assert.equal(env.mock.acceptedFor('left@example.com').length, 1);
});

// ---------- webhook ----------

const secret = `whsec_${randomBytes(24).toString('base64')}`;
const signedRequest = (event: unknown, options: { timestamp?: number; secret?: string; id?: string } = {}) => {
  const body = JSON.stringify(event);
  const id = options.id ?? `msg_${randomBytes(6).toString('hex')}`;
  const timestamp = String(options.timestamp ?? Math.floor(Date.now() / 1000));
  const key = Buffer.from((options.secret ?? secret).replace(/^whsec_/, ''), 'base64');
  const signature = createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64');
  return new Request('https://zibara.test/api/webhooks/resend', {
    method: 'POST',
    headers: { 'svix-id': id, 'svix-timestamp': timestamp, 'svix-signature': `v1,${signature}` },
    body,
  }) as any;
};

async function sentCampaignRow(email = 'hook@example.com') {
  await seedContacts(1, { email });
  const id = await startedCampaign();
  await driveCampaign();
  return { id, row: await MailMessage.findOne({ campaignId: id, to: email }).lean() };
}

const emailEvent = (type: string, row: any, extra: Record<string, unknown> = {}) => ({
  type,
  created_at: new Date().toISOString(),
  data: { email_id: row.providerMessageId, to: [row.to], tags: { message_id: String(row._id) }, ...extra },
});

test('the signature check matches Svix\'s published test vector', () => {
  // The worked example from Resend's and Svix's verification docs.
  const body = '{"test": 2432232314}';
  const input = { secret: 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw', id: 'msg_p5jXN8AQM9LWM0D4loKWxJek', timestamp: '1614265330', signature: 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=', body, now: 1614265330_000 };
  assert.equal(webhook.verifySvixSignature(input), true);
  assert.equal(webhook.verifySvixSignature({ ...input, body: '{"test": 1}' }), false);
  assert.equal(webhook.verifySvixSignature({ ...input, signature: 'v1,AAAA' }), false);
  assert.equal(webhook.verifySvixSignature({ ...input, signature: `v1,bad v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=` }), true, 'any one of several may match');
  assert.equal(webhook.verifySvixSignature({ ...input, now: 1614265330_000 + 6 * 60_000 }), false, 'too old');
  assert.equal(webhook.verifySvixSignature({ ...input, id: null }), false);
});

test('webhook: a valid event is applied, a bad signature or old timestamp is refused', async () => {
  process.env.RESEND_WEBHOOK_SECRET = secret;
  const { row } = await sentCampaignRow();
  const event = emailEvent('email.delivered', row);

  assert.equal((await webhookRoute.POST(signedRequest(event, { secret: `whsec_${randomBytes(24).toString('base64')}` }))).status, 401);
  assert.equal((await webhookRoute.POST(signedRequest(event, { timestamp: Math.floor(Date.now() / 1000) - 3600 }))).status, 401);
  assert.equal((await MailMessage.findById(row._id).lean()).deliveryStatus, 'sent');

  const accepted = await webhookRoute.POST(signedRequest(event));
  assert.equal(accepted.status, 200);
  assert.equal((await accepted.json()).matched, true);
  const updated = await MailMessage.findById(row._id).lean();
  assert.equal(updated.deliveryStatus, 'delivered');
  assert.ok(updated.deliveredAt);
  assert.ok((await settingsLib.getMailSettings()).lastWebhookAt);
});

test('webhook: with no secret set it asks Resend to retry later', async () => {
  const saved = process.env.RESEND_WEBHOOK_SECRET;
  delete process.env.RESEND_WEBHOOK_SECRET;
  try {
    assert.equal((await webhookRoute.POST(signedRequest({ type: 'email.delivered', data: {} }))).status, 503);
  } finally {
    process.env.RESEND_WEBHOOK_SECRET = saved;
  }
});

test('webhook: duplicates and out-of-order events never move a status backwards', async () => {
  const { row } = await sentCampaignRow();
  await webhook.applyResendEvent(emailEvent('email.delivered', row));
  await webhook.applyResendEvent(emailEvent('email.delivered', row));
  await webhook.applyResendEvent(emailEvent('email.delivery_delayed', row));
  await webhook.applyResendEvent(emailEvent('email.sent', row));
  const updated = await MailMessage.findById(row._id).lean();
  assert.equal(updated.deliveryStatus, 'delivered');
  assert.equal(updated.status, 'sent');
});

test('webhook: a hard bounce suppresses the contact, a soft bounce does not', async () => {
  const { row, id } = await sentCampaignRow('hard@example.com');
  await webhook.applyResendEvent(emailEvent('email.bounced', row, { bounce: { type: 'Permanent', subType: 'Suppressed', message: 'Mailbox does not exist' } }));
  const contact = await contactFor('hard@example.com');
  assert.equal(contact.status, 'bounced');
  assert.match(contact.suppressionReason, /Mailbox does not exist/);
  assert.equal((await MailMessage.findById(row._id).lean()).deliveryStatus, 'bounced');
  assert.equal((await campaignState(id)).counters.bounced, 1);

  await seedContacts(1, { email: 'soft@example.com' });
  const soft = await startedCampaign();
  await driveCampaign();
  const softRow = await MailMessage.findOne({ campaignId: soft, to: 'soft@example.com' }).lean();
  await webhook.applyResendEvent(emailEvent('email.bounced', softRow, { bounce: { type: 'Temporary', message: 'Mailbox full' } }));
  assert.equal((await contactFor('soft@example.com')).status, 'subscribed');
});

test('webhook: a complaint is final and survives a later bounce', async () => {
  const { row } = await sentCampaignRow('angry@example.com');
  await webhook.applyResendEvent(emailEvent('email.complained', row));
  assert.equal((await contactFor('angry@example.com')).status, 'complained');
  await webhook.applyResendEvent(emailEvent('email.bounced', row, { bounce: { type: 'Permanent', message: 'x' } }));
  assert.equal((await contactFor('angry@example.com')).status, 'complained');
  assert.equal((await MailMessage.findById(row._id).lean()).deliveryStatus, 'complained');
});

test('webhook: an accepted email that then fails shows as failed, so it can be retried', async () => {
  const { row, id } = await sentCampaignRow();
  await webhook.applyResendEvent(emailEvent('email.failed', row, { failed: { reason: 'reached_daily_quota' } }));
  const updated = await MailMessage.findById(row._id).lean();
  assert.equal(updated.status, 'failed');
  assert.match(updated.lastError, /reached_daily_quota/);
  assert.equal((await campaignState(id)).counters.failed, 1);
});

test('webhook: a suppressed email suppresses the contact', async () => {
  const { row } = await sentCampaignRow('supp@example.com');
  await webhook.applyResendEvent(emailEvent('email.suppressed', row, { suppressed: { type: 'OnAccountSuppressionList', message: 'on the list' } }));
  assert.equal((await contactFor('supp@example.com')).status, 'bounced');
  assert.equal((await MailMessage.findById(row._id).lean()).deliveryStatus, 'suppressed');
});

test('webhook: an event settles a record stuck in "sending", using the tag', async () => {
  const { enqueueMail } = await import('../../lib/mail/queue');
  const { messageId } = await enqueueMail({ templateKey: 'order-confirmed', to: 'stuck@example.com', from: 'a@b.co', subject: 's', html: 'h', text: 't', dedupeKey: 'stuck' });
  await MailMessage.updateOne({ _id: messageId }, { status: 'sending', claimToken: 'dead', claimedAt: new Date() });
  await webhook.applyResendEvent({ type: 'email.sent', data: { email_id: 'prov-1', to: ['stuck@example.com'], tags: { message_id: String(messageId) } } });
  const row = await MailMessage.findById(messageId).lean();
  assert.equal(row.status, 'sent');
  assert.equal(row.providerMessageId, 'prov-1');
  await worker.recoverStaleClaims(new Date(Date.now() + 10 * 60_000));
  await drain();
  assert.equal(env.mock.requests.length, 0, 'never re-sent');
});

test('webhook: an unknown id is accepted and ignored, and tags in array form work too', async () => {
  const unknown = await webhook.applyResendEvent({ type: 'email.delivered', data: { email_id: 'nobody', to: ['nobody@example.com'], tags: { message_id: 'not-an-id' } } });
  assert.equal(unknown.matched, false);
  assert.equal((await webhook.applyResendEvent({ type: 'email.delivered' })).matched, false);
  const { row } = await sentCampaignRow();
  const matched = await webhook.applyResendEvent({ type: 'email.delivered', data: { email_id: 'other', tags: [{ name: 'message_id', value: String(row._id) }] } });
  assert.equal(matched.matched, true);
});

test('webhook: a bounce for an email from before this system still suppresses by address', async () => {
  await seedContacts(1, { email: 'legacy@example.com' });
  await webhook.applyResendEvent({ type: 'email.bounced', data: { email_id: 'old', to: ['legacy@example.com'], bounce: { type: 'Permanent', message: 'gone' } } });
  assert.equal((await contactFor('legacy@example.com')).status, 'bounced');
});

// ---------- cron backup trigger ----------

test('cron: hidden without a secret, refuses a wrong one, runs with the right one', async () => {
  const request = (headers: Record<string, string> = {}) => new Request('https://zibara.test/api/cron/mail', { headers }) as any;
  delete process.env.CRON_SECRET;
  assert.equal((await cronRoute.GET(request({ authorization: 'Bearer anything' }))).status, 404);
  process.env.CRON_SECRET = 'correct-horse';
  try {
    assert.equal((await cronRoute.GET(request())).status, 404);
    assert.equal((await cronRoute.GET(request({ authorization: 'Bearer wrong' }))).status, 404);
    const { enqueueMail } = await import('../../lib/mail/queue');
    await enqueueMail({ templateKey: 'order-confirmed', to: 'cron@example.com', from: 'a@b.co', subject: 's', html: 'h', text: 't', dedupeKey: 'cron' });
    const ok = await cronRoute.POST(new Request('https://zibara.test/api/cron/mail', { method: 'POST', headers: { 'x-cron-secret': 'correct-horse' } }) as any);
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).data.orderSent, 1);
    assert.equal(env.mock.acceptedFor('cron@example.com').length, 1);
  } finally {
    delete process.env.CRON_SECRET;
  }
});

// ---------- importing ----------

test('import adds consented contacts, and never brings back anyone who left', async () => {
  await seedContacts(1, { email: 'left@example.com', status: 'unsubscribed' });
  await seedContacts(1, { email: 'bounced@example.com', status: 'bounced' });
  await seedContacts(1, { email: 'existing@example.com', status: 'subscribed', consent: 'buyer_only', firstName: 'Keep' });
  const result = await contacts.importContacts([
    { email: 'New@Example.com', firstName: 'New', tags: ['vip'] },
    { email: 'new@example.com', firstName: 'Duplicate' },
    { email: 'left@example.com' },
    { email: 'bounced@example.com' },
    { email: 'existing@example.com', firstName: 'Overwrite', tags: ['vip'] },
    { email: 'not an email' },
  ], { source: 'import' });
  assert.deepEqual(result, { created: 1, updated: 1, suppressed: 2, invalid: 1 });
  const fresh = await contactFor('new@example.com');
  assert.equal(fresh.consent, 'opted_in');
  assert.deepEqual([...fresh.tags], ['vip']);
  assert.equal((await contactFor('left@example.com')).status, 'unsubscribed');
  assert.equal((await contactFor('bounced@example.com')).status, 'bounced');
  const existing = await contactFor('existing@example.com');
  assert.equal(existing.firstName, 'Keep');
  assert.equal(existing.consent, 'opted_in');
});
