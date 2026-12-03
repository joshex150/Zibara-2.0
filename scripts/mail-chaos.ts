/**
 * Runs the mail system the hard way: a real production build, a real worker and
 * a real database, with servers killed mid-send, two servers overlapping as in
 * a deploy, and the database dying and coming back. The mock provider's log is
 * the proof, because it records every email actually accepted.
 *
 * Needs `mongod` on the PATH and a build in .next-verify (npm run build:verify).
 * It runs on its own database and port, and never contacts Resend.
 *
 *   npm run test:mail-chaos            all scenarios
 *   npm run test:mail-chaos -- load    just one
 */
import { spawn, execSync, type ChildProcess } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import mongoose from 'mongoose';
import { MockResend } from '../tests/helpers/mockResend';

const MONGO_PORT = 27_219;
const MOCK_PORT = 27_220;
const WEBHOOK_SECRET = `whsec_${randomBytes(24).toString('base64')}`;
const CRON_SECRET = randomBytes(16).toString('hex');
const DATABASE = 'zibara_mail_chaos';
const MONGO_URI = `mongodb://127.0.0.1:${MONGO_PORT}/${DATABASE}`;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const results: Array<{ name: string; ok: boolean; detail: string }> = [];
const log = (message: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${message}`);

let mongoProcess: ChildProcess | null = null;
const dbPath = mkdtempSync(join(tmpdir(), 'mail-chaos-'));

function startMongo() {
  mongoProcess = spawn('mongod', ['--dbpath', dbPath, '--port', String(MONGO_PORT), '--bind_ip', '127.0.0.1', '--quiet', '--logpath', join(dbPath, 'mongod.log'), '--logappend'], { stdio: 'ignore' });
}

async function waitFor(check: () => Promise<boolean> | boolean, timeoutMs: number, label: string, intervalMs = 250) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (await check()) return;
    } catch {
      // Whatever it depends on may be down on purpose. Keep waiting.
    }
    await sleep(intervalMs);
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for: ${label}`);
}

function startServer(port: number, extraEnv: Record<string, string> = {}): ChildProcess {
  const server = spawn(process.execPath, [join(process.cwd(), 'node_modules/next/dist/bin/next'), 'start', '-p', String(port), '-H', '127.0.0.1'], {
    env: {
      ...process.env,
      NODE_ENV: 'production',
      NEXT_DIST_DIR: '.next-verify',
      MONGODB_URI: MONGO_URI,
      NEXTAUTH_SECRET: 'chaos-secret-chaos-secret-chaos-secret',
      // Production refuses plain http here. Nothing actually connects to them.
      NEXTAUTH_URL: 'https://chaos.zibara.test',
      NEXT_PUBLIC_SITE_URL: 'https://chaos.zibara.test',
      CLOUDINARY_NAME: 'chaos',
      CLOUDINARY_API_KEY: 'chaos',
      CLOUDINARY_API_SECRET: 'chaos',
      FLUTTERWAVE_SECRET_KEY: 'chaos',
      FLUTTERWAVE_SECRET_HASH: 'chaos',
      RESEND_API_KEY: 'chaos',
      RESEND_API_BASE: `http://127.0.0.1:${MOCK_PORT}`,
      RESEND_WEBHOOK_SECRET: WEBHOOK_SECRET,
      CRON_SECRET,
      EMAIL_FROM: 'ZIBARASTUDIO <orders@zibara.test>',
      OWNER_ALERT_EMAIL: 'owner@zibara.test',
      E2E_TEST_MODE: '0',
      NEXT_PUBLIC_E2E_TEST_MODE: '0',
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  const collect = (chunk: Buffer) => {
    output = (output + chunk.toString()).slice(-4000);
    (server as any).recentOutput = output;
  };
  server.stdout?.on('data', collect);
  server.stderr?.on('data', collect);
  return server;
}

async function waitForServer(port: number) {
  await waitFor(async () => (await fetch(`http://127.0.0.1:${port}/api/health`)).ok, 60_000, `server on ${port}`);
}

const stop = (server: ChildProcess | null, signal: NodeJS.Signals = 'SIGKILL') => {
  if (!server || server.exitCode !== null) return;
  try { server.kill(signal); } catch { /* already gone */ }
};
const exited = (server: ChildProcess) => new Promise<void>((resolve) => {
  if (server.exitCode !== null || server.signalCode !== null) resolve();
  else server.once('exit', () => resolve());
});

async function models() {
  return {
    MailContact: (await import('../models/MailContact')).default as any,
    MailMessage: (await import('../models/MailMessage')).default as any,
    MailCampaign: (await import('../models/MailCampaign')).default as any,
    MailSettings: (await import('../models/MailSettings')).default as any,
    Order: (await import('../models/Order')).default as any,
    campaigns: await import('../lib/mail/campaigns'),
  };
}

async function resetData(mock: MockResend, settings: Record<string, unknown>) {
  const { MailSettings } = await models();
  const collections = await mongoose.connection.db!.collections();
  await Promise.all(collections.map((collection) => collection.deleteMany({})));
  await MailSettings.create({ key: 'default', ...settings });
  mock.reset();
}

async function seedAudience(count: number) {
  const { MailContact } = await models();
  const { newUnsubscribeToken } = await import('../models/MailContact');
  const past = new Date(Date.now() - 60_000);
  for (let start = 0; start < count; start += 2000) {
    await MailContact.insertMany(Array.from({ length: Math.min(2000, count - start) }, (_, index) => ({
      email: `chaos${start + index}@example.com`,
      firstName: `First${start + index}`,
      status: 'subscribed',
      consent: 'opted_in',
      sources: ['newsletter'],
      unsubscribeToken: newUnsubscribeToken(),
      createdAt: past,
      updatedAt: past,
    })), { ordered: false });
  }
}

async function startCampaign(name: string) {
  const { campaigns } = await models();
  const campaign = await campaigns.createCampaign({
    name,
    subject: 'Hello {{firstName|there}}',
    blocks: [{ type: 'heading', text: 'Chaos' }, { type: 'text', text: 'Hi {{firstName|there}}' }],
    audience: { segments: ['newsletter'] },
  });
  await campaigns.startCampaign(String(campaign._id), {}, 'chaos');
  return String(campaign._id);
}

const campaignTo = (mock: MockResend) => mock.accepted.filter((email) => email.to.startsWith('chaos'));

async function verifyCampaign(mock: MockResend, id: string, total: number) {
  const { campaigns, MailCampaign } = await models();
  const counters = await campaigns.recountCampaign(id);
  const campaign = await MailCampaign.findById(id).lean();
  const accepted = campaignTo(mock);
  const unique = new Set(accepted.map((email) => email.to)).size;
  const problems: string[] = [];
  if (campaign.status !== 'completed') problems.push(`status is ${campaign.status}`);
  if (unique !== total) problems.push(`${unique} of ${total} recipients got it`);
  if (accepted.length !== unique) problems.push(`${accepted.length - unique} DUPLICATES`);
  if (counters.sent !== total) problems.push(`counter says ${counters.sent} sent`);
  if (counters.failed || counters.unknown || counters.queued || counters.sending) problems.push(`left over: ${JSON.stringify(counters)}`);
  return { problems, summary: `${unique}/${total} delivered, ${accepted.length - unique} duplicates, ${mock.requests.filter((request) => request.to.startsWith('chaos')).length} requests made` };
}

const record = (name: string, problems: string[], detail: string) => {
  results.push({ name, ok: problems.length === 0, detail: problems.length ? `${problems.join('; ')} (${detail})` : detail });
  log(`${problems.length ? 'FAIL' : 'PASS'}: ${name}: ${problems.join('; ') || detail}`);
};

// ---------- scenarios ----------

async function workerStarts(mock: MockResend) {
  await resetData(mock, { sendRate: 100 });
  const server = startServer(3102);
  try {
    await waitForServer(3102);
    const { MailSettings, MailContact } = await models();
    await waitFor(async () => Boolean((await MailSettings.findOne({ key: 'default' }).lean())?.workerHeartbeatAt), 45_000, 'a worker heartbeat');
    const problems: string[] = [];

    // A real one-click unsubscribe over HTTP, as a mail provider sends it.
    await seedAudience(1);
    const contact = await MailContact.findOne({ email: 'chaos0@example.com' }).lean();
    const unsubscribe = await fetch(`http://127.0.0.1:3102/api/newsletter/unsubscribe?token=${encodeURIComponent(contact.unsubscribeToken)}`, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click',
    });
    if (unsubscribe.status !== 200) problems.push(`one-click unsubscribe returned ${unsubscribe.status}`);
    if ((await MailContact.findOne({ email: 'chaos0@example.com' }).lean()).status !== 'unsubscribed') problems.push('one-click did not unsubscribe');

    // A signed webhook over HTTP, and one with a bad signature.
    const body = JSON.stringify({ type: 'email.complained', data: { email_id: 'x', to: ['chaos0@example.com'] } });
    const id = 'msg_chaos';
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac('sha256', Buffer.from(WEBHOOK_SECRET.replace('whsec_', ''), 'base64')).update(`${id}.${timestamp}.${body}`).digest('base64');
    const good = await fetch('http://127.0.0.1:3102/api/webhooks/resend', { method: 'POST', headers: { 'svix-id': id, 'svix-timestamp': timestamp, 'svix-signature': `v1,${signature}` }, body });
    if (good.status !== 200) problems.push(`signed webhook returned ${good.status}`);
    const bad = await fetch('http://127.0.0.1:3102/api/webhooks/resend', { method: 'POST', headers: { 'svix-id': id, 'svix-timestamp': timestamp, 'svix-signature': 'v1,AAAA' }, body });
    if (bad.status !== 401) problems.push(`bad webhook returned ${bad.status}`);
    if ((await MailContact.findOne({ email: 'chaos0@example.com' }).lean()).status !== 'complained') problems.push('webhook did not apply');

    // The backup trigger, right and wrong secret.
    const wrong = await fetch('http://127.0.0.1:3102/api/cron/mail', { headers: { authorization: 'Bearer wrong' } });
    if (wrong.status !== 404) problems.push(`wrong cron secret returned ${wrong.status}`);
    const right = await fetch('http://127.0.0.1:3102/api/cron/mail', { headers: { authorization: `Bearer ${CRON_SECRET}` } });
    if (right.status !== 200) problems.push(`cron returned ${right.status}`);

    // A mail page with no session must not reach data.
    const admin = await fetch('http://127.0.0.1:3102/api/admin/mail/overview');
    if (admin.status !== 401) problems.push(`admin API without a session returned ${admin.status}`);

    record('worker runs under next start, and public endpoints work in production', problems, 'heartbeat seen, unsubscribe, webhook, cron and auth all correct');
  } finally {
    stop(server);
    await exited(server);
  }
}

async function killMidSend(mock: MockResend) {
  const total = 800;
  await resetData(mock, { sendRate: 60, batchSize: 25 });
  await seedAudience(total);
  // Slow enough that several requests are always in flight. The mock finishes
  // them after the server dies, so each kill leaves emails accepted with the
  // answer lost, which is exactly the case that must not become a duplicate.
  mock.latencyMs = 150;
  const id = await startCampaign('kill -9 three times');
  let server = startServer(3102);
  await waitForServer(3102);
  for (const stopAt of [150, 350, 550]) {
    await waitFor(() => campaignTo(mock).length >= stopAt, 180_000, `${stopAt} sends`, 25);
    // Sends finish in rounds, and that check fires right after one. Waiting half
    // a round puts the kill while the next round is still with the provider.
    await sleep(75);
    const { MailMessage } = await models();
    const inFlight = await MailMessage.countDocuments({ campaignId: id, status: 'sending' });
    log(`kill -9 at ${campaignTo(mock).length} accepted, ${inFlight} claimed`);
    stop(server, 'SIGKILL');
    await exited(server);
    await sleep(500);
    log(`after the kill, ${campaignTo(mock).length} accepted`);
    server = startServer(3102);
    await waitForServer(3102);
  }
  const { MailCampaign } = await models();
  // Recovery of stuck records takes up to 2 minutes, by design.
  await waitFor(async () => (await MailCampaign.findById(id).lean()).status === 'completed', 400_000, 'the campaign to complete', 500);
  const { problems, summary } = await verifyCampaign(mock, id, total);
  record('server killed with kill -9 three times mid-send', problems, summary);
  stop(server);
  await exited(server);
}

async function lostAnswers(mock: MockResend) {
  const total = 300;
  await resetData(mock, { sendRate: 200, batchSize: 25 });
  await seedAudience(total);
  // Every 7th email: accepted by the provider, but the answer never arrives.
  let count = 0;
  mock.setFault(() => {
    count += 1;
    return count % 7 === 0 ? { acceptThenReset: true } : null;
  });
  const id = await startCampaign('answers lost');
  const server = startServer(3102);
  try {
    await waitForServer(3102);
    await waitFor(() => new Set(campaignTo(mock).map((email) => email.to)).size === total, 120_000, 'all accepted');
    mock.setFault(null);
    // Those retries wait out a real backoff, so bring them forward.
    const { MailMessage, MailCampaign } = await models();
    await waitFor(async () => {
      await MailMessage.updateMany({ campaignId: id, status: 'queued' }, { nextAttemptAt: new Date(0) });
      return (await MailCampaign.findById(id).lean()).status === 'completed';
    }, 120_000, 'the campaign to complete', 500);
    const { problems, summary } = await verifyCampaign(mock, id, total);
    record('provider accepts but the answer is lost, for 1 in 7 emails', problems, summary);
  } finally {
    stop(server);
    await exited(server);
  }
}

async function deployOverlap(mock: MockResend) {
  const total = 800;
  await resetData(mock, { sendRate: 100, batchSize: 25 });
  await seedAudience(total);
  mock.latencyMs = 3;
  const id = await startCampaign('two servers');
  const first = startServer(3102);
  await waitForServer(3102);
  await waitFor(() => campaignTo(mock).length >= 150, 120_000, 'the first server sending', 25);
  // A new deploy comes up while the old one is still running.
  const second = startServer(3103);
  await waitForServer(3103);
  log(`second server up at ${campaignTo(mock).length} accepted`);
  await sleep(3000);
  // Railway then asks the old one to stop.
  const startedStopping = Date.now();
  stop(first, 'SIGTERM');
  await exited(first);
  log(`old server exited ${Date.now() - startedStopping}ms after SIGTERM, ${campaignTo(mock).length} accepted`);
  const { MailCampaign } = await models();
  await waitFor(async () => (await MailCampaign.findById(id).lean()).status === 'completed', 300_000, 'the campaign to complete', 500);
  const { problems, summary } = await verifyCampaign(mock, id, total);
  record('two servers overlapping during a deploy, then SIGTERM', problems, summary);
  stop(second);
  await exited(second);
}

async function databaseOutage(mock: MockResend) {
  const total = 600;
  await resetData(mock, { sendRate: 60, batchSize: 25 });
  await seedAudience(total);
  mock.latencyMs = 5;
  const id = await startCampaign('database outage');
  const server = startServer(3102);
  await waitForServer(3102);
  await waitFor(() => campaignTo(mock).length >= 200, 120_000, 'sends to begin', 25);

  log(`killing the database at ${campaignTo(mock).length} accepted`);
  mongoProcess?.kill('SIGKILL');
  await new Promise<void>((resolve) => mongoProcess?.once('exit', () => resolve()));
  await sleep(15_000);
  const problems: string[] = [];
  if (server.exitCode !== null || server.signalCode !== null) problems.push('the server crashed when the database went away');

  startMongo();
  log('database back');
  await waitFor(async () => {
    const ping = await mongoose.connection.db?.admin().ping();
    return Boolean(ping?.ok);
  }, 60_000, 'the database');
  const { MailCampaign } = await models();
  // Nobody restarts the server. It has to come back by itself.
  await waitFor(async () => (await MailCampaign.findById(id).lean()).status === 'completed', 400_000, 'the campaign to complete without a server restart', 500);
  if (server.exitCode !== null || server.signalCode !== null) problems.push('the server exited during the outage');
  const verified = await verifyCampaign(mock, id, total);
  record('database killed mid-send for 15 seconds, no server restart', [...problems, ...verified.problems], verified.summary);
  stop(server);
  await exited(server);
}

function memoryMb(pid: number) {
  try {
    return Math.round(Number(execSync(`ps -o rss= -p ${pid}`).toString().trim()) / 1024);
  } catch {
    return 0;
  }
}

async function load(mock: MockResend) {
  const total = 10_000;
  await resetData(mock, { sendRate: 1000, batchSize: 100 });
  log(`seeding ${total} contacts`);
  await seedAudience(total);
  const id = await startCampaign('ten thousand');
  const server = startServer(3102);
  await waitForServer(3102);
  const started = Date.now();
  const memory: number[] = [];
  const delays: number[] = [];
  const { enqueueMail } = await import('../lib/mail/queue');
  let probe = 0;

  await waitFor(() => campaignTo(mock).length > 100, 120_000, 'sending to begin', 25);
  const { MailCampaign } = await models();
  while ((await MailCampaign.findById(id).select('status').lean()).status !== 'completed') {
    if (Date.now() - started > 600_000) throw new Error('Load run timed out.');
    memory.push(memoryMb(server.pid!));
    // An order email placed mid-send. How long until the provider has it?
    const to = `order-probe-${probe += 1}@example.com`;
    const queuedAt = Date.now();
    await enqueueMail({ templateKey: 'order-shipped', to, from: 'orders@zibara.test', subject: 'Probe', html: '<p>x</p>', text: 'x', dedupeKey: `probe:${to}` });
    const before = campaignTo(mock).length;
    if (before < total) {
      await waitFor(() => mock.acceptedFor(to).length === 1, 60_000, 'a probe order email', 20);
      delays.push(Date.now() - queuedAt);
    }
    await sleep(1000);
  }
  const elapsed = (Date.now() - started) / 1000;
  const { problems, summary } = await verifyCampaign(mock, id, total);
  const sortedDelays = [...delays].sort((a, b) => a - b);
  const maxDelay = sortedDelays.at(-1) ?? 0;
  const median = sortedDelays[Math.floor(sortedDelays.length / 2)] ?? 0;
  const peak = Math.max(...memory);
  const detail = `${summary}; ${Math.round(total / elapsed)}/s for ${Math.round(elapsed)}s; order email delay median ${median}ms, worst ${maxDelay}ms over ${delays.length} probes; server memory ${memory[0]}MB to peak ${peak}MB`;
  if (!delays.length) problems.push('no order email probes completed mid-send');
  if (maxDelay > 15_000) problems.push(`an order email waited ${maxDelay}ms during the campaign`);
  record('10,000 recipients with order emails arriving mid-send', problems, detail);
  stop(server);
  await exited(server);
}

// ---------- runner ----------

const SCENARIOS: Record<string, (mock: MockResend) => Promise<void>> = { workerStarts, lostAnswers, killMidSend, deployOverlap, databaseOutage, load };

async function main() {
  const only = process.argv.slice(2).filter(Boolean);
  startMongo();
  process.env.MONGODB_URI = MONGO_URI;
  process.env.NEXT_PUBLIC_SITE_URL = 'https://chaos.zibara.test';
  process.env.EMAIL_FROM = 'ZIBARASTUDIO <orders@zibara.test>';
  process.env.RESEND_API_KEY = 'chaos';
  await waitFor(async () => {
    await mongoose.connect(MONGO_URI, { bufferCommands: false, serverSelectionTimeoutMS: 2000 });
    return true;
  }, 30_000, 'the database to start');
  const { default: MailMessage } = await import('../models/MailMessage');
  await MailMessage.init();
  const mock = new MockResend();
  await mock.start(MOCK_PORT);

  try {
    for (const [name, run] of Object.entries(SCENARIOS)) {
      if (only.length && !only.includes(name)) continue;
      log(`--- ${name}`);
      try {
        await run(mock);
      } catch (error) {
        record(name, [error instanceof Error ? error.message : String(error)], 'did not finish');
      }
    }
  } finally {
    await mock.stop();
    await mongoose.disconnect().catch(() => undefined);
    mongoProcess?.kill('SIGKILL');
    await sleep(500);
    rmSync(dbPath, { recursive: true, force: true });
  }

  console.log('\nResults');
  for (const result of results) console.log(`${result.ok ? 'PASS' : 'FAIL'}  ${result.name}\n      ${result.detail}`);
  process.exit(results.every((result) => result.ok) ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  mongoProcess?.kill('SIGKILL');
  process.exit(1);
});
