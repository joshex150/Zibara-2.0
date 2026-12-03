import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { campaignBlocks, campaignState, driveCampaign, seedContacts, setupMailTests, startedCampaign } from './helpers';

let env: Awaited<ReturnType<typeof setupMailTests>>;
let MailMessage: any;
let MailContact: any;
let MailCampaign: any;
let MailSettings: any;
let MailTemplate: any;
let SiteContent: any;
let campaigns: typeof import('../../lib/mail/campaigns');
let worker: typeof import('../../lib/mail/worker');
let settingsLib: typeof import('../../lib/mail/settings');
let templates: typeof import('../../lib/mail/templates');
let audienceLib: typeof import('../../lib/mail/audience');
let queue: typeof import('../../lib/mail/queue');

before(async () => {
  env = await setupMailTests(__filename);
  MailMessage = (await import('../../models/MailMessage')).default;
  MailContact = (await import('../../models/MailContact')).default;
  MailCampaign = (await import('../../models/MailCampaign')).default;
  MailSettings = (await import('../../models/MailSettings')).default;
  MailTemplate = (await import('../../models/MailTemplate')).default;
  SiteContent = (await import('../../models/SiteContent')).default;
  campaigns = await import('../../lib/mail/campaigns');
  worker = await import('../../lib/mail/worker');
  settingsLib = await import('../../lib/mail/settings');
  templates = await import('../../lib/mail/templates');
  audienceLib = await import('../../lib/mail/audience');
  queue = await import('../../lib/mail/queue');
});
beforeEach(() => env.reset());
after(() => env.teardown());

const draft = (overrides: Record<string, unknown> = {}) => campaigns.createCampaign({
  name: 'Draft', subject: 'Hello', blocks: campaignBlocks as any, audience: { segments: ['newsletter'] }, ...overrides,
} as any);
const step = async () => worker.runCampaignStep(await settingsLib.getMailSettings());
/** Builds the recipient list, so the next step sends the first batch. */
const buildList = async () => { await step(); await step(); };
const expectConflict = (promise: Promise<unknown>, pattern: RegExp) => assert.rejects(promise, (error: any) => {
  assert.match(error.message, pattern);
  assert.ok(error.status === 409 || error.status === 400, `status ${error.status}`);
  return true;
});

test('pausing stops sending, pausing twice is refused, and resuming continues from where it stopped', async () => {
  await seedContacts(30);
  await MailSettings.updateOne({ key: 'default' }, { batchSize: 5 });
  const id = await startedCampaign();
  await buildList();
  await step();
  const sentBefore = env.mock.accepted.length;
  assert.equal(sentBefore, 5);

  await campaigns.pauseCampaign(id, 'admin');
  await expectConflict(campaigns.pauseCampaign(id, 'admin'), /paused, so it can't be paused/);
  const paused = await step();
  assert.equal(paused.worked, false);
  assert.equal(env.mock.accepted.length, sentBefore, 'nothing is sent while paused');
  assert.equal((await campaignState(id)).pauseReason, 'manual');

  await campaigns.resumeCampaign(id, 'admin');
  await expectConflict(campaigns.resumeCampaign(id, 'admin'), /sending, so it can't be resumed/);
  await driveCampaign();
  const state = await campaignState(id);
  assert.equal(state.status, 'completed');
  assert.equal(state.counters.sent, 30);
  assert.equal(env.mock.accepted.length, 30);
  assert.deepEqual(env.mock.duplicates(), []);
  assert.ok(state.events.some((event: any) => event.action === 'paused' && event.actor === 'admin'));
  assert.ok(state.events.some((event: any) => event.action === 'resumed'));
});

test('a pause mid-batch stops the rest of that batch and loses nobody', async () => {
  await seedContacts(25);
  const id = await startedCampaign();
  await buildList();
  // Slow enough that the batch takes a few seconds, as it does at the real rate.
  env.mock.latencyMs = 500;
  const batch = step();
  await new Promise((resolve) => setTimeout(resolve, 100));
  await campaigns.pauseCampaign(id, 'admin');
  await batch;
  env.mock.latencyMs = 0;
  const atPause = env.mock.accepted.length;
  assert.ok(atPause < 25, `stopped early, at ${atPause}`);
  const state = await campaignState(id);
  assert.equal(state.counters.sending, 0, 'unsent claims went back in line');
  assert.equal(state.counters.sent + state.counters.queued, 25);
  await campaigns.resumeCampaign(id, 'admin');
  await driveCampaign();
  assert.equal(env.mock.accepted.length, 25);
  assert.deepEqual(env.mock.duplicates(), []);
});

test('a pause while the list is still being built finishes building when resumed', async () => {
  await seedContacts(1200);
  const id = await startedCampaign();
  await step();
  assert.ok((await MailCampaign.findById(id).lean()).prepareCursor, 'part way through');
  await campaigns.pauseCampaign(id, 'admin');
  await campaigns.resumeCampaign(id, 'admin');
  assert.equal((await MailCampaign.findById(id).lean()).status, 'preparing');
  await driveCampaign({ limit: 200 });
  assert.equal((await campaignState(id)).counters.sent, 1200);
  assert.deepEqual(env.mock.duplicates(), []);
});

test('a restart during list building continues from the cursor without duplicates', async () => {
  await seedContacts(700);
  const id = await startedCampaign();
  await step();
  // The crash happened after rows went in but before the cursor moved on.
  await MailCampaign.updateOne({ _id: id }, { $unset: { prepareCursor: 1 } });
  await driveCampaign({ limit: 200 });
  const state = await campaignState(id);
  assert.equal(state.counters.total, 700);
  assert.equal(state.counters.sent, 700);
  assert.deepEqual(env.mock.duplicates(), []);
});

test('starting twice at once only starts once', async () => {
  await seedContacts(5);
  const campaign = await draft();
  const results = await Promise.allSettled(Array.from({ length: 5 }, () => campaigns.startCampaign(String(campaign._id), {}, 'admin')));
  assert.ok(results.filter((result) => result.status === 'fulfilled').length >= 1);
  assert.ok(results.some((result) => result.status === 'rejected'), 'the others are refused');
  await driveCampaign();
  assert.equal(env.mock.accepted.length, 5);
  assert.deepEqual(env.mock.duplicates(), []);
  await expectConflict(campaigns.startCampaign(String(campaign._id), {}, 'admin'), /completed, so it can't be started/);
});

test('starting needs a subject, content, and someone to send to', async () => {
  await seedContacts(1);
  await expectConflict(campaigns.startCampaign(String((await draft({ subject: '' }))._id), {}), /subject/);
  await expectConflict(campaigns.startCampaign(String((await draft({ blocks: [] }))._id), {}), /content/);
  await expectConflict(campaigns.startCampaign(String((await draft({ subject: 'Hi {{frstName}}' }))._id), {}), /Unknown placeholder \{\{frstName\}\}/);
  await MailContact.deleteMany({});
  await expectConflict(campaigns.startCampaign(String((await draft())._id), {}), /No one in this audience/);
});

test('the count admin confirmed has to match, so a changed list stops the send', async () => {
  await seedContacts(3);
  const campaign = await draft();
  await expectConflict(campaigns.startCampaign(String(campaign._id), { confirmCount: 2 }), /now 3 people, not 2/);
  assert.equal((await MailCampaign.findById(campaign._id).lean()).status, 'draft');
  await campaigns.startCampaign(String(campaign._id), { confirmCount: 3 });
  assert.equal((await MailCampaign.findById(campaign._id).lean()).status, 'preparing');
});

test('a campaign can\'t be edited once sending starts, and a draft can', async () => {
  await seedContacts(2);
  const campaign = await draft();
  const id = String(campaign._id);
  const edited = await campaigns.updateCampaign(id, { subject: 'New subject' }) as any;
  assert.equal(edited.subject, 'New subject');
  await campaigns.startCampaign(id, {});
  await expectConflict(campaigns.updateCampaign(id, { subject: 'Too late' }), /can't be edited/);
  await expectConflict(campaigns.deleteCampaign(id), /can't be deleted/);
  await driveCampaign();
  assert.equal(env.mock.accepted[0].subject, 'New subject');
});

test('only a draft can be deleted', async () => {
  const campaign = await draft();
  await campaigns.deleteCampaign(String(campaign._id));
  assert.equal(await MailCampaign.countDocuments({}), 0);
});

test('editing a template mid-send changes nothing for anyone in that campaign', async () => {
  await seedContacts(10);
  await MailSettings.updateOne({ key: 'default' }, { batchSize: 3 });
  const id = await startedCampaign();
  await buildList();
  await step();
  // Everything that could change after the snapshot is frozen.
  await MailCampaign.updateOne({ _id: id }, { $set: { subject: 'CHANGED', blocks: [{ type: 'text', text: 'CHANGED' }] } });
  await MailTemplate.updateOne({ key: 'campaign-announcement' }, { $set: { footer: 'CHANGED FOOTER' } }, { upsert: true });
  await MailSettings.updateOne({ key: 'default' }, { postalAddress: 'CHANGED ADDRESS', marketingFrom: 'changed@zibara.test' });
  await driveCampaign();
  assert.equal(env.mock.accepted.length, 10);
  for (const email of env.mock.accepted) {
    assert.doesNotMatch(email.subject + email.html + email.text, /CHANGED/);
    assert.equal(email.from, 'ZIBARASTUDIO <studio@zibara.store>');
  }
});

test('a campaign uses its own footer, starting from the one on its starter template', async () => {
  await seedContacts(1);
  const content = await templates.loadTemplateContent('campaign-offer');
  const campaign = await draft({ footer: 'A footer for this one campaign, {{firstName|friend}}.' });
  assert.notEqual(campaign.footer, content.footer);
  await campaigns.startCampaign(String(campaign._id), {});
  await driveCampaign();
  assert.match(env.mock.accepted[0].html, /A footer for this one campaign, First0\./);
  assert.match(env.mock.accepted[0].text, /A footer for this one campaign, First0\./);
  await expectConflict(campaigns.startCampaign(String((await draft({ footer: 'Bye {{nope}}' }))._id), {}), /Unknown placeholder \{\{nope\}\}/);
});

test('an order email keeps the wording it was queued with, even through a retry', async () => {
  const order = { orderNumber: 'CRL-FROZEN', customer: { firstName: 'Ada', lastName: 'Obi', email: 'frozen@example.com' }, items: [], total: 1, currency: 'NGN', currencyDigits: 0, paymentMethod: 'paystack', _id: '507f1f77bcf86cd799439011' };
  const orderMail = await import('../../lib/mail/orderMail');
  await orderMail.enqueueOrderReceipt(order);
  env.mock.failNext(1, { status: 500, name: 'application_error' });
  await worker.drainOrderMail(await settingsLib.getMailSettings());
  await MailTemplate.create({ key: 'order-confirmed', subject: 'EDITED SUBJECT' });
  await MailMessage.updateMany({ status: 'queued' }, { nextAttemptAt: new Date(0) });
  await worker.drainOrderMail(await settingsLib.getMailSettings());
  const email = env.mock.acceptedFor('frozen@example.com')[0];
  assert.match(email.subject, /CRL-FROZEN/);
  assert.doesNotMatch(email.subject, /EDITED/);
  assert.equal(env.mock.requests.filter((request) => request.to === 'frozen@example.com').length, 2);
  const keys = env.mock.requests.filter((request) => request.to === 'frozen@example.com').map((request) => request.key);
  assert.equal(keys[0], keys[1], 'the same key, so the provider can deduplicate');
});

test('cancelling marks everything waiting as cancelled and never sends it', async () => {
  await seedContacts(20);
  await MailSettings.updateOne({ key: 'default' }, { batchSize: 5 });
  const id = await startedCampaign();
  await buildList();
  await step();
  await campaigns.cancelCampaign(id, 'admin');
  const state = await campaignState(id);
  assert.equal(state.status, 'cancelled');
  assert.equal(state.counters.sent, 5);
  assert.equal(state.counters.cancelled, 15);
  await driveCampaign();
  assert.equal(env.mock.accepted.length, 5);
  await expectConflict(campaigns.resumeCampaign(id), /cancelled, so it can't be resumed/);
  await expectConflict(campaigns.cancelCampaign(id), /cancelled, so it can't be cancelled/);
});

test('retry failed only re-sends what failed, with a new key', async () => {
  await seedContacts(10);
  const id = await startedCampaign();
  env.mock.setFault((request) => (['person1@example.com', 'person2@example.com'].includes(request.to) ? { status: 422, name: 'invalid_parameter', message: 'Invalid `subject` field.' } : null));
  await driveCampaign();
  let state = await campaignState(id);
  assert.equal(state.status, 'completed');
  assert.equal(state.counters.failed, 2);
  assert.equal(state.round, 1);

  env.mock.setFault(null);
  const firstKey = env.mock.requests.find((request) => request.to === 'person1@example.com')!.key;
  const { requeued } = await campaigns.retryFailedRecipients(id, 'admin');
  assert.equal(requeued, 2);
  await driveCampaign();
  state = await campaignState(id);
  assert.equal(state.status, 'completed');
  assert.equal(state.round, 2);
  assert.equal(state.counters.sent, 10);
  assert.equal(state.counters.failed, 0);
  assert.equal(env.mock.acceptedFor('person1@example.com').length, 1);
  assert.equal(env.mock.acceptedFor('person5@example.com').length, 1, 'nobody else was re-sent');
  assert.notEqual(env.mock.requests.filter((request) => request.to === 'person1@example.com').at(-1)!.key, firstKey);
});

test('retry with nothing failed says so', async () => {
  await seedContacts(2);
  const id = await startedCampaign();
  await driveCampaign();
  await expectConflict(campaigns.retryFailedRecipients(id), /no failed recipients/);
  await expectConflict(campaigns.sendUnknownRecipientsAnyway(id), /no unconfirmed recipients/);
});

test('unconfirmed recipients are only sent when admin explicitly accepts the risk', async () => {
  await seedContacts(3);
  const id = await startedCampaign();
  await driveCampaign();
  await MailMessage.updateOne({ campaignId: id, to: 'person0@example.com' }, { status: 'unknown' });
  await campaigns.recountCampaign(id);
  await driveCampaign();
  assert.equal(env.mock.acceptedFor('person0@example.com').length, 1, 'not re-sent on its own');
  const { requeued } = await campaigns.sendUnknownRecipientsAnyway(id, 'admin');
  assert.equal(requeued, 1);
  await driveCampaign();
  assert.equal(env.mock.acceptedFor('person0@example.com').length, 2, 'this is the accepted risk');
});

test('someone who joins after sending started is left out, and so is a duplicate address', async () => {
  await seedContacts(3);
  const id = await startedCampaign();
  await new Promise((resolve) => setTimeout(resolve, 5));
  await MailContact.create({ email: 'late@example.com', status: 'subscribed', consent: 'opted_in' });
  await driveCampaign();
  assert.equal(env.mock.acceptedFor('late@example.com').length, 0);
  assert.equal((await campaignState(id)).counters.total, 3);
  await assert.rejects(() => MailContact.create({ email: 'PERSON0@example.com', status: 'subscribed' }), /duplicate key/i, 'one address, one contact, however it is typed');
  await assert.rejects(
    () => MailMessage.create({ kind: 'campaign', campaignId: id, to: 'person0@example.com', status: 'queued' }),
    /duplicate key/i,
    'and one email per campaign, even if something tries to add another',
  );
});

test('the same dedupe key can never make two order emails', async () => {
  const send = () => queue.enqueueMail({ templateKey: 'order-shipped', to: 'a@example.com', from: 'a@b.co', subject: 's', html: 'h', text: 't', dedupeKey: 'order:1:shipped' });
  const results = await Promise.all(Array.from({ length: 10 }, send));
  assert.equal(results.filter((result) => result.created).length, 1);
  assert.equal(await MailMessage.countDocuments({ dedupeKey: 'order:1:shipped' }), 1);
  assert.ok(results.every((result) => result.messageId));
});

test('counters always equal the actual records, whatever happens', async () => {
  await seedContacts(40);
  await MailSettings.updateOne({ key: 'default' }, { batchSize: 7 });
  const id = await startedCampaign();
  let requests = 0;
  env.mock.setFault(() => {
    requests += 1;
    if (requests % 11 === 0) return { status: 422, name: 'invalid_parameter', message: 'Invalid `subject` field.' };
    if (requests % 7 === 0) return { status: 500, name: 'application_error' };
    return null;
  });
  for (let round = 0; round < 15; round += 1) {
    await step();
    const counters = await campaigns.recountCampaign(id);
    const actual = await MailMessage.countDocuments({ campaignId: id });
    const added = counters.queued + counters.sending + counters.sent + counters.failed + counters.skipped + counters.cancelled + counters.unknown;
    assert.equal(counters.total, actual);
    assert.equal(added, actual, `round ${round}`);
    assert.equal(counters.sent, await MailMessage.countDocuments({ campaignId: id, status: 'sent' }));
    assert.equal(counters.sent, new Set(env.mock.accepted.map((email) => email.to)).size);
  }
});

// ---------- scheduling ----------

test('a scheduled campaign waits for its time, and can be put back in drafts', async () => {
  await seedContacts(3);
  const campaign = await draft();
  const id = String(campaign._id);
  const when = new Date(Date.now() + 3_600_000);
  await campaigns.startCampaign(id, { scheduledAt: when });
  assert.equal((await MailCampaign.findById(id).lean()).status, 'scheduled');
  assert.equal(await campaigns.startDueScheduledCampaigns(new Date()), 0);
  await step();
  assert.equal(env.mock.accepted.length, 0);

  // Still editable until it starts.
  await campaigns.updateCampaign(id, { subject: 'Better subject' });

  await campaigns.cancelCampaign(id, 'admin');
  let state = await MailCampaign.findById(id).lean();
  assert.equal(state.status, 'draft');
  assert.equal(state.scheduledAt, undefined);

  await campaigns.startCampaign(id, { scheduledAt: when });
  assert.equal(await campaigns.startDueScheduledCampaigns(new Date(when.getTime() + 1000)), 1);
  await driveCampaign();
  state = await campaignState(id);
  assert.equal(state.status, 'completed');
  assert.equal(env.mock.accepted.length, 3);
  assert.equal(env.mock.accepted[0].subject, 'Better subject');
  assert.equal(await campaigns.startDueScheduledCampaigns(new Date(when.getTime() + 2000)), 0, 'and only once');
});

test('a past schedule time just starts now', async () => {
  await seedContacts(1);
  const campaign = await draft();
  await campaigns.startCampaign(String(campaign._id), { scheduledAt: new Date(Date.now() - 1000) });
  assert.equal((await MailCampaign.findById(campaign._id).lean()).status, 'preparing');
});

test('emergency stop keeps scheduled campaigns and auto-resumes from starting', async () => {
  await seedContacts(2);
  const scheduled = await draft();
  await campaigns.startCampaign(String(scheduled._id), { scheduledAt: new Date(Date.now() + 60_000) });
  await MailCampaign.updateOne({ _id: scheduled._id }, { scheduledAt: new Date(Date.now() - 1000) });
  await MailSettings.updateOne({ key: 'default' }, { emergencyStop: true });
  await worker.runHousekeeping();
  assert.equal((await MailCampaign.findById(scheduled._id).lean()).status, 'scheduled');
  await MailSettings.updateOne({ key: 'default' }, { emergencyStop: false });
  await worker.runHousekeeping();
  assert.equal((await MailCampaign.findById(scheduled._id).lean()).status, 'preparing');
});

// ---------- reports ----------

test('the owner hears when a campaign finishes or pauses itself, once each', async () => {
  await seedContacts(3);
  await startedCampaign();
  await driveCampaign();
  await worker.drainOrderMail(await settingsLib.getMailSettings());
  const reports = env.mock.acceptedFor('owner@zibara.test');
  assert.equal(reports.length, 1);
  assert.match(reports[0].subject, /Campaign update: Test/);
  assert.match(reports[0].text, /Finished\. 3 sent, 0 failed, 0 skipped/);
  assert.match(reports[0].html, /\/admin\/mail\/campaigns\//);

  env.mock.reset();
  await MailSettings.updateOne({ key: 'default' }, { $set: { 'automation.ownerCampaignReport': false } });
  await startedCampaign();
  await driveCampaign();
  await worker.drainOrderMail(await settingsLib.getMailSettings());
  assert.equal(env.mock.acceptedFor('owner@zibara.test').length, 0, 'and it can be switched off');
});

// ---------- audience ----------

test('audience filters narrow the list, and counts explain who was left out', async () => {
  await seedContacts(2, { consent: 'opted_in', tags: ['vip'], country: 'Nigeria', paidOrderCount: 3, lastOrderAt: new Date('2026-03-15T12:00:00Z') }, 'vip');
  await seedContacts(2, { consent: 'buyer_only', country: 'Ghana', paidOrderCount: 1, lastOrderAt: new Date('2026-01-10T12:00:00Z') }, 'buyer');
  await seedContacts(1, { consent: 'none', unpaidOrderCount: 1 }, 'abandoned');
  await seedContacts(1, { consent: 'opted_in', status: 'unsubscribed' }, 'left');
  await seedContacts(1, { consent: 'opted_in', status: 'bounced' }, 'bounce');
  await seedContacts(1, { consent: 'buyer_only', status: 'complained', paidOrderCount: 1 }, 'spam');

  const settings = await settingsLib.getMailSettings();
  const count = (audience: any) => audienceLib.countAudience(audience, settings);

  const newsletter = await count({ segments: ['newsletter'] });
  assert.equal(newsletter.eligible, 2);
  assert.equal(newsletter.optedIn, 2);
  assert.equal(newsletter.excluded.unsubscribed, 1);
  assert.equal(newsletter.excluded.bounced, 1);

  const buyers = await count({ segments: ['buyers'] });
  assert.equal(buyers.eligible, 4);
  assert.equal(buyers.buyerOnly, 2);
  assert.equal(buyers.excluded.complained, 1);

  assert.equal((await count({ segments: ['abandoned'] })).eligible, 1);
  assert.equal((await count({ segments: ['abandoned'] })).noConsent, 1);
  assert.equal((await count({ segments: ['all'] })).eligible, 4, 'abandoned stay out unless picked by name');
  assert.equal((await count({ segments: ['newsletter', 'buyers'] })).eligible, 4, 'overlapping groups count people once');
  assert.equal((await count({ segments: ['buyers'], tags: ['vip'] })).eligible, 2);
  assert.equal((await count({ segments: ['buyers'], country: 'ghana' })).eligible, 2, 'country ignores case');
  assert.equal((await count({ segments: ['buyers'], minOrders: 2 })).eligible, 2);
  assert.equal((await count({ segments: ['buyers'], lastOrderFrom: '2026-02-01' })).eligible, 2);
  assert.equal((await count({ segments: ['buyers'], lastOrderTo: '2026-01-10' })).eligible, 2, 'the end date includes that whole day');
  assert.equal((await count({ segments: ['buyers'], country: '.*' })).eligible, 0, 'input is matched literally');
});

// ---------- templates ----------

test('an edited template is what actually goes out, and Reset restores the default', async () => {
  const orderMail = await import('../../lib/mail/orderMail');
  const order = { _id: '507f1f77bcf86cd799439012', orderNumber: 'CRL-EDIT', customer: { firstName: 'Ada', lastName: 'Obi', email: 'edit@example.com' }, items: [], total: 1, currency: 'NGN', currencyDigits: 0, paymentMethod: 'paystack', paymentStatus: 'paid' };
  await MailTemplate.create({ key: 'order-confirmed', subject: 'Custom subject {{orderNumber}}', body: 'Custom body for {{firstName}}' });
  await orderMail.enqueueOrderReceipt(order);
  await worker.drainOrderMail(await settingsLib.getMailSettings());
  const email = env.mock.acceptedFor('edit@example.com')[0];
  assert.equal(email.subject, 'Custom subject CRL-EDIT');
  assert.match(email.html, /Custom body for Ada/);
  assert.match(email.html, /we respond within 24 hours/, 'fields not edited keep their default');

  await MailTemplate.deleteOne({ key: 'order-confirmed' });
  assert.equal((await templates.loadTemplateContent('order-confirmed')).subject, templates.getTemplateDefinition('order-confirmed')!.defaults.subject);
});

test('wording saved on the old templates page carries over until it is edited here', async () => {
  await SiteContent.create([
    { key: 'email_order_subject', type: 'text', value: 'Old subject {{orderNumber}}', section: 'email' },
    { key: 'email_order_intro', type: 'text', value: 'Old intro', section: 'email' },
  ]);
  let content = await templates.loadTemplateContent('order-confirmed');
  assert.equal(content.subject, 'Old subject {{orderNumber}}');
  assert.equal(content.body, 'Old intro');
  assert.equal(content.footer, templates.DEFAULT_FOOTER);
  await MailTemplate.create({ key: 'order-confirmed', subject: 'New subject' });
  content = await templates.loadTemplateContent('order-confirmed');
  assert.equal(content.subject, 'New subject');
});

test('a database problem falls back to the default wording rather than losing the email', async () => {
  const original = MailTemplate.findOne;
  MailTemplate.findOne = () => { throw new Error('database hiccup'); };
  try {
    const content = await templates.loadTemplateContent('order-shipped');
    assert.equal(content.subject, templates.getTemplateDefinition('order-shipped')!.defaults.subject);
  } finally {
    MailTemplate.findOne = original;
  }
});

test('a test send reports the provider\'s answer and is kept out of the queue', async () => {
  const send = () => queue.sendTestMail({ templateKey: 'order-shipped', to: 'admin@example.com', from: 'a@b.co', subject: '[Test] hi', html: 'h', text: 't' });
  assert.deepEqual(await send(), { ok: true });
  env.mock.failAll({ status: 403, name: 'validation_error', message: 'The domain is not verified.' });
  assert.deepEqual(await send(), { ok: false, message: 'The domain is not verified.' });
  const rows = await MailMessage.find({ kind: 'test' }).sort({ createdAt: 1 }).lean();
  assert.deepEqual(rows.map((row: any) => row.status), ['sent', 'failed']);
  env.mock.setFault(null);
  await worker.recoverStaleClaims(new Date(Date.now() + 3_600_000));
  await worker.drainOrderMail(await settingsLib.getMailSettings());
  assert.equal(env.mock.accepted.length, 1, 'a failed test is not retried behind the scenes');
});

test('a settings document from before a new option existed still behaves', async () => {
  await MailSettings.collection.replaceOne({ key: 'default' }, { key: 'default', sendRate: 2 });
  const settings = await settingsLib.getMailSettings();
  assert.equal(settings.sendRate, 2);
  assert.equal(settings.batchSize, 25);
  assert.equal(settings.doubleOptIn, true);
  assert.equal(settings.buyerMarketing, true);
  assert.equal(settings.automation.orderShipped, true);
  assert.equal(settings.automation.customContacted, false);
});

const settingsNow = () => settingsLib.getMailSettings();
const recipients = () => env.mock.accepted.map((email) => email.to).sort();

test('admin can send to only the people they pick from a group, or to everyone but some', async () => {
  const people = await seedContacts(5, { consent: 'none', paidOrderCount: 0, customOrderCount: 0, unpaidOrderCount: 1 }, 'abandoned');
  const ids = (await MailContact.find({ email: { $in: people.map((person) => person.email) } }).sort({ email: 1 }).select('_id email').lean()).map((contact: any) => ({ id: String(contact._id), email: contact.email }));
  const [a, b, c, d] = ids;

  const only = { segments: ['abandoned'], selection: { mode: 'only', ids: [a.id, b.id, c.id] } };
  assert.equal((await audienceLib.countAudience(only as any, await settingsNow())).eligible, 3);
  await startedCampaign(only);
  await driveCampaign();
  assert.deepEqual(recipients(), [a.email, b.email, c.email].sort());

  env.mock.reset();
  const except = { segments: ['abandoned'], selection: { mode: 'except', ids: [d.id] } };
  assert.equal((await audienceLib.countAudience(except as any, await settingsNow())).eligible, 4);
  await startedCampaign(except);
  await driveCampaign();
  assert.equal(recipients().length, 4);
  assert.ok(!recipients().includes(d.email));

  // Someone picked who doesn't belong to the group can't be slipped in by id.
  const outsider = (await seedContacts(1, {}, 'outsider'))[0];
  const outsiderId = String((await MailContact.findOne({ email: outsider.email }).lean())._id);
  assert.equal((await audienceLib.countAudience({ segments: ['abandoned'], selection: { mode: 'only', ids: [outsiderId] } } as any, await settingsNow())).eligible, 0);
});

test('admin can add addresses that aren\'t contacts yet, and they get the campaign like anyone else', async () => {
  await seedContacts(2, {}, 'subscriber');
  await seedContacts(1, { status: 'unsubscribed' }, 'gone');
  const audience = {
    segments: ['newsletter'],
    extraEmails: ['New.Person@Example.com', 'gone0@example.com', 'subscriber0@example.com'],
    extraEmailsConfirmed: true,
  };
  const count = await audienceLib.countAudience(audience as any, await settingsNow());
  assert.equal(count.eligible, 3, '2 subscribers and the new address');
  assert.equal(count.typedIn, 1, 'the subscriber typed in again is only counted once');
  assert.equal(count.excluded.unsubscribed, 1, 'someone who unsubscribed stays out even when typed in');

  await startedCampaign(audience);
  await driveCampaign();
  assert.deepEqual(recipients(), ['new.person@example.com', 'subscriber0@example.com', 'subscriber1@example.com']);
  const sent = env.mock.acceptedFor('new.person@example.com')[0] as any;
  assert.match(JSON.stringify(sent), /newsletter\/unsubscribe\?token=/, 'the new address gets a working unsubscribe link');

  // They're not added to the newsletter: the next campaign to the group leaves them out.
  const created = await MailContact.findOne({ email: 'new.person@example.com' }).lean();
  assert.equal(created.consent, 'none');
  env.mock.reset();
  await startedCampaign({ segments: ['newsletter'] });
  await driveCampaign();
  assert.ok(!recipients().includes('new.person@example.com'));
});

test('a campaign can go only to addresses typed in, and not before admin confirms they expect it', async () => {
  const typedOnly = { segments: [], extraEmails: ['one@example.com', 'two@example.com'] };
  const created = await draft({ audience: typedOnly });
  await assert.rejects(campaigns.startCampaign(String(created._id), {}), /expect to hear from you/);
  await campaigns.updateCampaign(String(created._id), { audience: { ...typedOnly, extraEmailsConfirmed: true } } as any);
  await campaigns.startCampaign(String(created._id), { confirmCount: 2 });
  await driveCampaign();
  assert.deepEqual(recipients(), ['one@example.com', 'two@example.com']);

  // Unsubscribing from it is remembered, so typing them in again later is refused.
  await MailContact.updateOne({ email: 'one@example.com' }, { $set: { status: 'unsubscribed' } });
  env.mock.reset();
  await startedCampaign({ segments: [], extraEmails: ['one@example.com', 'two@example.com'], extraEmailsConfirmed: true });
  await driveCampaign();
  assert.deepEqual(recipients(), ['two@example.com']);
});

test('the people a group matches can be listed and searched for picking', async () => {
  await seedContacts(3, {}, 'listed');
  await seedContacts(1, { status: 'bounced' }, 'bounced');
  const all = await audienceLib.listAudienceMembers({ segments: ['newsletter'] } as any, await settingsNow(), { page: 1, limit: 50 });
  assert.equal(all.total, 3, 'only people who can be emailed are offered');
  const found = await audienceLib.listAudienceMembers({ segments: ['newsletter'] } as any, await settingsNow(), { search: 'listed1', page: 1, limit: 50 });
  assert.deepEqual(found.members.map((member) => member.email), ['listed1@example.com']);
});
