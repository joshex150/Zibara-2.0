import mongoose, { Schema, models } from 'mongoose';

export const MAIL_MESSAGE_STATUSES = ['queued', 'sending', 'sent', 'failed', 'skipped', 'cancelled', 'unknown'] as const;
export type MailMessageStatus = (typeof MAIL_MESSAGE_STATUSES)[number];

const MailMessageSchema = new Schema({
  kind: { type: String, enum: ['transactional', 'campaign', 'test'], required: true },
  templateKey: String,
  to: { type: String, required: true, lowercase: true, trim: true },
  campaignId: { type: Schema.Types.ObjectId, ref: 'MailCampaign' },
  contactId: { type: Schema.Types.ObjectId, ref: 'MailContact' },
  // A campaign recipient admin typed in by address rather than picked by group.
  typedIn: Boolean,
  // A second attempt to create the same email collides here instead of mailing
  // the customer twice: "order X is shipped" can only ever exist once.
  dedupeKey: String,
  refType: { type: String, enum: ['order', 'custom-order', 'contact', 'campaign'] },
  refId: Schema.Types.ObjectId,

  status: { type: String, enum: MAIL_MESSAGE_STATUSES, default: 'queued' },
  attempts: { type: Number, default: 0 },
  nextAttemptAt: { type: Date, default: Date.now },
  claimToken: String,
  claimedAt: Date,
  // Set while the provider may have accepted this email without us hearing
  // back. Its idempotency key only protects a retry for 24 hours, so anything
  // older than that is parked as `unknown` rather than risked as a duplicate.
  ambiguousSince: Date,
  // Part of the idempotency key. Automatic retries keep it, so they can be
  // deduplicated; only a deliberate admin retry moves it on.
  keyGeneration: { type: Number, default: 0 },

  // Frozen at creation, so a retry is byte-identical to the first attempt even
  // if the template has been edited since. Campaign rows hold only `vars` and
  // render from their campaign's frozen snapshot, which keeps a large send
  // from storing thousands of copies of the same HTML.
  from: String,
  replyTo: String,
  subject: String,
  html: String,
  text: String,
  headers: Schema.Types.Mixed,
  vars: Schema.Types.Mixed,

  providerMessageId: String,
  lastError: String,
  lastErrorKind: String,
  skipReason: String,
  sentAt: Date,
  deliveryStatus: { type: String, enum: ['sent', 'delayed', 'delivered', 'bounced', 'failed', 'suppressed', 'complained'] },
  deliveredAt: Date,
  bouncedAt: Date,
  complainedAt: Date,
  openedAt: Date,
  clickedAt: Date,

  expireAt: Date,
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
}, { minimize: false });

MailMessageSchema.index({ dedupeKey: 1 }, { unique: true, partialFilterExpression: { dedupeKey: { $type: 'string' } } });
// The same person can never be queued twice for one campaign, whichever way
// their address reached the audience.
MailMessageSchema.index({ campaignId: 1, to: 1 }, { unique: true, partialFilterExpression: { campaignId: { $type: 'objectId' } } });
MailMessageSchema.index({ kind: 1, status: 1, nextAttemptAt: 1 });
MailMessageSchema.index({ campaignId: 1, status: 1, nextAttemptAt: 1, _id: 1 });
MailMessageSchema.index({ status: 1, claimedAt: 1 });
MailMessageSchema.index({ kind: 1, status: 1, sentAt: 1 });
MailMessageSchema.index({ providerMessageId: 1 }, { sparse: true });
MailMessageSchema.index({ refType: 1, refId: 1, createdAt: -1 });
MailMessageSchema.index({ to: 1, createdAt: -1 });
MailMessageSchema.index({ createdAt: -1 });
MailMessageSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

export default models.MailMessage || mongoose.model('MailMessage', MailMessageSchema);
