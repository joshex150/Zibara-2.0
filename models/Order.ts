import mongoose, { Schema, models } from 'mongoose';

const OrderSchema = new Schema({
  orderNumber: {
    type: String,
    required: true,
    unique: true,
  },
  customer: {
    firstName: String,
    lastName: String,
    email: String,
    phone: String,
    address: String,
    city: String,
    state: String,
    country: String,
    zipCode: String,
    // Optional, the bare username without "@".
    instagram: String,
    // Ticked at checkout. A contact's consent is built from this by the sync.
    marketingOptIn: Boolean,
  },
  items: [{
    productId: {
      type: Schema.Types.ObjectId,
      ref: 'Product',
    },
    name: String,
    price: Number,
    basePrice: Number,
    discount: { type: Number, default: 0 },
    discountLabel: String,
    couponDiscount: { type: Number, default: 0 },
    baseCouponDiscount: { type: Number, default: 0 },
    quantity: Number,
    size: String,
    color: String,
    image: String,
  }],
  subtotal: {
    type: Number,
    required: true,
  },
  baseSubtotal: Number,
  productDiscount: { type: Number, default: 0 },
  couponDiscount: { type: Number, default: 0 },
  expressFee: { type: Number, default: 0 },
  baseShipping: { type: Number, default: 0 },
  baseTotal: Number,
  currency: { type: String, uppercase: true, default: 'USD' },
  exchangeRate: { type: Number, default: 1 },
  currencyDigits: { type: Number, default: 2 },
  couponCode: String,
  express: { type: Boolean, default: false },
  productionMessage: String,
  shippingRegion: { type: String, enum: ['nigeria', 'international'] },
  quoteId: { type: Schema.Types.ObjectId, ref: 'CheckoutQuote', unique: true, sparse: true },
  shipping: {
    type: Number,
    default: 0,
  },
  total: {
    type: Number,
    required: true,
  },
  paymentMethod: {
    type: String,
    enum: ['flutterwave', 'paystack', 'test'],
  },
  paymentStatus: {
    type: String,
    enum: ['pending', 'paid', 'failed', 'refunded'],
    default: 'pending',
  },
  orderStatus: {
    type: String,
    enum: ['pending', 'processing', 'shipped', 'delivered', 'cancelled'],
    default: 'pending',
  },
  transactionId: { type: String, unique: true, sparse: true },
  // The reference the gateway knows this payment by. It equals orderNumber on
  // the first attempt, but Paystack rejects a reused reference, so each retry
  // is initialized under a fresh suffixed reference recorded here.
  paymentReference: { type: String, unique: true, sparse: true },
  paymentAttempts: { type: Number, default: 0 },
  // What the gateway was actually asked to charge. Paystack presents every
  // transaction in the currency its account settles in, so this differs from
  // `currency`/`total` whenever the customer shopped in another currency and
  // their own bank does the conversion.
  gatewayCurrency: { type: String, uppercase: true },
  gatewayAmount: Number,
  paymentLink: String,
  paymentInitializedAt: Date,
  gatewayStatus: String,
  // Set when an admin takes the order out of the working list. Paid orders are
  // archived rather than deleted, so the record of a real sale always survives.
  archivedAt: Date,
  paidAt: Date,
  receiptClaimedAt: Date,
  receiptSentAt: Date,
  notes: String,
  tracking: {
    carrier: String,
    number: String,
    url: String,
  },
  // Each change an admin made. `notifyState` of "pending" means an email is owed
  // and not yet queued, which is how a crash mid-change still gets its email.
  // The visit that placed the order, copied from analytics when it was created,
  // so the sale stays credited to that ad or post after the visit data expires.
  attribution: {
    visitorId: String,
    sessionId: String,
    consent: String,
    channel: String,
    source: String,
    medium: String,
    campaign: String,
    term: String,
    content: String,
    referrerHost: String,
    landingPath: String,
    clickIds: { type: [String], default: undefined },
    device: String,
    browser: String,
    os: String,
    inApp: String,
    country: String,
    region: String,
    city: String,
    sessionStartedAt: Date,
    firstTouch: {
      channel: String,
      source: String,
      medium: String,
      campaign: String,
      referrerHost: String,
      landingPath: String,
      at: Date,
    },
    visitorSessions: Number,
    firstSeenAt: Date,
    at: Date,
  },
  statusHistory: [{
    status: String,
    from: String,
    at: Date,
    actor: String,
    note: String,
    resend: Boolean,
    notifyState: { type: String, enum: ['pending', 'queued', 'duplicate', 'none', 'superseded'] },
    notifyReason: String,
  }],
  createdAt: {
    type: Date,
    default: Date.now,
  },
  updatedAt: {
    type: Date,
    default: Date.now,
  },
});

OrderSchema.pre('save', function () {
  this.updatedAt = new Date();
});

OrderSchema.index({ 'customer.email': 1, createdAt: -1 });
OrderSchema.index({ paymentStatus: 1, createdAt: -1 });
OrderSchema.index({ orderStatus: 1, createdAt: -1 });
OrderSchema.index({ paymentStatus: 1, paidAt: -1 });
OrderSchema.index({ 'statusHistory.notifyState': 1 }, { sparse: true });

const Order = models.Order || mongoose.model('Order', OrderSchema);

export default Order;
