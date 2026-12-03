import mongoose, { Schema, models } from 'mongoose';

// A browser that agreed to be remembered, so its visits can be linked over
// time and to the orders it placed. Anonymous visitors never get one.
const AnalyticsVisitorSchema = new Schema({
  _id: { type: String, required: true },
  firstSeenAt: { type: Date, required: true },
  lastSeenAt: { type: Date, required: true },
  sessions: { type: Number, default: 0 },
  firstTouch: {
    channel: String,
    source: String,
    medium: String,
    campaign: String,
    referrerHost: String,
    landingPath: String,
    at: Date,
  },
  orderNumbers: { type: [String], default: undefined },
  // From their own order, so admin can tell who a recording belongs to.
  email: String,
  name: String,
}, { versionKey: false });

AnalyticsVisitorSchema.index({ lastSeenAt: -1 });
AnalyticsVisitorSchema.index({ email: 1 }, { sparse: true });

export default models.AnalyticsVisitor || mongoose.model('AnalyticsVisitor', AnalyticsVisitorSchema);
