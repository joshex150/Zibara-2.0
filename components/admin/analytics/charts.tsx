'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { CheckCircle2, AlertTriangle, XCircle } from 'lucide-react';

/**
 * Charts in the shop's ink on the admin's pink cards: one hue per chart, the
 * previous period as a lighter line behind, hairline grid, and every value
 * reachable as text (labels, the table view, or a keyboard-driven readout).
 */

const INK = '#C9A96E';
const MUTED_LINE = 'rgba(239, 239, 201, 0.35)';
const GRID = 'rgba(239, 239, 201, 0.12)';
const TIMEZONE = 'Africa/Lagos';

function niceStep(raw: number) {
  if (raw <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(raw));
  const fraction = raw / power;
  return (fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10) * power;
}

function useWidth<T extends HTMLElement>(fallback = 600) {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    setWidth(element.clientWidth || fallback);
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(200, Math.floor(entry.contentRect.width))));
    observer.observe(element);
    return () => observer.disconnect();
  }, [fallback]);
  return [ref, width] as const;
}

export function bucketLabel(iso: string, bucket: 'hour' | 'day' | 'week', long = false) {
  const date = new Date(iso);
  if (bucket === 'hour') return date.toLocaleString(undefined, { timeZone: TIMEZONE, hour: 'numeric', ...(long ? { weekday: 'short', day: 'numeric', month: 'short' } : {}) });
  const day = date.toLocaleDateString(undefined, { timeZone: TIMEZONE, day: 'numeric', month: 'short', ...(long ? { weekday: 'short', year: 'numeric' } : {}) });
  return bucket === 'week' ? `Week of ${day}` : day;
}

export type TrendPoint = { t: string; value: number; previous?: number | null };

export function TrendChart({ points, bucket, format, axisFormat, label, showPrevious = true }: {
  points: TrendPoint[]; bucket: 'hour' | 'day' | 'week'; format: (value: number) => string; axisFormat?: (value: number) => string; label: string; showPrevious?: boolean;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const height = 220;
  const pad = { top: 12, right: 12, bottom: 28, left: 48 };
  const hasPrevious = showPrevious && points.some((point) => typeof point.previous === 'number');
  const values = points.flatMap((point) => [point.value, ...(hasPrevious && typeof point.previous === 'number' ? [point.previous] : [])]);
  const step = niceStep(Math.max(...values, 0) / 4);
  const max = Math.max(step * 4, step);
  const innerWidth = width - pad.left - pad.right;
  const innerHeight = height - pad.top - pad.bottom;
  const x = (index: number) => pad.left + (points.length > 1 ? (index / (points.length - 1)) * innerWidth : innerWidth / 2);
  const y = (value: number) => pad.top + (1 - value / max) * innerHeight;
  const line = (pick: (point: TrendPoint) => number | null | undefined) => points.map((point, index) => {
    const value = pick(point);
    return typeof value === 'number' ? `${index === 0 ? 'M' : 'L'}${x(index).toFixed(1)},${y(value).toFixed(1)}` : '';
  }).join(' ');
  const current = line((point) => point.value);
  const area = points.length ? `${current} L${x(points.length - 1).toFixed(1)},${y(0)} L${x(0).toFixed(1)},${y(0)} Z` : '';
  const previous = hasPrevious ? line((point) => point.previous) : '';
  const labelEvery = Math.max(1, Math.ceil(points.length / Math.max(2, Math.floor(innerWidth / 90))));
  const axis = axisFormat || format;
  const point = active !== null ? points[active] : null;

  const pick = (clientX: number) => {
    const box = ref.current?.getBoundingClientRect();
    if (!box || !points.length) return;
    const ratio = (clientX - box.left - pad.left) / innerWidth;
    setActive(Math.min(points.length - 1, Math.max(0, Math.round(ratio * (points.length - 1)))));
  };

  return (
    <div>
      {hasPrevious && (
        <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-hidden="true">
          <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-4 " style={{ background: INK }} />This period</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-4 " style={{ background: MUTED_LINE }} />Previous period</span>
        </div>
      )}
      {table ? (
        <div className="max-h-[260px] overflow-y-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-[11px] uppercase tracking-wider"><th className="py-1 font-semibold">When</th><th className="py-1 text-right font-semibold">{label}</th>{hasPrevious && <th className="py-1 text-right font-semibold">Previous</th>}</tr></thead>
            <tbody>{points.map((item) => (
              <tr key={item.t} className="border-t border-zibara-cream/5"><td className="py-1">{bucketLabel(item.t, bucket, true)}</td><td className="py-1 text-right tabular-nums">{format(item.value)}</td>{hasPrevious && <td className="py-1 text-right tabular-nums">{typeof item.previous === 'number' ? format(item.previous) : '—'}</td>}</tr>
            ))}</tbody>
          </table>
        </div>
      ) : (
        <div
          ref={ref}
          className="relative touch-pan-y outline-none focus-visible:ring-2 focus-visible:ring-zibara-gold/50"
          tabIndex={0}
          role="img"
          aria-label={`${label} over time. Use the arrow keys to read each value.`}
          onPointerMove={(event) => pick(event.clientX)}
          onPointerDown={(event) => pick(event.clientX)}
          onPointerLeave={() => setActive(null)}
          onBlur={() => setActive(null)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowRight') setActive((index) => Math.min(points.length - 1, (index ?? -1) + 1));
            else if (event.key === 'ArrowLeft') setActive((index) => Math.max(0, (index ?? points.length) - 1));
            else if (event.key === 'Escape') setActive(null);
          }}
        >
          <svg width={width} height={height} className="block" aria-hidden="true">
            {[0, 1, 2, 3, 4].map((tick) => (
              <g key={tick}>
                <line x1={pad.left} x2={width - pad.right} y1={y(step * tick)} y2={y(step * tick)} stroke={GRID} strokeWidth={1} />
                <text x={pad.left - 8} y={y(step * tick)} dy="0.32em" textAnchor="end" fontSize={11} fill={INK} className="tabular-nums">{axis(step * tick)}</text>
              </g>
            ))}
            {points.map((item, index) => (index % labelEvery === 0 ? (
              <text key={item.t} x={x(index)} y={height - 8} textAnchor={index === 0 ? 'start' : index === points.length - 1 ? 'end' : 'middle'} fontSize={11} fill={INK}>{bucketLabel(item.t, bucket)}</text>
            ) : null))}
            <path d={area} fill={INK} fillOpacity={0.1} />
            {previous && <path d={previous} fill="none" stroke={MUTED_LINE} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />}
            <path d={current} fill="none" stroke={INK} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            {point && active !== null && (
              <g>
                <line x1={x(active)} x2={x(active)} y1={pad.top} y2={height - pad.bottom} stroke={INK} strokeOpacity={0.4} strokeWidth={1} />
                {hasPrevious && typeof point.previous === 'number' && <circle cx={x(active)} cy={y(point.previous)} r={4} fill="#f1c8d9" stroke={MUTED_LINE} strokeWidth={2} />}
                <circle cx={x(active)} cy={y(point.value)} r={4.5} fill={INK} stroke="#f7e1ea" strokeWidth={2} />
              </g>
            )}
          </svg>
          {point && active !== null && (
            <div className="pointer-events-none absolute top-1 z-10 border border-zibara-cream/10 bg-zibara-deep px-3 py-2 text-xs shadow-md"
              style={{ left: Math.min(Math.max(x(active) - 80, 0), width - 170), width: 170 }}>
              <p className="font-semibold">{bucketLabel(point.t, bucket, true)}</p>
              <p className="mt-1 flex items-center justify-between gap-2"><span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-3 " style={{ background: INK }} />{label}</span><strong className="tabular-nums">{format(point.value)}</strong></p>
              {hasPrevious && typeof point.previous === 'number' && <p className="mt-0.5 flex items-center justify-between gap-2"><span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-3 " style={{ background: MUTED_LINE }} />Previous</span><strong className="tabular-nums">{format(point.previous)}</strong></p>}
            </div>
          )}
          <p className="sr-only" aria-live="polite">{point ? `${bucketLabel(point.t, bucket, true)}: ${format(point.value)}` : ''}</p>
        </div>
      )}
      <button type="button" onClick={() => setTable((value) => !value)} className="mt-1 py-1 text-xs underline">{table ? 'Show as chart' : 'Show as table'}</button>
    </div>
  );
}

export type BarRow = { key: string; label: ReactNode; value: number; display?: string; detail?: ReactNode; href?: string; title?: string };

/** Ranked bars: a thin bar under each name, one hue, the figure printed beside it. */
export function BarList({ rows, onSelect, empty = 'Nothing yet for this period.', limit = 8, header }: {
  rows: BarRow[]; onSelect?: (row: BarRow) => void; empty?: string; limit?: number; header?: [string, string];
}) {
  const [expanded, setExpanded] = useState(false);
  if (!rows.length) return <p className="py-6 text-center text-xs text-zibara-cream/85">{empty}</p>;
  const max = Math.max(...rows.map((row) => row.value), 1);
  const shown = expanded ? rows : rows.slice(0, limit);
  return (
    <div>
      {header && <div className="mb-1 flex justify-between text-[11px] font-semibold uppercase tracking-wider text-zibara-cream/85"><span>{header[0]}</span><span>{header[1]}</span></div>}
      <ul className="space-y-1">
        {shown.map((row) => {
          const content = (
            <>
              <span className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate text-sm" title={row.title}>{row.label}</span>
                <span className="flex shrink-0 items-baseline gap-2 text-sm tabular-nums">{row.detail && <span className="text-xs text-zibara-cream/85">{row.detail}</span>}<strong className="font-semibold">{row.display ?? row.value.toLocaleString()}</strong></span>
              </span>
              <span className="mt-1 block h-1 overflow-hidden rounded-full bg-zibara-cream/5" aria-hidden="true">
                <span className="block h-full rounded-full bg-zibara-crimson" style={{ width: `${Math.max(1.5, (row.value / max) * 100)}%` }} />
              </span>
            </>
          );
          const className = 'block w-full  px-1.5 py-1.5 text-left transition-colors hover:bg-zibara-cream/5';
          return (
            <li key={row.key}>
              {row.href ? <Link href={row.href} className={className}>{content}</Link>
 : onSelect ? <button type="button" onClick={() => onSelect(row)} className={className} title="Filter the whole report by this">{content}</button>
                : <div className="px-1.5 py-1.5">{content}</div>}
            </li>
          );
        })}
      </ul>
      {rows.length > limit && <button type="button" onClick={() => setExpanded((value) => !value)} className="mt-1 px-1.5 py-1.5 text-xs font-semibold uppercase tracking-wider underline">{expanded ? 'Show fewer' : `Show all ${rows.length}`}</button>}
    </div>
  );
}

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** When visits come in, by weekday and hour in Lagos: one hue, darker for more. */
export function HourGrid({ cells }: { cells: Array<{ day: number; hour: number; sessions: number }> }) {
  const [table, setTable] = useState(false);
  const grid = useMemo(() => {
    const map = new Map(cells.map((cell) => [`${cell.day}-${cell.hour}`, cell.sessions]));
    return DAYS.map((_, day) => Array.from({ length: 24 }, (__, hour) => map.get(`${day + 1}-${hour}`) || 0));
  }, [cells]);
  const max = Math.max(...grid.flat(), 1);
  const busiest = useMemo(() => {
    let best = { day: 0, hour: 0, sessions: 0 };
    grid.forEach((row, day) => row.forEach((sessions, hour) => { if (sessions > best.sessions) best = { day, hour, sessions }; }));
    return best;
  }, [grid]);
  const hourName = (hour: number) => new Date(Date.UTC(2026, 0, 1, hour)).toLocaleTimeString(undefined, { hour: 'numeric', timeZone: 'UTC' });
  return (
    <div>
      {busiest.sessions > 0 && <p className="mb-3 text-sm">Busiest: <strong>{DAYS[busiest.day]} around {hourName(busiest.hour)}</strong> ({busiest.sessions.toLocaleString()} visits)</p>}
      {table ? (
        <div className="max-h-[300px] overflow-y-auto">
          <table className="w-full text-xs"><thead><tr><th className="py-1 text-left">Day</th><th className="py-1 text-left">Hour</th><th className="py-1 text-right">Visits</th></tr></thead>
            <tbody>{grid.flatMap((row, day) => row.map((sessions, hour) => sessions ? <tr key={`${day}-${hour}`} className="border-t border-zibara-cream/5"><td className="py-1">{DAYS[day]}</td><td>{hourName(hour)}</td><td className="text-right tabular-nums">{sessions}</td></tr> : null))}</tbody>
          </table>
        </div>
      ) : (
        <div className="grid grid-cols-[2.25rem_repeat(24,minmax(0,1fr))] gap-[2px]" role="img" aria-label="Visits by weekday and hour, Lagos time">
          {grid.map((row, day) => (
            <div key={DAYS[day]} className="contents">
              <span className="pr-1 text-[10px] font-semibold leading-[14px]">{DAYS[day]}</span>
              {row.map((sessions, hour) => (
                <span key={hour} title={`${DAYS[day]} ${hourName(hour)}: ${sessions} visits`} className="block h-3.5 rounded-[2px]"
                  style={{ background: sessions ? `rgba(239, 239, 201, ${0.12 + 0.88 * (sessions / max)})` : 'rgba(239, 239, 201, 0.05)' }} />
              ))}
            </div>
          ))}
          <span />
          {Array.from({ length: 24 }, (_, hour) => <span key={hour} className="text-center text-[9px] leading-4">{hour % 6 === 0 ? hour : ''}</span>)}
        </div>
      )}
      <div className="mt-2 flex items-center justify-between gap-3">
        <span className="flex items-center gap-1.5 text-[11px]" aria-hidden="true">Fewer<span className="h-2 w-16 " style={{ background: 'linear-gradient(to right, rgba(239, 239, 201,0.12), rgba(239, 239, 201,1))' }} />More</span>
        <button type="button" onClick={() => setTable((value) => !value)} className="py-1 text-xs underline">{table ? 'Show as chart' : 'Show as table'}</button>
      </div>
    </div>
  );
}

/** Funnel steps on one baseline, each bar the share of all visits. */
export function FunnelBars({ steps }: { steps: Array<{ key: string; label: string; sessions: number; ofVisits: number; ofPrevious: number }> }) {
  return (
    <ol className="space-y-3">
      {steps.map((step, index) => (
        <li key={step.key}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 truncate font-semibold">{index + 1}. {step.label}</span>
            <span className="shrink-0 tabular-nums"><strong>{step.sessions.toLocaleString()}</strong> <span className="text-xs text-zibara-cream/85">· {step.ofVisits}% of visits</span></span>
          </div>
          <div className="mt-1.5 h-5 overflow-hidden bg-zibara-cream/5" aria-hidden="true">
            <div className="h-full bg-zibara-crimson" style={{ width: `${Math.max(step.sessions ? 1 : 0, step.ofVisits)}%` }} />
          </div>
          {index > 0 && <p className="mt-1 text-xs text-zibara-cream/85">{step.ofPrevious}% of the step before{steps[index - 1].sessions > step.sessions ? `, ${(steps[index - 1].sessions - step.sessions).toLocaleString()} dropped off` : ''}</p>}
        </li>
      ))}
    </ol>
  );
}

const STATUS = {
  good: { color: '#0ca30c', label: 'Good', Icon: CheckCircle2 },
  needs: { color: '#fab219', label: 'Needs work', Icon: AlertTriangle },
  poor: { color: '#d03b3b', label: 'Poor', Icon: XCircle },
};

export type Vital = { samples: number; p75: number | null; good: number; poor: number; limits: { good: number; poor: number } };

export const VITALS = [
  { key: 'lcp', name: 'Largest content shows', description: 'How long until the main image or text appears.', unit: ' ms' },
  { key: 'inp', name: 'Response to taps', description: 'How quickly the page reacts to a tap or click.', unit: ' ms' },
  { key: 'cls', name: 'Layout stability', description: 'How much things jump around while loading.', unit: '' },
  { key: 'fcp', name: 'First content shows', description: 'How long until anything appears.', unit: ' ms' },
  { key: 'ttfb', name: 'Server response', description: 'How long the server takes to answer.', unit: ' ms' },
] as const;

export function vitalRating(vital: Vital) {
  if (vital.p75 === null) return null;
  return vital.p75 <= vital.limits.good ? 'good' : vital.p75 > vital.limits.poor ? 'poor' : 'needs';
}

/** Page speed by Google's limits: an icon and a word for the rating, never colour alone. */
export function VitalRow({ name, description, value, unit, rating, good, poor }: {
  name: string; description: string; value: number | null; unit: string; rating: keyof typeof STATUS | null; good: number; poor: number;
}) {
  const status = rating ? STATUS[rating] : null;
  const needs = Math.max(0, 100 - good - poor);
  return (
    <div className="py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold">{name}</p>
          <p className="text-xs text-zibara-cream/85">{description}</p>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-sm font-semibold tabular-nums">{value === null ? '—' : `${value.toLocaleString(undefined, { maximumFractionDigits: unit ? 0 : 2 })}${unit}`}</p>
          {status && <p className="inline-flex items-center gap-1 text-xs"><status.Icon size={13} style={{ color: status.color }} aria-hidden="true" />{status.label}</p>}
        </div>
      </div>
      {value !== null && (
        <>
          <div className="mt-2 flex h-2 gap-[2px] overflow-hidden rounded-full" aria-hidden="true">
            {good > 0 && <span className="h-full rounded-l-full" style={{ width: `${good}%`, background: STATUS.good.color }} />}
            {needs > 0 && <span className="h-full" style={{ width: `${needs}%`, background: STATUS.needs.color }} />}
            {poor > 0 && <span className="h-full rounded-r-full" style={{ width: `${poor}%`, background: STATUS.poor.color }} />}
          </div>
          <p className="mt-1 text-[11px] text-zibara-cream/85">{good}% good · {needs}% need work · {poor}% poor</p>
        </>
      )}
    </div>
  );
}

/** Page views a minute over the last half hour. */
export function MinuteBars({ points }: { points: Array<{ t: string; views: number }> }) {
  const max = Math.max(...points.map((point) => point.views), 1);
  return (
    <div>
      <div className="flex h-16 items-end gap-[2px]" role="img" aria-label={`Page views per minute, last 30 minutes: ${points.reduce((sum, point) => sum + point.views, 0)} in total`}>
        {points.map((point) => (
          <span key={point.t} title={`${new Date(point.t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', timeZone: TIMEZONE })}: ${point.views} views`}
            className="block flex-1 rounded-t-[3px] bg-zibara-crimson" style={{ height: point.views ? `${Math.max(6, (point.views / max) * 100)}%` : '2px', opacity: point.views ? 1 : 0.2 }} />
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[10px]"><span>30 min ago</span><span>Now</span></div>
    </div>
  );
}
