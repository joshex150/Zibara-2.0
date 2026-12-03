import mongoose, { Schema, models } from 'mongoose';

// What admin paid for an ad campaign, matched to visits by its utm_campaign,
// so a campaign's sales can be set against its cost.
const AnalyticsSpendSchema = new Schema({
  campaign: { type: String, required: true, lowercase: true, trim: true },
  platform: { type: String, default: '' },
  amount: { type: Number, required: true, min: 0 },
  currency: { type: String, required: true, uppercase: true },
  from: { type: Date, required: true },
  to: { type: Date, required: true },
  notes: { type: String, default: '' },
  createdBy: String,
  createdAt: { type: Date, default: Date.now },
}, { versionKey: false });

AnalyticsSpendSchema.index({ campaign: 1, from: -1 });

export default models.AnalyticsSpend || mongoose.model('AnalyticsSpend', AnalyticsSpendSchema);
