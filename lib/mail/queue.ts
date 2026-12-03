import connectDB from '@/lib/mongodb';
import MailMessage from '@/models/MailMessage';
import Order from '@/models/Order';
import { logger } from '@/lib/logger';
import { sendMail, type MailPayload } from '@/lib/mail/transport';
import { wakeMailWorker } from '@/lib/mail/wake';

export const ORDER_MAIL_MAX_ATTEMPTS = 8;
export const CAMPAIGN_MAIL_MAX_ATTEMPTS = 5;
// Resend remembers an idempotency key for 24 hours. Stopping an hour short
// means a retry is never made on a key the provider may have just forgotten.
export const IDEMPOTENCY_WINDOW_MS = 23 * 60 * 60_000;
export const STALE_CLAIM_MS = 2 * 60_000;

const ORDER_MAIL_RETENTION_MS = 365 * 24 * 60 * 60_000;
export const CAMPAIGN_MAIL_RETENTION_MS = 180 * 24 * 60 * 60_000;

const MINUTE = 60_000;
// Both schedules finish well inside the idempotency window.
const ORDER_RETRY_DELAYS = [30_000, 2 * MINUTE, 10 * MINUTE, 30 * MINUTE, 60 * MINUTE, 120 * MINUTE, 240 * MINUTE];
const CAMPAIGN_RETRY_DELAYS = [MINUTE, 5 * MINUTE, 30 * MINUTE, 120 * MINUTE];

export function retryDelayMs(kind: 'transactional' | 'campaign', attempts: number, random = Math.random): number {
  const delays = kind === 'campaign' ? CAMPAIGN_RETRY_DELAYS : ORDER_RETRY_DELAYS;
  const base = delays[Math.min(Math.max(attempts, 1) - 1, delays.length - 1)];
  // Spread out so a brief outage doesn't bring every retry back in one burst.
  return Math.round(base * (0.8 + random() * 0.4));
}

export function maxAttempts(kind: string): number {
  return kind === 'campaign' ? CAMPAIGN_MAIL_MAX_ATTEMPTS : ORDER_MAIL_MAX_ATTEMPTS;
}

export function idempotencyKey(message: { _id: unknown; keyGeneration?: number }): string {
  return `zibara-${String(message._id)}-${message.keyGeneration ?? 0}`;
}

export function messageTags(message: { _id: unknown; kind?: string; campaignId?: unknown }): Array<{ name: string; value: string }> {
  return [
    { name: 'message_id', value: String(message._id) },
    ...(message.campaignId ? [{ name: 'campaign_id', value: String(message.campaignId) }] : []),
  ];
}

export type EnqueueInput = {
  templateKey: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  from: string;
  replyTo?: string;
  headers?: Record<string, string>;
  dedupeKey: string;
  refType?: 'order' | 'custom-order' | 'contact' | 'campaign';
  refId?: unknown;
  contactId?: unknown;
};

const isDuplicateKey = (error: unknown) => (error as { code?: number }).code === 11000;

/**
 * Saves an email for the worker to send. A repeat with the same dedupe key is a
 * no-op, so every caller can safely retry: the webhook, the verify redirect and
 * the reconcile button can all report one payment and produce one email.
 */
export async function enqueueMail(input: EnqueueInput): Promise<{ created: boolean; messageId?: unknown }> {
  await connectDB();
  try {
    const message = await MailMessage.create({
      kind: 'transactional',
      ...input,
      status: 'queued',
      expireAt: new Date(Date.now() + ORDER_MAIL_RETENTION_MS),
    });
    wakeMailWorker();
    return { created: true, messageId: message._id };
  } catch (error) {
    if (isDuplicateKey(error)) {
      const existing = await MailMessage.findOne({ dedupeKey: input.dedupeKey }).select('_id').lean() as { _id: unknown } | null;
      return { created: false, messageId: existing?._id };
    }
    throw error;
  }
}

// An email an admin has switched off still leaves a line in the order's history
// explaining why nothing went out.
export async function recordSkippedMail(input: {
  templateKey: string;
  to: string;
  dedupeKey: string;
  reason: string;
  refType?: 'order' | 'custom-order' | 'contact' | 'campaign';
  refId?: unknown;
}): Promise<void> {
  await connectDB();
  const { reason, ...fields } = input;
  try {
    await MailMessage.create({
      kind: 'transactional',
      ...fields,
      status: 'skipped',
      skipReason: reason,
      expireAt: new Date(Date.now() + ORDER_MAIL_RETENTION_MS),
    });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
  }
}

/**
 * Records a delivery. `claimToken` makes this a no-op for a worker that lost
 * its claim, such as when a webhook already reported the same email.
 */
export async function markMessageSent(messageId: unknown, claimToken: string | null, providerId?: string): Promise<boolean> {
  const now = new Date();
  const updated = await MailMessage.findOneAndUpdate(
    claimToken
      ? { _id: messageId, status: 'sending', claimToken }
      : { _id: messageId, status: { $in: ['queued', 'sending', 'unknown'] } },
    {
      $set: {
        status: 'sent',
        sentAt: now,
        updatedAt: now,
        ...(providerId ? { providerMessageId: providerId } : {}),
        deliveryStatus: 'sent',
      },
      $unset: { claimToken: 1, claimedAt: 1, ambiguousSince: 1, lastError: 1, lastErrorKind: 1 },
    },
    { returnDocument: 'after' },
  ).select('templateKey refType refId').lean() as { templateKey?: string; refType?: string; refId?: unknown } | null;
  if (!updated) return false;
  if (updated.templateKey === 'order-confirmed' && updated.refType === 'order') {
    // Keeps the "paid orders without receiptSentAt" check in the runbook honest.
    await Order.updateOne(
      { _id: updated.refId, receiptSentAt: { $exists: false } },
      { $set: { receiptSentAt: now }, $unset: { receiptClaimedAt: 1 } },
    ).catch((error: unknown) => {
      logger.warn('mail.receipt_mark_failed', { messageId: String(messageId), error: error instanceof Error ? error.message : String(error) });
    });
  }
  return true;
}

/** Sends one email right now and reports the result, for admin test sends. */
export async function sendTestMail(input: {
  templateKey: string;
  to: string;
  from: string;
  replyTo?: string;
  subject: string;
  html: string;
  text: string;
  headers?: Record<string, string>;
}): Promise<{ ok: true } | { ok: false; message: string }> {
  await connectDB();
  const message = await MailMessage.create({
    kind: 'test',
    ...input,
    status: 'sending',
    claimToken: 'test',
    claimedAt: new Date(),
    expireAt: new Date(Date.now() + 30 * 24 * 60 * 60_000),
  });
  const payload: MailPayload = {
    from: input.from, to: input.to, subject: input.subject, html: input.html, text: input.text,
    replyTo: input.replyTo || undefined, headers: input.headers, tags: messageTags(message),
  };
  const result = await sendMail(payload, idempotencyKey(message));
  if (result.ok) {
    await markMessageSent(message._id, 'test', result.providerId);
    return { ok: true };
  }
  await MailMessage.updateOne(
    { _id: message._id },
    { $set: { status: 'failed', lastError: result.message, lastErrorKind: result.kind, updatedAt: new Date() }, $unset: { claimToken: 1, claimedAt: 1 } },
  );
  return { ok: false, message: result.message };
}
