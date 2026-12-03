import { z } from 'zod';
import { PAYSTACK_SETTLEMENT_CURRENCIES } from '@/lib/paymentGateways';
import { PRODUCT_PRICE_CURRENCIES } from '@/lib/productPricing';

const shortText = z.string().trim().min(1).max(200);
const longText = z.string().trim().max(10_000);
const optionalDate = z.union([
  z.string().trim().refine((value) => Number.isFinite(Date.parse(value)), 'Enter a valid date and time.'),
  z.literal(''),
  z.null(),
]).optional();
const imageUrl = z.string().url().max(2_048);
const mongoId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid identifier.');
// Ids the analytics script makes in the browser.
const analyticsId = z.string().regex(/^[A-Za-z0-9_-]{8,40}$/);
// Which visit placed an order, so its sale is credited to the ad or post that brought it.
const analyticsIdsSchema = z.object({ visitorId: analyticsId.optional(), sessionId: analyticsId.optional() });

export const quoteSchema = z.object({
  items: z.array(z.object({
    id: mongoId,
    quantity: z.number().int().min(1).max(20),
    size: z.string().trim().max(50).optional(),
    color: z.string().trim().max(80).optional(),
  })).min(1).max(50),
  currency: z.string().trim().regex(/^[A-Za-z]{3}$/).transform((value) => value.toUpperCase()),
  country: shortText,
  couponCode: z.string().trim().max(50).optional(),
  express: z.boolean().optional().default(false),
});

/** "@Name", "name" or a profile link, as the bare username Instagram uses. */
export function instagramHandle(value: string): string {
  return value.trim()
    .replace(/^(https?:\/\/)?(www\.)?(instagram\.com|instagr\.am)\//i, '')
    .replace(/[/?#].*$/, '')
    .replace(/^@+/, '')
    .toLowerCase();
}

// Usernames are 1 to 30 letters, numbers, periods and underscores, with no
// period at the end or two in a row.
const instagramSchema = z.string().max(200).transform(instagramHandle)
  .refine((value) => value === '' || /^(?!.*\.\.)(?!.*\.$)[a-z0-9._]{1,30}$/.test(value), 'Enter your Instagram username, like @zibara.store, or leave it empty.')
  .transform((value) => value || undefined);

export const customerSchema = z.object({
  firstName: shortText,
  lastName: shortText,
  email: z.string().trim().email().max(320).transform((value) => value.toLowerCase()),
  phone: z.string().trim().min(5).max(40),
  address: z.string().trim().min(3).max(300),
  city: shortText,
  state: shortText,
  country: shortText,
  zipCode: z.string().trim().max(30).optional().default(''),
  instagram: instagramSchema.optional(),
  marketingOptIn: z.boolean().optional().default(false),
});

export const paymentGatewaySchema = z.enum(['paystack', 'flutterwave']);
export const checkoutInitializeSchema = z.object({ quoteId: mongoId, customer: customerSchema, gateway: paymentGatewaySchema.optional(), analytics: analyticsIdsSchema.optional() });
export const testCheckoutSchema = z.object({ quoteId: mongoId });
export const paymentVerifySchema = z.object({ transactionId: z.coerce.string().trim().min(1).max(100), reference: z.string().trim().min(4).max(100) });
export const paystackVerifySchema = z.object({ reference: z.string().trim().min(4).max(100) });
export const paystackWebhookSchema = z.object({
  event: z.string().trim().max(100),
  data: z.object({
    reference: z.string().trim().min(1).max(100).optional(),
    status: z.string().trim().max(50).optional(),
  }).passthrough(),
}).passthrough();
export const flutterwaveWebhookSchema = z.object({
  data: z.object({
    id: z.union([z.string(), z.number()]),
    tx_ref: z.string().trim().min(1).max(100).optional(),
    reference: z.string().trim().min(1).max(100).optional(),
    status: z.string().trim().max(50).optional(),
  }).passthrough(),
}).passthrough();
export const trackingSchema = z.object({ orderNumber: z.string().trim().min(4).max(100), email: z.string().trim().email().max(320).transform((value) => value.toLowerCase()) });
export const messageSchema = z.object({ name: shortText, email: z.string().trim().email().max(320), message: z.string().trim().min(2).max(5_000) });

export const customOrderSchema = z.object({
  firstName: shortText,
  lastName: shortText,
  email: z.string().trim().email().max(320),
  phone: z.string().trim().min(5).max(40),
  itemType: shortText,
  description: z.string().trim().min(5).max(10_000),
  colors: z.array(z.string().trim().max(50)).max(30).optional().default([]),
  referenceImages: z.array(imageUrl.refine((url) => url.startsWith('https://res.cloudinary.com/'), 'Invalid image host.')).max(10).optional().default([]),
  referenceImage: imageUrl.refine((url) => url.startsWith('https://res.cloudinary.com/'), 'Invalid image host.').optional(),
  measurements: z.object({
    bust: z.number().finite().min(0).max(10_000).optional(),
    waist: z.number().finite().min(0).max(10_000).optional(),
    hip: z.number().finite().min(0).max(10_000).optional(),
    length: z.number().finite().min(0).max(10_000).optional(),
    other: z.string().trim().max(500).optional(),
  }).optional(),
  budget: z.string().trim().max(100).optional(),
  deadline: z.string().trim().max(200).optional(),
  additionalNotes: longText.optional(),
});

const discountSchema = z.object({
  enabled: z.boolean().default(false),
  type: z.enum(['percentage', 'fixed']).default('percentage'),
  value: z.number().min(0),
  startsAt: optionalDate,
  endsAt: optionalDate,
});

export const productSchema = z.object({
  name: shortText,
  price: z.number().finite().min(0).max(10_000_000),
  // No default: productUpdateSchema is partial and Zod still fills defaults
  // in, which would silently reprice a naira product in USD on any update
  // that left the field out. The model defaults new products to USD.
  priceCurrency: z.enum(PRODUCT_PRICE_CURRENCIES).optional(),
  description: longText,
  images: z.array(imageUrl).min(1).max(20),
  category: shortText,
  sizes: z.array(z.string().trim().min(1).max(50)).max(50).default([]),
  colors: z.array(z.object({ name: shortText, hex: z.string().regex(/^#[0-9a-f]{6}$/i) })).max(50).default([]),
  material: z.string().trim().max(500).optional().default(''),
  details: z.array(z.string().trim().min(1).max(500)).max(50).default([]),
  care: z.array(z.string().trim().min(1).max(500)).max(50).default([]),
  inStock: z.boolean().default(true),
  featured: z.boolean().default(false),
  expressProductionEligible: z.boolean().default(true),
  discount: discountSchema.optional(),
});
export const productUpdateSchema = productSchema.partial();

export const categorySchema = z.object({
  name: shortText,
  description: longText.optional().default(''),
  image: z.union([imageUrl, z.literal('')]).optional().default(''),
  isActive: z.boolean().default(true),
  order: z.number().int().min(0).max(100_000).default(0),
});
export const categoryUpdateSchema = categorySchema.partial();

export const collectionSchema = z.object({
  name: shortText,
  slug: z.string().trim().max(200).optional(),
  season: z.string().trim().max(100).default(''),
  year: z.number().int().min(1900).max(2200),
  description: longText.default(''),
  writeUp: longText.default(''),
  coverImage: imageUrl,
  images: z.array(imageUrl).max(20).default([]),
  productIds: z.array(mongoId).max(200).default([]),
  featured: z.boolean().default(false),
  published: z.boolean().default(false),
});
export const collectionUpdateSchema = collectionSchema.partial();

const siteContentValue = z.unknown().refine((value) => {
  if (typeof value !== 'string' && !Array.isArray(value) && (!value || typeof value !== 'object')) return false;
  try { return JSON.stringify(value).length <= 50_000; } catch { return false; }
}, 'Content value must be text or a JSON value no larger than 50 KB.');

export const siteContentSchema = z.object({
  key: z.string().trim().regex(/^[a-z0-9_]+$/).max(150),
  type: z.enum(['text', 'image', 'richtext', 'array']),
  value: siteContentValue,
  section: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).default(''),
}).superRefine((value, context) => {
  if (value.type !== 'array' && typeof value.value !== 'string') context.addIssue({ code: 'custom', message: 'Text and image content must be a string.', path: ['value'] });
  if (value.type === 'image' && typeof value.value === 'string') {
    try { if (new URL(value.value).protocol !== 'https:') throw new Error(); }
    catch { context.addIssue({ code: 'custom', message: 'Content images must use a valid HTTPS URL.', path: ['value'] }); }
  }
});
export const siteContentUpdateSchema = z.object({
  type: z.enum(['text', 'image', 'richtext', 'array']).optional(),
  value: siteContentValue.optional(),
  section: z.string().trim().min(1).max(100).optional(),
  description: z.string().trim().max(500).optional(),
}).refine((value) => Object.keys(value).length > 0, 'No permitted update was supplied.');

export const adminOrderUpdateSchema = z.object({
  orderStatus: z.enum(['pending', 'processing', 'shipped', 'delivered', 'cancelled']).optional(),
  notes: z.string().trim().max(5_000).optional(),
  // Takes an order out of the admin working list without destroying it.
  archived: z.boolean().optional(),
  // Admin's choice from the status dialog. Left out, the default rules decide.
  notify: z.boolean().optional(),
  resendEmail: z.boolean().optional(),
  statusNote: z.string().trim().max(2_000).optional(),
  tracking: z.object({
    carrier: z.string().trim().max(120).optional(),
    number: z.string().trim().max(120).optional(),
    url: z.union([z.literal(''), z.string().trim().url().max(2_048).refine((value) => /^https?:\/\//i.test(value), 'The tracking link must start with http:// or https://.')]).optional(),
  }).optional(),
}).refine((value) => Object.keys(value).length > 0, 'No permitted update was supplied.');

export const commerceConfigSchema = z.object({
  nigeriaShippingFee: z.coerce.number().finite().min(0).max(10_000_000),
  internationalShippingFee: z.coerce.number().finite().min(0).max(10_000_000),
  nigeriaFreeShippingThreshold: z.coerce.number().finite().min(0).max(100_000_000),
  internationalFreeShippingThreshold: z.coerce.number().finite().min(0).max(100_000_000),
  expressFeePerUnit: z.coerce.number().finite().min(0).max(10_000_000),
  expressEnabled: z.boolean(),
  standardProductionMessage: z.string().trim().min(1).max(500),
  expressProductionMessage: z.string().trim().min(1).max(500),
  paystackEnabled: z.boolean().optional().default(true),
  flutterwaveEnabled: z.boolean().optional().default(true),
  // The set is Paystack's, not ours: a Nigerian account settles NGN, or USD
  // once USD payments are enabled on the Paystack dashboard.
  paystackSettlementCurrency: z.enum(PAYSTACK_SETTLEMENT_CURRENCIES).optional().default('NGN'),
});

export const currencySchema = z.object({
  code: z.string().trim().regex(/^[A-Za-z]{3}$/).transform((value) => value.toUpperCase()),
  name: shortText,
  symbol: z.string().trim().min(1).max(10),
  rate: z.coerce.number().finite().positive().max(1_000_000_000),
  // Blank or null clears it, so naira prices convert at the market rate again.
  pricingRate: z.union([z.coerce.number().finite().positive().max(1_000_000_000), z.literal(''), z.null()]).optional(),
  isActive: z.boolean().default(true),
  isDefault: z.boolean().default(false),
  decimalPlaces: z.coerce.number().int().min(0).max(4).default(2),
});

const couponObjectSchema = z.object({
  code: z.string().trim().regex(/^[A-Za-z0-9_-]+$/).min(2).max(50).transform((value) => value.toUpperCase()),
  type: z.enum(['fixed', 'percentage']),
  value: z.coerce.number().finite().positive().max(100_000_000),
  active: z.boolean().default(true),
  startsAt: optionalDate,
  endsAt: optionalDate,
  minimumSubtotal: z.coerce.number().finite().min(0).max(100_000_000).default(0),
  maximumDiscount: z.union([z.coerce.number().finite().positive().max(100_000_000), z.literal(''), z.null()]).optional(),
  usageLimit: z.union([z.coerce.number().int().positive().max(100_000_000), z.literal(''), z.null()]).optional(),
});
const validateCouponDates = (value: { type?: 'fixed' | 'percentage'; value?: number; startsAt?: string | null; endsAt?: string | null }, context: z.RefinementCtx) => {
  if (value.type === 'percentage' && Number(value.value) > 100) context.addIssue({ code: 'custom', message: 'Percentage cannot exceed 100.', path: ['value'] });
  if (value.startsAt && value.endsAt && new Date(value.startsAt) >= new Date(value.endsAt)) context.addIssue({ code: 'custom', message: 'Coupon end date must be after its start date.', path: ['endsAt'] });
};
export const couponSchema = couponObjectSchema.superRefine(validateCouponDates);
export const couponUpdateSchema = couponObjectSchema.partial().superRefine(validateCouponDates);

export const popupSchema = z.object({
  enabled: z.boolean(),
  title: z.string().trim().max(160),
  message: z.string().trim().max(4_000),
  showButton: z.boolean(),
  buttonText: z.string().trim().max(80),
  buttonLink: z.string().trim().max(2_048),
  showOnce: z.boolean(),
  mode: z.enum(['notice', 'newsletter']).optional().default('notice'),
}).superRefine((value, context) => {
  if (value.enabled && (!value.title || !value.message)) context.addIssue({ code: 'custom', message: 'Enabled popups require a title and message.' });
  if (value.showButton) {
    const internal = value.buttonLink.startsWith('/') && !value.buttonLink.startsWith('//');
    let secureExternal = false;
    try { secureExternal = new URL(value.buttonLink).protocol === 'https:'; } catch { /* handled below */ }
    if (!value.buttonText || (!internal && !secureExternal)) context.addIssue({ code: 'custom', message: 'Visible buttons require text and a safe internal or HTTPS link.' });
  }
});

const measurementNumber = z.coerce.number().finite().min(0).max(10_000);
export const sizeGuideSchema = z.object({
  productMeasurements: z.array(z.object({
    size: shortText,
    bust: measurementNumber,
    waist: measurementNumber,
    hip: measurementNumber,
    length: measurementNumber,
    sleeve: measurementNumber,
    cuff: measurementNumber,
  })).max(100),
  bodyMeasurements: z.array(z.object({
    size: shortText,
    height: shortText,
    bust: shortText,
    waist: shortText,
    hip: shortText,
  })).max(100),
  fitType: z.enum(['skinny', 'regular', 'oversized']),
  stretch: z.enum(['none', 'slight', 'medium', 'high']),
  measurementTips: z.array(z.string().trim().min(1).max(500)).max(50),
  sizeTips: z.array(z.string().trim().min(1).max(500)).max(50),
});

export const customOrderAdminUpdateSchema = z.object({
  status: z.enum(['pending', 'contacted', 'in_progress', 'completed', 'cancelled']).optional(),
  adminNotes: z.string().trim().max(10_000).optional(),
  notify: z.boolean().optional(),
  resendEmail: z.boolean().optional(),
  statusNote: z.string().trim().max(2_000).optional(),
}).refine((value) => Object.keys(value).length > 0, 'No permitted update was supplied.');

export const messageAdminUpdateSchema = z.object({ read: z.boolean() });

const mailEmail = z.string().trim().email().max(320);
// Admin-entered URLs in emails. A {{placeholder}} is filled from values we create.
const mailUrl = z.string().trim().min(1).max(2_048).refine(
  (value) => /^(https?:\/\/|mailto:|\/(?!\/)|\{\{\s*\w+\s*\}\})/i.test(value),
  'Links must start with https://, http://, mailto: or /.',
);
const mailSender = z.string().trim().max(320).refine(
  (value) => value === '' || (!/[\r\n]/.test(value) && /^(?:[^<>]+<)?[^<>\s@]+@[^<>\s@]+\.[^<>\s@]+>?$/.test(value)),
  'Enter an address like ZIBARASTUDIO <news@zibara.store>.',
);

export const mailBlockSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('heading'), text: z.string().trim().min(1).max(200) }),
  z.object({ type: z.literal('text'), text: z.string().trim().min(1).max(10_000) }),
  z.object({ type: z.literal('image'), url: mailUrl, alt: z.string().trim().max(300).optional(), link: mailUrl.optional() }),
  z.object({ type: z.literal('button'), label: z.string().trim().min(1).max(80), url: mailUrl }),
  z.object({ type: z.literal('divider') }),
  z.object({ type: z.literal('coupon'), code: z.string().trim().min(1).max(60), text: z.string().trim().max(300).optional() }),
  z.object({ type: z.literal('product'), productId: z.string().trim().max(100).optional(), name: z.string().trim().min(1).max(200), image: mailUrl.optional(), url: mailUrl }),
]);

export const mailAudienceSchema = z.object({
  segments: z.array(z.enum(['all', 'newsletter', 'buyers', 'custom', 'abandoned'])).max(5),
  selection: z.object({ mode: z.enum(['only', 'except']), ids: z.array(mongoId).max(10_000, 'Pick at most 10,000 people.') }).optional(),
  extraEmails: z.array(z.string().trim().email('One of the addresses you added isn\'t a valid email.').max(320).transform((value) => value.toLowerCase()))
    .max(500, 'Add at most 500 addresses to one campaign.').transform((emails) => [...new Set(emails)]).optional(),
  extraEmailsConfirmed: z.boolean().optional(),
  tags: z.array(z.string().trim().min(1).max(60)).max(50).optional(),
  country: z.string().trim().max(100).optional(),
  minOrders: z.coerce.number().int().min(0).max(100_000).optional(),
  lastOrderFrom: optionalDate,
  lastOrderTo: optionalDate,
}).refine((audience) => audience.segments.length > 0 || Boolean(audience.extraEmails?.length), { message: 'Choose who this goes to.', path: ['segments'] });

export const mailCampaignSchema = z.object({
  name: z.string().trim().max(200).optional(),
  subject: z.string().trim().max(300).optional(),
  preheader: z.string().trim().max(300).optional(),
  footer: z.string().trim().max(2_000).optional(),
  blocks: z.array(mailBlockSchema).max(100).optional(),
  audience: mailAudienceSchema.optional(),
});

export const mailCampaignStartSchema = z.object({
  confirmCount: z.number().int().min(0).optional(),
  scheduledAt: z.string().trim().refine((value) => Number.isFinite(Date.parse(value)), 'Enter a valid date and time.').optional(),
});

export const mailSettingsSchema = z.object({
  transactionalFrom: mailSender.optional(),
  marketingFrom: mailSender.optional(),
  replyTo: z.union([z.literal(''), mailEmail]).optional(),
  postalAddress: z.string().trim().max(500).optional(),
  batchSize: z.coerce.number().int().min(1).max(100).optional(),
  sendRate: z.coerce.number().int().min(1).max(9).optional(),
  dailyCampaignCap: z.coerce.number().int().min(0).max(10_000_000).optional(),
  quotaReserve: z.coerce.number().int().min(0).max(100).optional(),
  doubleOptIn: z.boolean().optional(),
  buyerMarketing: z.boolean().optional(),
  automation: z.record(z.string(), z.boolean()).optional(),
  emergencyStop: z.boolean().optional(),
}).refine((value) => Object.keys(value).length > 0, 'No settings were supplied.');

export const mailTemplateContentSchema = z.object({
  subject: z.string().trim().min(1).max(300),
  preheader: z.string().trim().max(300),
  heading: z.string().trim().max(200),
  body: z.string().trim().max(10_000),
  footer: z.string().trim().max(2_000),
}).partial();

export const mailTestSendSchema = z.object({
  email: mailEmail.optional(),
  content: mailTemplateContentSchema.optional(),
});

export const mailCampaignPreviewSchema = z.object({
  subject: z.string().trim().max(300).optional(),
  preheader: z.string().trim().max(300).optional(),
  footer: z.string().trim().max(2_000).optional(),
  blocks: z.array(mailBlockSchema).max(100),
  email: mailEmail.optional(),
});

export const mailContactCreateSchema = z.object({
  email: mailEmail,
  firstName: z.string().trim().max(200).optional(),
  lastName: z.string().trim().max(200).optional(),
  tags: z.array(z.string().trim().min(1).max(60)).max(50).optional(),
  attestConsent: z.literal(true, { error: 'Confirm that this person agreed to hear from you.' }),
});

export const mailContactUpdateSchema = z.object({
  firstName: z.string().trim().max(200).optional(),
  lastName: z.string().trim().max(200).optional(),
  tags: z.array(z.string().trim().min(1).max(60)).max(50).optional(),
  status: z.enum(['subscribed', 'unsubscribed']).optional(),
}).refine((value) => Object.keys(value).length > 0, 'No permitted update was supplied.');

export const mailContactImportSchema = z.object({
  csv: z.string().min(1, 'The file is empty.').max(5_000_000, 'The file is too large.'),
  attestConsent: z.literal(true, { error: 'Confirm that everyone on this list agreed to hear from you.' }),
  tags: z.array(z.string().trim().min(1).max(60)).max(50).optional(),
});

export const newsletterSubscribeSchema = z.object({
  email: mailEmail,
  firstName: z.string().trim().max(200).optional(),
  source: z.enum(['footer', 'popup', 'checkout']).optional(),
  // Hidden from people. Only a bot fills this in.
  website: z.string().max(500).optional(),
});

export const newsletterTokenSchema = z.object({ token: z.string().trim().min(10).max(200) });

// Analytics. The browser sends batches; anything malformed in one is dropped
// on its own, so these describe single pages and events, not the whole batch.
const clientTime = z.number().int().positive();
const metric = z.number().finite().min(0).max(600_000);

export const analyticsCollectSchema = z.object({
  v: z.literal(1),
  at: clientTime,
  sid: analyticsId.nullable().optional(),
  vid: analyticsId.nullable().optional(),
  mode: z.enum(['full', 'anonymous']),
  upgrade: z.boolean().optional(),
  fresh: z.boolean().optional(),
  ctx: z.object({
    sw: z.number().int().min(0).max(20_000),
    sh: z.number().int().min(0).max(20_000),
    vw: z.number().int().min(0).max(20_000),
    lang: z.string().max(35),
    tz: z.string().max(60),
    conn: z.string().max(20),
    touch: z.boolean(),
    mobile: z.boolean(),
    model: z.string().max(60),
  }).partial().optional(),
  pages: z.array(z.unknown()).max(30).optional().default([]),
  events: z.array(z.unknown()).max(300).optional().default([]),
});

export const analyticsPageSchema = z.object({
  id: analyticsId,
  path: z.string().max(1_000),
  title: z.string().max(300).optional(),
  query: z.string().max(2_000).optional(),
  ref: z.string().max(2_000).optional(),
  prev: z.string().max(1_000).optional(),
  start: clientTime,
  active: z.number().int().min(0).max(86_400_000).optional(),
  scroll: z.number().min(0).max(100).optional(),
  scrollMs: z.number().int().min(0).max(86_400_000).optional(),
  clicks: z.number().int().min(0).max(100_000).optional(),
  height: z.number().int().min(0).max(1_000_000).optional(),
  vw: z.number().int().min(0).max(20_000).optional(),
  vitals: z.object({ lcp: metric, inp: metric, cls: z.number().finite().min(0).max(100), fcp: metric, ttfb: metric }).partial().optional(),
});

export const analyticsEventSchema = z.object({
  id: analyticsId,
  type: z.string().max(40),
  t: clientTime,
  pv: analyticsId.optional(),
  path: z.string().max(1_000).optional(),
  p: z.record(z.string().max(40), z.union([z.string().max(500), z.number().finite(), z.boolean(), z.null()])).optional(),
});

export const analyticsSettingsSchema = z.object({
  enabled: z.boolean().optional(),
  consentMode: z.enum(['ask', 'off']).optional(),
  countAdmins: z.boolean().optional(),
  replayEnabled: z.boolean().optional(),
  replaySampleRate: z.coerce.number().int().min(0).max(100).optional(),
  replayStorageMb: z.coerce.number().int().min(50, 'Allow at least 50 MB for recordings.').max(100_000).optional(),
  replayDays: z.coerce.number().int().min(1).max(365).optional(),
  eventsDays: z.coerce.number().int().min(7).max(1_100).optional(),
  sessionsDays: z.coerce.number().int().min(30).max(1_100).optional(),
  reportingCurrency: z.string().trim().regex(/^[A-Za-z]{3}$/, 'Choose a currency.').transform((value) => value.toUpperCase()).optional(),
}).refine((value) => Object.keys(value).length > 0, 'No permitted update was supplied.');

export const analyticsSpendSchema = z.object({
  campaign: z.string().trim().min(1, 'Enter the campaign name used in its links.').max(150),
  platform: z.string().trim().max(60).optional().default(''),
  amount: z.coerce.number().min(0).max(1_000_000_000_000),
  from: z.string().trim().refine((value) => Number.isFinite(Date.parse(value)), 'Enter a start date.'),
  to: z.string().trim().refine((value) => Number.isFinite(Date.parse(value)), 'Enter an end date.'),
  notes: z.string().trim().max(500).optional().default(''),
}).refine((value) => Date.parse(value.to) >= Date.parse(value.from), { message: 'The end date must be on or after the start date.', path: ['to'] });

export const analyticsForgetSchema = z.object({
  visitorId: analyticsId.optional(),
  email: z.string().trim().email().max(320).transform((value) => value.toLowerCase()).optional(),
}).refine((value) => value.visitorId || value.email, 'Enter a visitor ID or an email address.');

