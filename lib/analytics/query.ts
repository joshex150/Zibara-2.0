import CurrencyRate from '@/models/CurrencyRate';
import { ApiError } from '@/lib/api';
import { REPORT_TIMEZONE } from '@/lib/analytics/settings';

/** The period, comparison period and filters every report is scoped to, read from the URL. */

export const RANGE_PRESETS = ['today', 'yesterday', '7d', '30d', '90d', 'month', 'last_month', '12m', 'custom'] as const;
export type RangePreset = typeof RANGE_PRESETS[number];

// Dimensions copied onto every page view and event, so any report can filter by them.
export const FILTER_DIMENSIONS = ['channel', 'source', 'medium', 'campaign', 'country', 'device', 'browser', 'os', 'visitor'] as const;
export type FilterDimension = typeof FILTER_DIMENSIONS[number];

export type Bucket = 'hour' | 'day' | 'week';
export type ReportQuery = {
  from: Date;
  to: Date;
  previous: { from: Date; to: Date };
  preset: RangePreset;
  bucket: Bucket;
  filters: Partial<Record<FilterDimension, string>>;
};

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
// Lagos has been UTC+1 with no daylight saving for decades, so a fixed offset is exact.
const LAGOS_OFFSET_MS = HOUR_MS;

/** Midnight in Lagos at the start of a calendar day, as a UTC instant. */
export function lagosMidnight(year: number, month: number, day: number) {
  return new Date(Date.UTC(year, month - 1, day) - LAGOS_OFFSET_MS);
}

function lagosToday(now: Date) {
  const shifted = new Date(now.getTime() + LAGOS_OFFSET_MS);
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1, day: shifted.getUTCDate() };
}

function parseDay(value: string | null): Date | null {
  const match = value ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
  if (!match) return null;
  const date = lagosMidnight(Number(match[1]), Number(match[2]), Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

export function resolveRange(preset: RangePreset, now = new Date(), custom?: { from?: string | null; to?: string | null }) {
  const today = lagosToday(now);
  const startOfToday = lagosMidnight(today.year, today.month, today.day);
  const daysBack = (days: number) => new Date(startOfToday.getTime() - days * DAY_MS);
  switch (preset) {
    case 'today': return { from: startOfToday, to: now };
    case 'yesterday': return { from: daysBack(1), to: startOfToday };
    case '7d': return { from: daysBack(6), to: now };
    case '30d': return { from: daysBack(29), to: now };
    case '90d': return { from: daysBack(89), to: now };
    case '12m': return { from: daysBack(364), to: now };
    case 'month': return { from: lagosMidnight(today.year, today.month, 1), to: now };
    case 'last_month': return { from: lagosMidnight(today.year, today.month - 1, 1), to: lagosMidnight(today.year, today.month, 1) };
    case 'custom': {
      const from = parseDay(custom?.from ?? null);
      const lastDay = parseDay(custom?.to ?? null);
      if (!from || !lastDay || lastDay < from) throw new ApiError(400, 'Choose a start date on or before the end date.', 'INVALID_RANGE');
      if (lastDay.getTime() - from.getTime() > 3 * 366 * DAY_MS) throw new ApiError(400, 'Choose a range of three years or less.', 'INVALID_RANGE');
      return { from, to: new Date(Math.min(now.getTime(), lastDay.getTime() + DAY_MS)) };
    }
  }
}

export function bucketFor(from: Date, to: Date): Bucket {
  const span = to.getTime() - from.getTime();
  if (span <= 2 * DAY_MS + HOUR_MS) return 'hour';
  if (span <= 120 * DAY_MS) return 'day';
  return 'week';
}

export function parseReportQuery(request: Request, now = new Date()): ReportQuery {
  const params = new URL(request.url).searchParams;
  const preset = (RANGE_PRESETS as readonly string[]).includes(params.get('range') || '') ? params.get('range') as RangePreset : '30d';
  const { from, to } = resolveRange(preset, now, { from: params.get('from'), to: params.get('to') });
  // The same length of time just before, so "this week" is compared with the week before.
  const span = to.getTime() - from.getTime();
  const previous = preset === 'last_month'
    ? { from: lagosMidnight(lagosToday(from).year, lagosToday(from).month - 1, 1), to: from }
    : { from: new Date(from.getTime() - span), to: from };
  const filters: ReportQuery['filters'] = {};
  for (const name of FILTER_DIMENSIONS) {
    const value = params.get(name)?.trim();
    if (value) filters[name] = value.slice(0, 150);
  }
  return { from, to, previous, preset, bucket: bucketFor(from, to), filters };
}

/** The filters as a match on session-level fields, optionally under a prefix such as "attribution.". */
export function filterMatch(filters: ReportQuery['filters'], prefix = ''): Record<string, unknown> {
  const match: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(filters)) {
    if (!value) continue;
    if (name === 'visitor') {
      // An order keeps how many visits its buyer had made, so the first visit is "new".
      if (prefix === 'attribution.') {
        if (value === 'anonymous') match['attribution.consent'] = 'anonymous';
        else match['attribution.visitorSessions'] = value === 'new' ? { $lte: 1 } : { $gt: 1 };
      } else if (value === 'new') match[`${prefix}newVisitor`] = true;
      else if (value === 'returning') match[`${prefix}newVisitor`] = false;
      else if (value === 'anonymous') match[`${prefix}newVisitor`] = { $exists: false };
      continue;
    }
    // "(none)" in a report row stands for visits without that field.
    match[`${prefix}${name}`] = value === '(none)' ? { $in: [null, ''] } : value;
  }
  return match;
}

export const truncExpr = (field: unknown, bucket: Bucket) => ({ $dateTrunc: { date: field, unit: bucket, timezone: REPORT_TIMEZONE, ...(bucket === 'week' ? { startOfWeek: 'monday' } : {}) } });

/** Every bucket start between from and to, so charts show the empty days as well. */
export function bucketStarts(from: Date, to: Date, bucket: Bucket): Date[] {
  const starts: Date[] = [];
  const step = bucket === 'hour' ? HOUR_MS : bucket === 'day' ? DAY_MS : 7 * DAY_MS;
  let cursor: Date;
  if (bucket === 'hour') cursor = new Date(Math.floor(from.getTime() / HOUR_MS) * HOUR_MS);
  else {
    const day = lagosToday(from);
    cursor = lagosMidnight(day.year, day.month, day.day);
    if (bucket === 'week') {
      const weekday = (new Date(cursor.getTime() + LAGOS_OFFSET_MS).getUTCDay() + 6) % 7;
      cursor = new Date(cursor.getTime() - weekday * DAY_MS);
    }
  }
  while (cursor < to && starts.length < 2_000) {
    starts.push(cursor);
    cursor = new Date(cursor.getTime() + step);
  }
  return starts;
}

/** How to turn an order's amount into the reporting currency. */
export async function reportingRate(currency: string) {
  if (currency === 'USD') return { currency, rate: 1 };
  const stored = await CurrencyRate.findOne({ code: currency }).select('rate').lean<{ rate?: number }>();
  if (stored?.rate && stored.rate > 0) return { currency, rate: stored.rate };
  return { currency: 'USD', rate: 1 };
}

/**
 * An order total in the reporting currency. Orders paid in that currency count
 * exactly what was charged; others convert from their USD base at today's rate.
 */
export function orderRevenueExpr(rate: { currency: string; rate: number }) {
  const usd = { $ifNull: ['$baseTotal', { $divide: ['$total', { $cond: [{ $gt: [{ $ifNull: ['$exchangeRate', 0] }, 0] }, '$exchangeRate', 1] }] }] };
  return { $cond: [{ $eq: ['$currency', rate.currency] }, '$total', { $multiply: [usd, rate.rate] }] };
}

/** A line's merchandise revenue after its discounts, in the reporting currency. Use after $unwind: '$items'. */
export function lineRevenueExpr(rate: { currency: string; rate: number }) {
  const exchange = { $cond: [{ $gt: [{ $ifNull: ['$exchangeRate', 0] }, 0] }, '$exchangeRate', 1] };
  const quantity = { $ifNull: ['$items.quantity', 1] };
  const charged = { $subtract: [{ $multiply: [{ $ifNull: ['$items.price', 0] }, quantity] }, { $add: [{ $ifNull: ['$items.discount', 0] }, { $ifNull: ['$items.couponDiscount', 0] }] }] };
  const usd = { $subtract: [
    { $multiply: [{ $ifNull: ['$items.basePrice', { $divide: [{ $ifNull: ['$items.price', 0] }, exchange] }] }, quantity] },
    { $add: [{ $divide: [{ $ifNull: ['$items.discount', 0] }, exchange] }, { $ifNull: ['$items.baseCouponDiscount', { $divide: [{ $ifNull: ['$items.couponDiscount', 0] }, exchange] }] }] },
  ] };
  return { $cond: [{ $eq: ['$currency', rate.currency] }, charged, { $multiply: [usd, rate.rate] }] };
}

// Not a visit that left straight away: under 10 seconds on one page, with nothing added and nothing bought.
export const bounceExpr = { $and: [
  { $lte: ['$pageviews', 1] },
  { $lt: ['$activeMs', 10_000] },
  { $eq: [{ $ifNull: ['$cartAdds', 0] }, 0] },
  { $eq: [{ $size: { $ifNull: ['$orderNumbers', []] } }, 0] },
] };

export const percent = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);
export const average = (sum: number, count: number) => (count > 0 ? sum / count : 0);
