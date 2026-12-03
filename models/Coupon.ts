import mongoose, { Schema, models } from 'mongoose';

const CouponSchema = new Schema({
  code: { type: String, required: true, unique: true, uppercase: true, trim: true },
  type: { type: String, enum: ['percentage', 'fixed'], required: true },
  value: { type: Number, required: true, min: 0 },
  active: { type: Boolean, default: true },
  startsAt: Date,
  endsAt: Date,
  minimumSubtotal: { type: Number, min: 0, default: 0 },
  maximumDiscount: { type: Number, min: 0 },
  usageLimit: { type: Number, min: 1 },
  usedCount: { type: Number, min: 0, default: 0 },
  reservedCount: { type: Number, min: 0, default: 0 },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});

CouponSchema.pre('save', function () { this.updatedAt = new Date(); });
export default models.Coupon || mongoose.model('Coupon', CouponSchema);
