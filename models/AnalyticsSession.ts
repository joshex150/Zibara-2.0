import mongoose, { Schema, models } from 'mongoose';

// One visit: everything from arriving to 30 minutes of nothing. Where it came
// from and on what device is fixed by its first page, and the totals grow as
// pages and events arrive. `_id` is the browser's session id.
const AnalyticsSessionSchema = new Schema({
  _id: { type: String, required: true },
  visitorId: { type: String, required: true },
  // "anonymous" visitors declined or haven't chosen yet: nothing is stored on
  // their device, their id is a daily-changing hash, and they're never recorded.
  consent: { type: String, enum: ['full', 'anonymous'], required: true },
  startedAt: { type: Date, required: true },
  lastSeenAt: { type: Date, required: true },

  pageviews: { type: Number, default: 0 },
  activeMs: { type: Number, default: 0 },
  events: { type: Number, default: 0 },
  clicks: { type: Number, default: 0 },
  rageClicks: { type: Number, default: 0 },
  deadClicks: { type: Number, default: 0 },
  jsErrors: { type: Number, default: 0 },
  cartAdds: { type: Number, default: 0 },
  checkoutAt: Date,
  orderNumbers: { type: [String], default: undefined },

  entryPath: String,
  exitPath: String,
  landingQuery: String,
  referrer: String,
  referrerHost: String,
  channel: String,
  source: String,
  medium: String,
  campaign: String,
  term: String,
  content: String,
  clickIds: { type: [String], default: undefined },

  device: String,
  browser: String,
  os: String,
  inApp: String,
  brand: String,
  screen: String,
  viewportWidth: Number,
  language: String,
  timezone: String,
  connection: String,
  country: String,
  region: String,
  city: String,
  newVisitor: Boolean,

  hasReplay: { type: Boolean, default: false },
  replayBytes: { type: Number, default: 0 },
}, { versionKey: false });

AnalyticsSessionSchema.index({ startedAt: -1 });
AnalyticsSessionSchema.index({ lastSeenAt: -1 });
AnalyticsSessionSchema.index({ visitorId: 1, lastSeenAt: -1 });
AnalyticsSessionSchema.index({ orderNumbers: 1 }, { sparse: true });
AnalyticsSessionSchema.index({ hasReplay: 1, startedAt: -1 });

export default models.AnalyticsSession || mongoose.model('AnalyticsSession', AnalyticsSessionSchema);
