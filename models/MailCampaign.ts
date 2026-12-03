import mongoose, { Schema, models } from 'mongoose';

export const MAIL_CAMPAIGN_STATUSES = ['draft', 'scheduled', 'preparing', 'sending', 'paused', 'completed', 'cancelled'] as const;
export type MailCampaignStatus = (typeof MAIL_CAMPAIGN_STATUSES)[number];

const MailCampaignSchema = new Schema({
  name: { type: String, required: true },
  subject: { type: String, default: '' },
  preheader: { type: String, default: '' },
  footer: String,
  blocks: { type: [Schema.Types.Mixed], default: [] },
  audience: { type: Schema.Types.Mixed, default: () => ({ segments: ['newsletter'] }) },
  status: { type: String, enum: MAIL_CAMPAIGN_STATUSES, default: 'draft' },

  // Frozen when sending starts. Placeholders are still in place and are filled
  // from each recipient's stored vars, so a retry after a redeploy produces the
  // identical body its idempotency key expects.
  snapshot: {
    subject: String,
    html: String,
    text: String,
    from: String,
    replyTo: String,
  },

  counters: {
    total: { type: Number, default: 0 },
    queued: { type: Number, default: 0 },
    sending: { type: Number, default: 0 },
    sent: { type: Number, default: 0 },
    failed: { type: Number, default: 0 },
    skipped: { type: Number, default: 0 },
    cancelled: { type: Number, default: 0 },
    unknown: { type: Number, default: 0 },
    delivered: { type: Number, default: 0 },
    bounced: { type: Number, default: 0 },
    complained: { type: Number, default: 0 },
    opened: { type: Number, default: 0 },
    clicked: { type: Number, default: 0 },
  },

  prepareCursor: Schema.Types.ObjectId,
  preparedAt: Date,
  scheduledAt: Date,
  startedAt: Date,
  completedAt: Date,
  pausedAt: Date,
  pauseReason: String,
  pauseMessage: String,
  resumeAt: Date,
  consecutiveFailures: { type: Number, default: 0 },
  // Moves on with each "Retry failed", so each round gets its own report.
  round: { type: Number, default: 1 },

  events: {
    type: [{
      _id: false,
      at: { type: Date, default: Date.now },
      actor: String,
      action: String,
      detail: String,
    }],
    default: [],
  },
  createdBy: String,
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
}, { minimize: false });

MailCampaignSchema.index({ status: 1, startedAt: 1 });
MailCampaignSchema.index({ status: 1, scheduledAt: 1 });
MailCampaignSchema.index({ status: 1, resumeAt: 1 });
MailCampaignSchema.index({ createdAt: -1 });

export default models.MailCampaign || mongoose.model('MailCampaign', MailCampaignSchema);
