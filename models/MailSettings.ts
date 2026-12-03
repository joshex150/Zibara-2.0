import mongoose, { Schema, models } from 'mongoose';

export const DEFAULT_MAIL_AUTOMATION = {
  orderConfirmed: true,
  orderProcessing: true,
  orderShipped: true,
  orderDelivered: true,
  orderCancelled: true,
  customReceived: true,
  // Off by default: admin has only just spoken to this customer.
  customContacted: false,
  customInProgress: true,
  customCompleted: true,
  customCancelled: true,
  newsletterWelcome: true,
  ownerOrderAlert: true,
  ownerCampaignReport: true,
};
export type MailAutomationKey = keyof typeof DEFAULT_MAIL_AUTOMATION;

const MailSettingsSchema = new Schema({
  key: { type: String, unique: true, default: 'default' },

  transactionalFrom: { type: String, default: '' },
  marketingFrom: { type: String, default: '' },
  replyTo: { type: String, default: '' },
  postalAddress: { type: String, default: '' },

  batchSize: { type: Number, min: 1, max: 100, default: 25 },
  sendRate: { type: Number, min: 1, default: 5 },
  // Campaign emails per UTC day. 0 means no cap of our own.
  dailyCampaignCap: { type: Number, min: 0, default: 0 },
  // Left unspent on the free plan's daily allowance, so a campaign can't use
  // up what order emails need.
  quotaReserve: { type: Number, min: 0, default: 20 },

  doubleOptIn: { type: Boolean, default: true },
  buyerMarketing: { type: Boolean, default: true },
  automation: { type: Schema.Types.Mixed, default: () => ({ ...DEFAULT_MAIL_AUTOMATION }) },

  emergencyStop: { type: Boolean, default: false },
  emergencyStopAt: Date,
  emergencyStopBy: String,

  // Runtime state below, written by the worker and never by the settings form.
  lockOwner: String,
  lockUntil: Date,
  workerHeartbeatAt: Date,
  lastSyncAt: Date,
  lastWebhookAt: Date,
  quota: {
    dailyUsed: Number,
    dailyAt: Date,
    monthlyUsed: Number,
    monthlyAt: Date,
  },

  updatedAt: { type: Date, default: Date.now },
}, { minimize: false });

export default models.MailSettings || mongoose.model('MailSettings', MailSettingsSchema);
