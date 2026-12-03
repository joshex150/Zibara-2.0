import { publicSiteUrl } from '@/lib/env';
import { formatMoney } from '@/lib/money';
import { escapeHtml, interpolateHtml, interpolateText, sanitizeHeaderValue, type TemplateVars } from '@/lib/mail/render/interpolate';
import { MAIL_COLORS, mailButton, mailLabel, mailParagraph, mailRule, renderMailLayout, renderMailText } from '@/lib/mail/render/layout';
import { headingToHtml, headingToPlain, richTextToHtml, richTextToPlain } from '@/lib/mail/render/richText';

export type OrderMailItem = {
  name: string;
  quantity: number;
  price: number;
  discount?: number;
  size?: string;
  color?: string;
};

export type OrderMailData = {
  orderNumber: string;
  customer: { firstName: string; lastName: string; email: string };
  items: OrderMailItem[];
  total: number;
  currency: string;
  currencyDigits?: number;
  paymentMethod?: string;
  tracking?: { carrier?: string; number?: string; url?: string };
  note?: string;
};

export type OrderMailContent = {
  subject: string;
  preheader?: string;
  heading: string;
  body: string;
  footer: string;
};

const { ink, body, faint, hairline, rule } = MAIL_COLORS;

export const orderTrackingUrl = (orderNumber: string, email: string) =>
  `${publicSiteUrl()}/order-tracking?orderNumber=${encodeURIComponent(orderNumber)}&email=${encodeURIComponent(email)}`;

export function orderMailVars(order: OrderMailData): TemplateVars {
  return {
    orderNumber: order.orderNumber,
    firstName: order.customer.firstName,
    lastName: order.customer.lastName,
    email: order.customer.email,
    total: `${formatMoney(order.total, order.currency, order.currencyDigits)} ${order.currency}`,
    paymentMethod: order.paymentMethod ?? '',
    carrier: order.tracking?.carrier ?? '',
    trackingNumber: order.tracking?.number ?? '',
    trackingUrl: order.tracking?.url ?? '',
    trackUrl: orderTrackingUrl(order.orderNumber, order.customer.email),
  };
}

export function renderOrderMail(
  order: OrderMailData,
  content: OrderMailContent,
  options: { totalLabel?: string; showPayment?: boolean } = {},
): { subject: string; html: string; text: string } {
  const money = (amount: number) => `${formatMoney(amount, order.currency, order.currencyDigits)} ${order.currency}`;
  const vars = orderMailVars(order);
  const totalLabel = options.totalLabel ?? 'Order Total';
  const subject = sanitizeHeaderValue(interpolateText(content.subject, vars));

  const itemRows = order.items.map((item) => {
    const meta = [item.size ? `Size: ${escapeHtml(item.size)}` : '', item.color ? `Color: ${escapeHtml(item.color)}` : '']
      .filter(Boolean)
      .join(' &nbsp;·&nbsp; ');
    return `
      <tr>
        <td style="padding:20px 0;border-bottom:1px solid ${hairline};">
          <p style="margin:0 0 4px 0;font-family:monospace;font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:${ink};">${escapeHtml(item.name)}</p>
          ${meta ? `<p style="margin:0 0 4px 0;font-family:monospace;font-size:10px;color:${body};">${meta}</p>` : ''}
          <p style="margin:0;font-family:monospace;font-size:10px;color:${body};">Qty: ${escapeHtml(item.quantity)} &nbsp;·&nbsp; ${escapeHtml(money(item.price * item.quantity))}</p>
        </td>
      </tr>`;
  }).join('');

  const tracking = order.tracking;
  const hasTracking = Boolean(tracking?.carrier || tracking?.number || tracking?.url);
  const trackingLink = tracking?.url && /^https?:\/\//i.test(tracking.url) ? tracking.url : '';
  const trackingHtml = hasTracking ? `
    ${mailLabel('Tracking')}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:12px 0 32px;">
      ${tracking?.carrier ? `<tr><td style="padding:3px 0;font-family:monospace;font-size:12px;color:${body};">Carrier: ${escapeHtml(tracking.carrier)}</td></tr>` : ''}
      ${tracking?.number ? `<tr><td style="padding:3px 0;font-family:monospace;font-size:12px;color:${body};">Tracking number: ${escapeHtml(tracking.number)}</td></tr>` : ''}
      ${trackingLink ? `<tr><td style="padding:3px 0;font-family:monospace;font-size:12px;"><a href="${escapeHtml(trackingLink)}" style="color:${ink};">Follow your parcel</a></td></tr>` : ''}
    </table>` : '';

  const noteHtml = order.note?.trim() ? `
    ${mailLabel('A note from us')}
    <p style="margin:12px 0 32px;font-family:monospace;font-size:12px;line-height:1.85;color:${body};">${escapeHtml(order.note).replace(/\n/g, '<br/>')}</p>` : '';

  const contentHtml = `
    ${mailParagraph(interpolateHtml(richTextToHtml(content.body), vars))}
    ${mailButton('Track your order', escapeHtml(vars.trackUrl))}
    ${noteHtml}
    ${trackingHtml}
    ${mailRule()}
    ${mailLabel('Order Details')}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${itemRows}</table>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:32px 0 56px;border-top:1px solid ${rule};">
      <tr>
        <td style="padding:24px 0 0;font-family:monospace;font-size:10px;letter-spacing:0.3em;text-transform:uppercase;color:${faint};">${escapeHtml(totalLabel)}</td>
        <td align="right" style="padding:24px 0 0;font-family:monospace;font-size:15px;color:${ink};">${escapeHtml(money(order.total))}</td>
      </tr>
      ${options.showPayment && order.paymentMethod ? `<tr><td colspan="2" style="padding-top:6px;font-family:monospace;font-size:9px;letter-spacing:0.3em;text-transform:uppercase;color:rgba(239,239,201,0.4);">Via ${escapeHtml(order.paymentMethod)}</td></tr>` : ''}
    </table>`;

  const html = renderMailLayout({
    subject,
    preheader: content.preheader ? interpolateText(content.preheader, vars) : undefined,
    headingHtml: headingToHtml(interpolateText(content.heading, vars)),
    metaHtml: `Hi ${escapeHtml(order.customer.firstName)} — ${escapeHtml(order.orderNumber)}`,
    contentHtml,
    footerHtml: interpolateHtml(richTextToHtml(content.footer), vars),
  });

  const itemLines = order.items.map((item) => {
    const meta = [item.size && `Size: ${item.size}`, item.color && `Color: ${item.color}`].filter(Boolean).join(' · ');
    return `${item.name} × ${item.quantity}${meta ? ` (${meta})` : ''} — ${money(item.price * item.quantity)}`;
  });

  const text = renderMailText({
    heading: headingToPlain(interpolateText(content.heading, vars)).toUpperCase(),
    meta: `Hi ${order.customer.firstName},`,
    lines: [
      interpolateText(richTextToPlain(content.body), vars),
      '',
      `Track your order: ${vars.trackUrl}`,
      ...(order.note?.trim() ? ['', 'A note from us:', order.note.trim()] : []),
      ...(hasTracking ? [
        '',
        ...(tracking?.carrier ? [`Carrier: ${tracking.carrier}`] : []),
        ...(tracking?.number ? [`Tracking number: ${tracking.number}`] : []),
        ...(trackingLink ? [`Follow your parcel: ${trackingLink}`] : []),
      ] : []),
      '',
      `ORDER: ${order.orderNumber}`,
      '',
      ...itemLines,
      '',
      `${totalLabel}: ${money(order.total)}`,
      ...(options.showPayment && order.paymentMethod ? [`Payment: ${order.paymentMethod}`] : []),
    ],
    footer: interpolateText(richTextToPlain(content.footer), vars),
  });

  return { subject, html, text };
}
