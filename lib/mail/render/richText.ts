import { publicSiteUrl } from '@/lib/env';
import { escapeHtml } from '@/lib/mail/render/interpolate';
import { MAIL_COLORS } from '@/lib/mail/render/layout';

const LINK = /\[([^\]\n]+)\]\(([^)\s]+)\)/g;
const BOLD = /\*\*([^*\n]+)\*\*/g;

/**
 * Only http(s), mailto and site-relative links survive. A `{{placeholder}}` is
 * allowed through because it is filled from values we generate ourselves. This
 * is what keeps a `javascript:` link out of an email, even one an admin typed.
 */
export function safeMailUrl(url: string): string | null {
  const value = url.trim();
  if (/^\{\{\s*\w+\s*\}\}$/.test(value)) return value;
  if (value.startsWith('/') && !value.startsWith('//')) return `${publicSiteUrl()}${value}`;
  try {
    const parsed = new URL(value);
    return ['http:', 'https:', 'mailto:'].includes(parsed.protocol) ? parsed.toString() : null;
  } catch {
    return null;
  }
}

// Admin copy supports **bold**, [label](url) and line breaks, and nothing else,
// so what they write can't step outside the brand layout.
export function richTextToHtml(source: string): string {
  return escapeHtml(source)
    .replace(LINK, (whole, label: string, url: string) => {
      // The URL was escaped along with everything else, so undo that first.
      const safe = safeMailUrl(url.replace(/&amp;/g, '&'));
      return safe ? `<a href="${escapeHtml(safe)}" style="color:${MAIL_COLORS.ink};">${label}</a>` : label;
    })
    .replace(BOLD, '<strong>$1</strong>')
    .replace(/\n/g, '<br/>');
}

export function richTextToPlain(source: string): string {
  return source
    .replace(LINK, (_, label: string, url: string) => {
      const safe = safeMailUrl(url);
      return safe ? `${label} (${safe})` : label;
    })
    .replace(BOLD, '$1');
}

export function headingToHtml(source: string): string {
  return escapeHtml(source).replace(/\n/g, '<br/>');
}

export function headingToPlain(source: string): string {
  return source.replace(/\s*\n\s*/g, ' ');
}
