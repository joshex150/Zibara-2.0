import { formatMoney } from '@/lib/money';
import { escapeHtml, interpolateText, sanitizeHeaderValue } from '@/lib/mail/render/interpolate';
import { MAIL_COLORS, mailLabel, renderMailLayout } from '@/lib/mail/render/layout';
import { renderOrderMail, type OrderMailData } from '@/lib/mail/render/order';

export type OrderReceiptItem = {
  name: string;
  quantity: number;
  price: number;
  discount?: number;
  size?: string;
  color?: string;
};

export type OrderReceipt = OrderMailData & {
  subtotal?: number;
  productDiscount?: number;
  couponDiscount?: number;
  expressFee?: number;
  shipping?: number;
};

export type OrderAlert = {
  orderNumber: string;
  customer: {
    firstName: string;
    lastName: string;
    email: string;
    phone?: string;
    instagram?: string;
    address?: string;
    city?: string;
    state?: string;
    country?: string;
    zipCode?: string;
  };
  items: OrderReceiptItem[];
  total: number;
  currency: string;
  currencyDigits?: number;
  couponCode?: string;
  express?: boolean;
  paymentMethod?: string;
  createdAt?: Date | string;
};

export type EmailTemplateData = {
  subject: string;
  intro: string;
  footer: string;
  heading?: string;
  preheader?: string;
};

// Every paid order also alerts the shop owner. Defaults to the studio inbox
// but stays overridable so the destination isn't pinned in code.
export const ownerAlertAddress = () => process.env.OWNER_ALERT_EMAIL?.trim() || 'studio@zibara.store';

export const DEFAULT_EMAIL_TEMPLATE: EmailTemplateData = {
  subject: 'Your ZIBARASTUDIO order — {{orderNumber}}',
  intro:
    'Thank you for your order. We are preparing your pieces with care and will notify you once they ship.',
  footer:
    'Questions? Reply to this email or visit zibara.store/contact — we respond within 24 hours.',
};

export const buildOrderReceiptHtml = (
  order: OrderReceipt,
  tpl: EmailTemplateData = DEFAULT_EMAIL_TEMPLATE,
): { subject: string; html: string; text: string } => renderOrderMail(order, {
  subject: tpl.subject,
  preheader: tpl.preheader ?? 'Your order is confirmed and the studio is preparing it.',
  heading: tpl.heading ?? 'Order\nConfirmed',
  body: tpl.intro,
  footer: tpl.footer,
}, { totalLabel: 'Total Paid', showPayment: true });

export const DEFAULT_ALERT_SUBJECT = 'New order {{orderNumber}} — {{total}}';

// Owner-facing new-order alert. Unlike the customer receipt this carries the
// buyer's contact details and shipping address so the order can be actioned.
export const buildOrderAlertHtml = (
  order: OrderAlert,
  subjectTemplate: string = DEFAULT_ALERT_SUBJECT,
): { subject: string; html: string; text: string } => {
  const { ink, body, hairline, rule } = MAIL_COLORS;
  const formatCurrency = (amount: number) => `${formatMoney(amount, order.currency, order.currencyDigits)} ${order.currency}`;
  const fullName = `${order.customer.firstName} ${order.customer.lastName}`.trim();
  const subject = sanitizeHeaderValue(interpolateText(subjectTemplate, { orderNumber: order.orderNumber, total: formatCurrency(order.total), firstName: order.customer.firstName, lastName: order.customer.lastName }));
  const placedAt = order.createdAt ? new Date(order.createdAt) : new Date();
  const addressLines = [
    order.customer.address,
    [order.customer.city, order.customer.state].filter(Boolean).join(', '),
    [order.customer.country, order.customer.zipCode].filter(Boolean).join(' '),
  ].map((line) => String(line ?? '').trim()).filter(Boolean);

  const detailRow = (label: string, value: string) => `
    <tr>
      <td style="padding:6px 0;font-family:monospace;font-size:10px;letter-spacing:0.12em;text-transform:uppercase;color:rgba(239,239,201,0.55);white-space:nowrap;vertical-align:top;">${escapeHtml(label)}</td>
      <td style="padding:6px 0 6px 20px;font-family:monospace;font-size:12px;color:${body};">${value}</td>
    </tr>`;

  const itemRows = order.items
    .map((item) => {
      const meta = [item.size ? `Size: ${escapeHtml(item.size)}` : '', item.color ? `Color: ${escapeHtml(item.color)}` : '']
        .filter(Boolean)
        .join(' &nbsp;·&nbsp; ');
      return `
        <tr>
          <td style="padding:14px 0;border-bottom:1px solid ${hairline};">
            <p style="margin:0 0 4px 0;font-family:monospace;font-size:11px;letter-spacing:0.1em;text-transform:uppercase;color:${ink};">${escapeHtml(item.name)}</p>
            ${meta ? `<p style="margin:0 0 4px 0;font-family:monospace;font-size:10px;color:${body};">${meta}</p>` : ''}
            <p style="margin:0;font-family:monospace;font-size:10px;color:${body};">Qty: ${escapeHtml(item.quantity)} &nbsp;·&nbsp; ${escapeHtml(formatCurrency(item.price * item.quantity))}</p>
          </td>
        </tr>`;
    })
    .join('');

  const contactValue = (value: string) => `<a href="mailto:${escapeHtml(value)}" style="color:${ink};">${escapeHtml(value)}</a>`;
  const phoneValue = order.customer.phone ? `<a href="tel:${escapeHtml(order.customer.phone)}" style="color:${ink};">${escapeHtml(order.customer.phone)}</a>` : '—';
  const instagram = order.customer.instagram;
  const instagramValue = instagram ? `<a href="https://www.instagram.com/${encodeURIComponent(instagram)}/" style="color:${ink};">@${escapeHtml(instagram)}</a>` : '';

  const html = renderMailLayout({
    subject,
    eyebrow: 'ADMIN ALERT',
    headingHtml: 'New Paid<br/>Order',
    contentHtml: `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
        ${detailRow('Order', escapeHtml(order.orderNumber))}
        ${detailRow('Placed', escapeHtml(placedAt.toISOString().replace('T', ' ').slice(0, 16) + ' UTC'))}
        ${detailRow('Customer', escapeHtml(fullName))}
        ${detailRow('Email', contactValue(order.customer.email))}
        ${detailRow('Phone', phoneValue)}
        ${instagramValue ? detailRow('Instagram', instagramValue) : ''}
        ${addressLines.length ? detailRow('Ship to', addressLines.map(escapeHtml).join('<br/>')) : ''}
        ${order.couponCode ? detailRow('Coupon', escapeHtml(order.couponCode)) : ''}
        ${order.express ? detailRow('Express', 'Yes — expedited production requested') : ''}
        ${order.paymentMethod ? detailRow('Payment', escapeHtml(order.paymentMethod)) : ''}
      </table>
      ${mailLabel('Items')}
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${itemRows}</table>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:20px 0 48px;border-top:1px solid ${rule};">
        <tr>
          <td style="padding:20px 0 0;font-family:monospace;font-size:10px;letter-spacing:0.3em;text-transform:uppercase;color:rgba(239,239,201,0.5);">Total Paid</td>
          <td align="right" style="padding:20px 0 0;font-family:monospace;font-size:15px;color:${ink};">${escapeHtml(formatCurrency(order.total))}</td>
        </tr>
      </table>`,
    footerHtml: 'Manage this order in the admin dashboard.',
  });

  const text = [
    `ZIBARASTUDIO — NEW PAID ORDER`,
    ``,
    `Order: ${order.orderNumber}`,
    `Placed: ${placedAt.toISOString().replace('T', ' ').slice(0, 16)} UTC`,
    `Customer: ${fullName}`,
    `Email: ${order.customer.email}`,
    `Phone: ${order.customer.phone || '—'}`,
    instagram ? `Instagram: @${instagram}` : '',
    addressLines.length ? `Ship to: ${addressLines.join(', ')}` : '',
    order.couponCode ? `Coupon: ${order.couponCode}` : '',
    order.express ? `Express: Yes` : '',
    order.paymentMethod ? `Payment: ${order.paymentMethod}` : '',
    ``,
    `Items:`,
    ...order.items.map((item) => {
      const meta = [item.size && `Size: ${item.size}`, item.color && `Color: ${item.color}`].filter(Boolean).join(' · ');
      return `  - ${item.name} × ${item.quantity}${meta ? ` (${meta})` : ''} — ${formatCurrency(item.price * item.quantity)}`;
    }),
    ``,
    `Total Paid: ${formatCurrency(order.total)}`,
  ]
    .filter((line) => line !== '')
    .join('\n');

  return { subject, html, text };
};
