import { createHmac, timingSafeEqual } from 'node:crypto';
import MailMessage from '@/models/MailMessage';
import MailSettings from '@/models/MailSettings';
import { suppressContact } from '@/lib/mail/contacts';
import { markMessageSent } from '@/lib/mail/queue';

const TOLERANCE_SECONDS = 5 * 60;

/**
 * Checks a Svix webhook signature, which is how Resend signs its webhooks. The
 * body must be the raw request text: parsing and re-serializing it would change
 * the bytes that were signed.
 */
export function verifySvixSignature(input: {
  secret: string;
  id: string | null;
  timestamp: string | null;
  signature: string | null;
  body: string;
  now?: number;
}): boolean {
  const { secret, id, timestamp, signature, body } = input;
  if (!secret || !id || !timestamp || !signature) return false;
  const sentAt = Number(timestamp);
  if (!Number.isFinite(sentAt)) return false;
  const nowSeconds = Math.floor((input.now ?? Date.now()) / 1000);
  // Refuses a captured request replayed later.
  if (Math.abs(nowSeconds - sentAt) > TOLERANCE_SECONDS) return false;

  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const expected = createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest();
  // Several signatures can be present while a secret is being rotated.
  return signature.split(' ').some((candidate) => {
    const [version, value] = candidate.split(',');
    if (version !== 'v1' || !value) return false;
    const provided = Buffer.from(value, 'base64');
    return provided.length === expected.length && timingSafeEqual(provided, expected);
  });
}

export type ResendEvent = {
  type?: string;
  created_at?: string;
  data?: {
    email_id?: string;
    to?: string[] | string;
    tags?: Record<string, string> | Array<{ name: string; value: string }>;
    bounce?: { type?: string; subType?: string; message?: string };
    failed?: { reason?: string };
    suppressed?: { type?: string; message?: string };
  };
};

function tagValue(tags: NonNullable<ResendEvent['data']>['tags'], name: string): string | undefined {
  if (!tags) return undefined;
  if (Array.isArray(tags)) return tags.find((tag) => tag.name === name)?.value;
  return tags[name];
}

// Delivery events can arrive twice or out of order, so a status only ever moves
// forward. A late "delayed" can't overwrite "delivered".
const DELIVERY_RANK: Record<string, number> = { sent: 1, delayed: 2, delivered: 3, failed: 4, suppressed: 4, bounced: 4, complained: 5 };

const OBJECT_ID = /^[a-f\d]{24}$/i;

async function findMessage(data: NonNullable<ResendEvent['data']>) {
  const messageId = tagValue(data.tags, 'message_id');
  if (messageId && OBJECT_ID.test(messageId)) {
    const byTag = await MailMessage.findById(messageId).lean();
    if (byTag) return byTag as any;
  }
  if (data.email_id) return await MailMessage.findOne({ providerMessageId: data.email_id }).lean() as any;
  return null;
}

async function advanceDelivery(message: any, status: string, extra: Record<string, unknown> = {}) {
  const current = DELIVERY_RANK[message.deliveryStatus] ?? 0;
  const set: Record<string, unknown> = { ...extra, updatedAt: new Date() };
  if (DELIVERY_RANK[status] > current) set.deliveryStatus = status;
  await MailMessage.updateOne({ _id: message._id }, { $set: set });
}

export async function applyResendEvent(event: ResendEvent): Promise<{ matched: boolean }> {
  const data = event.data;
  if (!event.type || !data) return { matched: false };
  const at = event.created_at ? new Date(event.created_at) : new Date();
  const message = await findMessage(data);
  const address = message?.to || (Array.isArray(data.to) ? data.to[0] : data.to);

  // These only ever follow a real send, so a record still stuck in "sending"
  // or "unknown" after a crash can be settled as sent instead of re-sent.
  if (message && ['email.sent', 'email.delivered', 'email.delivery_delayed', 'email.bounced', 'email.complained', 'email.opened', 'email.clicked'].includes(event.type)) {
    if (['queued', 'sending', 'unknown'].includes(message.status)) await markMessageSent(message._id, null, data.email_id);
    else if (!message.providerMessageId && data.email_id) await MailMessage.updateOne({ _id: message._id }, { $set: { providerMessageId: data.email_id } });
  }

  switch (event.type) {
    case 'email.delivered':
      if (message) await advanceDelivery(message, 'delivered', { deliveredAt: at });
      break;
    case 'email.delivery_delayed':
      if (message) await advanceDelivery(message, 'delayed');
      break;
    case 'email.bounced':
      // Only a permanent bounce suppresses. A full inbox might clear up.
      if (data.bounce?.type === 'Permanent') {
        if (message) await advanceDelivery(message, 'bounced', { bouncedAt: at, lastError: data.bounce.message?.slice(0, 500) });
        if (address) await suppressContact(address, 'bounced', data.bounce.message || 'Permanent bounce');
      } else if (message) {
        await advanceDelivery(message, 'delayed', { lastError: data.bounce?.message?.slice(0, 500) });
      }
      break;
    case 'email.complained':
      if (message) await advanceDelivery(message, 'complained', { complainedAt: at });
      if (address) await suppressContact(address, 'complained', 'Marked as spam by the recipient.');
      break;
    case 'email.failed':
      // Accepted by the API, then refused. Shown as failed so "Retry failed" finds it.
      if (message) {
        await MailMessage.updateOne(
          { _id: message._id },
          {
            $set: { status: 'failed', deliveryStatus: 'failed', lastError: (data.failed?.reason || 'Resend could not send this email.').slice(0, 500), lastErrorKind: 'provider_failed', updatedAt: new Date() },
            $unset: { claimToken: 1, claimedAt: 1, ambiguousSince: 1 },
          },
        );
      }
      break;
    case 'email.suppressed':
      if (message) await advanceDelivery(message, 'suppressed', { lastError: data.suppressed?.message?.slice(0, 500) });
      if (address) await suppressContact(address, 'bounced', data.suppressed?.message || 'On the provider suppression list.');
      break;
    case 'email.opened':
      if (message && !message.openedAt) await MailMessage.updateOne({ _id: message._id }, { $set: { openedAt: at } });
      break;
    case 'email.clicked':
      if (message && !message.clickedAt) await MailMessage.updateOne({ _id: message._id }, { $set: { clickedAt: at } });
      break;
    default:
      break;
  }

  await MailSettings.updateOne({ key: 'default' }, { $set: { lastWebhookAt: new Date() } });
  return { matched: Boolean(message) };
}
