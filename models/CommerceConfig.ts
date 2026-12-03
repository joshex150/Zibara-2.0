import mongoose, { Schema, models } from 'mongoose';

const CommerceConfigSchema = new Schema({
  key: { type: String, unique: true, default: 'default' },
  nigeriaShippingFee: { type: Number, min: 0, default: 10 },
  internationalShippingFee: { type: Number, min: 0, default: 60 },
  nigeriaFreeShippingThreshold: { type: Number, min: 0, default: 500 },
  internationalFreeShippingThreshold: { type: Number, min: 0, default: 0 },
  expressEnabled: { type: Boolean, default: true },
  expressFeePerUnit: { type: Number, min: 0, default: 10 },
  standardProductionMessage: { type: String, default: 'Standard production time applies.' },
  expressProductionMessage: { type: String, default: 'Express production time applies.' },
  quoteLifetimeMinutes: { type: Number, min: 5, max: 60, default: 15 },
  // Payment gateways offered at checkout. Both are offered for every checkout
  // currency: Flutterwave charges the checkout currency directly, and Paystack
  // charges the currency its own account settles in, converting the quote for
  // customers who shopped in another one.
  paystackEnabled: { type: Boolean, default: true },
  flutterwaveEnabled: { type: Boolean, default: true },
  // Mirrors the Paystack dashboard: NGN unless USD payments have been enabled
  // there, in which case the account settles USD instead.
  paystackSettlementCurrency: { type: String, enum: ['NGN', 'USD'], default: 'NGN' },
  updatedAt: { type: Date, default: Date.now },
});

CommerceConfigSchema.pre('save', function () { this.updatedAt = new Date(); });
export default models.CommerceConfig || mongoose.model('CommerceConfig', CommerceConfigSchema);
