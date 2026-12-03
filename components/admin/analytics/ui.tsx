'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ArrowDownRight, ArrowUpRight, X } from 'lucide-react';
import { CHANNELS } from '@/lib/analytics/classify';
import { formatMoney } from '@/lib/money';
import { cardClass, headingClass, hintClass, inputClass, mailApi } from '@/components/admin/mail/shared';

export const analyticsApi = mailApi;

// The period and filters live in the URL, so a report can be bookmarked or
// shared, and moving between tabs keeps them.
export const RANGES = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: '90d', label: 'Last 90 days' },
  { value: 'month', label: 'This month' },
  { value: 'last_month', label: 'Last month' },
  { value: '12m', label: 'Last 12 months' },
  { value: 'custom', label: 'Custom dates' },
];
const FILTERS = ['channel', 'source', 'medium', 'campaign', 'country', 'device', 'browser', 'os', 'visitor'] as const;
export type FilterName = typeof FILTERS[number];
const FILTER_LABELS: Record<FilterName, string> = { channel: 'Channel', source: 'Source', medium: 'Medium', campaign: 'Campaign', country: 'Country', device: 'Device', browser: 'Browser', os: 'System', visitor: 'Visitors' };
const KEPT = ['range', 'from', 'to', ...FILTERS];

export function useReportQuery() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const queryString = useMemo(() => {
    const kept = new URLSearchParams();
    for (const key of KEPT) { const value = params.get(key); if (value) kept.set(key, value); }
    return kept.toString();
  }, [params]);
  const update = useCallback((changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [key, value] of Object.entries(changes)) {
      if (value === null || value === '') next.delete(key);
      else next.set(key, value);
    }
    router.replace(`${pathname}${next.toString() ? `?${next}` : ''}`, { scroll: false });
  }, [params, pathname, router]);
  const filters = FILTERS.filter((name) => params.get(name)).map((name) => ({ name, value: params.get(name)! }));
  return { params, queryString, update, filters, range: params.get('range') || '30d' };
}

/** Builds a link to another analytics page that keeps the current period and filters. */
export function useReportHref() {
  const { queryString } = useReportQuery();
  return useCallback((path: string, extra: Record<string, string> = {}) => {
    const params = new URLSearchParams(queryString);
    for (const [key, value] of Object.entries(extra)) params.set(key, value);
    return `${path}${params.toString() ? `?${params}` : ''}`;
  }, [queryString]);
}

/**
 * Loads a report for the current period and filters. While a new one loads,
 * the last one stays on screen, dimmed, so nothing jumps. A period that runs
 * up to now refreshes itself quietly every 30 seconds, and when the tab is
 * opened again, so new visits show without reloading the page.
 */
export function useReport<T>(endpoint: string | null, options: { pollMs?: number; extra?: string } = {}) {
  const { queryString, range } = useReportQuery();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState(0);
  const quiet = useRef(false);
  const url = endpoint ? `/api/admin/analytics/${endpoint}?${[queryString, options.extra].filter(Boolean).join('&')}` : null;
  const pollMs = options.pollMs ?? (['yesterday', 'last_month'].includes(range) ? 0 : 30_000);
  useEffect(() => {
    if (!url) return;
    let active = true;
    // A background refresh neither dims the page nor replaces it with an error.
    const background = quiet.current;
    quiet.current = false;
    if (!background) setLoading(true);
    analyticsApi<T>(url)
      .then(({ data: next }) => { if (active) { setData(next); setError(''); } })
      .catch((caught: Error) => { if (active && !background) setError(caught.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [url, version]);
  useEffect(() => {
    if (!pollMs || !url) return;
    const refresh = () => {
      if (document.visibilityState !== 'visible') return;
      quiet.current = true;
      setVersion((value) => value + 1);
    };
    const timer = window.setInterval(refresh, pollMs);
    document.addEventListener('visibilitychange', refresh);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [pollMs, url]);
  return { data, error, loading, reload: () => setVersion((value) => value + 1) };
}

export function FilterBar() {
  const { params, update, filters, range } = useReportQuery();
  const [from, setFrom] = useState(params.get('from') || '');
  const [to, setTo] = useState(params.get('to') || '');
  return (
    <div className="mb-5 space-y-3">
      <div className="grid grid-cols-1 gap-2 sm:flex sm:flex-wrap sm:items-end">
        <label className="block sm:w-56">
          <span className="sr-only">Period</span>
          <select aria-label="Period" value={range} onChange={(event) => update({ range: event.target.value, ...(event.target.value === 'custom' ? {} : { from: null, to: null }) })} className={inputClass}>
 {RANGES.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
        {range === 'custom' && (
          <form className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-2 sm:flex" onSubmit={(event) => { event.preventDefault(); update({ from, to }); }}>
            <input type="date" aria-label="From" value={from} onChange={(event) => setFrom(event.target.value)} className={`${inputClass} sm:w-40`} />
            <input type="date" aria-label="To" value={to} onChange={(event) => setTo(event.target.value)} className={`${inputClass} sm:w-40`} />
            <button type="submit" className="h-11 shrink-0 bg-zibara-crimson px-4 text-xs font-semibold uppercase tracking-wider text-zibara-cream">Apply</button>
          </form>
        )}
      </div>
      {filters.length > 0 && (
        <div className="flex flex-wrap items-center gap-2" aria-label="Filters">
          {filters.map((filter) => (
            <button key={filter.name} type="button" onClick={() => update({ [filter.name]: null })} className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-solid border-zibara-cream/20 bg-zibara-cream/10 py-1.5 pl-3 pr-2 text-xs font-semibold text-zibara-cream" aria-label={`Remove filter ${FILTER_LABELS[filter.name]}: ${dimensionLabel(filter.name, filter.value)}`}>
              <span className="truncate">{FILTER_LABELS[filter.name]}: {dimensionLabel(filter.name, filter.value)}</span>
              <X size={14} className="shrink-0" />
            </button>
          ))}
          {filters.length > 1 && <button type="button" onClick={() => update(Object.fromEntries(filters.map((filter) => [filter.name, null])))} className="px-2 py-1.5 text-xs underline">Clear all</button>}
        </div>
      )}
    </div>
  );
}

const regionNames = typeof Intl !== 'undefined' && 'DisplayNames' in Intl ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;
export function countryName(code?: string | null) {
  if (!code || code === '(none)') return 'Unknown';
  try { return regionNames?.of(code) || code; } catch { return code; }
}
export function flag(code?: string | null) {
  if (!code || !/^[A-Z]{2}$/.test(code)) return '';
  return String.fromCodePoint(...[...code].map((letter) => 0x1f1e6 + letter.charCodeAt(0) - 65));
}

const VISITOR_LABELS: Record<string, string> = { new: 'New', returning: 'Returning', anonymous: 'Anonymous' };
const APP_LABELS: Record<string, string> = { instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok', messenger: 'Messenger', snapchat: 'Snapchat', x: 'X', linkedin: 'LinkedIn', pinterest: 'Pinterest', threads: 'Threads', telegram: 'Telegram', whatsapp: 'WhatsApp', wechat: 'WeChat', google: 'Google app' };

export function dimensionLabel(name: string, value: string) {
  if (value === '(none)') return name === 'campaign' ? 'No campaign' : 'Unknown';
  if (value === '(not tracked)') return 'Not tracked';
  if (name === 'channel') return CHANNELS[value as keyof typeof CHANNELS] || value;
  if (name === 'country') return countryName(value);
  if (name === 'visitor') return VISITOR_LABELS[value] || value;
  if (name === 'device') return value.charAt(0).toUpperCase() + value.slice(1);
  if (name === 'inApp') return APP_LABELS[value] || value;
  if (name === 'source' && value === '(direct)') return 'Direct';
  return value;
}

export const formatCount = (value?: number | null) => Number(value || 0).toLocaleString();
export const formatPercent = (value?: number | null) => `${Number(value || 0).toLocaleString(undefined, { maximumFractionDigits: 1 })}%`;
export function formatDuration(ms?: number | null) {
  const seconds = Math.round(Number(ms || 0) / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, '0')}s`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
}
export function formatCompactMoney(amount: number, currency: string) {
  if (Math.abs(amount) < 100_000) return formatMoney(amount, currency, 0);
  try { return new Intl.NumberFormat(currency === 'NGN' ? 'en-NG' : 'en-US', { style: 'currency', currency, notation: 'compact', maximumFractionDigits: 1 }).format(amount); }
  catch { return formatMoney(amount, currency, 0); }
}
export const money = (amount: number | null | undefined, currency: string) => formatMoney(Number(amount || 0), currency, currency === 'USD' ? 2 : 0);
export function timeAgo(value?: string | Date | null) {
  if (!value) return '';
  const seconds = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86_400)}d ago`;
}

/** Change against the previous period, with an arrow so it never relies on colour alone. */
export function Delta({ current, previous, inverse = false, points = false }: { current: number; previous: number; inverse?: boolean; points?: boolean }) {
  if (!previous && !current) return <span className="text-xs text-zibara-cream/70">No change</span>;
  if (!previous) return <span className="text-xs text-zibara-cream/70">New</span>;
  const change = points ? current - previous : ((current - previous) / previous) * 100;
  const rounded = Math.round(change * 10) / 10;
  if (rounded === 0) return <span className="text-xs text-zibara-cream/70">No change</span>;
  const up = rounded > 0;
  const good = inverse ? !up : up;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={`inline-flex items-center gap-0.5 text-xs font-semibold ${good ? 'text-[#c8cc8a]' : 'text-red-300'}`}>
      <Icon size={13} aria-hidden="true" />
      <span>{Math.abs(rounded).toLocaleString()}{points ? ' pts' : '%'}</span>
      <span className="sr-only">{up ? 'up' : 'down'} on the previous period</span>
    </span>
  );
}

export function Card({ title, action, children, className = '' }: { title?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`${cardClass} min-w-0 ${className}`}>
      {(title || action) && (
        <div className="mb-3 flex items-center justify-between gap-3">
          {title && <h2 className={headingClass}>{title}</h2>}
 {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className={`${hintClass} py-6 text-center`}>{children}</p>;
}

export function LoadError({ message, retry }: { message: string; retry?: () => void }) {
  return (
    <div role="alert" className="mb-4 border border-zibara-crimson/25 bg-zibara-crimson/25 px-4 py-3 text-sm text-red-300">
      {message} {retry && <button type="button" onClick={retry} className="ml-1 underline">Try again</button>}
    </div>
  );
}

export type Column<T> = {
  key: string;
  label: string;
  render: (row: T) => ReactNode;
  align?: 'left' | 'right';
  // Shown on phones as well. The rest move into the row's details there.
  primary?: boolean;
  width?: string;
};

/**
 * A table on wider screens, and on phones a list where each row stacks its
 * figures underneath, so nothing ever scrolls sideways.
 */
export function DataTable<T>({ rows, columns, rowKey, onRowClick, rowHref, empty = 'Nothing yet for this period.', limit }: {
  rows: T[]; columns: Column<T>[]; rowKey: (row: T) => string; onRowClick?: (row: T) => void; rowHref?: (row: T) => string;
  empty?: string; limit?: number;
}) {
  const [expanded, setExpanded] = useState(false);
  if (!rows.length) return <Empty>{empty}</Empty>;
  const visible = limit && !expanded ? rows.slice(0, limit) : rows;
  const [first, ...rest] = columns;
  const interactive = Boolean(onRowClick || rowHref);
  const cell = (row: T, content: ReactNode) => rowHref ? <Link href={rowHref(row)} className="block">{content}</Link> : content;
  return (
    <div>
      <table className="hidden w-full table-fixed border-collapse text-sm md:table">
        <thead>
          <tr className="border-b border-zibara-cream/10 text-left text-[11px] font-semibold uppercase tracking-wider text-zibara-cream/85">
            {columns.map((column) => <th key={column.key} scope="col" style={column.width ? { width: column.width } : undefined} className={`px-2 py-2 font-semibold ${column.align === 'right' ? 'text-right' : ''}`}>{column.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {visible.map((row) => (
            <tr key={rowKey(row)} onClick={onRowClick ? () => onRowClick(row) : undefined} className={`border-b border-zibara-cream/5 last:border-0 ${interactive ? 'cursor-pointer hover:bg-zibara-cream/5' : ''}`}>
              {columns.map((column) => (
                <td key={column.key} className={`truncate px-2 py-2.5 align-middle ${column.align === 'right' ? 'text-right tabular-nums' : ''}`}>{cell(row, column.render(row))}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="divide-y divide-zibara-cream/5 md:hidden">
        {visible.map((row) => {
          const body = (
            <>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1 text-sm font-semibold">{first.render(row)}</div>
                {rest.filter((column) => column.primary).slice(0, 1).map((column) => <div key={column.key} className="shrink-0 text-sm font-semibold tabular-nums">{column.render(row)}</div>)}
              </div>
              <dl className="mt-1.5 grid grid-cols-3 gap-x-3 gap-y-1">
                {rest.filter((column, index) => !(column.primary && rest.findIndex((other) => other.primary) === index)).map((column) => (
                  <div key={column.key} className="min-w-0">
                    <dt className="truncate text-[10px] font-semibold uppercase tracking-wider text-zibara-cream/80">{column.label}</dt>
                    <dd className="truncate text-xs tabular-nums">{column.render(row)}</dd>
                  </div>
                ))}
              </dl>
            </>
          );
          return (
            <li key={rowKey(row)} className="py-3">
              {rowHref ? <Link href={rowHref(row)} className="block">{body}</Link>
                : onRowClick ? <button type="button" onClick={() => onRowClick(row)} className="block w-full text-left">{body}</button>
                : body}
            </li>
          );
        })}
      </ul>
      {limit && rows.length > limit && (
        <button type="button" onClick={() => setExpanded((value) => !value)} className="mt-2 py-2 text-xs font-semibold uppercase tracking-wider underline">
          {expanded ? 'Show fewer' : `Show all ${rows.length}`}
        </button>
      )}
    </div>
  );
}

/** Turns rows into a CSV download, for taking a report elsewhere. */
export function downloadCsv(filename: string, header: string[], rows: Array<Array<string | number | null | undefined>>) {
  // A leading = + - or @ would run as a formula in a spreadsheet.
  const escape = (value: string | number | null | undefined) => {
    let text = value === null || value === undefined ? '' : String(value);
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const csv = [header, ...rows].map((row) => row.map(escape).join(',')).join('\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Who a visit belongs to, as far as we know it. */
export function visitorLabel(session: { visitorName?: string; visitorEmail?: string; consent: string; newVisitor?: boolean }) {
  if (session.visitorName || session.visitorEmail) return session.visitorName || session.visitorEmail || '';
  if (session.consent === 'anonymous') return 'Anonymous visitor';
  return session.newVisitor ? 'New visitor' : 'Returning visitor';
}

/** The last value stays put while the next one loads. */
export function Dimmed({ loading, children }: { loading: boolean; children: ReactNode }) {
  return <div className={`transition-opacity duration-200 ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>{children}</div>;
}

/** Refreshes something every few seconds while the tab is visible. */
export function useTicker(ms: number) {
  const [, setTick] = useState(0);
  const timer = useRef<number>(0);
  useEffect(() => {
    timer.current = window.setInterval(() => setTick((value) => value + 1), ms);
    return () => window.clearInterval(timer.current);
  }, [ms]);
}
