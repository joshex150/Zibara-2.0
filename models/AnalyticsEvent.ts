import mongoose, { Schema, models } from 'mongoose';

export const ANALYTICS_EVENT_TYPES = [
  'click',
  'rage_click',
  'dead_click',
  'outbound',
  'search',
  'add_to_cart',
  'remove_from_cart',
  'cart_quantity',
  'begin_checkout',
  'payment_started',
  'form_field',
  'form_submit',
  'newsletter_signup',
  'custom_order_submitted',
  'contact_message_sent',
  'error',
] as const;
export type AnalyticsEventType = typeof ANALYTICS_EVENT_TYPES[number];

// Something a visitor did on a page. `_id` comes from the browser, so a batch
// sent twice is stored once. Never holds what anyone typed.
const AnalyticsEventSchema = new Schema({
  _id: { type: String, required: true },
  sessionId: { type: String, required: true },
  visitorId: { type: String, required: true },
  pageviewId: String,
  type: { type: String, enum: ANALYTICS_EVENT_TYPES, required: true },
  at: { type: Date, required: true },
  path: String,
  productId: String,
  props: { type: Schema.Types.Mixed, default: undefined },

  channel: String,
  source: String,
  medium: String,
  campaign: String,
  country: String,
  device: String,
  browser: String,
  os: String,
  newVisitor: Boolean,
}, { versionKey: false, minimize: true });

AnalyticsEventSchema.index({ at: -1 });
AnalyticsEventSchema.index({ type: 1, at: -1 });
AnalyticsEventSchema.index({ sessionId: 1, at: 1 });
AnalyticsEventSchema.index({ path: 1, type: 1, at: -1 });
AnalyticsEventSchema.index({ productId: 1, type: 1, at: -1 }, { sparse: true });

export default models.AnalyticsEvent || mongoose.model('AnalyticsEvent', AnalyticsEventSchema);
