import { randomUUID } from 'node:crypto';
import { logger } from '@/lib/logger';
import connectDB from '@/lib/mongodb';
import MailCampaign from '@/models/MailCampaign';
import MailContact from '@/models/MailContact';
import MailMessage from '@/models/MailMessage';
import MailSettings from '@/models/MailSettings';
import MailTemplate from '@/models/MailTemplate';
import { isEligibleAtSend } from '@/lib/mail/audience';
import {
  autoPauseCampaign,
  autoResumeDueCampaigns,
  cancelQueuedRows,
  completeCampaignIfDone,
  prepareCampaignChunk,
  recountCampaign,
  startDueScheduledCampaigns,
} from '@/lib/mail/campaigns';
import { markContactInvalid, syncContactsFromOrders } from '@/lib/mail/contacts';
import { sweepOrderMail } from '@/lib/mail/orderMail';
import { IDEMPOTENCY_WINDOW_MS, STALE_CLAIM_MS, idempotencyKey, markMessageSent, maxAttempts, messageTags, retryDelayMs } from '@/lib/mail/queue';
import { interpolateHtml, interpolateText, sanitizeHeaderValue } from '@/lib/mail/render/interpolate';
import { effectiveSendRate, getMailSettings, transactionalSender, type MailSettingsRecord } from '@/lib/mail/settings';
import { unsubscribeHeaders } from '@/lib/mail/templates';
import { isTransportConfigured, sendMail, type MailPayload, type QuotaUsage, type SendResult } from '@/lib/mail/transport';
import { registerMailWorkerHandle } from '@/lib/mail/wake';

const IDLE_MS = 15_000;
const HOUSEKEEPING_MS = 30_000;
const SYNC_INTERVAL_MS = 10 * 60_000;
const LOCK_TTL_MS = 90_000;
const FAILURE_BREAKER = 10;
const OUTAGE_RETRY_MS = 15 * 60_000;
const CONFIG_RETRY_MS = 5 * 60_000;
const MONTHLY_QUOTA_RETRY_MS = 60 * 60_000;
const IN_PROGRESS_RETRY_MS = 30_000;
const ORDER_MAIL_PER_TICK = 200;
const MAX_CONCURRENT_SENDS = 5;
// The only plan Resend reports a daily count for is the free one.
const FREE_PLAN_DAILY_QUOTA = 100;

type MailRow = any;

export function nextUtcMidnight(from = new Date()): Date {
  return new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate() + 1));
}

const utcDayStart = (from = new Date()) => new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));

/** Spaces sends out evenly, and backs off together when the provider says so. */
export function createPacer(initialRate: number) {
  let configured = Math.max(1, initialRate);
  let rate = configured;
  let nextAt = 0;
  let successes = 0;
  return {
    setRate(value: number) {
      configured = Math.max(1, value);
      rate = Math.min(rate, configured);
      if (successes === 0) rate = configured;
    },
    async take() {
      const now = Date.now();
      const at = Math.max(now, nextAt);
      nextAt = at + 1000 / rate;
      if (at > now) await new Promise((resolve) => setTimeout(resolve, at - now));
    },
    /** Slows everything down after a rate limit, and holds until retry-after. */
    penalize(waitMs: number) {
      nextAt = Math.max(nextAt, Date.now() + waitMs);
      rate = Math.max(1, rate / 2);
      successes = 1;
    },
    /** Gradually returns to full speed after a slowdown. */
    recordSuccess() {
      if (rate >= configured) {
        successes = 0;
        return;
      }
      successes += 1;
      if (successes >= 20) {
        rate = Math.min(configured, rate * 1.25);
        successes = 1;
      }
    },
    currentRate: () => rate,
  };
}

type WorkerState = {
  started: boolean;
  stopping: boolean;
  owner: string;
  pacer: ReturnType<typeof createPacer>;
  tick: Promise<TickResult> | null;
  lastHousekeepingAt: number;
  wake: (() => void) | null;
  quota: QuotaUsage;
  quotaDirty: boolean;
  indexesReady: boolean;
};

const globalState = globalThis as typeof globalThis & { __zibaraMailWorker?: WorkerState };

// Held on globalThis because instrumentation and route handlers don't share
// module state, and the cron route must not run a second tick alongside this.
const state: WorkerState = globalState.__zibaraMailWorker ??= {
  started: false,
  stopping: false,
  owner: `${process.env.RAILWAY_REPLICA_ID || process.pid}-${randomUUID().slice(0, 8)}`,
  pacer: createPacer(5),
  tick: null,
  lastHousekeepingAt: 0,
  wake: null,
  quota: {},
  quotaDirty: false,
  indexesReady: false,
};

export async function ensureMailIndexes() {
  if (state.indexesReady) return;
  await connectDB();
  // Not Model.init(), which remembers a failure for as long as the process lives.
  // The worker has to come back on its own once a database problem is fixed.
  await Promise.all([MailMessage, MailContact, MailCampaign, MailTemplate, MailSettings].map(async (model) => {
    await model.createCollection();
    await model.ensureIndexes();
  }));
  state.indexesReady = true;
}

function noteQuota(quota: QuotaUsage) {
  if (quota.dailyUsed !== undefined) state.quota.dailyUsed = quota.dailyUsed;
  if (quota.monthlyUsed !== undefined) state.quota.monthlyUsed = quota.monthlyUsed;
  if (quota.dailyUsed !== undefined || quota.monthlyUsed !== undefined) state.quotaDirty = true;
}

async function flushQuota() {
  if (!state.quotaDirty) return;
  state.quotaDirty = false;
  const now = new Date();
  await MailSettings.updateOne({ key: 'default' }, {
    $set: {
      ...(state.quota.dailyUsed !== undefined ? { 'quota.dailyUsed': state.quota.dailyUsed, 'quota.dailyAt': now } : {}),
      ...(state.quota.monthlyUsed !== undefined ? { 'quota.monthlyUsed': state.quota.monthlyUsed, 'quota.monthlyAt': now } : {}),
    },
  });
}

function requeueFields(at: Date, lastError: string, kind: string) {
  return {
    $set: { status: 'queued', nextAttemptAt: at, lastError, lastErrorKind: kind, updatedAt: new Date() },
    $unset: { claimToken: 1, claimedAt: 1 },
  };
}

/**
 * Records what a failed send means for that one email. How long it waits
 * depends on whose problem it was. Only a failure that could be the email's own
 * fault uses up one of its attempts.
 */
async function settleFailure(row: MailRow, result: Extract<SendResult, { ok: false }>, claimToken: string) {
  const now = new Date();
  const later = (ms: number) => new Date(now.getTime() + ms);
  const filter = { _id: row._id, claimToken };
  const isCampaign = row.kind === 'campaign';
  // A paused campaign's rows just wait for it to resume. An order email has no
  // campaign to resume it, so it needs a time of its own to try again.
  switch (result.kind) {
    case 'rate_limited':
      return MailMessage.updateOne(filter, requeueFields(later(result.retryAfterMs ?? 1000), result.message, result.kind));
    case 'idempotency_in_progress':
      return MailMessage.updateOne(filter, requeueFields(later(IN_PROGRESS_RETRY_MS), result.message, result.kind));
    case 'config':
      return MailMessage.updateOne(filter, requeueFields(isCampaign ? now : later(CONFIG_RETRY_MS), result.message, result.kind));
    case 'daily_quota':
      return MailMessage.updateOne(filter, requeueFields(isCampaign ? now : nextUtcMidnight(now), result.message, result.kind));
    case 'monthly_quota':
      return MailMessage.updateOne(filter, requeueFields(isCampaign ? now : later(MONTHLY_QUOTA_RETRY_MS), result.message, result.kind));
    case 'idempotency_conflict':
      return MailMessage.updateOne(filter, {
        $set: { status: 'unknown', lastError: result.message, lastErrorKind: result.kind, updatedAt: now },
        $unset: { claimToken: 1, claimedAt: 1 },
      });
    case 'rejected':
      return MailMessage.updateOne(filter, {
        $set: { status: 'failed', lastError: result.message, lastErrorKind: result.kind, updatedAt: now },
        $inc: { attempts: 1 },
        $unset: { claimToken: 1, claimedAt: 1, ambiguousSince: 1 },
      });
    case 'transient':
    default: {
      const attempts = Number(row.attempts || 0) + 1;
      const ambiguousSince = row.ambiguousSince || (result.ambiguous ? now : undefined);
      if (attempts >= maxAttempts(row.kind)) {
        // Out of attempts. If an attempt may have reached the provider, resending
        // could duplicate it, so that one is left for admin to decide.
        return MailMessage.updateOne(filter, {
          $set: {
            status: ambiguousSince ? 'unknown' : 'failed', attempts, lastError: result.message, lastErrorKind: result.kind, updatedAt: now,
            ...(ambiguousSince ? { ambiguousSince } : {}),
          },
          $unset: { claimToken: 1, claimedAt: 1 },
        });
      }
      return MailMessage.updateOne(filter, {
        $set: {
          status: 'queued', attempts, nextAttemptAt: later(retryDelayMs(isCampaign ? 'campaign' : 'transactional', attempts)),
          lastError: result.message, lastErrorKind: result.kind, updatedAt: now,
          ...(ambiguousSince ? { ambiguousSince } : {}),
        },
        $unset: { claimToken: 1, claimedAt: 1 },
      });
    }
  }
}

// Past the idempotency window a retry could go out as a second email, so these
// wait for an explicit decision instead.
async function parkIfPastWindow(row: MailRow, claimToken: string, now = new Date()): Promise<boolean> {
  if (!row.ambiguousSince || now.getTime() - new Date(row.ambiguousSince).getTime() <= IDEMPOTENCY_WINDOW_MS) return false;
  await MailMessage.updateOne({ _id: row._id, claimToken }, {
    $set: { status: 'unknown', lastError: 'Could not confirm whether this was delivered within 24 hours.', lastErrorKind: 'unconfirmed', updatedAt: now },
    $unset: { claimToken: 1, claimedAt: 1 },
  });
  return true;
}

/**
 * Sends the order emails that are due. Runs first on every pass, and doesn't
 * need the campaign lock, so a stuck or paused campaign can't hold them up.
 */
export async function drainOrderMail(settings: MailSettingsRecord): Promise<number> {
  let sent = 0;
  state.pacer.setRate(effectiveSendRate(settings));
  for (let processed = 0; processed < ORDER_MAIL_PER_TICK && !state.stopping; processed += 1) {
    const claimToken = randomUUID();
    const now = new Date();
    const row = await MailMessage.findOneAndUpdate(
      { kind: 'transactional', status: 'queued', nextAttemptAt: { $lte: now } },
      { $set: { status: 'sending', claimToken, claimedAt: now, updatedAt: now } },
      { sort: { nextAttemptAt: 1 }, returnDocument: 'after' },
    ).lean() as MailRow;
    if (!row) break;
    if (await parkIfPastWindow(row, claimToken, now)) continue;

    await state.pacer.take();
    const payload: MailPayload = {
      from: row.from || transactionalSender(settings),
      to: row.to,
      subject: row.subject,
      html: row.html,
      text: row.text,
      replyTo: row.replyTo || undefined,
      headers: row.headers || undefined,
      tags: messageTags(row),
    };
    const result = await sendMail(payload, idempotencyKey(row));
    noteQuota(result.quota);
    if (result.ok) {
      state.pacer.recordSuccess();
      if (await markMessageSent(row._id, claimToken, result.providerId)) sent += 1;
    } else {
      if (result.kind === 'rate_limited') state.pacer.penalize(result.retryAfterMs ?? 1000);
      logger.warn('mail.order_send_failed', { messageId: String(row._id), templateKey: row.templateKey, kind: result.kind, attempts: row.attempts });
      await settleFailure(row, result, claimToken);
    }
  }
  await flushQuota();
  return sent;
}

// What today's cap and the free plan's allowance still permit. Whatever is left
// on the free plan's reserve stays available for order emails.
async function campaignAllowance(settings: MailSettingsRecord, now = new Date()): Promise<{ allowance: number; reason?: string }> {
  const today = utcDayStart(now);
  let allowance = Number.POSITIVE_INFINITY;
  let reason: string | undefined;
  if (settings.dailyCampaignCap > 0) {
    const sentToday = await MailMessage.countDocuments({ kind: 'campaign', status: 'sent', sentAt: { $gte: today } });
    allowance = Math.max(0, settings.dailyCampaignCap - sentToday);
    reason = `Today's campaign limit of ${settings.dailyCampaignCap} has been reached.`;
  }
  const { quota } = settings;
  if (quota?.dailyUsed !== undefined && quota.dailyAt && new Date(quota.dailyAt) >= today) {
    const remaining = Math.max(0, FREE_PLAN_DAILY_QUOTA - Number(settings.quotaReserve || 0) - quota.dailyUsed);
    if (remaining < allowance) {
      allowance = remaining;
      reason = `Resend's daily allowance is nearly used up (${quota.dailyUsed} of ${FREE_PLAN_DAILY_QUOTA}). The rest is kept for order emails.`;
    }
  }
  return { allowance, reason };
}

function campaignPayload(campaign: any, row: MailRow): MailPayload {
  const vars = row.vars || {};
  const snapshot = campaign.snapshot;
  return {
    from: snapshot.from,
    to: row.to,
    subject: sanitizeHeaderValue(interpolateText(snapshot.subject, vars)),
    html: interpolateHtml(snapshot.html, vars),
    text: interpolateText(snapshot.text, vars),
    replyTo: snapshot.replyTo || undefined,
    headers: unsubscribeHeaders(String(vars.oneClickUrl)),
    tags: messageTags(row),
  };
}

export type BatchResult = { claimed: number; sent: number; halted: boolean };

/**
 * Sends one batch of a campaign. Each record is claimed atomically, so running
 * this twice at once can't send anything twice. Every outcome is saved as it
 * happens, so a crash loses track of at most the few sends in flight, and those
 * are retried under the same idempotency key.
 */
export async function sendCampaignBatch(campaign: any, settings: MailSettingsRecord): Promise<BatchResult> {
  const campaignId = campaign._id;
  const { allowance, reason } = await campaignAllowance(settings);
  if (allowance <= 0) {
    await autoPauseCampaign(campaignId, 'daily_cap', reason || 'The daily limit has been reached.', nextUtcMidnight());
    return { claimed: 0, sent: 0, halted: true };
  }
  const batchSize = Math.min(Math.max(1, Number(settings.batchSize) || 25), allowance);
  const now = new Date();
  const due = await MailMessage.find({ campaignId, status: 'queued', nextAttemptAt: { $lte: now } })
    .sort({ _id: 1 })
    .limit(batchSize)
    .select('_id')
    .lean() as Array<{ _id: unknown }>;
  if (!due.length) return { claimed: 0, sent: 0, halted: false };

  const claimToken = randomUUID();
  await MailMessage.updateMany(
    { _id: { $in: due.map((row) => row._id) }, status: 'queued' },
    { $set: { status: 'sending', claimToken, claimedAt: now, updatedAt: now } },
  );
  const rows = await MailMessage.find({ claimToken }).lean() as MailRow[];
  if (!rows.length) return { claimed: 0, sent: 0, halted: false };

  const contacts = await MailContact.find({ _id: { $in: rows.map((row) => row.contactId).filter(Boolean) } }).select('status consent').lean() as any[];
  const contactById = new Map(contacts.map((contact) => [String(contact._id), contact]));

  const toSend: MailRow[] = [];
  for (const row of rows) {
    if (await parkIfPastWindow(row, claimToken, now)) continue;
    const contact = contactById.get(String(row.contactId));
    if (isEligibleAtSend(contact, campaign.audience, settings, Boolean((row as { typedIn?: boolean }).typedIn))) {
      toSend.push(row);
    } else {
      await MailMessage.updateOne({ _id: row._id, claimToken }, {
        $set: { status: 'skipped', skipReason: contact ? `Contact is ${contact.status}.` : 'Contact no longer exists.', updatedAt: now },
        $unset: { claimToken: 1, claimedAt: 1 },
      });
    }
  }

  state.pacer.setRate(effectiveSendRate(settings));
  let sent = 0;
  let halted = false;
  let consecutiveFailures = Number(campaign.consecutiveFailures || 0);
  let consecutiveRejections = 0;

  // Checked about once a second, so a pause takes effect within a second or so.
  let activeCheckedAt = 0;
  let active = true;
  const stillActive = async () => {
    if (Date.now() - activeCheckedAt < 1000) return active;
    activeCheckedAt = Date.now();
    active = Boolean(await MailCampaign.exists({ _id: campaignId, status: 'sending' }));
    return active;
  };

  const halt = async (pauseReason: Parameters<typeof autoPauseCampaign>[1], message: string, resumeAt?: Date) => {
    halted = true;
    await autoPauseCampaign(campaignId, pauseReason, message, resumeAt);
  };

  const sendOne = async (row: MailRow) => {
    await state.pacer.take();
    if (halted || state.stopping) return;
    const result = await sendMail(campaignPayload(campaign, row), idempotencyKey(row));
    noteQuota(result.quota);
    if (result.ok) {
      state.pacer.recordSuccess();
      consecutiveFailures = 0;
      consecutiveRejections = 0;
      if (await markMessageSent(row._id, claimToken, result.providerId)) sent += 1;
      return;
    }
    await settleFailure(row, result, claimToken);
    switch (result.kind) {
      case 'rate_limited':
        state.pacer.penalize(result.retryAfterMs ?? 1000);
        break;
      case 'config':
        await halt('provider_config', result.message);
        break;
      case 'daily_quota':
        await halt('daily_quota', 'Resend\'s daily sending limit has been reached.', nextUtcMidnight());
        break;
      case 'monthly_quota':
        await halt('monthly_quota', 'Resend\'s monthly sending limit has been reached. Resume once your plan allows more.');
        break;
      case 'transient':
        consecutiveFailures += 1;
        if (consecutiveFailures >= FAILURE_BREAKER) {
          await halt('provider_outage', `Resend failed ${FAILURE_BREAKER} times in a row (${result.message}). Trying again in 15 minutes.`, new Date(Date.now() + OUTAGE_RETRY_MS));
        }
        break;
      case 'rejected':
        if (result.badAddress) await markContactInvalid(row.contactId, result.message);
        consecutiveRejections += 1;
        // A whole run of refusals points at the email or settings, not at the
        // recipients. Stopping here protects the rest of the list.
        if (consecutiveRejections >= FAILURE_BREAKER) {
          await halt('too_many_rejections', `Resend refused ${FAILURE_BREAKER} emails in a row. Last reason: ${result.message}`);
        }
        break;
      default:
        break;
    }
  };

  const queue = [...toSend];
  let failure: unknown;
  const workers = Array.from({ length: Math.min(MAX_CONCURRENT_SENDS, Math.ceil(state.pacer.currentRate())) }, async () => {
    try {
      while (queue.length && !halted && !state.stopping) {
        if (!(await stillActive())) return;
        const row = queue.shift();
        if (row) await sendOne(row);
      }
    } catch (error) {
      // The database went away, most likely. Stop the whole batch, so nothing
      // keeps sending in the background once this pass has given up.
      failure ??= error;
      halted = true;
    }
  });
  await Promise.all(workers);
  if (failure) throw failure;

  // Anything claimed but not attempted, because of a pause or a shutdown, goes
  // straight back in line. It was never sent, so it isn't marked ambiguous.
  await MailMessage.updateMany(
    { claimToken, status: 'sending' },
    { $set: { status: 'queued', nextAttemptAt: new Date(), updatedAt: new Date() }, $unset: { claimToken: 1, claimedAt: 1 } },
  );
  await MailCampaign.updateOne({ _id: campaignId }, { $set: { consecutiveFailures } });
  await flushQuota();
  await recountCampaign(campaignId);
  return { claimed: rows.length, sent, halted };
}

export async function acquireCampaignLock(owner = state.owner): Promise<boolean> {
  const now = new Date();
  const result = await MailSettings.updateOne(
    {
      key: 'default',
      $or: [{ lockUntil: { $exists: false } }, { lockUntil: null }, { lockUntil: { $lt: now } }, { lockOwner: owner }],
    },
    { $set: { lockOwner: owner, lockUntil: new Date(now.getTime() + LOCK_TTL_MS) } },
  );
  return result.matchedCount > 0;
}

export async function releaseCampaignLock(owner = state.owner): Promise<void> {
  await MailSettings.updateOne({ key: 'default', lockOwner: owner }, { $unset: { lockOwner: 1, lockUntil: 1 } });
}

export async function runCampaignStep(settings: MailSettingsRecord, owner = state.owner): Promise<{ worked: boolean; sent: number }> {
  if (!(await acquireCampaignLock(owner))) return { worked: false, sent: 0 };
  const campaigns = await MailCampaign.find({ status: { $in: ['preparing', 'sending'] } }).sort({ startedAt: 1 }).limit(5).lean() as any[];
  for (const campaign of campaigns) {
    if (campaign.status === 'preparing') {
      await prepareCampaignChunk(campaign, settings);
      return { worked: true, sent: 0 };
    }
    const batch = await sendCampaignBatch(campaign, settings);
    if (batch.claimed > 0 || batch.halted) {
      await completeCampaignIfDone(campaign._id);
      return { worked: true, sent: batch.sent };
    }
    if (await completeCampaignIfDone(campaign._id)) return { worked: true, sent: 0 };
    // Everything left is waiting for a retry time, so the next campaign can go.
  }
  await releaseCampaignLock(owner);
  return { worked: false, sent: 0 };
}

/**
 * Returns records left in "sending" by a process that died. Their outcome is
 * unknown, so they're marked ambiguous and retried under the same key, and the
 * provider replays the earlier result if it did accept them.
 */
export async function recoverStaleClaims(now = new Date()): Promise<number> {
  const stale = await MailMessage.find({ status: 'sending', kind: { $ne: 'test' }, claimedAt: { $lt: new Date(now.getTime() - STALE_CLAIM_MS) } })
    .limit(500)
    .select('kind attempts claimToken claimedAt ambiguousSince campaignId')
    .lean() as MailRow[];
  const campaigns = new Set<string>();
  for (const row of stale) {
    const ambiguousSince = row.ambiguousSince || row.claimedAt;
    const attempts = Number(row.attempts || 0) + 1;
    const giveUp = attempts >= maxAttempts(row.kind) || now.getTime() - new Date(ambiguousSince).getTime() > IDEMPOTENCY_WINDOW_MS;
    await MailMessage.updateOne(
      { _id: row._id, status: 'sending', claimToken: row.claimToken },
      {
        $set: giveUp
          ? { status: 'unknown', attempts, ambiguousSince, lastError: 'The server stopped while sending, and delivery could not be confirmed.', lastErrorKind: 'unconfirmed', updatedAt: now }
          : { status: 'queued', attempts, ambiguousSince, nextAttemptAt: now, lastError: 'Retried after the server stopped while sending.', lastErrorKind: 'recovered', updatedAt: now },
        $unset: { claimToken: 1, claimedAt: 1 },
      },
    );
    if (row.campaignId) campaigns.add(String(row.campaignId));
  }
  // A campaign cancelled while this was stuck shouldn't send it now.
  for (const id of campaigns) {
    const campaign = await MailCampaign.findById(id).select('status').lean() as { status?: string } | null;
    if (campaign?.status === 'cancelled') await cancelQueuedRows(id);
    else await recountCampaign(id);
  }
  return stale.length;
}

async function safely(event: string, step: () => Promise<unknown>) {
  try {
    await step();
  } catch (error) {
    logger.error(event, { error: error instanceof Error ? error.message : String(error) });
  }
}

/** The slower background jobs. Each one is isolated so one failing can't stop the rest. */
export async function runHousekeeping(now = new Date()): Promise<void> {
  await connectDB();
  await safely('mail.heartbeat_failed', () => MailSettings.updateOne({ key: 'default' }, { $set: { workerHeartbeatAt: now } }, { upsert: true }));
  const settings = await getMailSettings();
  await safely('mail.recover_failed', () => recoverStaleClaims(now));
  await safely('mail.order_sweep_failed', () => sweepOrderMail(now));
  if (!settings.emergencyStop) {
    await safely('mail.scheduled_start_failed', () => startDueScheduledCampaigns(now));
    await safely('mail.auto_resume_failed', () => autoResumeDueCampaigns(now));
  }
  // Late delivery events keep arriving for a while after a campaign finishes.
  await safely('mail.recount_failed', async () => {
    const recent = await MailCampaign.find({ status: 'completed', completedAt: { $gte: new Date(now.getTime() - 7 * 24 * 60 * 60_000) } }).limit(5).select('_id').lean() as Array<{ _id: unknown }>;
    await Promise.all(recent.map((campaign) => recountCampaign(campaign._id)));
  });
  if (!settings.lastSyncAt || now.getTime() - new Date(settings.lastSyncAt).getTime() >= SYNC_INTERVAL_MS) {
    await safely('mail.contact_sync_failed', () => syncContactsFromOrders());
  }
}

export type TickResult = { orderSent: number; campaignSent: number; worked: boolean; blocked?: 'emergency_stop' | 'not_configured' };

async function runTick(): Promise<TickResult> {
  await ensureMailIndexes();
  if (Date.now() - state.lastHousekeepingAt >= HOUSEKEEPING_MS) {
    state.lastHousekeepingAt = Date.now();
    await runHousekeeping();
  }
  const settings = await getMailSettings();
  if (settings.emergencyStop) return { orderSent: 0, campaignSent: 0, worked: false, blocked: 'emergency_stop' };
  // Nothing is lost: every email stays queued until the key and sender are set.
  if (!isTransportConfigured() || !transactionalSender(settings)) return { orderSent: 0, campaignSent: 0, worked: false, blocked: 'not_configured' };

  const orderSent = await drainOrderMail(settings);
  if (state.stopping) return { orderSent, campaignSent: 0, worked: orderSent > 0 };
  const campaign = await runCampaignStep(settings);
  return { orderSent, campaignSent: campaign.sent, worked: orderSent > 0 || campaign.worked };
}

/** One pass over the queues. Overlapping callers in a process share one pass. */
export function runMailTick(): Promise<TickResult> {
  if (!state.tick) state.tick = runTick().finally(() => { state.tick = null; });
  return state.tick;
}

/** Test seam: puts the process-wide worker state back to how a fresh start finds it. */
export function resetMailWorkerState() {
  state.stopping = false;
  state.lastHousekeepingAt = 0;
  state.tick = null;
  state.quota = {};
  state.quotaDirty = false;
  state.indexesReady = false;
  state.pacer = createPacer(5);
}

async function workerLoop() {
  let failures = 0;
  while (!state.stopping) {
    let delay = IDLE_MS;
    try {
      const result = await runMailTick();
      failures = 0;
      delay = result.worked ? 0 : IDLE_MS;
    } catch (error) {
      // The database is down or similar. This loop must outlive that, and it
      // comes back on its own without anyone having to restart the server.
      failures += 1;
      delay = Math.min(60_000, 2_000 * 2 ** Math.min(failures, 5));
      logger.error('mail.worker_tick_failed', { failures, error: error instanceof Error ? error.message : String(error) });
    }
    if (delay > 0) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, delay);
        state.wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      state.wake = null;
    } else {
      await new Promise((resolve) => setImmediate(resolve));
    }
  }
}

function workerEnabled(): boolean {
  const flag = process.env.MAIL_WORKER_ENABLED;
  if (flag === '0') return false;
  if (flag === '1') return true;
  // Off by default in development, so `next dev` can't email real customers.
  return process.env.NODE_ENV === 'production';
}

/**
 * For serverless hosts, where no worker loop runs: passes over the queues
 * until there is nothing left to send or the time budget is spent, so it
 * ends well inside the function's maximum duration. Whatever is left (a large
 * campaign) continues on the next wake or the daily cron.
 */
export async function drainMail(budgetMs = 240_000): Promise<{ passes: number; sent: number }> {
  if (!workerEnabled()) return { passes: 0, sent: 0 };
  const until = Date.now() + budgetMs;
  let passes = 0;
  let sent = 0;
  while (Date.now() < until) {
    const result = await runMailTick();
    passes += 1;
    sent += result.orderSent + result.campaignSent;
    if (!result.worked) break;
  }
  return { passes, sent };
}

/** Called once when the server boots, from instrumentation.ts. */
export function startMailWorker() {
  if (state.started || process.env.NEXT_PHASE === 'phase-production-build' || !workerEnabled()) return;
  if (!process.env.MONGODB_URI) {
    logger.warn('mail.worker_not_started', { reason: 'MONGODB_URI is not set' });
    return;
  }
  state.started = true;
  registerMailWorkerHandle({ wake: () => state.wake?.() });
  // A deploy sends SIGTERM first, but Next exits within milliseconds of it, so
  // this can't wait for sends in flight. Stopping and releasing the lock are best
  // effort. The real guarantee is recoverStaleClaims, which picks those records
  // up after STALE_CLAIM_MS and retries them under the same key.
  process.once('SIGTERM', () => {
    state.stopping = true;
    state.wake?.();
    void releaseCampaignLock().catch(() => undefined);
  });
  logger.info('mail.worker_started', { owner: state.owner });
  void workerLoop();
}
