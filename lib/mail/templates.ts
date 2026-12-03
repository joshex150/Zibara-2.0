import connectDB from '@/lib/mongodb';
import { publicSiteUrl } from '@/lib/env';
import MailTemplate from '@/models/MailTemplate';
import SiteContent from '@/models/SiteContent';
import type { MailAutomationKey } from '@/models/MailSettings';
import { DEFAULT_ALERT_SUBJECT, DEFAULT_EMAIL_TEMPLATE, buildOrderAlertHtml, buildOrderReceiptHtml, type OrderAlert } from '@/lib/email';
import { renderBlocks, type MailBlock } from '@/lib/mail/render/blocks';
import { escapeHtml, interpolateHtml, interpolateText, sanitizeHeaderValue, unknownPlaceholders, type TemplateVars } from '@/lib/mail/render/interpolate';
import { mailButton, mailLabel, mailParagraph, renderMailLayout, renderMailText, type MailLegal } from '@/lib/mail/render/layout';
import { renderOrderMail, type OrderMailData } from '@/lib/mail/render/order';
import { headingToHtml, headingToPlain, richTextToHtml, richTextToPlain } from '@/lib/mail/render/richText';
import { logger } from '@/lib/logger';

export const DEFAULT_FOOTER = DEFAULT_EMAIL_TEMPLATE.footer;

export type TemplateContent = {
  subject: string;
  preheader: string;
  heading: string;
  body: string;
  footer: string;
};
export type TemplateField = keyof TemplateContent;
export type TemplateGroup = 'order' | 'custom' | 'newsletter' | 'starter' | 'internal';

export type TemplateDefinition = {
  key: string;
  group: TemplateGroup;
  name: string;
  description: string;
  automation?: MailAutomationKey;
  placeholders: string[];
  fields: TemplateField[];
  defaults: TemplateContent;
  cta?: { label: string; urlVar: string };
  /** Campaign starters: the blocks a new campaign begins with. */
  starterBlocks?: (content: TemplateContent) => MailBlock[];
  sample: TemplateVars;
};

const EDITABLE: TemplateField[] = ['subject', 'preheader', 'heading', 'body', 'footer'];
const ORDER_PLACEHOLDERS = ['firstName', 'lastName', 'email', 'orderNumber', 'total', 'paymentMethod', 'carrier', 'trackingNumber', 'trackingUrl', 'trackUrl'];
const CUSTOM_PLACEHOLDERS = ['firstName', 'lastName', 'email', 'itemType'];
export const CAMPAIGN_PLACEHOLDERS = ['firstName', 'lastName', 'email', 'unsubscribeUrl'];

const orderSample: TemplateVars = { firstName: 'Ada' };
const customSample: TemplateVars = { firstName: 'Ada', lastName: 'Obi', email: 'ada@example.com', itemType: 'Dress', note: '' };

const orderTemplate = (
  key: string,
  name: string,
  description: string,
  automation: MailAutomationKey | undefined,
  defaults: Omit<TemplateContent, 'footer'> & { footer?: string },
): TemplateDefinition => ({
  key, group: 'order', name, description, automation,
  placeholders: ORDER_PLACEHOLDERS,
  fields: EDITABLE,
  defaults: { footer: DEFAULT_FOOTER, ...defaults },
  sample: orderSample,
});

const customTemplate = (
  key: string,
  name: string,
  description: string,
  automation: MailAutomationKey,
  defaults: Omit<TemplateContent, 'footer'>,
): TemplateDefinition => ({
  key, group: 'custom', name, description, automation,
  placeholders: CUSTOM_PLACEHOLDERS,
  fields: EDITABLE,
  defaults: { footer: DEFAULT_FOOTER, ...defaults },
  sample: customSample,
});

const starter = (
  key: string,
  name: string,
  description: string,
  defaults: Omit<TemplateContent, 'footer'>,
  blocks: (content: TemplateContent) => MailBlock[],
): TemplateDefinition => ({
  key, group: 'starter', name, description,
  placeholders: CAMPAIGN_PLACEHOLDERS,
  fields: EDITABLE,
  defaults: { footer: DEFAULT_FOOTER, ...defaults },
  starterBlocks: blocks,
  sample: { firstName: 'Ada', lastName: 'Obi', email: 'ada@example.com', unsubscribeUrl: 'https://zibara.store/newsletter/unsubscribe?token=sample' },
});

export const MAIL_TEMPLATES: TemplateDefinition[] = [
  orderTemplate('order-confirmed', 'Order confirmed', 'Sent as soon as a payment settles.', 'orderConfirmed', {
    subject: DEFAULT_EMAIL_TEMPLATE.subject,
    preheader: 'Your order is confirmed and the studio is preparing it.',
    heading: 'Order\nConfirmed',
    body: DEFAULT_EMAIL_TEMPLATE.intro,
  }),
  orderTemplate('order-processing', 'In the studio', 'Sent when admin moves a paid order to processing.', 'orderProcessing', {
    subject: 'Your ZIBARASTUDIO order is being made — {{orderNumber}}',
    preheader: 'Your pieces are being prepared in the studio.',
    heading: 'In the\nStudio',
    body: 'Good news, {{firstName|there}} — your order is now in the studio. Every piece is finished with intention, so it takes a little time to get right. We will email you again as soon as it ships.',
  }),
  orderTemplate('order-shipped', 'On its way', 'Sent when admin marks a paid order as shipped.', 'orderShipped', {
    subject: 'Your ZIBARASTUDIO order is on its way — {{orderNumber}}',
    preheader: 'Your pieces have left the studio.',
    heading: 'On Its\nWay',
    body: 'Your pieces have left the studio and are on their way to you, {{firstName|there}}. We hope they arrive in time for a night that matters.',
  }),
  orderTemplate('order-delivered', 'Delivered', 'Sent when admin marks a paid order as delivered.', 'orderDelivered', {
    subject: 'Your ZIBARASTUDIO order has arrived — {{orderNumber}}',
    preheader: 'We hope you love wearing it as much as we loved making it.',
    heading: 'Delivered',
    body: 'Your order has been marked as delivered. We hope you love wearing it as much as we loved making it. If anything isn\'t quite right, reply to this email and we will help.\n\nWe\'d love to see you in it — tag us on Instagram @zibarastudio.',
  }),
  orderTemplate('order-cancelled', 'Order cancelled', 'Sent when admin cancels a paid order.', 'orderCancelled', {
    subject: 'Your ZIBARASTUDIO order was cancelled — {{orderNumber}}',
    preheader: 'Your order has been cancelled.',
    heading: 'Order\nCancelled',
    body: 'Your order {{orderNumber}} has been cancelled. If you have paid and have questions about a refund, reply to this email and we will sort it out with you.',
  }),

  customTemplate('custom-order-received', 'Custom order received', 'Sent when a customer submits a custom order request.', 'customReceived', {
    subject: 'We received your custom order request',
    preheader: 'The atelier will review your request shortly.',
    heading: 'Request\nReceived',
    body: 'Thank you, {{firstName|there}}! We have received your custom {{itemType|order}} request and will review it shortly. We will be in touch about the details, pricing and timing.',
  }),
  customTemplate('custom-order-contacted', 'Custom order reviewed', 'Optional: sent when admin marks a custom order as contacted.', 'customContacted', {
    subject: 'We have reviewed your custom order request',
    preheader: 'We have reviewed your request and been in touch.',
    heading: 'We\'re\nOn It',
    body: 'Hi {{firstName|there}}, we have reviewed your custom {{itemType|order}} request and have been in touch. Please keep an eye on your inbox and phone for messages from us.',
  }),
  customTemplate('custom-order-in-progress', 'Custom order in progress', 'Sent when admin moves a custom order to in progress.', 'customInProgress', {
    subject: 'Your custom piece is being made',
    preheader: 'Your custom piece is now in the atelier.',
    heading: 'In\nProgress',
    body: 'Good news, {{firstName|there}} — your custom {{itemType|order}} is now being made in the atelier. We will let you know as soon as it is finished.',
  }),
  customTemplate('custom-order-completed', 'Custom order completed', 'Sent when admin marks a custom order as completed.', 'customCompleted', {
    subject: 'Your custom piece is finished',
    preheader: 'Your custom piece is ready.',
    heading: 'All\nDone',
    body: 'Your custom {{itemType|order}} is finished, {{firstName|there}}, and we can\'t wait for you to see it. We will be in touch to arrange delivery.',
  }),
  customTemplate('custom-order-cancelled', 'Custom order cancelled', 'Sent when admin cancels a custom order.', 'customCancelled', {
    subject: 'Your custom order request was cancelled',
    preheader: 'Your custom order request has been cancelled.',
    heading: 'Request\nCancelled',
    body: 'Hi {{firstName|there}}, your custom {{itemType|order}} request has been cancelled. If you think this is a mistake or want to talk it through, reply to this email.',
  }),

  {
    key: 'newsletter-confirm',
    group: 'newsletter',
    name: 'Confirm subscription',
    description: 'Double opt-in email. It only goes out when someone joins the newsletter.',
    placeholders: ['firstName', 'email', 'confirmUrl'],
    fields: EDITABLE,
    cta: { label: 'Confirm subscription', urlVar: 'confirmUrl' },
    defaults: {
      subject: 'Confirm your ZIBARASTUDIO subscription',
      preheader: 'One tap and you are on the list.',
      heading: 'One More\nStep',
      body: 'Tap the button below to confirm you would like updates from ZIBARASTUDIO — early access to new collections and special offers.\n\nIf you didn\'t sign up, just ignore this email and nothing else will happen.',
      footer: 'This link works for 7 days.',
    },
    sample: { firstName: 'Ada', email: 'ada@example.com', confirmUrl: 'https://zibara.store/newsletter/confirm?token=sample' },
  },
  {
    key: 'newsletter-welcome',
    group: 'newsletter',
    name: 'Welcome',
    description: 'Sent after someone confirms their newsletter subscription.',
    automation: 'newsletterWelcome',
    placeholders: ['firstName', 'email', 'shopUrl', 'unsubscribeUrl'],
    fields: EDITABLE,
    cta: { label: 'Shop now', urlVar: 'shopUrl' },
    defaults: {
      subject: 'Welcome to ZIBARASTUDIO',
      preheader: 'Early access to new collections, straight to your inbox.',
      heading: 'Welcome',
      body: 'You\'re on the list, {{firstName|friend}}! Expect exclusive updates, early access to new collections and special offers. For nights that matter — we\'re glad you\'re here.',
      footer: DEFAULT_FOOTER,
    },
    sample: { firstName: 'Ada', email: 'ada@example.com', shopUrl: 'https://zibara.store/shop', unsubscribeUrl: 'https://zibara.store/newsletter/unsubscribe?token=sample' },
  },

  starter('campaign-announcement', 'Announcement', 'A headline, a short message and a button.', {
    subject: 'News from ZIBARASTUDIO',
    preheader: 'Something new from our studio.',
    heading: 'Big\nNews',
    body: 'Hi {{firstName|there}}, we have something to share with you.\n\nTell your customers the news here.',
  }, (content) => [
    { type: 'heading', text: content.heading },
    { type: 'text', text: content.body },
    { type: 'button', label: 'Take a look', url: '/shop' },
  ]),
  starter('campaign-new-collection', 'New collection', 'Show off a new collection with products.', {
    subject: 'Our new collection is here',
    preheader: 'See it before everyone else.',
    heading: 'New\nCollection',
    body: 'Hi {{firstName|there}}, our newest pieces have just come off the hook. Be among the first to see them.',
  }, (content) => [
    { type: 'heading', text: content.heading },
    { type: 'text', text: content.body },
    { type: 'button', label: 'See the collection', url: '/collections' },
  ]),
  starter('campaign-offer', 'Offer with coupon', 'A promotion with a highlighted coupon code.', {
    subject: 'A little something for you',
    preheader: 'A treat from our studio to you.',
    heading: 'Just\nFor You',
    body: 'Hi {{firstName|there}}, here is a little thank you for being part of the ZIBARASTUDIO family. Use the code below at checkout.',
  }, (content) => [
    { type: 'heading', text: content.heading },
    { type: 'text', text: content.body },
    { type: 'coupon', code: 'YOURCODE', text: 'Your code' },
    { type: 'button', label: 'Shop now', url: '/shop' },
  ]),
  starter('campaign-letter', 'Plain letter', 'A simple personal note with no images.', {
    subject: 'A note from ZIBARASTUDIO',
    preheader: 'A short note from our studio.',
    heading: 'From The\nStudio',
    body: 'Dear {{firstName|friend}},\n\nWrite your note here.\n\nWith love,\nZIBARASTUDIO',
  }, (content) => [
    { type: 'heading', text: content.heading },
    { type: 'text', text: content.body },
  ]),

  {
    key: 'owner-order-alert',
    group: 'internal',
    name: 'New order alert',
    description: 'Tells the shop owner about each paid order, with the buyer\'s contact details.',
    automation: 'ownerOrderAlert',
    placeholders: ['orderNumber', 'total', 'firstName', 'lastName'],
    fields: ['subject'],
    defaults: { subject: DEFAULT_ALERT_SUBJECT, preheader: '', heading: 'New Paid\nOrder', body: '', footer: '' },
    sample: {},
  },
  {
    key: 'owner-campaign-report',
    group: 'internal',
    name: 'Campaign report',
    description: 'Tells the shop owner when a campaign finishes or pauses itself.',
    automation: 'ownerCampaignReport',
    placeholders: ['campaignName', 'summary', 'adminUrl'],
    fields: ['subject', 'body'],
    cta: { label: 'Open campaign', urlVar: 'adminUrl' },
    defaults: {
      subject: 'Campaign update: {{campaignName}}',
      preheader: '',
      heading: 'Campaign\nUpdate',
      body: '{{summary}}',
      footer: '',
    },
    sample: { campaignName: 'Summer drop', summary: 'Finished. 3,790 sent, 12 failed, 10 skipped.', adminUrl: 'https://zibara.store/admin/mail/campaigns' },
  },
];

const TEMPLATE_BY_KEY = new Map(MAIL_TEMPLATES.map((definition) => [definition.key, definition]));

export function getTemplateDefinition(key: string): TemplateDefinition | undefined {
  return TEMPLATE_BY_KEY.get(key);
}

export function validateTemplateContent(key: string, content: Partial<TemplateContent>): string | null {
  const definition = getTemplateDefinition(key);
  if (!definition) return 'Unknown template.';
  for (const field of definition.fields) {
    const value = content[field];
    if (typeof value !== 'string') continue;
    const unknown = unknownPlaceholders(value, definition.placeholders);
    if (unknown.length) return `Unknown placeholder {{${unknown[0]}}} in ${field}. Available: ${definition.placeholders.map((name) => `{{${name}}}`).join(', ')}.`;
  }
  return null;
}

const LEGACY_RECEIPT_KEYS: Record<string, TemplateField> = {
  email_order_subject: 'subject',
  email_order_intro: 'body',
  email_order_footer: 'footer',
};

// Receipt wording an admin saved on the old Email Templates page still counts
// until it is edited here, so nothing is lost even before the migration runs.
async function legacyReceiptContent(): Promise<Partial<TemplateContent>> {
  const docs = await SiteContent.find({ key: { $in: Object.keys(LEGACY_RECEIPT_KEYS) } }).lean() as Array<{ key: string; value: unknown }>;
  const content: Partial<TemplateContent> = {};
  for (const doc of docs) {
    if (typeof doc.value === 'string' && doc.value.trim()) content[LEGACY_RECEIPT_KEYS[doc.key]] = doc.value;
  }
  return content;
}

export async function loadTemplateContent(key: string): Promise<TemplateContent> {
  const definition = getTemplateDefinition(key);
  if (!definition) throw new Error(`Unknown mail template: ${key}`);
  try {
    await connectDB();
    const override = await MailTemplate.findOne({ key }).lean() as Partial<TemplateContent> | null;
    const legacy = key === 'order-confirmed' && !override ? await legacyReceiptContent() : {};
    const merged = { ...definition.defaults, ...legacy };
    for (const field of definition.fields) {
      if (typeof override?.[field] === 'string') merged[field] = override[field] as string;
    }
    return merged;
  } catch (error) {
    // A database hiccup must not stop an order email, so it falls back to the
    // default wording rather than losing the email.
    logger.warn('mail.template_load_failed', { key, error: error instanceof Error ? error.message : String(error) });
    return { ...definition.defaults };
  }
}

export type BuiltMail = { subject: string; html: string; text: string };

export type TemplateData = {
  vars?: TemplateVars;
  order?: OrderMailData;
  alert?: OrderAlert;
  note?: string;
  legal?: MailLegal;
};

function renderGenericMail(definition: TemplateDefinition, content: TemplateContent, data: TemplateData): BuiltMail {
  const vars = data.vars ?? {};
  const subject = sanitizeHeaderValue(interpolateText(content.subject, vars));
  const ctaUrl = definition.cta ? String(vars[definition.cta.urlVar] ?? '') : '';
  const note = data.note?.trim();
  const legal = data.legal ? {
    ...data.legal,
    unsubscribeUrl: data.legal.unsubscribeUrl ? escapeHtml(data.legal.unsubscribeUrl) : undefined,
  } : undefined;

  const html = renderMailLayout({
    subject,
    preheader: content.preheader ? interpolateText(content.preheader, vars) : undefined,
    eyebrow: definition.group === 'internal' ? 'ADMIN ALERT' : undefined,
    headingHtml: headingToHtml(interpolateText(content.heading, vars)),
    contentHtml: `
      ${mailParagraph(interpolateHtml(richTextToHtml(content.body), vars))}
      ${note ? `${mailLabel('A note from us')}${mailParagraph(escapeHtml(note).replace(/\n/g, '<br/>'))}` : ''}
      ${definition.cta && ctaUrl ? mailButton(definition.cta.label, escapeHtml(ctaUrl)) : ''}
      <div style="height:16px;line-height:16px;font-size:0;">&nbsp;</div>`,
    footerHtml: content.footer ? interpolateHtml(richTextToHtml(content.footer), vars) : undefined,
    legal,
  });

  const text = renderMailText({
    heading: headingToPlain(interpolateText(content.heading, vars)).toUpperCase(),
    lines: [
      interpolateText(richTextToPlain(content.body), vars),
      ...(note ? ['', 'A note from us:', note] : []),
      ...(definition.cta && ctaUrl ? ['', `${definition.cta.label}: ${ctaUrl}`] : []),
    ],
    footer: content.footer ? interpolateText(richTextToPlain(content.footer), vars) : undefined,
    legal: data.legal,
  });

  return { subject, html, text };
}

/** Every template is rendered here, including previews, so they can't drift. */
export function buildTemplateMail(key: string, data: TemplateData, content: TemplateContent): BuiltMail {
  const definition = getTemplateDefinition(key);
  if (!definition) throw new Error(`Unknown mail template: ${key}`);

  if (key === 'order-confirmed') {
    if (!data.order) throw new Error('order-confirmed needs order data.');
    return buildOrderReceiptHtml(data.order, {
      subject: content.subject, intro: content.body, footer: content.footer, heading: content.heading, preheader: content.preheader,
    });
  }
  if (definition.group === 'order') {
    if (!data.order) throw new Error(`${key} needs order data.`);
    return renderOrderMail(data.order, content);
  }
  if (key === 'owner-order-alert') {
    if (!data.alert) throw new Error('owner-order-alert needs order data.');
    return buildOrderAlertHtml(data.alert, content.subject);
  }
  if (definition.group === 'starter') {
    const blocks = definition.starterBlocks!(content);
    const snapshot = renderCampaignSnapshot({
      subject: content.subject, preheader: content.preheader, blocks, footer: content.footer,
      postalAddress: data.legal?.postalAddress,
    });
    const vars = { ...definition.sample, ...data.vars };
    return {
      subject: sanitizeHeaderValue(interpolateText(snapshot.subject, vars)),
      html: interpolateHtml(snapshot.html, vars),
      text: interpolateText(snapshot.text, vars),
    };
  }
  return renderGenericMail(definition, content, data);
}

const SAMPLE_ORDER: OrderMailData = {
  orderNumber: 'CRL-PREVIEW-0000',
  customer: { firstName: 'Ada', lastName: 'Obi', email: 'ada@example.com' },
  items: [
    { name: 'Midnight Column Dress', quantity: 1, price: 85000, size: 'M', color: 'Oxblood' },
    { name: 'Boho Wrap Top', quantity: 1, price: 55000, size: 'S' },
  ],
  total: 140000,
  currency: 'NGN',
  currencyDigits: 0,
  paymentMethod: 'Paystack',
};

/** Believable data for previews and test sends. */
export function sampleTemplateData(key: string, postalAddress?: string): TemplateData {
  const definition = getTemplateDefinition(key);
  if (!definition) throw new Error(`Unknown mail template: ${key}`);
  if (definition.group === 'order') {
    return {
      order: {
        ...SAMPLE_ORDER,
        ...(key === 'order-shipped' ? { tracking: { carrier: 'Your carrier', number: 'TRK-123456', url: 'https://zibara.store/order-tracking' } } : {}),
      },
    };
  }
  if (key === 'owner-order-alert') {
    return {
      alert: {
        ...SAMPLE_ORDER,
        customer: { ...SAMPLE_ORDER.customer, phone: '+2348000000000', address: '12 Yarn Street', city: 'Lagos', state: 'Lagos', country: 'Nigeria' },
        createdAt: new Date('2026-01-15T10:30:00Z'),
      },
    };
  }
  const marketing = definition.group === 'starter' || key === 'newsletter-welcome';
  return {
    vars: definition.sample,
    legal: marketing ? { unsubscribeUrl: String(definition.sample.unsubscribeUrl), postalAddress } : undefined,
  };
}

export type CampaignContent = {
  subject: string;
  preheader?: string;
  blocks: MailBlock[];
  footer?: string;
  postalAddress?: string;
};

/**
 * Renders a campaign once, with its recipient placeholders left in place. Each
 * recipient's copy is then only a substitution over this frozen text, which is
 * what makes a retry byte-identical for the idempotency key.
 */
export function renderCampaignSnapshot(campaign: CampaignContent): BuiltMail {
  // A leading heading block becomes the big display heading.
  const [first, ...rest] = campaign.blocks;
  const leadingHeading = first?.type === 'heading' ? first : null;
  const blocks = leadingHeading ? rest : campaign.blocks;
  const { html: blocksHtml, lines } = renderBlocks(blocks);
  const footer = campaign.footer ?? DEFAULT_FOOTER;

  return {
    subject: sanitizeHeaderValue(campaign.subject),
    html: renderMailLayout({
      subject: campaign.subject,
      preheader: campaign.preheader || undefined,
      headingHtml: leadingHeading ? headingToHtml(leadingHeading.text) : undefined,
      contentHtml: `${blocksHtml}<div style="height:24px;line-height:24px;font-size:0;">&nbsp;</div>`,
      footerHtml: footer ? richTextToHtml(footer) : undefined,
      legal: { unsubscribeUrl: '{{unsubscribeUrl}}', postalAddress: campaign.postalAddress },
    }),
    text: renderMailText({
      heading: leadingHeading ? headingToPlain(leadingHeading.text).toUpperCase() : undefined,
      lines,
      footer: footer ? richTextToPlain(footer) : undefined,
      legal: { unsubscribeUrl: '{{unsubscribeUrl}}', postalAddress: campaign.postalAddress },
    }),
  };
}

export const newsletterUrls = (token: string) => ({
  unsubscribeUrl: `${publicSiteUrl()}/newsletter/unsubscribe?token=${encodeURIComponent(token)}`,
  oneClickUrl: `${publicSiteUrl()}/api/newsletter/unsubscribe?token=${encodeURIComponent(token)}`,
});

// The two headers Gmail and Yahoo expect on bulk mail. The URL does the work on
// a POST with no session, which is what one-click unsubscribe means.
export const unsubscribeHeaders = (oneClickUrl: string): Record<string, string> => ({
  'List-Unsubscribe': `<${oneClickUrl}>`,
  'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
});
