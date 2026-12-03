import mongoose, { Schema, models } from 'mongoose';

const AnalyticsSettingsSchema = new Schema({
  key: { type: String, unique: true, default: 'default' },

  enabled: { type: Boolean, default: true },
  // "ask": a banner asks first, and visitors are counted anonymously until they
  // accept. "off": everyone is tracked in full with no banner.
  consentMode: { type: String, enum: ['ask', 'off'], default: 'ask' },
  // Off by default, so the owner's own browsing doesn't skew the numbers.
  countAdmins: { type: Boolean, default: false },

  replayEnabled: { type: Boolean, default: true },
  replaySampleRate: { type: Number, min: 0, max: 100, default: 100 },
  replayStorageMb: { type: Number, min: 50, max: 100_000, default: 1024 },
  replayDays: { type: Number, min: 1, max: 365, default: 30 },
  eventsDays: { type: Number, min: 7, max: 1_100, default: 90 },
  sessionsDays: { type: Number, min: 30, max: 1_100, default: 730 },

  reportingCurrency: { type: String, uppercase: true, default: 'NGN' },

  // Runtime state below, never written by the settings form. The salt makes
  // anonymous visitors countable for a day and unlinkable after it.
  salt: String,
  saltDay: String,
  lastCleanupAt: Date,

  updatedAt: { type: Date, default: Date.now },
}, { minimize: false });

export default models.AnalyticsSettings || mongoose.model('AnalyticsSettings', AnalyticsSettingsSchema);
