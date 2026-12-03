import { publicSiteUrl } from '@/lib/env';
import { escapeHtml } from '@/lib/mail/render/interpolate';

// ZIBARASTUDIO's receipt palette: cream type on near-black, as on the site.
export const MAIL_COLORS = {
  page: '#030303',
  band: '#0a0806',
  ink: '#EFEFC9',
  body: 'rgba(239,239,201,0.78)',
  faint: 'rgba(239,239,201,0.5)',
  rule: 'rgba(239,239,201,0.14)',
  hairline: 'rgba(239,239,201,0.08)',
};

const { page, band, ink, body, faint, rule } = MAIL_COLORS;
const PADDING = '40px';

export type MailLegal = {
  unsubscribeUrl?: string;
  postalAddress?: string;
};

export type MailLayoutInput = {
  subject: string;
  preheader?: string;
  /** Already-safe HTML. Use <br/> for the two-line stacked headings. */
  headingHtml?: string;
  /** Already-safe HTML for the small line under the heading. */
  metaHtml?: string;
  /** Already-safe HTML for everything between heading and footer. */
  contentHtml: string;
  /** Already-safe HTML for the footer message. */
  footerHtml?: string;
  legal?: MailLegal;
  eyebrow?: string;
};

export const mailLabel = (text: string) =>
  `<p style="margin:32px 0 0;font-family:monospace;font-size:9px;letter-spacing:0.5em;text-transform:uppercase;color:rgba(239,239,201,0.45);">${escapeHtml(text)}</p>`;

export const mailRule = () =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="border-top:1px solid ${rule};font-size:0;line-height:0;">&nbsp;</td></tr></table>`;

export const mailButton = (label: string, hrefHtml: string) => `
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 40px;">
    <tr><td style="background:${ink};">
      <a href="${hrefHtml}" style="display:inline-block;padding:14px 28px;font-family:monospace;font-size:11px;font-weight:bold;letter-spacing:0.25em;text-transform:uppercase;color:#030303;text-decoration:none;">${escapeHtml(label)}</a>
    </td></tr>
  </table>`;

export const mailParagraph = (html: string, marginBottom = 40) =>
  `<p style="margin:0 0 ${marginBottom}px;font-family:monospace;font-size:13px;line-height:1.85;color:${body};">${html}</p>`;

// Keeps the look of the original receipt, on a 600px column that holds together
// on a phone, where the old full-width layout with 56px gutters did not.
export function renderMailLayout(input: MailLayoutInput): string {
  const unsubscribe = input.legal?.unsubscribeUrl
    ? `<p style="margin:0 0 8px;font-family:monospace;font-size:10px;line-height:1.7;color:${ink};">You're receiving this because you joined us or shopped with us. <a href="${input.legal.unsubscribeUrl}" style="color:${ink};">Unsubscribe</a></p>`
    : '';
  const postal = input.legal?.postalAddress?.trim()
    ? `<p style="margin:0 0 24px;font-family:monospace;font-size:10px;line-height:1.7;color:rgba(239,239,201,0.6);">${escapeHtml(input.legal.postalAddress).replace(/\n/g, '<br/>')}</p>`
    : (unsubscribe ? '<div style="height:16px;line-height:16px;font-size:0;">&nbsp;</div>' : '');
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1.0"/>
  <meta name="color-scheme" content="dark"/>
  <meta name="supported-color-schemes" content="dark"/>
  <title>${escapeHtml(input.subject)}</title>
  <style>
    @media only screen and (max-width:600px) {
      .mail-pad { padding-left:24px !important; padding-right:24px !important; }
      .mail-heading { font-size:30px !important; letter-spacing:0.18em !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background:${page};color:${ink};-webkit-text-size-adjust:100%;mso-line-height-rule:exactly;">
  ${input.preheader ? `<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;color:${page};font-size:1px;line-height:1px;">${escapeHtml(input.preheader)}</div>` : ''}
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${page};">
    <tr>
      <td align="center" style="padding:0;">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;">
          <tr>
            <td class="mail-pad" style="padding:36px ${PADDING} 32px;background:${band};">
              <a href="${escapeHtml(publicSiteUrl())}" style="margin:0;font-family:monospace;font-size:9px;letter-spacing:0.45em;text-transform:uppercase;color:${ink};text-decoration:none;">ZIBARASTUDIO${input.eyebrow ? ` &nbsp;·&nbsp; ${escapeHtml(input.eyebrow)}` : ''}</a>
            </td>
          </tr>
          <tr>
            <td class="mail-pad" style="padding:56px ${PADDING} 0;">
              ${input.headingHtml ? `<h1 class="mail-heading" style="margin:0 0 ${input.metaHtml ? '8px' : '40px'};font-family:'Cormorant Garamond',Georgia,'Times New Roman',serif;font-weight:300;font-size:38px;letter-spacing:0.26em;text-transform:uppercase;color:${ink};line-height:1.15;">${input.headingHtml}</h1>` : ''}
              ${input.metaHtml ? `<p style="margin:0 0 40px;font-family:monospace;font-size:10px;letter-spacing:0.3em;text-transform:uppercase;color:${faint};">${input.metaHtml}</p>` : ''}
              ${input.contentHtml}
            </td>
          </tr>
          <tr>
            <td class="mail-pad" style="padding:36px ${PADDING} 48px;background:${band};">
              ${input.footerHtml ? `<p style="margin:0 0 24px;font-family:monospace;font-size:11px;line-height:1.8;color:${ink};">${input.footerHtml}</p>` : ''}
              ${unsubscribe}${postal}
              <p style="margin:0;font-family:monospace;font-size:9px;letter-spacing:0.4em;text-transform:uppercase;color:rgba(239,239,201,0.45);">ZIBARASTUDIO &nbsp;·&nbsp; AFRO-FUTURIST LUXURY</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function renderMailText(parts: {
  heading?: string;
  meta?: string;
  lines: string[];
  footer?: string;
  legal?: MailLegal;
}): string {
  return [
    'ZIBARASTUDIO',
    '',
    ...(parts.heading ? [parts.heading, ''] : []),
    ...(parts.meta ? [parts.meta, ''] : []),
    ...parts.lines,
    ...(parts.footer ? ['', parts.footer] : []),
    ...(parts.legal?.unsubscribeUrl ? ['', `Unsubscribe: ${parts.legal.unsubscribeUrl}`] : []),
    ...(parts.legal?.postalAddress?.trim() ? ['', parts.legal.postalAddress.trim()] : []),
    '',
    'ZIBARASTUDIO — Afro-futurist luxury',
  ].join('\n');
}
