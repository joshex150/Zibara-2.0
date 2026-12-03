import mongoose, { Schema, models } from 'mongoose';

const RateLimitBucketSchema = new Schema({
  key: { type: String, required: true, unique: true },
  count: { type: Number, required: true, default: 0 },
  expiresAt: { type: Date, required: true, index: { expires: 0 } },
}, { versionKey: false });

export default models.RateLimitBucket || mongoose.model('RateLimitBucket', RateLimitBucketSchema);
