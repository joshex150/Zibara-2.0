import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { campaignState, driveCampaign, seedContacts, setupMailTests, startedCampaign } from './helpers';

let env: Awaited<ReturnType<typeof setupMailTests>>;
let MailMessage: any;
let MailContact: any;
let MailCampaign: any;
let MailSettings: any;
let worker: typeof import('../../lib/mail/worker');
let settingsLib: typeof import('../../lib/mail/settings');
let campaigns: typeof import('../../lib/mail/campaigns');
let queue: typeof import('../../lib/mail/queue');

before(async () => {
  env = await setupMailTests(__filename);
  MailMessage = (await import('../../models/MailMessage')).default;
  MailContact = (await import('../../models/MailContact')).default;
  MailCampaign = (await import('../../models/MailCampaign')).default;
  MailSettings = (await import('../../models/MailSettings')).default;
  worker = await import('../../lib/mail/worker');
  settingsLib = await import('../../lib/mail/settings');
  campaigns = await import('../../lib/mail/campaigns');
  queue = await import('../../lib/mail/queue');
});
beforeEach(() => env.reset());
after(() => env.teardown());

const queueOrderMail = (dedupeKey = 'order:x:receipt', to = 'buyer@example.com') => queue.enqueueMail({
  templateKey: 'order-confirmed', to, from: 'studio@zibara.store', subject: 'Receipt', html: '<p>hi</p>', text: 'hi', dedupeKey,
});

const getSettings = () => settingsLib.getMailSettings();

// ---------- campaign basics ----------

test('a campaign reaches everyone exactly once, personalized, with unsubscribe headers', async () => {
  await seedContacts(60);
  const id = await startedCampaign();
  await driveCampaign();
  const state = await campaignState(id);
  assert.equal(state.status, 'completed');
  assert.equal(state.counters.sent, 60);
  assert.equal(env.mock.accepted.length, 60);
  assert.deepEqual(env.mock.duplicates(), []);
  const first = env.mock.accepted.find((email) => email.to === 'person7@example.com')!;
  assert.equal(first.subject, 'Hello First7');
  assert.match(first.html, /Hi First7, new things are here/);
  assert.match(first.text, /Hi First7/);
  assert.match(first.headers!['List-Unsubscribe'], /\/api\/newsletter\/unsubscribe\?token=/);
  assert.equal(first.headers!['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
  assert.match(first.html, /\/newsletter\/unsubscribe\?token=/);
  assert.doesNotMatch(first.html, /\{\{/);
  assert.doesNotMatch(first.text, /\{\{/);
});

test('a missing first name falls back instead of leaving a gap', async () => {
  await seedContacts(1, { firstName: undefined });
  await startedCampaign();
  await driveCampaign();
  assert.equal(env.mock.accepted[0].subject, 'Hello there');
  assert.match(env.mock.accepted[0].html, /Hi there, new things/);
});

test('recipient values are escaped in HTML and line breaks removed from the subject', async () => {
  await seedContacts(1, { firstName: '<script>alert(1)</script>\r\nBcc: evil@example.com' });
  await startedCampaign();
  await driveCampaign();
  const email = env.mock.accepted[0];
  assert.doesNotMatch(email.html, /<script>alert/);
  assert.match(email.html, /&lt;script&gt;/);
  assert.doesNotMatch(email.subject, /[\r\n]/);
});

test('batches respect the configured batch size', async () => {
  await seedContacts(30);
  await MailSettings.updateOne({ key: 'default' }, { batchSize: 10 });
  const id = await startedCampaign();
  await worker.runCampaignStep(await getSettings()); // builds the list
  await worker.runCampaignStep(await getSettings()); // notices the list is complete
  await worker.runCampaignStep(await getSettings()); // first batch
  const state = await campaignState(id);
  assert.equal(state.counters.sent, 10);
  assert.equal(state.counters.queued, 20);
});

// ---------- crashes ----------

test('two workers sending at once never send to anyone twice', async () => {
  await seedContacts(200);
  const id = await startedCampaign();
  await worker.runCampaignStep(await getSettings());
  await worker.runCampaignStep(await getSettings());
  env.mock.latencyMs = 2;
  const campaign = await MailCampaign.findById(id).lean();
  const settings = await getSettings();
  for (let round = 0; round < 12; round += 1) {
    // Deliberately without the lock, to test the row claim alone.
    await Promise.all([worker.sendCampaignBatch(campaign, settings), worker.sendCampaignBatch(campaign, settings), worker.sendCampaignBatch(campaign, settings)]);
  }
  await driveCampaign();
  const state = await campaignState(id);
  assert.equal(env.mock.accepted.length, 200);
  assert.deepEqual(env.mock.duplicates(), []);
  assert.equal(state.counters.sent, 200);
});

test('only one worker holds the campaign lock, and it can be taken over once it expires', async () => {
  assert.equal(await worker.acquireCampaignLock('worker-a'), true);
  assert.equal(await worker.acquireCampaignLock('worker-b'), false);
  assert.equal(await worker.acquireCampaignLock('worker-a'), true);
  await MailSettings.updateOne({ key: 'default' }, { lockUntil: new Date(Date.now() - 1000) });
  assert.equal(await worker.acquireCampaignLock('worker-b'), true);
  await worker.releaseCampaignLock('worker-b');
  assert.equal(await worker.acquireCampaignLock('worker-a'), true);
});

test('killed after claiming but before sending: the email still goes out, once', async () => {
  await queueOrderMail();
  // What a crash leaves behind: claimed, never sent.
  await MailMessage.updateOne({ dedupeKey: 'order:x:receipt' }, { status: 'sending', claimToken: 'dead', claimedAt: new Date(Date.now() - 3 * 60_000) });
  assert.equal(await worker.recoverStaleClaims(), 1);
  await worker.drainOrderMail(await getSettings());
  assert.equal(env.mock.accepted.length, 1);
  const row = await MailMessage.findOne({ dedupeKey: 'order:x:receipt' }).lean();
  assert.equal(row.status, 'sent');
  assert.ok(!row.ambiguousSince);
});

test('killed after Resend accepted but before saving: the retry does not send a second email', async () => {
  await queueOrderMail();
  env.mock.failNext(1, { acceptThenReset: true });
  await worker.drainOrderMail(await getSettings());
  assert.equal(env.mock.accepted.length, 1, 'accepted once, but the answer was lost');
  let row = await MailMessage.findOne({ dedupeKey: 'order:x:receipt' }).lean();
  assert.equal(row.status, 'queued', 'waits to retry because the outcome is unknown');
  assert.ok(row.ambiguousSince);

  await MailMessage.updateOne({ _id: row._id }, { nextAttemptAt: new Date(0) });
  await worker.drainOrderMail(await getSettings());
  assert.equal(env.mock.accepted.length, 1, 'the provider replayed the first result');
  assert.equal(env.mock.requests.length, 2);
  row = await MailMessage.findById(row._id).lean();
  assert.equal(row.status, 'sent');
  assert.ok(row.providerMessageId);
});

test('a campaign crashed mid-batch resumes without duplicates', async () => {
  await seedContacts(40);
  const id = await startedCampaign();
  await worker.runCampaignStep(await getSettings());
  await worker.runCampaignStep(await getSettings());
  await worker.runCampaignStep(await getSettings());
  const sentBefore = env.mock.accepted.length;
  assert.ok(sentBefore > 0 && sentBefore < 40);
  // A crash leaves a batch claimed, some of it possibly already accepted.
  const claimed = await MailMessage.find({ campaignId: id, status: 'queued' }).sort({ _id: 1 }).limit(10).select('_id').lean();
  await MailMessage.updateMany({ _id: { $in: claimed.map((row: any) => row._id) } }, { status: 'sending', claimToken: 'dead', claimedAt: new Date(Date.now() - 3 * 60_000) });
  assert.equal(await worker.recoverStaleClaims(), 10);
  await driveCampaign();
  const state = await campaignState(id);
  assert.equal(state.counters.sent, 40);
  assert.equal(env.mock.accepted.length, 40);
  assert.deepEqual(env.mock.duplicates(), []);
});

test('a record stuck past the 24 hour window is parked, not re-sent', async () => {
  await queueOrderMail();
  await MailMessage.updateOne({ dedupeKey: 'order:x:receipt' }, { status: 'sending', claimToken: 'dead', claimedAt: new Date(Date.now() - 25 * 60 * 60_000) });
  await worker.recoverStaleClaims();
  const row = await MailMessage.findOne({ dedupeKey: 'order:x:receipt' }).lean();
  assert.equal(row.status, 'unknown');
  await worker.drainOrderMail(await getSettings());
  assert.equal(env.mock.requests.length, 0);
});

test('a queued record whose first attempt was over 24 hours ago is parked at claim time', async () => {
  await queueOrderMail();
  await MailMessage.updateOne({ dedupeKey: 'order:x:receipt' }, { ambiguousSince: new Date(Date.now() - 25 * 60 * 60_000) });
  await worker.drainOrderMail(await getSettings());
  assert.equal(env.mock.requests.length, 0);
  assert.equal((await MailMessage.findOne({ dedupeKey: 'order:x:receipt' }).lean()).status, 'unknown');
});

test('a stale claim on a cancelled campaign is cancelled, not sent', async () => {
  await seedContacts(5);
  const id = await startedCampaign();
  await worker.runCampaignStep(await getSettings());
  await MailMessage.updateMany({ campaignId: id }, { status: 'sending', claimToken: 'dead', claimedAt: new Date(Date.now() - 3 * 60_000) });
  await MailCampaign.updateOne({ _id: id }, { status: 'cancelled' });
  await worker.recoverStaleClaims();
  const state = await campaignState(id);
  assert.equal(state.counters.cancelled, 5);
  assert.equal(env.mock.requests.length, 0);
});

test('a request that hangs times out and is retried with the same key', { timeout: 40_000 }, async () => {
  await queueOrderMail();
  env.mock.failNext(1, { hang: true });
  await worker.drainOrderMail(await getSettings());
  const row = await MailMessage.findOne({ dedupeKey: 'order:x:receipt' }).lean();
  assert.equal(row.status, 'queued');
  assert.ok(row.ambiguousSince);
  assert.equal(row.attempts, 1);
  await MailMessage.updateOne({ _id: row._id }, { nextAttemptAt: new Date(0) });
  await worker.drainOrderMail(await getSettings());
  assert.equal(env.mock.accepted.length, 1);
  assert.equal(env.mock.requests[0].key, env.mock.requests[1].key);
});

test('both idempotency conflicts are handled: a body change is parked, in-progress waits', async () => {
  await queueOrderMail('order:a:receipt', 'a@example.com');
  env.mock.failNext(1, { status: 409, name: 'invalid_idempotent_request', message: 'changed' });
  await worker.drainOrderMail(await getSettings());
  assert.equal((await MailMessage.findOne({ dedupeKey: 'order:a:receipt' }).lean()).status, 'unknown');

  await queueOrderMail('order:b:receipt', 'b@example.com');
  env.mock.failNext(1, { status: 409, name: 'concurrent_idempotent_requests', message: 'busy' });
  await worker.drainOrderMail(await getSettings());
  const row = await MailMessage.findOne({ dedupeKey: 'order:b:receipt' }).lean();
  assert.equal(row.status, 'queued');
  assert.equal(row.attempts, 0, 'not the email\'s fault');
  assert.ok(new Date(row.nextAttemptAt).getTime() > Date.now());
});

// ---------- provider failures ----------

test('a rate limit waits for retry-after, slows down, and costs no attempt', async () => {
  await queueOrderMail();
  env.mock.failNext(1, { status: 429, name: 'rate_limit_exceeded', message: 'slow down', headers: { 'retry-after': '2' } });
  const started = Date.now();
  await worker.drainOrderMail(await getSettings());
  const row = await MailMessage.findOne({ dedupeKey: 'order:x:receipt' }).lean();
  assert.equal(row.status, 'queued');
  assert.equal(row.attempts, 0);
  assert.ok(new Date(row.nextAttemptAt).getTime() >= started + 1900);
});

for (const [name, fault] of [
  ['a 500', { status: 500, name: 'application_error', message: 'boom' }],
  ['a 503', { status: 503, name: 'service_unavailable', message: 'down' }],
  ['a connection reset', { reset: true }],
] as const) {
  test(`${name} is retried with increasing delays, then succeeds`, async () => {
    await queueOrderMail();
    env.mock.failNext(2, fault);
    await worker.drainOrderMail(await getSettings());
    let row = await MailMessage.findOne({ dedupeKey: 'order:x:receipt' }).lean();
    assert.equal(row.attempts, 1);
    const firstWait = new Date(row.nextAttemptAt).getTime() - Date.now();
    await MailMessage.updateOne({ _id: row._id }, { nextAttemptAt: new Date(0) });
    await worker.drainOrderMail(await getSettings());
    row = await MailMessage.findById(row._id).lean();
    assert.equal(row.attempts, 2);
    assert.ok(new Date(row.nextAttemptAt).getTime() - Date.now() > firstWait, 'the second wait is longer');
    await MailMessage.updateOne({ _id: row._id }, { nextAttemptAt: new Date(0) });
    await worker.drainOrderMail(await getSettings());
    assert.equal((await MailMessage.findById(row._id).lean()).status, 'sent');
    assert.equal(env.mock.accepted.length, 1);
  });
}

test('every retry schedule finishes well inside the 24 hour key window', () => {
  for (const [kind, limit] of [['transactional', queue.ORDER_MAIL_MAX_ATTEMPTS], ['campaign', queue.CAMPAIGN_MAIL_MAX_ATTEMPTS]] as const) {
    let total = 0;
    for (let attempt = 1; attempt < limit; attempt += 1) total += queue.retryDelayMs(kind, attempt, () => 1);
    assert.ok(total < queue.IDEMPOTENCY_WINDOW_MS, `${kind} schedule is ${total}ms`);
  }
});

test('an order email that keeps failing with answers ends as failed after all attempts', async () => {
  await queueOrderMail();
  env.mock.failAll({ status: 500, name: 'application_error', message: 'boom' });
  for (let attempt = 0; attempt < queue.ORDER_MAIL_MAX_ATTEMPTS; attempt += 1) {
    await worker.drainOrderMail(await getSettings());
    await MailMessage.updateMany({ status: 'queued' }, { nextAttemptAt: new Date(0) });
  }
  const row = await MailMessage.findOne({ dedupeKey: 'order:x:receipt' }).lean();
  assert.equal(row.status, 'failed');
  assert.equal(row.attempts, queue.ORDER_MAIL_MAX_ATTEMPTS);
});

test('an order email whose attempts got no answer ends as unknown, never failed', async () => {
  await queueOrderMail();
  env.mock.failAll({ reset: true });
  for (let attempt = 0; attempt < queue.ORDER_MAIL_MAX_ATTEMPTS; attempt += 1) {
    await worker.drainOrderMail(await getSettings());
    await MailMessage.updateMany({ status: 'queued' }, { nextAttemptAt: new Date(0) });
  }
  assert.equal((await MailMessage.findOne({ dedupeKey: 'order:x:receipt' }).lean()).status, 'unknown');
});

for (const [name, fault] of [
  ['a bad API key (401)', { status: 401, name: 'validation_error', message: 'API key is invalid' }],
  ['an unverified domain (403)', { status: 403, name: 'validation_error', message: 'The domain.com domain is not verified.' }],
] as const) {
  test(`${name} pauses the campaign with a reason and uses no attempts`, async () => {
    await seedContacts(30);
    const id = await startedCampaign();
    await worker.runCampaignStep(await getSettings());
    await worker.runCampaignStep(await getSettings());
    env.mock.failAll(fault);
    await worker.runCampaignStep(await getSettings());
    const state = await campaignState(id);
    assert.equal(state.status, 'paused');
    assert.equal(state.pauseReason, 'provider_config');
    assert.match(state.pauseMessage, new RegExp(fault.message));
    assert.equal(state.counters.failed, 0);
    assert.equal(await MailMessage.countDocuments({ campaignId: id, attempts: { $gt: 0 } }), 0);

    // Fixing the key and resuming picks up exactly where it stopped.
    env.mock.setFault(null);
    await campaigns.resumeCampaign(id, 'admin');
    await driveCampaign();
    assert.equal((await campaignState(id)).counters.sent, 30);
    assert.deepEqual(env.mock.duplicates(), []);
  });

  test(`${name} leaves order emails queued, to retry later`, async () => {
    await queueOrderMail();
    env.mock.failAll(fault);
    await worker.drainOrderMail(await getSettings());
    const row = await MailMessage.findOne({ dedupeKey: 'order:x:receipt' }).lean();
    assert.equal(row.status, 'queued');
    assert.equal(row.attempts, 0);
    assert.ok(new Date(row.nextAttemptAt).getTime() > Date.now());
  });
}

test('a bad From address never marks recipients invalid', async () => {
  await seedContacts(5);
  const id = await startedCampaign();
  await worker.runCampaignStep(await getSettings());
  await worker.runCampaignStep(await getSettings());
  env.mock.failAll({ status: 422, name: 'invalid_parameter', message: 'Invalid `from` field. The email address needs to follow the format.' });
  await worker.runCampaignStep(await getSettings());
  const state = await campaignState(id);
  assert.equal(state.status, 'paused');
  assert.equal(state.pauseReason, 'provider_config');
  assert.equal(await MailContact.countDocuments({ status: 'invalid' }), 0);
});

test('a 422 for one address fails only that person and flags them invalid', async () => {
  await seedContacts(20);
  const id = await startedCampaign();
  env.mock.setFault((request) => (request.to === 'person3@example.com' ? { status: 422, name: 'invalid_parameter', message: 'Invalid `to` field.' } : null));
  await driveCampaign();
  const state = await campaignState(id);
  assert.equal(state.status, 'completed');
  assert.equal(state.counters.sent, 19);
  assert.equal(state.counters.failed, 1);
  assert.equal((await MailContact.findOne({ email: 'person3@example.com' }).lean()).status, 'invalid');
  assert.equal(await MailContact.countDocuments({ status: 'invalid' }), 1);
});

test('the daily quota pauses until midnight UTC, then resumes on its own from where it stopped', async () => {
  await seedContacts(30);
  const id = await startedCampaign();
  await worker.runCampaignStep(await getSettings());
  await worker.runCampaignStep(await getSettings());
  let served = 0;
  env.mock.setFault(() => (++served > 12 ? { status: 429, name: 'daily_quota_exceeded', message: 'over' } : null));
  await worker.runCampaignStep(await getSettings());
  let state = await campaignState(id);
  assert.equal(state.status, 'paused');
  assert.equal(state.pauseReason, 'daily_quota');
  assert.equal(new Date(state.resumeAt).getTime(), worker.nextUtcMidnight().getTime());
  const sentBefore = env.mock.accepted.length;
  assert.ok(sentBefore >= 12);

  env.mock.setFault(null);
  assert.equal(await campaigns.autoResumeDueCampaigns(new Date()), 0, 'not time yet');
  assert.equal(await campaigns.autoResumeDueCampaigns(new Date(state.resumeAt)), 1);
  await driveCampaign();
  state = await campaignState(id);
  assert.equal(state.status, 'completed');
  assert.equal(state.counters.sent, 30);
  assert.deepEqual(env.mock.duplicates(), []);
});

test('the daily quota holds order emails until midnight UTC without using attempts', async () => {
  await queueOrderMail();
  env.mock.failAll({ status: 429, name: 'daily_quota_exceeded', message: 'over' });
  await worker.drainOrderMail(await getSettings());
  const row = await MailMessage.findOne({ dedupeKey: 'order:x:receipt' }).lean();
  assert.equal(row.status, 'queued');
  assert.equal(row.attempts, 0);
  assert.equal(new Date(row.nextAttemptAt).getTime(), worker.nextUtcMidnight().getTime());
});

test('the monthly quota pauses until admin resumes', async () => {
  await seedContacts(10);
  const id = await startedCampaign();
  await worker.runCampaignStep(await getSettings());
  await worker.runCampaignStep(await getSettings());
  env.mock.failAll({ status: 429, name: 'monthly_quota_exceeded', message: 'over' });
  await worker.runCampaignStep(await getSettings());
  const state = await campaignState(id);
  assert.equal(state.pauseReason, 'monthly_quota');
  assert.ok(!state.resumeAt);
  assert.equal(await campaigns.autoResumeDueCampaigns(new Date(Date.now() + 90 * 24 * 60 * 60_000)), 0);
});

test('10 failures in a row pause the campaign, and it retries after 15 minutes', async () => {
  await seedContacts(40);
  const id = await startedCampaign();
  await worker.runCampaignStep(await getSettings());
  await worker.runCampaignStep(await getSettings());
  env.mock.failAll({ status: 500, name: 'application_error', message: 'boom' });
  await worker.runCampaignStep(await getSettings());
  const state = await campaignState(id);
  assert.equal(state.status, 'paused');
  assert.equal(state.pauseReason, 'provider_outage');
  const wait = new Date(state.resumeAt).getTime() - Date.now();
  assert.ok(wait > 14 * 60_000 && wait <= 15 * 60_000);
});

test('10 refusals in a row stop the campaign rather than chew through the list', async () => {
  await seedContacts(40);
  const id = await startedCampaign();
  await worker.runCampaignStep(await getSettings());
  await worker.runCampaignStep(await getSettings());
  env.mock.failAll({ status: 422, name: 'invalid_parameter', message: 'Invalid something.' });
  await worker.runCampaignStep(await getSettings());
  const state = await campaignState(id);
  assert.equal(state.status, 'paused');
  assert.equal(state.pauseReason, 'too_many_rejections');
  assert.ok(state.counters.failed <= 15);
});

test('with no API key everything stays queued, then sends once a key is set', async () => {
  await queueOrderMail();
  await seedContacts(5);
  const id = await startedCampaign();
  const key = process.env.RESEND_API_KEY;
  delete process.env.RESEND_API_KEY;
  try {
    const result = await worker.runMailTick();
    assert.equal(result.blocked, 'not_configured');
    assert.equal(env.mock.requests.length, 0);
    assert.equal((await MailMessage.findOne({ dedupeKey: 'order:x:receipt' }).lean()).status, 'queued');
  } finally {
    process.env.RESEND_API_KEY = key;
  }
  const result = await worker.runMailTick();
  assert.equal(result.orderSent, 1);
  await driveCampaign();
  assert.equal((await campaignState(id)).counters.sent, 5);
});

test('the daily campaign cap stops sending for the day, and order mail is unaffected', async () => {
  await seedContacts(30);
  await MailSettings.updateOne({ key: 'default' }, { dailyCampaignCap: 12, batchSize: 5 });
  const id = await startedCampaign();
  await queueOrderMail();
  await driveCampaign();
  const state = await campaignState(id);
  assert.equal(state.status, 'paused');
  assert.equal(state.pauseReason, 'daily_cap');
  assert.equal(state.counters.sent, 12);
  assert.equal(new Date(state.resumeAt).getTime(), worker.nextUtcMidnight().getTime());
  await worker.drainOrderMail(await getSettings());
  assert.equal(env.mock.acceptedFor('buyer@example.com').length, 1);
});

test('on the free plan a campaign stops early and leaves the reserve for order emails', async () => {
  await seedContacts(30);
  await MailSettings.updateOne({ key: 'default' }, { quotaReserve: 20, batchSize: 5 });
  const id = await startedCampaign();
  await worker.runCampaignStep(await getSettings());
  await worker.runCampaignStep(await getSettings());
  env.mock.quotaHeaders = { 'x-resend-daily-quota': '80', 'x-resend-monthly-quota': '500' };
  await worker.runCampaignStep(await getSettings()); // this batch reports 80 used
  const settings = await getSettings();
  assert.equal(settings.quota?.dailyUsed, 80);
  assert.equal(settings.quota?.monthlyUsed, 500);
  await worker.runCampaignStep(settings);
  const state = await campaignState(id);
  assert.equal(state.status, 'paused');
  assert.equal(state.pauseReason, 'daily_cap');
  assert.match(state.pauseMessage, /kept for order emails/);
});

// ---------- priority and isolation ----------

test('order mail goes first, and a paused or running campaign cannot hold it up', async () => {
  await seedContacts(50);
  const id = await startedCampaign();
  await worker.runCampaignStep(await getSettings());
  await worker.runCampaignStep(await getSettings());
  await campaigns.pauseCampaign(id, 'admin');
  await queueOrderMail();
  const result = await worker.runMailTick();
  assert.equal(result.orderSent, 1);
  assert.equal(env.mock.accepted.length, 1);
  assert.equal(env.mock.accepted[0].to, 'buyer@example.com');

  await campaigns.resumeCampaign(id, 'admin');
  await queueOrderMail('order:y:receipt', 'second@example.com');
  await worker.runMailTick();
  assert.equal(env.mock.accepted[1].to, 'second@example.com', 'sent before the next campaign batch');
});

test('emergency stop holds everything without losing it', async () => {
  await queueOrderMail();
  await seedContacts(5);
  const id = await startedCampaign();
  await MailSettings.updateOne({ key: 'default' }, { emergencyStop: true });
  const blocked = await worker.runMailTick();
  assert.equal(blocked.blocked, 'emergency_stop');
  assert.equal(env.mock.requests.length, 0);
  await MailSettings.updateOne({ key: 'default' }, { emergencyStop: false });
  await worker.runMailTick();
  await driveCampaign();
  assert.equal(env.mock.acceptedFor('buyer@example.com').length, 1);
  assert.equal((await campaignState(id)).counters.sent, 5);
});

test('the worker loop survives the database failing mid-pass', async () => {
  await queueOrderMail();
  const original = MailMessage.findOneAndUpdate;
  MailMessage.findOneAndUpdate = () => { throw new Error('connection lost'); };
  try {
    await assert.rejects(() => worker.drainOrderMail(getSettingsSnapshot));
  } finally {
    MailMessage.findOneAndUpdate = original;
  }
  await worker.drainOrderMail(await getSettings());
  assert.equal(env.mock.accepted.length, 1);
});
const getSettingsSnapshot = { sendRate: 5000, batchSize: 25, automation: {} } as any;

test('a database failure mid-batch stops that batch and leaves nothing sending in the background', async () => {
  await seedContacts(30);
  const id = await startedCampaign();
  await worker.runCampaignStep(await getSettings());
  await worker.runCampaignStep(await getSettings());
  const campaign = await MailCampaign.findById(id).lean();
  const settings = await getSettings();
  const original = MailMessage.findOneAndUpdate;
  env.mock.latencyMs = 5;
  MailMessage.findOneAndUpdate = () => ({ select: () => ({ lean: () => Promise.reject(new Error('connection lost')) }) });
  try {
    await assert.rejects(() => worker.sendCampaignBatch(campaign, settings), /connection lost/);
  } finally {
    MailMessage.findOneAndUpdate = original;
  }
  const afterFailure = env.mock.requests.length;
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(env.mock.requests.length, afterFailure, 'nothing more goes out after the batch gave up');
  assert.ok(afterFailure <= 5, `stopped at the first failure, after ${afterFailure} requests`);

  // Whatever was in flight is recovered, and nobody gets a duplicate.
  await worker.recoverStaleClaims(new Date(Date.now() + 3 * 60_000));
  await MailMessage.updateMany({ campaignId: id, status: 'queued' }, { nextAttemptAt: new Date(0) });
  await driveCampaign();
  assert.equal(new Set(env.mock.accepted.map((email) => email.to)).size, 30);
  assert.deepEqual(env.mock.duplicates(), []);
});

test('customer addresses never reach the logs, even in failures', async () => {
  const lines: string[] = [];
  const originals = { info: console.info, warn: console.warn, error: console.error };
  for (const level of ['info', 'warn', 'error'] as const) console[level] = (...args: unknown[]) => { lines.push(args.join(' ')); };
  try {
    await seedContacts(25);
    const id = await startedCampaign();
    await queueOrderMail('order:log:receipt', 'secret-buyer@example.com');
    let count = 0;
    env.mock.setFault(() => {
      count += 1;
      if (count % 5 === 0) return { status: 500, name: 'application_error', message: 'boom' };
      if (count % 7 === 0) return { status: 422, name: 'invalid_parameter', message: 'Invalid `to` field: person@example.com' };
      return null;
    });
    await worker.drainOrderMail(await getSettings());
    await driveCampaign();
    env.mock.failAll({ status: 401, name: 'validation_error', message: 'API key is invalid' });
    await MailMessage.updateMany({ status: 'queued' }, { nextAttemptAt: new Date(0) });
    await driveCampaign();
    assert.ok(lines.length > 0, 'something was logged');
    assert.ok((await MailCampaign.findById(id).lean()).status);
  } finally {
    Object.assign(console, originals);
  }
  assert.deepEqual(lines.filter((line) => /[\w.+-]+@[\w-]+\.[\w.]+/.test(line)), []);
});

test('the pacer spaces sends out and recovers after a slowdown', async () => {
  const pacer = worker.createPacer(100);
  const started = Date.now();
  for (let index = 0; index < 11; index += 1) await pacer.take();
  assert.ok(Date.now() - started >= 90, 'about 10ms apart');
  pacer.penalize(0);
  assert.equal(pacer.currentRate(), 50);
  for (let index = 0; index < 60; index += 1) pacer.recordSuccess();
  assert.ok(pacer.currentRate() > 50);
});

// ---------- a database that refuses new collections ----------

// What an Atlas Free or Flex cluster at its limit of 500 collections does.
const refusal = new Error('cannot create a new collection -- already using 500 collections of 500');

test('settings fall back to the defaults, and say why, when the database refuses to create them', async (t) => {
  await MailSettings.deleteMany({});
  t.mock.method(MailSettings, 'findOneAndUpdate', () => ({ lean: async () => { throw refusal; } }));
  const settings = await getSettings();
  assert.equal(settings.storageError, refusal.message);
  assert.equal(settings.batchSize, 25);
  assert.equal(settings.emergencyStop, false);
  assert.equal(settings.automation.orderShipped, true);
});

test('reading saved settings writes nothing, so it works whatever the database will accept', async (t) => {
  await MailSettings.updateOne({ key: 'default' }, { $set: { batchSize: 40 } });
  const upsert = t.mock.method(MailSettings, 'findOneAndUpdate', () => ({ lean: async () => { throw refusal; } }));
  const settings = await getSettings();
  assert.equal(upsert.mock.callCount(), 0);
  assert.equal(settings.batchSize, 40);
  assert.equal(settings.storageError, undefined);
});

test('a database outage is not mistaken for missing settings', async (t) => {
  t.mock.method(MailSettings, 'findOne', () => ({ lean: async () => { throw new Error('connection lost'); } }));
  await assert.rejects(getSettings(), /connection lost/);
});

test('the worker waits while it cannot create its collections, then carries on without a restart', async (t) => {
  worker.resetMailWorkerState();
  const refused = t.mock.method(MailMessage, 'createCollection', async () => { throw refusal; });
  await assert.rejects(worker.ensureMailIndexes(), /500 collections/);
  refused.mock.restore();

  // Mongoose keeps a failed init() for the life of the process, so that must not be what decides this.
  const remembered = Promise.reject(refusal);
  remembered.catch(() => undefined);
  const original = MailMessage.$init;
  MailMessage.$init = remembered;
  t.after(() => { MailMessage.$init = original; });

  await worker.ensureMailIndexes();
  await queueOrderMail();
  await worker.runMailTick();
  assert.equal(env.mock.acceptedFor('buyer@example.com').length, 1);
});

test('production can never be pushed past the provider rate limit', () => {
  const base = process.env.RESEND_API_BASE;
  delete process.env.RESEND_API_BASE;
  try {
    assert.equal(settingsLib.effectiveSendRate({ sendRate: 1000 }), settingsLib.MAX_SEND_RATE);
  } finally {
    process.env.RESEND_API_BASE = base;
  }
  assert.equal(settingsLib.effectiveSendRate({ sendRate: 1000 }), 1000);
});
