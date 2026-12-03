import { randomBytes } from 'node:crypto';
import mongoose, { Schema, models } from 'mongoose';

export const MAIL_CONTACT_STATUSES = ['subscribed', 'pending', 'unsubscribed', 'bounced', 'complained', 'invalid'] as const;
export type MailContactStatus = (typeof MAIL_CONTACT_STATUSES)[number];
export const MAIL_CONSENT_LEVELS = ['opted_in', 'buyer_only', 'none'] as const;
export type MailConsent = (typeof MAIL_CONSENT_LEVELS)[number];

// A random value rather than a signed one: unsubscribe links live forever in
// old inboxes and must keep working after NEXTAUTH_SECRET is rotated.
export const newUnsubscribeToken = () => randomBytes(24).toString('base64url');

const MailContactSchema = new Schema({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  firstName: String,
  lastName: String,
  status: { type: String, enum: MAIL_CONTACT_STATUSES, default: 'subscribed' },
  // Why we may send marketing to this person, kept apart from `status` so that
  // an unsubscribe never erases the record of how they originally arrived.
  consent: { type: String, enum: MAIL_CONSENT_LEVELS, default: 'none' },
  consentSource: String,
  consentAt: Date,
  lastOptInAt: Date,
  sources: { type: [String], default: [] },
  tags: { type: [String], default: [] },
  country: String,

  paidOrderCount: { type: Number, default: 0 },
  unpaidOrderCount: { type: Number, default: 0 },
  customOrderCount: { type: Number, default: 0 },
  totalSpentBase: { type: Number, default: 0 },
  firstOrderAt: Date,
  lastOrderAt: Date,

  unsubscribeToken: { type: String, required: true, unique: true, default: newUnsubscribeToken },
  unsubscribedAt: Date,
  suppressedAt: Date,
  suppressionReason: String,

  // Only the hash is stored: a database reader can't confirm anyone's address.
  confirmTokenHash: String,
  confirmExpiresAt: Date,
  confirmSentAt: Date,
  confirmSource: String,

  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});

MailContactSchema.index({ status: 1, consent: 1 });
MailContactSchema.index({ confirmTokenHash: 1 }, { sparse: true });
MailContactSchema.index({ tags: 1 });
MailContactSchema.index({ country: 1 });
MailContactSchema.index({ lastOrderAt: -1 });
MailContactSchema.index({ createdAt: -1 });

export default models.MailContact || mongoose.model('MailContact', MailContactSchema);
