import mongoose, { Schema, models } from 'mongoose';

const CurrencyRateSchema = new Schema({
  code: {
    type: String,
    required: true,
    unique: true,
    uppercase: true,
  },
  name: {
    type: String,
    required: true,
  },
  symbol: {
    type: String,
    required: true,
  },
  rate: {
    type: Number,
    required: true,
    min: 0,
  },
  // NGN only: naira per $1 for products priced in naira, so customers paying
  // in other currencies can be charged a different rate from the market
  // `rate` that USD-priced products and payments convert with. Unset means
  // naira prices convert at the market rate.
  pricingRate: {
    type: Number,
    min: 0,
  },
  isActive: {
    type: Boolean,
    default: true,
  },
  isDefault: {
    type: Boolean,
    default: false,
  },
  decimalPlaces: {
    type: Number,
    min: 0,
    max: 4,
    default: 2,
  },
  createdAt: {
    type: Date,
    default: Date.now,
  },
  updatedAt: {
    type: Date,
    default: Date.now,
  },
});

CurrencyRateSchema.pre('save', function () {
  this.updatedAt = new Date();
});

const CurrencyRate = models.CurrencyRate || mongoose.model('CurrencyRate', CurrencyRateSchema);

export default CurrencyRate;
