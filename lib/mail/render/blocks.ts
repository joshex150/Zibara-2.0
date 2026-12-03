import { publicSiteUrl } from '@/lib/env';
import { escapeHtml } from '@/lib/mail/render/interpolate';
import { MAIL_COLORS, mailButton, mailParagraph, mailRule } from '@/lib/mail/render/layout';
import { headingToHtml, headingToPlain, richTextToHtml, richTextToPlain, safeMailUrl } from '@/lib/mail/render/richText';

export type MailBlock =
  | { type: 'heading'; text: string }
  | { type: 'text'; text: string }
  | { type: 'image'; url: string; alt?: string; link?: string }
  | { type: 'button'; label: string; url: string }
  | { type: 'divider' }
  | { type: 'coupon'; code: string; text?: string }
  // No price: the store is multi-currency and a contact's currency isn't known.
  | { type: 'product'; productId?: string; name: string; image?: string; url: string };

const { ink, band } = MAIL_COLORS;

function blockToHtml(block: MailBlock): string {
  switch (block.type) {
    case 'heading':
      return `<h2 style="margin:0 0 20px;font-family:Georgia,'Times New Roman',serif;font-weight:300;font-size:22px;letter-spacing:0.14em;text-transform:uppercase;color:${ink};line-height:1.3;">${headingToHtml(block.text)}</h2>`;
    case 'text':
      return mailParagraph(richTextToHtml(block.text), 28);
    case 'image': {
      const src = safeMailUrl(block.url);
      if (!src) return '';
      const image = `<img src="${escapeHtml(src)}" alt="${escapeHtml(block.alt || '')}" width="520" style="display:block;width:100%;max-width:520px;height:auto;border:0;margin:0 0 28px;"/>`;
      const link = block.link ? safeMailUrl(block.link) : null;
      return link ? `<a href="${escapeHtml(link)}">${image}</a>` : image;
    }
    case 'button': {
      const url = safeMailUrl(block.url);
      return url ? mailButton(block.label, escapeHtml(url)) : '';
    }
    case 'divider':
      return `<div style="margin:12px 0 32px;">${mailRule()}</div>`;
    case 'coupon':
      return `
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 32px;background:${band};">
          <tr><td align="center" style="padding:28px 16px;">
            ${block.text ? `<p style="margin:0 0 10px;font-family:monospace;font-size:11px;letter-spacing:0.08em;color:${ink};">${richTextToHtml(block.text)}</p>` : ''}
            <p style="margin:0;font-family:monospace;font-size:20px;font-weight:bold;letter-spacing:0.3em;color:${ink};">${escapeHtml(block.code)}</p>
          </td></tr>
        </table>`;
    case 'product': {
      const url = safeMailUrl(block.url);
      const src = block.image ? safeMailUrl(block.image) : null;
      if (!url) return '';
      return `
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 28px;">
          ${src ? `<tr><td><a href="${escapeHtml(url)}"><img src="${escapeHtml(src)}" alt="${escapeHtml(block.name)}" width="520" style="display:block;width:100%;max-width:520px;height:auto;border:0;"/></a></td></tr>` : ''}
          <tr><td style="padding-top:12px;">
            <a href="${escapeHtml(url)}" style="font-family:monospace;font-size:12px;letter-spacing:0.12em;text-transform:uppercase;color:${ink};text-decoration:none;">${escapeHtml(block.name)} &rarr;</a>
          </td></tr>
        </table>`;
    }
    default:
      return '';
  }
}

function blockToText(block: MailBlock): string[] {
  switch (block.type) {
    case 'heading':
      return [headingToPlain(block.text).toUpperCase(), ''];
    case 'text':
      return [richTextToPlain(block.text), ''];
    case 'image':
      return block.alt ? [block.alt, ''] : [];
    case 'button': {
      const url = safeMailUrl(block.url);
      return url ? [`${block.label}: ${url}`, ''] : [];
    }
    case 'divider':
      return ['---', ''];
    case 'coupon':
      return [...(block.text ? [richTextToPlain(block.text)] : []), `Code: ${block.code}`, ''];
    case 'product': {
      const url = safeMailUrl(block.url);
      return url ? [`${block.name}: ${url}`, ''] : [];
    }
    default:
      return [];
  }
}

export function renderBlocks(blocks: MailBlock[]): { html: string; lines: string[] } {
  return {
    html: blocks.map(blockToHtml).join('\n'),
    lines: blocks.flatMap(blockToText),
  };
}

export const productUrl = (id: string) => `${publicSiteUrl()}/product/${encodeURIComponent(id)}`;

/**
 * Tags a campaign's links to this shop, so the visits and sales each email
 * brings show up in Analytics under its name. Links to other sites, and links
 * that already carry their own tags, are left exactly as written.
 */
export function withCampaignTracking(blocks: MailBlock[], campaignName: string): MailBlock[] {
  const campaign = campaignName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'newsletter';
  const own = new URL(publicSiteUrl()).host;
  const tag = (url: string) => {
    const absolute = url.startsWith('/') && !url.startsWith('//') ? `${publicSiteUrl()}${url}` : url;
    let parsed: URL;
    try { parsed = new URL(absolute); } catch { return url; }
    if (parsed.host !== own || parsed.searchParams.has('utm_source')) return url;
    parsed.searchParams.set('utm_source', 'newsletter');
    parsed.searchParams.set('utm_medium', 'email');
    parsed.searchParams.set('utm_campaign', campaign);
    return parsed.toString();
  };
  const tagText = (text: string) => text.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (_whole, label: string, url: string) => `[${label}](${tag(url)})`);
  return blocks.map((block) => {
    switch (block.type) {
      case 'button': case 'product': return { ...block, url: tag(block.url) };
      case 'image': return block.link ? { ...block, link: tag(block.link) } : block;
      case 'text': return { ...block, text: tagText(block.text) };
      default: return block;
    }
  });
}
