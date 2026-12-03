import mongoose, { Schema, models } from 'mongoose';

// One page seen in a session. The browser sends running totals, which are kept
// with $max, so a resent or late batch can never count anything twice.
// Where the session came from is copied on, so every report can filter by it.
const AnalyticsPageviewSchema = new Schema({
  _id: { type: String, required: true },
  sessionId: { type: String, required: true },
  visitorId: { type: String, required: true },
  path: { type: String, required: true },
  title: String,
  productId: String,
  prevPath: String,
  entry: Boolean,
  startedAt: { type: Date, required: true },
  lastSeenAt: Date,

  activeMs: { type: Number, default: 0 },
  scrollPct: { type: Number, default: 0 },
  scrollMs: { type: Number, default: 0 },
  clicks: { type: Number, default: 0 },
  docHeight: Number,
  viewportWidth: Number,
  vitals: {
    lcp: Number,
    inp: Number,
    cls: Number,
    fcp: Number,
    ttfb: Number,
  },

  channel: String,
  source: String,
  medium: String,
  campaign: String,
  country: String,
  device: String,
  browser: String,
  os: String,
  newVisitor: Boolean,
}, { versionKey: false });

AnalyticsPageviewSchema.index({ startedAt: -1 });
AnalyticsPageviewSchema.index({ sessionId: 1, startedAt: 1 });
AnalyticsPageviewSchema.index({ path: 1, startedAt: -1 });
AnalyticsPageviewSchema.index({ productId: 1, startedAt: -1 }, { sparse: true });

export default models.AnalyticsPageview || mongoose.model('AnalyticsPageview', AnalyticsPageviewSchema);
