import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { seedOrder, setupMailTests } from './helpers';

let env: Awaited<ReturnType<typeof setupMailTests>>;
let MailMessage: any;
let MailSettings: any;
let Order: any;
let CustomOrder: any;
let CheckoutQuote: any;
let orderMail: typeof import('../../lib/mail/orderMail');
let worker: typeof import('../../lib/mail/worker');
let settlement: typeof import('../../lib/orderSettlement');
let settingsLib: typeof import('../../lib/mail/settings');

before(async () => {
  env = await setupMailTests(__filename);
  MailMessage = (await import('../../models/MailMessage')).default;
  MailSettings = (await import('../../models/MailSettings')).default;
  Order = (await import('../../models/Order')).default;
  CustomOrder = (await import('../../models/CustomOrder')).default;
  CheckoutQuote = (await import('../../models/CheckoutQuote')).default;
  orderMail = await import('../../lib/mail/orderMail');
  worker = await import('../../lib/mail/worker');
  settlement = await import('../../lib/orderSettlement');
  settingsLib = await import('../../lib/mail/settings');
});
beforeEach(() => env.reset());
after(() => env.teardown());

const STATUSES = ['pending', 'processing', 'shipped', 'delivered', 'cancelled'];
const AUTOMATION: Record<string, string> = { processing: 'orderProcessing', shipped: 'orderShipped', delivered: 'orderDelivered', cancelled: 'orderCancelled' };
const drain = async () => worker.drainOrderMail(await settingsLib.getMailSettings());
const customerMail = (order: any) => MailMessage.find({ refType: 'order', refId: order._id, to: order.customer.email }).lean();

test('every status change, paid or not, switch on or off, dialog ticked or not, does the right thing', async () => {
  let checked = 0;
  for (const from of STATUSES) {
    for (const to of STATUSES) {
      if (from === to) continue;
      for (const paid of [true, false]) {
        for (const automationOn of [true, false]) {
          for (const notify of [undefined, true, false]) {
            if (AUTOMATION[to]) await MailSettings.updateOne({ key: 'default' }, { $set: { [`automation.${AUTOMATION[to]}`]: automationOn } });
            const order = await seedOrder({ orderStatus: from, paymentStatus: paid ? 'paid' : 'pending', receiptSentAt: new Date() });
            const { changed } = await orderMail.applyOrderStatusChange(String(order._id), { status: to, notify });
            assert.equal(changed, true);
            const expected = to !== 'pending' && notify !== false && (notify === true || (paid && automationOn));
            const queued = (await customerMail(order)).filter((row: any) => row.status === 'queued');
            assert.equal(queued.length, expected ? 1 : 0, `${from}→${to} paid=${paid} automation=${automationOn} notify=${notify}`);
            assert.equal((await Order.findById(order._id).lean()).orderStatus, to);
            checked += 1;
          }
        }
      }
    }
  }
  assert.equal(checked, 20 * 2 * 2 * 3);
});

test('each status has its own email with the customer\'s details', async () => {
  const order = await seedOrder();
  await orderMail.applyOrderStatusChange(String(order._id), { status: 'shipped', note: 'Packed with extra love', tracking: { carrier: 'Carrier X', number: 'TRK-99', url: 'https://track.example/99' } });
  await drain();
  const email = env.mock.acceptedFor(order.customer.email)[0];
  assert.match(email.subject, /on its way/);
  assert.match(email.subject, new RegExp(order.orderNumber));
  assert.match(email.html, /Carrier X/);
  assert.match(email.html, /TRK-99/);
  assert.match(email.html, /track\.example\/99/);
  assert.match(email.html, /Packed with extra love/);
  assert.match(email.text, /Tracking number: TRK-99/);
  assert.match(email.html, /order-tracking\?orderNumber=/);
  assert.equal(email.headers, undefined, 'order emails carry no unsubscribe headers');

  await orderMail.applyOrderStatusChange(String(order._id), { status: 'delivered' });
  await orderMail.applyOrderStatusChange(String(order._id), { status: 'cancelled' });
  await drain();
  const subjects = env.mock.acceptedFor(order.customer.email).map((row) => row.subject);
  assert.equal(subjects.length, 3);
  assert.ok(subjects.some((subject) => /has arrived/.test(subject)));
  assert.ok(subjects.some((subject) => /cancelled/.test(subject)));
});

test('saving the same status sends nothing', async () => {
  const order = await seedOrder({ orderStatus: 'shipped' });
  const { changed } = await orderMail.applyOrderStatusChange(String(order._id), { status: 'shipped' });
  assert.equal(changed, false);
  assert.equal((await customerMail(order)).length, 0);
  assert.equal((await Order.findById(order._id).lean()).statusHistory.length, 0);
});

test('adding tracking without changing the status updates it quietly', async () => {
  const order = await seedOrder({ orderStatus: 'shipped' });
  await orderMail.applyOrderStatusChange(String(order._id), { status: 'shipped', tracking: { number: 'LATE-1' } });
  assert.equal((await Order.findById(order._id).lean()).tracking.number, 'LATE-1');
  assert.equal((await customerMail(order)).length, 0);
});

test('flipping back and forth does not repeat an email, and explicit resend does', async () => {
  const order = await seedOrder();
  const id = String(order._id);
  await orderMail.applyOrderStatusChange(id, { status: 'shipped' });
  await orderMail.applyOrderStatusChange(id, { status: 'processing', notify: false });
  await orderMail.applyOrderStatusChange(id, { status: 'shipped' });
  await drain();
  assert.equal(env.mock.acceptedFor(order.customer.email).length, 1);
  const history = (await Order.findById(id).lean()).statusHistory;
  assert.equal(history.at(-1).notifyState, 'duplicate');

  await orderMail.applyOrderStatusChange(id, { status: 'shipped', resend: true });
  await drain();
  assert.equal(env.mock.acceptedFor(order.customer.email).length, 2);
});

test('two admins changing a status together send one email', async () => {
  const order = await seedOrder();
  const results = await Promise.all(Array.from({ length: 6 }, () => orderMail.applyOrderStatusChange(String(order._id), { status: 'shipped' })));
  await drain();
  assert.equal(results.filter((result) => result.changed).length, 1);
  assert.equal((await Order.findById(order._id).lean()).statusHistory.length, 1);
  assert.equal(env.mock.acceptedFor(order.customer.email).length, 1);
});

test('an order with no valid email changes status without failing', async () => {
  const order = await seedOrder({ customer: { firstName: 'No', lastName: 'Email', email: 'not-an-email' } });
  const { changed } = await orderMail.applyOrderStatusChange(String(order._id), { status: 'shipped', notify: true });
  assert.equal(changed, true);
  assert.equal(await MailMessage.countDocuments({ refId: order._id }), 0);
});

test('an unknown order id reports not found', async () => {
  await assert.rejects(() => orderMail.applyOrderStatusChange('507f1f77bcf86cd799439011', { status: 'shipped' }), /Order not found/);
});

test('a database refusing to create mail collections cannot block a status change, and the email follows later', async (t) => {
  const refusal = new Error('cannot create a new collection -- already using 500 collections of 500');
  const order = await seedOrder({ receiptSentAt: new Date() });
  const custom = await CustomOrder.create({ firstName: 'Cus', lastName: 'Tom', email: 'custom@example.com', phone: '1', itemType: 'Top', description: 'x' });
  await MailSettings.deleteMany({});
  const settingsRefused = t.mock.method(MailSettings, 'findOneAndUpdate', () => ({ lean: async () => { throw refusal; } }));
  const queueRefused = t.mock.method(MailMessage, 'create', async () => { throw refusal; });

  const { order: updated } = await orderMail.applyOrderStatusChange(String(order._id), { status: 'shipped' }) as any;
  assert.equal(updated.orderStatus, 'shipped');
  assert.equal(updated.statusHistory.at(-1).notifyState, 'pending');
  const { order: updatedCustom } = await orderMail.applyCustomOrderStatusChange(String(custom._id), { status: 'in_progress' }) as any;
  assert.equal(updatedCustom.status, 'in_progress');
  assert.equal(updatedCustom.statusHistory.at(-1).notifyState, 'pending');

  // The space is freed. The sweep owes both emails and sends each once.
  settingsRefused.mock.restore();
  queueRefused.mock.restore();
  const later = new Date(Date.now() + 2 * 60_000);
  assert.equal((await orderMail.sweepOrderMail(later)).statuses, 2);
  await drain();
  assert.equal(env.mock.acceptedFor(order.customer.email).length, 1);
  assert.equal(env.mock.acceptedFor('custom@example.com').length, 1);
  assert.equal((await orderMail.sweepOrderMail(later)).statuses, 0);
});

test('a crash between saving the status and queueing is recovered by the sweep', async () => {
  const entryId = '64b000000000000000000001';
  const order = await seedOrder({
    orderStatus: 'shipped',
    receiptSentAt: new Date(),
    statusHistory: [{ _id: entryId, status: 'shipped', from: 'processing', at: new Date(Date.now() - 5 * 60_000), notifyState: 'pending' }],
  });
  assert.deepEqual(await orderMail.sweepOrderMail(), { receipts: 0, statuses: 1 });
  await drain();
  assert.equal(env.mock.acceptedFor(order.customer.email).length, 1);
  assert.equal((await Order.findById(order._id).lean()).statusHistory[0].notifyState, 'queued');
  assert.deepEqual(await orderMail.sweepOrderMail(), { receipts: 0, statuses: 0 }, 'a second sweep has nothing to do');
});

test('the sweep leaves a very recent marker for the request still working on it', async () => {
  await seedOrder({ orderStatus: 'shipped', receiptSentAt: new Date(), statusHistory: [{ status: 'shipped', at: new Date(), notifyState: 'pending' }] });
  assert.equal((await orderMail.sweepOrderMail()).statuses, 0);
});

test('a marker for a status that has moved on is not sent out of date', async () => {
  const order = await seedOrder({
    orderStatus: 'cancelled',
    receiptSentAt: new Date(),
    statusHistory: [{ status: 'shipped', at: new Date(Date.now() - 5 * 60_000), notifyState: 'pending' }],
  });
  await orderMail.sweepOrderMail();
  assert.equal(await MailMessage.countDocuments({ refId: order._id }), 0);
  assert.equal((await Order.findById(order._id).lean()).statusHistory[0].notifyState, 'superseded');
});

test('a very old marker is left alone', async () => {
  await seedOrder({ orderStatus: 'shipped', receiptSentAt: new Date(), statusHistory: [{ status: 'shipped', at: new Date(Date.now() - 30 * 24 * 60 * 60_000), notifyState: 'pending' }] });
  assert.equal((await orderMail.sweepOrderMail()).statuses, 0);
});

// ---------- receipts and settlement ----------

async function pendingOrderWithQuote(reference: string) {
  const quote = await CheckoutQuote.collection.insertOne({ reference, status: 'initialized', expiresAt: new Date(Date.now() + 60_000) });
  const order = await seedOrder({ orderNumber: reference, paymentStatus: 'pending', orderStatus: 'pending', quoteId: quote.insertedId, paidAt: undefined });
  return { order, quote: { _id: quote.insertedId, reference } };
}

test('webhook, verify and reconcile all reporting one payment give one receipt and one alert', async () => {
  const { order, quote } = await pendingOrderWithQuote('CRL-RACE-1');
  const settle = () => settlement.settleVerifiedPayment({ order, quote, transactionId: 'TX-1', gatewayStatus: 'success', logEvent: 'test.settled' });
  await Promise.allSettled([settle(), settle(), settle(), settle()]);
  await settle(); // and a late replay
  await drain();
  const paid = await Order.findById(order._id).lean();
  assert.equal(paid.paymentStatus, 'paid');
  assert.equal(env.mock.acceptedFor(order.customer.email).length, 1);
  assert.equal(env.mock.acceptedFor('owner@zibara.test').length, 1);
  assert.ok(paid.receiptSentAt, 'receiptSentAt still gets set');
  assert.equal(paid.orderStatus, 'processing');
  assert.equal((paid.statusHistory || []).length, 0, 'settlement is not an admin status change');
});

test('settlement sends the confirmation only, with no second "processing" email', async () => {
  const { order, quote } = await pendingOrderWithQuote('CRL-ONE-1');
  await settlement.settleVerifiedPayment({ order, quote, transactionId: 'TX-2', gatewayStatus: 'success', logEvent: 'test.settled' });
  await drain();
  const emails = env.mock.acceptedFor(order.customer.email);
  assert.equal(emails.length, 1);
  assert.match(emails[0].subject, /Your ZIBARASTUDIO order/);
  assert.match(emails[0].html, /Order<br\/>Confirmed/);
});

test('an email failure cannot affect payment settlement, and the sweep catches up', async () => {
  const { order, quote } = await pendingOrderWithQuote('CRL-SAFE-1');
  const originalCreate = MailMessage.create;
  MailMessage.create = async () => { throw new Error('database hiccup'); };
  try {
    const settled = await settlement.settleVerifiedPayment({ order, quote, transactionId: 'TX-3', gatewayStatus: 'success', logEvent: 'test.settled' });
    assert.equal(settled.paymentStatus, 'paid');
  } finally {
    MailMessage.create = originalCreate;
  }
  assert.equal((await orderMail.sweepOrderMail()).receipts, 1);
  await drain();
  assert.equal(env.mock.acceptedFor(order.customer.email).length, 1);
});

test('the owner alert failing never costs the customer their receipt', async () => {
  const order = await seedOrder();
  env.mock.setFault((request) => (request.to === 'owner@zibara.test' ? { status: 500, name: 'application_error' } : null));
  await orderMail.enqueueOrderReceipt(order);
  await drain();
  assert.equal(env.mock.acceptedFor(order.customer.email).length, 1);
  assert.ok((await Order.findById(order._id).lean()).receiptSentAt);
  const alert = await MailMessage.findOne({ templateKey: 'owner-order-alert', refId: order._id }).lean();
  assert.equal(alert.status, 'queued', 'the alert keeps retrying on its own');
});

test('an order stuck with the old receiptClaimedAt still gets its receipt', async () => {
  const order = await seedOrder({ receiptClaimedAt: new Date(Date.now() - 6 * 60 * 60_000) });
  assert.equal((await orderMail.sweepOrderMail()).receipts, 1);
  await drain();
  assert.equal(env.mock.acceptedFor(order.customer.email).length, 1);
  const updated = await Order.findById(order._id).lean();
  assert.ok(updated.receiptSentAt);
  assert.equal(updated.receiptClaimedAt, undefined);
});

test('a replay on an order that already had its receipt before this queue sends nothing', async () => {
  const order = await seedOrder({ receiptSentAt: new Date(Date.now() - 90 * 24 * 60 * 60_000) });
  await settlement.deliverReceipt(order._id);
  await drain();
  assert.equal(env.mock.accepted.length, 0);
});

test('the confirmation switch can be turned off, and the history says why', async () => {
  await MailSettings.updateOne({ key: 'default' }, { $set: { 'automation.orderConfirmed': false, 'automation.ownerOrderAlert': false } });
  const order = await seedOrder();
  await orderMail.enqueueOrderReceipt(order);
  await drain();
  assert.equal(env.mock.accepted.length, 0);
  const rows = await MailMessage.find({ refId: order._id }).lean();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'skipped');
  assert.match(rows[0].skipReason, /switched off/);
});

test('first boot on existing data sends nothing except receipts owed from the last 48 hours', async () => {
  const ago = (hours: number) => new Date(Date.now() - hours * 60 * 60_000);
  const owed = await seedOrder({ paidAt: ago(10) });
  const tooOld = await seedOrder({ paidAt: ago(24 * 30) });
  const alreadySent = await seedOrder({ paidAt: ago(10), receiptSentAt: ago(10) });
  const unpaid = await seedOrder({ paymentStatus: 'pending', orderStatus: 'pending', paidAt: undefined });
  const failed = await seedOrder({ paymentStatus: 'failed', orderStatus: 'pending', paidAt: undefined });
  const shippedLongAgo = await seedOrder({ orderStatus: 'shipped', paidAt: ago(24 * 60), receiptSentAt: ago(24 * 60) });
  const testOrder = await seedOrder({ paymentMethod: 'test', paidAt: ago(5) });
  await CustomOrder.create({ firstName: 'Old', lastName: 'Custom', email: 'old-custom@example.com', phone: '1', itemType: 'Dress', description: 'x', status: 'in_progress' });

  await worker.runMailTick();
  await worker.runMailTick();

  const recipients = env.mock.accepted.map((email) => email.to).sort();
  assert.deepEqual(recipients, [owed.customer.email, 'owner@zibara.test'].sort());
  for (const order of [tooOld, alreadySent, unpaid, failed, shippedLongAgo, testOrder]) {
    assert.equal(env.mock.acceptedFor(order.customer.email).length, 0, order.orderNumber);
  }
  assert.equal(env.mock.acceptedFor('old-custom@example.com').length, 0);
  // It did pick up the addresses, without emailing any of them.
  const { default: MailContact } = await import('../../models/MailContact');
  assert.ok(await MailContact.countDocuments({}) >= 6);
});

// ---------- custom orders ----------

const customOrder = (overrides: Record<string, unknown> = {}) => CustomOrder.create({
  firstName: 'Ada', lastName: 'Obi', email: 'ADA.Custom@Example.com', phone: '+234', itemType: 'Dress', description: 'A dress', ...overrides,
});

test('a custom order gets a "received" email once', async () => {
  const order = await customOrder();
  await orderMail.enqueueCustomOrderReceived(order.toObject());
  await orderMail.enqueueCustomOrderReceived(order.toObject());
  await drain();
  const emails = env.mock.acceptedFor('ada.custom@example.com');
  assert.equal(emails.length, 1);
  assert.match(emails[0].subject, /received your custom order/);
  assert.match(emails[0].html, /custom dress request/);
});

test('custom order status emails: default on, contacted off, each once', async () => {
  const order = await customOrder();
  const id = String(order._id);
  await orderMail.applyCustomOrderStatusChange(id, { status: 'contacted' });
  await drain();
  assert.equal(env.mock.accepted.length, 0, 'contacted is off by default');
  await orderMail.applyCustomOrderStatusChange(id, { status: 'in_progress' });
  await orderMail.applyCustomOrderStatusChange(id, { status: 'contacted', notify: false });
  await orderMail.applyCustomOrderStatusChange(id, { status: 'in_progress' });
  await orderMail.applyCustomOrderStatusChange(id, { status: 'completed', note: 'Ready for pickup' });
  await orderMail.applyCustomOrderStatusChange(id, { status: 'cancelled' });
  await orderMail.applyCustomOrderStatusChange(id, { status: 'pending' });
  await drain();
  const subjects = env.mock.acceptedFor('ada.custom@example.com').map((email) => email.subject);
  assert.equal(subjects.length, 3);
  assert.ok(env.mock.acceptedFor('ada.custom@example.com').some((email) => /Ready for pickup/.test(email.html)));
});

test('contacted can still be emailed when admin ticks the box', async () => {
  const order = await customOrder();
  await orderMail.applyCustomOrderStatusChange(String(order._id), { status: 'contacted', notify: true });
  await drain();
  assert.equal(env.mock.accepted.length, 1);
  assert.match(env.mock.accepted[0].subject, /reviewed your custom order/);
});

test('two admins changing a custom order together send one email', async () => {
  const order = await customOrder();
  await Promise.all(Array.from({ length: 5 }, () => orderMail.applyCustomOrderStatusChange(String(order._id), { status: 'completed' })));
  await drain();
  assert.equal(env.mock.accepted.length, 1);
  assert.equal((await CustomOrder.findById(order._id).lean()).statusHistory.length, 1);
});

test('the sweep recovers custom orders too', async () => {
  await customOrder({ status: 'completed', statusHistory: [{ status: 'completed', at: new Date(Date.now() - 5 * 60_000), notifyState: 'pending' }] });
  assert.equal((await orderMail.sweepOrderMail()).statuses, 1);
  await drain();
  assert.equal(env.mock.accepted.length, 1);
});

// ---------- the decision itself ----------

test('decideStatusEmail explains why nothing will be sent', () => {
  const base = { hasTemplate: true, automationOn: true, paid: true, hasEmail: true };
  assert.deepEqual(orderMail.decideStatusEmail(base), { send: true });
  assert.equal(orderMail.decideStatusEmail({ ...base, hasTemplate: false, notify: true }).send, false);
  assert.match(orderMail.decideStatusEmail({ ...base, hasEmail: false, notify: true }).reason!, /No valid customer email/);
  assert.match(orderMail.decideStatusEmail({ ...base, paid: false }).reason!, /not been paid/);
  assert.match(orderMail.decideStatusEmail({ ...base, automationOn: false }).reason!, /switched off/);
  assert.match(orderMail.decideStatusEmail({ ...base, notify: false }).reason!, /chose not to/);
  assert.equal(orderMail.decideStatusEmail({ ...base, paid: false, automationOn: false, notify: true }).send, true);
});
