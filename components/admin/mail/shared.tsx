'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';

// The look of inputs comes from the site's base form styles in globals.css, so
// these only set size. Phones stay at 16px, because iOS zooms in on anything smaller.
export const inputClass = 'w-full text-base md:text-sm';
export const labelClass = 'mb-1.5 block text-xs font-semibold text-zibara-cream';
export const hintClass = 'mt-1 text-xs text-zibara-cream/85';

const buttonShape = 'inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap  text-xs font-semibold uppercase tracking-wider transition-colors disabled:opacity-40';
// border-solid is needed because the base styles turn the border off on every button.
const outlined = 'border border-solid border-zibara-cream/20 text-zibara-cream hover:border-zibara-cream/50 hover:bg-zibara-cream/5';
export const primaryButton = `${buttonShape} h-11 px-4 bg-zibara-crimson text-zibara-cream hover:bg-zibara-blood`;
export const secondaryButton = `${buttonShape} h-11 px-4 ${outlined}`;
export const smallButton = `${buttonShape} h-9 px-3 ${outlined}`;
export const dangerButton = `${buttonShape} h-11 px-4 bg-zibara-blood text-zibara-cream hover:bg-zibara-blood`;
export const dangerOutlineButton = `${buttonShape} h-11 px-4 border border-solid border-red-700 text-red-300 hover:bg-zibara-blood hover:text-zibara-cream`;

export const cardClass = ' border border-zibara-cream/10 bg-zibara-cream/5 p-4 md:p-5';
export const listClass = 'divide-y divide-zibara-cream/5 overflow-hidden  border border-zibara-cream/10 bg-zibara-cream/5';
export const headingClass = 'text-xs font-bold uppercase tracking-[0.15em] text-zibara-cream/85';
export const sectionTitle = `${headingClass} mb-3`;
// One full-width search, then filters side by side, then all on one line when there's room.
export const filterBar = 'mb-4 grid grid-cols-2 gap-2 lg:auto-cols-fr lg:grid-flow-col lg:grid-cols-none';

export type ApiResult<T> = { data: T; total: number };

/** Calls an admin API and throws its error message, ready for a toast. */
export async function mailApi<T = any>(url: string, init?: { method?: string; body?: unknown }): Promise<ApiResult<T>> {
  const response = await fetch(url, {
    method: init?.method || (init?.body !== undefined ? 'POST' : 'GET'),
    ...(init?.body !== undefined ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(init.body) } : {}),
  });
  const result = await response.json().catch(() => null) as { success?: boolean; data?: T; error?: string; code?: string; reference?: string } | null;
  if (!response.ok || !result?.success) {
    // A reference finds the matching line in the server logs. No error text at
    // all means the answer didn't come from our API code, so say that instead.
    const message = result?.error
      ? `${result.error}${result.reference ? ` Reference: ${result.reference.slice(0, 8)}` : ''}`
      : `The server sent an unexpected response (HTTP ${response.status}). Please try again shortly.`;
    const error = new Error(message) as Error & { code?: string };
    error.code = result?.code;
    throw error;
  }
  return { data: result.data as T, total: Number(response.headers.get('X-Total-Count') || 0) };
}

export const formatDate = (value?: string | Date | null) => {
  if (!value) return '—';
  const date = new Date(value);
  return date.toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }),
  });
};
export const formatNumber = (value?: number | null) => Number(value || 0).toLocaleString();

const BADGE_STYLES: Record<string, string> = {
  draft: 'bg-zibara-cream/5 text-zibara-cream/75',
  scheduled: 'bg-sky-900/30 text-sky-200',
  preparing: 'bg-zibara-gold/15 text-zibara-gold',
  sending: 'bg-zibara-gold/15 text-zibara-gold',
  paused: 'bg-orange-900/30 text-orange-200',
  completed: 'bg-zibara-olive/30 text-[#c8cc8a]',
  cancelled: 'bg-zibara-cream/5 text-zibara-cream/75',
  queued: 'bg-zibara-gold/15 text-zibara-gold',
  sent: 'bg-zibara-olive/30 text-[#c8cc8a]',
  delivered: 'bg-zibara-olive/30 text-[#c8cc8a]',
  failed: 'bg-zibara-crimson/25 text-red-300',
  unknown: 'bg-zibara-crimson/25 text-red-300',
  skipped: 'bg-zibara-cream/5 text-zibara-cream/75',
  subscribed: 'bg-zibara-olive/30 text-[#c8cc8a]',
  pending: 'bg-zibara-gold/15 text-zibara-gold',
  unsubscribed: 'bg-zibara-cream/5 text-zibara-cream/75',
  bounced: 'bg-zibara-crimson/25 text-red-300',
  complained: 'bg-zibara-crimson/25 text-red-300',
  invalid: 'bg-zibara-crimson/25 text-red-300',
  opted_in: 'bg-zibara-olive/30 text-[#c8cc8a]',
  buyer_only: 'bg-sky-900/30 text-sky-200',
  none: 'bg-zibara-cream/5 text-zibara-cream/75',
};

const BADGE_LABELS: Record<string, string> = {
  opted_in: 'opted in',
  buyer_only: 'buyer only',
  none: 'no consent',
  unknown: 'unconfirmed',
  complained: 'marked as spam',
};

export function StatusBadge({ status, label }: { status: string; label?: string }) {
  return (
    <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${BADGE_STYLES[status] || BADGE_STYLES.draft}`}>
      {label || BADGE_LABELS[status] || status}
    </span>
  );
}

export function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className={cardClass}>
 <p className="text-[11px] font-semibold uppercase tracking-wider text-zibara-cream/85">{label}</p>
      <p className="mt-1 text-2xl font-bold">{typeof value === 'number' ? formatNumber(value) : value}</p>
      {hint && <p className={hintClass}>{hint}</p>}
 </div>
  );
}

export function ProgressBar({ value, total }: { value: number; total: number }) {
  const percent = total > 0 ? Math.min(100, Math.round((value / total) * 100)) : 0;
  return (
    <div className="h-2.5 w-full overflow-hidden rounded-full bg-zibara-cream/10" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full bg-zibara-crimson transition-all duration-500" style={{ width: `${percent}%` }} />
    </div>
  );
}

export function Pagination({ page, limit, total, onChange }: { page: number; limit: number; total: number; onChange: (page: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / limit));
  if (pages <= 1) return null;
  return (
    <div className="mt-2 flex items-center justify-between text-xs text-zibara-cream/85">
      <span>{formatNumber(total)} total</span>
      <div className="-mr-3 flex items-center">
        <button aria-label="Previous page" disabled={page <= 1} onClick={() => onChange(page - 1)} className="p-3 disabled:opacity-30"><ChevronLeft size={16} /></button>
        <span>Page {page} of {pages}</span>
        <button aria-label="Next page" disabled={page >= pages} onClick={() => onChange(page + 1)} className="p-3 disabled:opacity-30"><ChevronRight size={16} /></button>
      </div>
    </div>
  );
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-12 shrink-0 rounded-full transition-colors before:absolute before:-inset-2 before:content-[''] disabled:opacity-40 ${checked ? 'bg-zibara-crimson' : 'bg-zibara-cream/20'}`}
    >
      <span className={`absolute top-1 h-4 w-4 rounded-full bg-zibara-deep transition-all ${checked ? 'left-7' : 'left-1'}`} />
    </button>
  );
}
