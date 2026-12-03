import mongoose, { Schema, models } from 'mongoose';

const ProductDiscountSchema = new Schema({
  enabled: { type: Boolean, default: false },
  type: { type: String, enum: ['percentage', 'fixed'], default: 'percentage' },
  value: { type: Number, min: 0, default: 0 },
  startsAt: Date,
  endsAt: Date,
}, { _id: false });

const ProductSchema = new Schema({
  name: {
    type: String,
    required: true,
  },
  price: {
    type: Number,
    required: true,
  },
  // The currency `price` (and a fixed discount) is entered in. Products saved
  // before naira pricing existed have no value here and stay priced in USD.
  priceCurrency: {
    type: String,
    enum: ['NGN', 'USD'],
    default: 'USD',
  },
  description: {
    type: String,
    required: true,
  },
  images: {
    type: [String],
    required: true,
  },
  category: {
    type: String,
    required: true,
  },
  sizes: {
    type: [String],
    default: [],
  },
  colors: {
    type: [{
      name: { type: String, required: true },
      hex: { type: String, required: true },
    }],
    default: [],
  },
  material: {
    type: String,
    default: '',
  },
  care: {
    type: [String],
    default: [],
  },
  details: {
    type: [String],
    default: [],
  },
  expressProductionEligible: {
    type: Boolean,
    default: true,
  },
  discount: {
    type: ProductDiscountSchema,
    default: () => ({ enabled: false, type: 'percentage', value: 0 }),
  },
  inStock: {
    type: Boolean,
    default: true,
  },
  featured: {
    type: Boolean,
    default: false,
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

ProductSchema.index({ category: 1, inStock: 1, createdAt: -1 });
ProductSchema.index({ featured: 1, inStock: 1, createdAt: -1 });
ProductSchema.index({ name: 'text', description: 'text', category: 'text' });

// Update timestamp before saving
ProductSchema.pre('save', function(this: any) {
  this.updatedAt = new Date();
});

const Product = models.Product || mongoose.model('Product', ProductSchema);

export default Product;
