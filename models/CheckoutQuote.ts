import mongoose, { Schema, models } from 'mongoose';

const QuoteItemSchema = new Schema({
  productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
  name: String,
  image: String,
  size: String,
  color: String,
  quantity: Number,
  baseUnitPrice: Number,
  chargedUnitPrice: Number,
  baseDiscount: Number,
  chargedDiscount: Number,
  discountLabel: String,
  baseCouponDiscount: { type: Number, default: 0 },
  chargedCouponDiscount: { type: Number, default: 0 },
}, { _id: false });

const CheckoutQuoteSchema = new Schema({
  reference: { type: String, required: true, unique: true },
  currency: { type: String, required: true, uppercase: true },
  exchangeRate: { type: Number, required: true },
  currencyDigits: { type: Number, required: true },
  country: { type: String, required: true },
  shippingRegion: { type: String, enum: ['nigeria', 'international'], required: true },
  items: { type: [QuoteItemSchema], required: true },
  couponId: { type: Schema.Types.ObjectId, ref: 'Coupon' },
  couponCode: String,
  couponReserved: { type: Boolean, default: false },
  couponConsumed: { type: Boolean, default: false },
  express: { type: Boolean, default: false },
  productionMessage: String,
  baseSubtotal: Number,
  subtotal: Number,
  baseProductDiscount: Number,
  productDiscount: Number,
  baseCouponDiscount: Number,
  couponDiscount: Number,
  baseExpressFee: Number,
  expressFee: Number,
  baseShipping: Number,
  shipping: Number,
  baseTotal: Number,
  total: Number,
  status: { type: String, enum: ['quoted', 'initialized', 'paid', 'expired', 'failed'], default: 'quoted' },
  customer: Schema.Types.Mixed,
  expiresAt: { type: Date, required: true, index: true },
  purgeAt: { type: Date, default: () => new Date(Date.now() + 90 * 24 * 60 * 60 * 1000) },
  createdAt: { type: Date, default: Date.now },
});

CheckoutQuoteSchema.index({ status: 1, expiresAt: 1 });
CheckoutQuoteSchema.index({ couponId: 1, couponReserved: 1, couponConsumed: 1 });
CheckoutQuoteSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export default models.CheckoutQuote || mongoose.model('CheckoutQuote', CheckoutQuoteSchema);
