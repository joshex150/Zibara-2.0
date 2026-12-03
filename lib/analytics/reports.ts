import { gunzipSync } from 'node:zlib';
import connectDB from '@/lib/mongodb';
import AnalyticsEvent from '@/models/AnalyticsEvent';
import AnalyticsPageview from '@/models/AnalyticsPageview';
import AnalyticsRecording from '@/models/AnalyticsRecording';
import AnalyticsSession from '@/models/AnalyticsSession';
import AnalyticsSpend from '@/models/AnalyticsSpend';
import AnalyticsVisitor from '@/models/AnalyticsVisitor';
import Order from '@/models/Order';
import Product from '@/models/Product';
import { CHANNELS } from '@/lib/analytics/classify';
import { REPORT_TIMEZONE, getAnalyticsSettings } from '@/lib/analytics/settings';
import {
  average, bounceExpr, bucketStarts, filterMatch, lineRevenueExpr, orderRevenueExpr, percent, reportingRate, truncExpr,
  type ReportQuery,
} from '@/lib/analytics/query';

/**
 * Every number on the analytics pages. Visits are counted by when they started
 * and sales by when they were paid, in Lagos time. Revenue is in the reporting
 * currency chosen in Settings.
 */

type Row = { _id: unknown; [key: string]: any };
type Range = { from: Date; to: Date };
type Rate = Awaited<ReturnType<typeof reportingRate>>;

const DAY_MS = 24 * 60 * 60_000;
const ACTIVE_WINDOW_MS = 5 * 60_000;
const hasFilters = (q: ReportQuery) => Object.keys(q.filters).length > 0;
const between = (range: Range) => ({ $gte: range.from, $lt: range.to });
const ranged = (q: ReportQuery, range?: Range) => range || { from: q.from, to: q.to };

const sessionMatch = (q: ReportQuery, range?: Range) => ({ startedAt: between(ranged(q, range)), ...filterMatch(q.filters) });
const pageviewMatch = (q: ReportQuery, range?: Range) => ({ startedAt: between(ranged(q, range)), ...filterMatch(q.filters) });
const eventMatch = (q: ReportQuery, type: string | { $in: string[] }, range?: Range) => ({ at: between(ranged(q, range)), type, ...filterMatch(q.filters) });
// Sales before paidAt existed are dated by when they were placed.
const orderMatch = (q: ReportQuery, range?: Range) => {
  const span = between(ranged(q, range));
  return {
    paymentStatus: 'paid',
    $or: [{ paidAt: span }, { paidAt: { $exists: false }, createdAt: span }],
    ...(hasFilters(q) ? filterMatch(q.filters, 'attribution.') : {}),
  };
};

async function currencyContext() {
  const settings = await getAnalyticsSettings();
  return reportingRate(settings.reportingCurrency);
}

const groupTotals = {
  sessions: { $sum: 1 },
  activeMs: { $sum: '$activeMs' },
  durationMs: { $sum: { $subtract: ['$lastSeenAt', '$startedAt'] } },
  pageviews: { $sum: '$pageviews' },
  bounces: { $sum: { $cond: [bounceExpr, 1, 0] } },
  carts: { $sum: { $cond: [{ $gt: ['$cartAdds', 0] }, 1, 0] } },
  checkouts: { $sum: { $cond: [{ $ifNull: ['$checkoutAt', false] }, 1, 0] } },
  payments: { $sum: { $cond: [{ $gt: [{ $size: { $ifNull: ['$orderNumbers', []] } }, 0] }, 1, 0] } },
};

function sessionStats(row: Partial<Row> | undefined) {
  const sessions = Number(row?.sessions || 0);
  return {
    sessions,
    visitors: Number(row?.visitors || 0),
    bounceRate: percent(Number(row?.bounces || 0), sessions),
    avgEngagedMs: Math.round(average(Number(row?.activeMs || 0), sessions)),
    avgDurationMs: Math.round(average(Number(row?.durationMs || 0), sessions)),
    viewsPerSession: Math.round(average(Number(row?.pageviews || 0), sessions) * 100) / 100,
    cartRate: percent(Number(row?.carts || 0), sessions),
    checkoutRate: percent(Number(row?.checkouts || 0), sessions),
  };
}

/** Sessions grouped by one field, with sales credited to the same field merged in. */
async function breakdown(q: ReportQuery, rate: Rate, field: string, options: { limit?: number; match?: Record<string, unknown>; orderField?: string; withOrders?: boolean } = {}) {
  const key = { $ifNull: [`$${field}`, '(none)'] };
  const [rows, sales] = await Promise.all([
    AnalyticsSession.aggregate<Row>([
      { $match: { ...sessionMatch(q), ...options.match } },
      { $group: { _id: key, ...groupTotals, visitors: { $addToSet: '$visitorId' } } },
      { $set: { visitors: { $size: '$visitors' } } },
      { $sort: { sessions: -1 } },
      { $limit: options.limit ?? 50 },
    ]).allowDiskUse(true),
    options.withOrders === false ? Promise.resolve([] as Row[]) : Order.aggregate<Row>([
      { $match: orderMatch(q) },
      { $group: {
        _id: { $ifNull: [`$attribution.${options.orderField || field}`, { $cond: [{ $ifNull: ['$attribution.sessionId', false] }, '(none)', '(not tracked)'] }] },
        orders: { $sum: 1 },
        revenue: { $sum: orderRevenueExpr(rate) },
      } },
    ]),
  ]);
  const salesBy = new Map(sales.map((row) => [String(row._id), row]));
  const out = rows.map((row) => {
    const sale = salesBy.get(String(row._id));
    salesBy.delete(String(row._id));
    const orders = Number(sale?.orders || 0);
    return { key: String(row._id), ...sessionStats(row), orders, revenue: Number(sale?.revenue || 0), conversionRate: percent(orders, Number(row.sessions)) };
  });
  // Sales whose visit started before this period, or that the tracker never saw, still count.
  for (const [key, sale] of salesBy) out.push({ key, ...sessionStats(undefined), orders: Number(sale.orders), revenue: Number(sale.revenue), conversionRate: 0 });
  return out;
}

async function trafficTotals(q: ReportQuery, rate: Rate, range: Range) {
  const [[sessionRow], [visitorRow], pageviews, [orderRow]] = await Promise.all([
    AnalyticsSession.aggregate<Row>([{ $match: sessionMatch(q, range) }, { $group: { _id: null, ...groupTotals } }]),
    AnalyticsSession.aggregate<Row>([{ $match: sessionMatch(q, range) }, { $group: { _id: '$visitorId' } }, { $count: 'visitors' }]).allowDiskUse(true),
    AnalyticsPageview.countDocuments(pageviewMatch(q, range)),
    Order.aggregate<Row>([{ $match: orderMatch(q, range) }, { $group: { _id: null, orders: { $sum: 1 }, revenue: { $sum: orderRevenueExpr(rate) } } }]),
  ]);
  const stats = sessionStats({ ...sessionRow, visitors: visitorRow?.visitors });
  const orders = Number(orderRow?.orders || 0);
  const revenue = Number(orderRow?.revenue || 0);
  return { ...stats, pageviews, orders, revenue, avgOrderValue: orders ? revenue / orders : 0, conversionRate: percent(orders, stats.sessions) };
}

async function series(q: ReportQuery, rate: Rate, range: Range) {
  const [sessions, pageviews, orders] = await Promise.all([
    AnalyticsSession.aggregate<Row>([
      { $match: sessionMatch(q, range) },
      { $group: { _id: truncExpr('$startedAt', q.bucket), ...groupTotals, visitors: { $addToSet: '$visitorId' } } },
      { $set: { visitors: { $size: '$visitors' } } },
    ]).allowDiskUse(true),
    AnalyticsPageview.aggregate<Row>([{ $match: pageviewMatch(q, range) }, { $group: { _id: truncExpr('$startedAt', q.bucket), pageviews: { $sum: 1 } } }]),
    Order.aggregate<Row>([
      { $match: orderMatch(q, range) },
      { $group: { _id: truncExpr({ $ifNull: ['$paidAt', '$createdAt'] }, q.bucket), orders: { $sum: 1 }, revenue: { $sum: orderRevenueExpr(rate) } } },
    ]),
  ]);
  const at = (rows: Row[]) => new Map(rows.map((row) => [new Date(row._id as Date).getTime(), row]));
  const [s, p, o] = [at(sessions), at(pageviews), at(orders)];
  return bucketStarts(range.from, range.to, q.bucket).map((start) => {
    const t = start.getTime();
    const stats = sessionStats(s.get(t));
    const ordersIn = Number(o.get(t)?.orders || 0);
    return {
      t: start.toISOString(),
      visitors: stats.visitors,
      sessions: stats.sessions,
      pageviews: Number(p.get(t)?.pageviews || 0),
      bounceRate: stats.bounceRate,
      avgEngagedMs: stats.avgEngagedMs,
      orders: ordersIn,
      revenue: Number(o.get(t)?.revenue || 0),
      conversionRate: percent(ordersIn, stats.sessions),
    };
  });
}

async function productNames(ids: string[]) {
  const valid = ids.filter((id) => /^[a-f\d]{24}$/i.test(id));
  const products = valid.length ? await Product.find({ _id: { $in: valid } }).select('name images category inStock').lean<Array<{ _id: unknown; name: string; images?: string[]; category?: string; inStock?: boolean }>>() : [];
  return new Map(products.map((product) => [String(product._id), { name: product.name, image: product.images?.[0] || '', category: product.category || '', inStock: product.inStock !== false }]));
}

export async function overviewReport(q: ReportQuery) {
  await connectDB();
  const { storageError } = await getAnalyticsSettings();
  const rate = await currencyContext();
  const [current, previous, chart, previousChart, pages, sources, channels, countries, devices, productViews] = await Promise.all([
    trafficTotals(q, rate, q),
    trafficTotals(q, rate, q.previous),
    series(q, rate, q),
    series(q, rate, q.previous),
    AnalyticsPageview.aggregate<Row>([
      { $match: pageviewMatch(q) },
      { $group: { _id: '$path', views: { $sum: 1 }, visitors: { $addToSet: '$visitorId' }, activeMs: { $sum: '$activeMs' } } },
      { $set: { visitors: { $size: '$visitors' } } },
      { $sort: { views: -1 } }, { $limit: 8 },
    ]).allowDiskUse(true),
    breakdown(q, rate, 'source', { limit: 8 }),
    breakdown(q, rate, 'channel', { limit: 20 }),
    breakdown(q, rate, 'country', { limit: 8 }),
    breakdown(q, rate, 'device', { limit: 5, withOrders: false }),
    AnalyticsPageview.aggregate<Row>([
      { $match: { ...pageviewMatch(q), productId: { $exists: true } } },
      { $group: { _id: '$productId', views: { $sum: 1 }, visitors: { $addToSet: '$visitorId' } } },
      { $set: { visitors: { $size: '$visitors' } } },
      { $sort: { views: -1 } }, { $limit: 6 },
    ]).allowDiskUse(true),
  ]);
  const names = await productNames(productViews.map((row) => String(row._id)));
  return {
    storageError: storageError ?? null,
    currency: rate.currency,
    bucket: q.bucket,
    totals: current,
    previous,
    series: chart,
    previousSeries: previousChart,
    pages: pages.map((row) => ({ key: String(row._id), views: row.views, visitors: row.visitors, avgEngagedMs: Math.round(average(row.activeMs, row.views)) })),
    sources,
    channels: channels.map((row) => ({ ...row, label: CHANNELS[row.key as keyof typeof CHANNELS] || row.key })),
    countries,
    devices,
    products: productViews.map((row) => ({ key: String(row._id), views: row.views, visitors: row.visitors, ...(names.get(String(row._id)) || { name: 'Removed product', image: '' }) })),
  };
}

export async function liveReport() {
  await connectDB();
  const now = Date.now();
  const since = new Date(now - ACTIVE_WINDOW_MS);
  const halfHour = new Date(now - 30 * 60_000);
  const [rate, settings] = await Promise.all([currencyContext(), getAnalyticsSettings()]);
  const startOfDay = new Date(now - ((now + 60 * 60_000) % DAY_MS));
  const [active, perMinute, events, pageviews, todaySessions, todayOrders, latest] = await Promise.all([
    AnalyticsSession.find({ lastSeenAt: { $gte: since } }).sort({ lastSeenAt: -1 }).limit(200)
      .select('visitorId consent startedAt lastSeenAt exitPath entryPath channel source campaign country region city device browser os inApp pageviews activeMs cartAdds orderNumbers hasReplay').lean<Row[]>(),
    AnalyticsPageview.aggregate<Row>([
      { $match: { startedAt: { $gte: halfHour } } },
      { $group: { _id: { $dateTrunc: { date: '$startedAt', unit: 'minute' } }, views: { $sum: 1 } } },
    ]),
    AnalyticsEvent.find({ at: { $gte: halfHour }, type: { $in: ['add_to_cart', 'remove_from_cart', 'begin_checkout', 'payment_started', 'newsletter_signup', 'search', 'rage_click', 'error', 'custom_order_submitted', 'contact_message_sent'] } })
      .sort({ at: -1 }).limit(40).select('type at path sessionId props country device').lean<Row[]>(),
    AnalyticsPageview.find({ startedAt: { $gte: halfHour } }).sort({ startedAt: -1 }).limit(40).select('path startedAt sessionId country device title').lean<Row[]>(),
    AnalyticsSession.countDocuments({ startedAt: { $gte: startOfDay } }),
    Order.aggregate<Row>([{ $match: { paymentStatus: 'paid', paidAt: { $gte: startOfDay } } }, { $group: { _id: null, orders: { $sum: 1 }, revenue: { $sum: orderRevenueExpr(rate) } } }]),
    AnalyticsSession.findOne().sort({ lastSeenAt: -1 }).select('lastSeenAt').lean<{ lastSeenAt: Date }>(),
  ]);
  const minutes = new Map(perMinute.map((row) => [new Date(row._id as Date).getTime(), Number(row.views)]));
  const firstMinute = Math.floor(halfHour.getTime() / 60_000) * 60_000;
  const count = (field: string) => {
    const tally = new Map<string, number>();
    for (const session of active) tally.set(String(session[field] ?? '(none)'), (tally.get(String(session[field] ?? '(none)')) || 0) + 1);
    return [...tally.entries()].map(([key, visitors]) => ({ key, visitors })).sort((a, b) => b.visitors - a.visitors).slice(0, 8);
  };
  const feed = [
    ...events.map((event) => ({ kind: event.type, at: event.at, path: event.path, sessionId: event.sessionId, country: event.country, device: event.device, detail: event.props?.name || event.props?.q || event.props?.label || event.props?.msg || event.props?.location || event.props?.orderNumber || '' })),
    ...pageviews.map((view) => ({ kind: 'pageview', at: view.startedAt, path: view.path, sessionId: view.sessionId, country: view.country, device: view.device, detail: view.title || '' })),
  ].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime()).slice(0, 40);
  return {
    currency: rate.currency,
    // So the page can say why the person looking at it isn't in these numbers.
    countAdmins: settings.countAdmins,
    lastActivityAt: latest?.lastSeenAt ?? null,
    activeNow: active.length,
    visitors: active.map((session) => ({ ...session, id: session._id })),
    pages: count('exitPath'),
    sources: count('source'),
    countries: count('country'),
    devices: count('device'),
    perMinute: Array.from({ length: 31 }, (_, index) => {
      const t = firstMinute + index * 60_000;
      return { t: new Date(t).toISOString(), views: minutes.get(t) || 0 };
    }),
    feed,
    today: { sessions: todaySessions, orders: Number(todayOrders[0]?.orders || 0), revenue: Number(todayOrders[0]?.revenue || 0) },
  };
}

/** Spend that overlaps the period, counted for the days that fall inside it. */
async function spendInRange(q: ReportQuery) {
  const entries = await AnalyticsSpend.find({ from: { $lt: q.to }, to: { $gte: q.from } }).lean<Array<{ campaign: string; amount: number; currency: string; from: Date; to: Date; platform?: string }>>();
  const byCampaign = new Map<string, { spend: number; currencies: Set<string>; platforms: Set<string> }>();
  for (const entry of entries) {
    const start = new Date(entry.from).getTime();
    const end = new Date(entry.to).getTime() + DAY_MS;
    const overlap = Math.max(0, Math.min(end, q.to.getTime()) - Math.max(start, q.from.getTime()));
    const share = end > start ? overlap / (end - start) : 0;
    const current = byCampaign.get(entry.campaign) || { spend: 0, currencies: new Set<string>(), platforms: new Set<string>() };
    current.spend += entry.amount * share;
    current.currencies.add(entry.currency);
    if (entry.platform) current.platforms.add(entry.platform);
    byCampaign.set(entry.campaign, current);
  }
  return byCampaign;
}

export async function sourcesReport(q: ReportQuery) {
  await connectDB();
  const rate = await currencyContext();
  const [channels, sourceMedium, campaigns, referrers, landing, spend, campaignSources] = await Promise.all([
    breakdown(q, rate, 'channel', { limit: 30 }),
    (async () => {
      const [rows, sales] = await Promise.all([
        AnalyticsSession.aggregate<Row>([
          { $match: sessionMatch(q) },
          { $group: { _id: { source: '$source', medium: '$medium', channel: '$channel' }, ...groupTotals, visitors: { $addToSet: '$visitorId' } } },
          { $set: { visitors: { $size: '$visitors' } } },
          { $sort: { sessions: -1 } }, { $limit: 100 },
        ]).allowDiskUse(true),
        Order.aggregate<Row>([{ $match: orderMatch(q) }, { $group: { _id: { source: '$attribution.source', medium: '$attribution.medium' }, orders: { $sum: 1 }, revenue: { $sum: orderRevenueExpr(rate) } } }]),
      ]);
      const salesBy = new Map(sales.map((row: any) => [`${row._id.source}|${row._id.medium}`, row]));
      return rows.map((row: any) => {
        const sale = salesBy.get(`${row._id.source}|${row._id.medium}`);
        const orders = Number(sale?.orders || 0);
        return { key: `${row._id.source} / ${row._id.medium}`, source: row._id.source, medium: row._id.medium, channel: row._id.channel, ...sessionStats(row), orders, revenue: Number(sale?.revenue || 0), conversionRate: percent(orders, row.sessions) };
      });
    })(),
    breakdown(q, rate, 'campaign', { limit: 100, match: { campaign: { $exists: true } } }),
    breakdown(q, rate, 'referrerHost', { limit: 50, match: { referrerHost: { $exists: true } } }),
    breakdown(q, rate, 'entryPath', { limit: 50, orderField: 'landingPath' }),
    spendInRange(q),
    AnalyticsSession.aggregate<Row>([
      { $match: { ...sessionMatch(q), campaign: { $exists: true } } },
      { $group: { _id: { campaign: '$campaign', source: '$source', medium: '$medium' }, sessions: { $sum: 1 } } },
      { $sort: { sessions: -1 } },
    ]),
  ]);
  const via = new Map<string, string[]>();
  for (const row of campaignSources as any[]) via.set(row._id.campaign, [...(via.get(row._id.campaign) || []), `${row._id.source} / ${row._id.medium}`]);
  const campaignRows = campaigns.filter((row) => row.key !== '(none)' && row.key !== '(not tracked)').map((row) => {
    const cost = spend.get(row.key);
    spend.delete(row.key);
    return withSpend({ ...row, via: (via.get(row.key) || []).slice(0, 3) }, cost);
  });
  // Paid for but no visits yet: still worth seeing.
  for (const [campaign, cost] of spend) campaignRows.push(withSpend({ key: campaign, ...sessionStats(undefined), orders: 0, revenue: 0, conversionRate: 0, via: [] }, cost));
  return {
    currency: rate.currency,
    channels: channels.map((row) => ({ ...row, label: CHANNELS[row.key as keyof typeof CHANNELS] || row.key })),
    sourceMedium,
    campaigns: campaignRows.sort((a, b) => b.revenue - a.revenue || b.sessions - a.sessions),
    referrers: referrers.filter((row) => row.key !== '(none)' && row.key !== '(not tracked)'),
    landingPages: landing.filter((row) => row.key !== '(not tracked)'),
  };
}

function withSpend<T extends { orders: number; revenue: number; sessions: number }>(row: T, cost?: { spend: number; currencies: Set<string>; platforms: Set<string> }) {
  const spend = cost ? Math.round(cost.spend * 100) / 100 : 0;
  return {
    ...row,
    spend,
    spendCurrencies: cost ? [...cost.currencies] : [],
    platforms: cost ? [...cost.platforms] : [],
    roas: spend > 0 ? Math.round((row.revenue / spend) * 100) / 100 : null,
    costPerOrder: spend > 0 && row.orders ? spend / row.orders : null,
    costPerVisit: spend > 0 && row.sessions ? spend / row.sessions : null,
  };
}

export async function productsReport(q: ReportQuery) {
  await connectDB();
  const rate = await currencyContext();
  const [views, carts, removes, sales, orderItems] = await Promise.all([
    AnalyticsPageview.aggregate<Row>([
      { $match: { ...pageviewMatch(q), productId: { $exists: true } } },
      { $group: { _id: '$productId', views: { $sum: 1 }, viewers: { $addToSet: '$visitorId' }, sessions: { $addToSet: '$sessionId' }, activeMs: { $sum: '$activeMs' }, scroll: { $sum: '$scrollPct' } } },
      { $set: { viewers: { $size: '$viewers' }, sessions: { $size: '$sessions' } } },
    ]).allowDiskUse(true),
    AnalyticsEvent.aggregate<Row>([
      { $match: { ...eventMatch(q, 'add_to_cart'), productId: { $exists: true } } },
      { $group: { _id: '$productId', adds: { $sum: 1 }, units: { $sum: { $ifNull: ['$props.qty', 1] } }, sessions: { $addToSet: '$sessionId' }, name: { $last: '$props.name' } } },
      { $set: { sessions: { $size: '$sessions' } } },
    ]),
    AnalyticsEvent.aggregate<Row>([{ $match: { ...eventMatch(q, 'remove_from_cart'), productId: { $exists: true } } }, { $group: { _id: '$productId', removes: { $sum: 1 } } }]),
    Order.aggregate<Row>([
      { $match: orderMatch(q) },
      { $unwind: '$items' },
      { $group: { _id: { $toString: '$items.productId' }, name: { $last: '$items.name' }, image: { $last: '$items.image' }, orders: { $addToSet: '$_id' }, units: { $sum: { $ifNull: ['$items.quantity', 1] } }, revenue: { $sum: lineRevenueExpr(rate) } } },
      { $set: { orders: { $size: '$orders' } } },
    ]),
    Order.find(orderMatch(q)).sort({ paidAt: -1 }).limit(5_000).select('items.productId items.name').lean<Array<{ items?: Array<{ productId?: unknown; name?: string }> }>>(),
  ]);
  const ids = [...new Set([...views, ...carts, ...sales].map((row) => String(row._id)).filter((id) => id && id !== 'null'))];
  const names = await productNames(ids);
  const by = (rows: Row[]) => new Map(rows.map((row) => [String(row._id), row]));
  const [v, c, r, s] = [by(views), by(carts), by(removes), by(sales)];
  const products = ids.map((id) => {
    const view = v.get(id); const cart = c.get(id); const sale = s.get(id);
    const known = names.get(id);
    const viewSessions = Number(view?.sessions || 0);
    const cartSessions = Number(cart?.sessions || 0);
    return {
      id,
      name: known?.name || sale?.name || cart?.name || 'Removed product',
      image: known?.image || sale?.image || '',
      category: known?.category || '',
      inStock: known?.inStock ?? false,
      views: Number(view?.views || 0),
      viewers: Number(view?.viewers || 0),
      avgEngagedMs: Math.round(average(Number(view?.activeMs || 0), Number(view?.views || 0))),
      avgScroll: Math.round(average(Number(view?.scroll || 0), Number(view?.views || 0))),
      cartAdds: Number(cart?.adds || 0),
      unitsAdded: Number(cart?.units || 0),
      cartRemoves: Number(r.get(id)?.removes || 0),
      orders: Number(sale?.orders || 0),
      unitsSold: Number(sale?.units || 0),
      revenue: Number(sale?.revenue || 0),
      // Of the visits that opened the product: how many added it, and how many bought it.
      cartRate: viewSessions ? Math.min(100, percent(cartSessions, viewSessions)) : 0,
      purchaseRate: viewSessions ? Math.min(100, percent(Number(sale?.orders || 0), viewSessions)) : 0,
    };
  }).sort((a, b) => b.revenue - a.revenue || b.views - a.views);

  const pairs = new Map<string, { a: string; b: string; orders: number }>();
  for (const order of orderItems) {
    const unique = [...new Set((order.items || []).map((item) => String(item.productId || '')).filter(Boolean))].sort();
    for (let i = 0; i < unique.length; i += 1) for (let j = i + 1; j < unique.length; j += 1) {
      const key = `${unique[i]}|${unique[j]}`;
      pairs.set(key, { a: unique[i], b: unique[j], orders: (pairs.get(key)?.orders || 0) + 1 });
    }
  }
  const pairNames = await productNames([...new Set([...pairs.values()].flatMap((pair) => [pair.a, pair.b]))]);
  const nameOf = (id: string) => pairNames.get(id)?.name || products.find((product) => product.id === id)?.name || 'Removed product';
  return {
    currency: rate.currency,
    products,
    boughtTogether: [...pairs.values()].sort((a, b) => b.orders - a.orders).slice(0, 10).map((pair) => ({ ...pair, aName: nameOf(pair.a), bName: nameOf(pair.b) })),
  };
}

export async function pagesReport(q: ReportQuery) {
  await connectDB();
  const [pages, exits, entries, vitals, errors] = await Promise.all([
    AnalyticsPageview.aggregate<Row>([
      { $match: pageviewMatch(q) },
      { $group: {
        _id: '$path', title: { $last: '$title' }, views: { $sum: 1 }, visitors: { $addToSet: '$visitorId' },
        activeMs: { $sum: '$activeMs' }, scroll: { $sum: '$scrollPct' }, scrollMs: { $sum: '$scrollMs' }, clicks: { $sum: '$clicks' },
        reached75: { $sum: { $cond: [{ $gte: ['$scrollPct', 75] }, 1, 0] } },
      } },
      { $set: { visitors: { $size: '$visitors' } } },
      { $sort: { views: -1 } }, { $limit: 300 },
    ]).allowDiskUse(true),
    AnalyticsSession.aggregate<Row>([{ $match: sessionMatch(q) }, { $group: { _id: '$exitPath', exits: { $sum: 1 } } }]),
    AnalyticsSession.aggregate<Row>([{ $match: sessionMatch(q) }, { $group: { _id: '$entryPath', entries: { $sum: 1 }, bounces: { $sum: { $cond: [bounceExpr, 1, 0] } } } }]),
    AnalyticsPageview.find({ ...pageviewMatch(q), 'vitals.lcp': { $exists: true } }).sort({ startedAt: -1 }).limit(5_000).select('vitals device').lean<Array<{ vitals?: Record<string, number>; device?: string }>>(),
    AnalyticsEvent.aggregate<Row>([
      { $match: eventMatch(q, 'error') },
      { $group: { _id: '$props.msg', count: { $sum: 1 }, sessions: { $addToSet: '$sessionId' }, paths: { $addToSet: '$path' }, browsers: { $addToSet: '$browser' }, lastAt: { $max: '$at' }, example: { $last: '$sessionId' }, src: { $last: '$props.src' } } },
      { $set: { sessions: { $size: '$sessions' } } },
      { $sort: { count: -1 } }, { $limit: 50 },
    ]),
  ]);
  const exitBy = new Map(exits.map((row) => [String(row._id), Number(row.exits)]));
  const entryBy = new Map(entries.map((row) => [String(row._id), row]));
  return {
    pages: pages.map((row) => {
      const views = Number(row.views);
      const entry = entryBy.get(String(row._id));
      return {
        key: String(row._id), title: row.title || '', views, visitors: row.visitors,
        avgEngagedMs: Math.round(average(row.activeMs, views)),
        avgScroll: Math.round(average(row.scroll, views)),
        avgScrollMs: Math.round(average(row.scrollMs, views)),
        reached75: percent(row.reached75, views),
        clicks: Number(row.clicks),
        entries: Number(entry?.entries || 0),
        bounceRate: percent(Number(entry?.bounces || 0), Number(entry?.entries || 0)),
        exitRate: percent(exitBy.get(String(row._id)) || 0, views),
      };
    }),
    vitals: vitalsSummary(vitals),
    errors: errors.map((row) => ({ message: String(row._id || 'Unknown error'), count: row.count, sessions: row.sessions, paths: (row.paths || []).slice(0, 5), browsers: (row.browsers || []).filter(Boolean).slice(0, 5), lastAt: row.lastAt, example: row.example, src: row.src || '' })),
  };
}

// Google's thresholds for a good and a poor experience.
const VITAL_LIMITS: Record<string, [number, number]> = { lcp: [2500, 4000], inp: [200, 500], cls: [0.1, 0.25], fcp: [1800, 3000], ttfb: [800, 1800] };

function percentile(values: number[], p: number) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
}

function vitalsSummary(rows: Array<{ vitals?: Record<string, number>; device?: string }>) {
  return Object.fromEntries(Object.entries(VITAL_LIMITS).map(([name, [good, poor]]) => {
    const values = rows.map((row) => row.vitals?.[name]).filter((value): value is number => typeof value === 'number');
    return [name, {
      samples: values.length,
      p75: percentile(values, 0.75),
      good: percent(values.filter((value) => value <= good).length, values.length),
      poor: percent(values.filter((value) => value > poor).length, values.length),
      limits: { good, poor },
    }];
  }));
}

const deviceOfWidth = (device: string) => (device === 'mobile' ? { $lt: 768 } : device === 'tablet' ? { $gte: 768, $lt: 1024 } : { $gte: 1024 });

export async function pageDetailReport(q: ReportQuery, path: string, device = 'mobile') {
  await connectDB();
  const pathMatch = { ...pageviewMatch(q), path };
  const onPage = (type: string) => ({ ...eventMatch(q, type), path });
  const [[summary], scrollBuckets, clicks, rage, dead, points, fields, vitals, errors, next, previous, outbound, [entry], [exit]] = await Promise.all([
    AnalyticsPageview.aggregate<Row>([
      { $match: pathMatch },
      { $group: { _id: null, title: { $last: '$title' }, views: { $sum: 1 }, visitors: { $addToSet: '$visitorId' }, activeMs: { $sum: '$activeMs' }, scroll: { $sum: '$scrollPct' }, scrollMs: { $sum: '$scrollMs' }, clicks: { $sum: '$clicks' }, height: { $avg: '$docHeight' } } },
      { $set: { visitors: { $size: '$visitors' } } },
    ]).allowDiskUse(true),
    AnalyticsPageview.aggregate<Row>([{ $match: pathMatch }, { $bucket: { groupBy: '$scrollPct', boundaries: [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 101], default: 'other', output: { views: { $sum: 1 } } } }]),
    AnalyticsEvent.aggregate<Row>([
      { $match: onPage('click') },
      { $group: { _id: { label: '$props.label', tag: '$props.tag' }, clicks: { $sum: 1 }, sessions: { $addToSet: '$sessionId' }, href: { $last: '$props.href' } } },
      { $set: { sessions: { $size: '$sessions' } } },
      { $sort: { clicks: -1 } }, { $limit: 40 },
    ]),
    AnalyticsEvent.aggregate<Row>([{ $match: onPage('rage_click') }, { $group: { _id: '$props.label', count: { $sum: 1 }, example: { $last: '$sessionId' } } }, { $sort: { count: -1 } }, { $limit: 20 }]),
    AnalyticsEvent.aggregate<Row>([{ $match: onPage('dead_click') }, { $group: { _id: '$props.label', count: { $sum: 1 }, example: { $last: '$sessionId' } } }, { $sort: { count: -1 } }, { $limit: 20 }]),
    AnalyticsEvent.find({ ...onPage('click'), 'props.vw': deviceOfWidth(device) }).sort({ at: -1 }).limit(4_000).select('props.sel props.rx props.ry props.x props.y props.vw props.dh').lean<Row[]>(),
    AnalyticsEvent.aggregate<Row>([
      { $match: onPage('form_field') },
      { $group: { _id: '$props.field', touched: { $sum: 1 }, filled: { $sum: { $cond: ['$props.filled', 1, 0] } }, ms: { $sum: { $ifNull: ['$props.ms', 0] } }, sessions: { $addToSet: '$sessionId' }, first: { $min: '$at' } } },
      { $set: { sessions: { $size: '$sessions' } } },
      { $sort: { sessions: -1 } }, { $limit: 30 },
    ]),
    AnalyticsPageview.find({ ...pathMatch, 'vitals.lcp': { $exists: true } }).sort({ startedAt: -1 }).limit(3_000).select('vitals device').lean<Array<{ vitals?: Record<string, number>; device?: string }>>(),
    AnalyticsEvent.aggregate<Row>([{ $match: onPage('error') }, { $group: { _id: '$props.msg', count: { $sum: 1 }, example: { $last: '$sessionId' } } }, { $sort: { count: -1 } }, { $limit: 20 }]),
    AnalyticsPageview.aggregate<Row>([{ $match: { ...pageviewMatch(q), prevPath: path } }, { $group: { _id: '$path', views: { $sum: 1 } } }, { $sort: { views: -1 } }, { $limit: 10 }]),
    AnalyticsPageview.aggregate<Row>([{ $match: { ...pathMatch, prevPath: { $exists: true } } }, { $group: { _id: '$prevPath', views: { $sum: 1 } } }, { $sort: { views: -1 } }, { $limit: 10 }]),
    AnalyticsEvent.aggregate<Row>([{ $match: onPage('outbound') }, { $group: { _id: '$props.href', clicks: { $sum: 1 } } }, { $sort: { clicks: -1 } }, { $limit: 20 }]),
    AnalyticsSession.aggregate<Row>([{ $match: { ...sessionMatch(q), entryPath: path } }, { $group: { _id: null, entries: { $sum: 1 }, bounces: { $sum: { $cond: [bounceExpr, 1, 0] } } } }]),
    AnalyticsSession.aggregate<Row>([{ $match: { ...sessionMatch(q), exitPath: path } }, { $count: 'exits' }]),
  ]);
  const views = Number(summary?.views || 0);
  const counts = new Map(scrollBuckets.map((row) => [Number(row._id), Number(row.views)]));
  // Share of views that got at least this far down the page.
  const reach = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100].map((depth) => {
    let reached = 0;
    for (const [bucket, count] of counts) if (bucket >= depth) reached += count;
    return { depth, percent: percent(reached, views) };
  });
  return {
    path,
    device,
    title: summary?.title || '',
    views,
    visitors: Number(summary?.visitors || 0),
    avgEngagedMs: Math.round(average(Number(summary?.activeMs || 0), views)),
    avgScroll: Math.round(average(Number(summary?.scroll || 0), views)),
    avgScrollMs: Math.round(average(Number(summary?.scrollMs || 0), views)),
    clicks: Number(summary?.clicks || 0),
    avgHeight: Math.round(Number(summary?.height || 0)),
    entries: Number(entry?.entries || 0),
    bounceRate: percent(Number(entry?.bounces || 0), Number(entry?.entries || 0)),
    exitRate: percent(Number(exit?.exits || 0), views),
    reach,
    clickTargets: clicks.map((row: any) => ({ label: row._id?.label || '(unlabelled)', tag: row._id?.tag || '', clicks: row.clicks, sessions: row.sessions, href: row.href || '' })),
    rageClicks: rage.map((row) => ({ label: String(row._id || '(unlabelled)'), count: row.count, example: row.example })),
    deadClicks: dead.map((row) => ({ label: String(row._id || '(unlabelled)'), count: row.count, example: row.example })),
    points: points.map((row) => row.props).filter(Boolean),
    fields: fields.sort((a, b) => new Date(a.first).getTime() - new Date(b.first).getTime()).map((row) => ({ field: String(row._id || '(unnamed)'), touched: row.touched, filled: percent(row.filled, row.touched), avgMs: Math.round(average(row.ms, row.touched)), sessions: row.sessions })),
    vitals: vitalsSummary(vitals),
    errors: errors.map((row) => ({ message: String(row._id || 'Unknown error'), count: row.count, example: row.example })),
    next: next.map((row) => ({ key: String(row._id), views: row.views })),
    previous: previous.map((row) => ({ key: String(row._id), views: row.views })),
    outbound: outbound.map((row) => ({ key: String(row._id || ''), clicks: row.clicks })),
  };
}

const CHECKOUT_FIELDS = ['firstName', 'lastName', 'email', 'phone', 'instagram', 'marketingOptIn', 'address', 'country', 'state', 'city', 'zipCode', 'gateway'];

export async function funnelReport(q: ReportQuery) {
  await connectDB();
  const range = { $gte: q.from, $lt: q.to };
  const paidMatch = { paymentStatus: 'paid', 'attribution.sessionStartedAt': range, ...filterMatch(q.filters, 'attribution.') };
  const [[totals], productSessions, [paid], byDevice, productByDevice, paidByDevice, fields, abandoned] = await Promise.all([
    AnalyticsSession.aggregate<Row>([{ $match: sessionMatch(q) }, { $group: { _id: null, ...groupTotals } }]),
    AnalyticsPageview.aggregate<Row>([{ $match: { ...pageviewMatch(q), productId: { $exists: true } } }, { $group: { _id: '$sessionId' } }, { $count: 'sessions' }]).allowDiskUse(true),
    Order.aggregate<Row>([{ $match: paidMatch }, { $group: { _id: '$attribution.sessionId' } }, { $count: 'sessions' }]),
    AnalyticsSession.aggregate<Row>([{ $match: sessionMatch(q) }, { $group: { _id: { $ifNull: ['$device', '(none)'] }, ...groupTotals } }]),
    AnalyticsPageview.aggregate<Row>([
      { $match: { ...pageviewMatch(q), productId: { $exists: true } } },
      { $group: { _id: { session: '$sessionId', device: '$device' } } },
      { $group: { _id: { $ifNull: ['$_id.device', '(none)'] }, sessions: { $sum: 1 } } },
    ]).allowDiskUse(true),
    Order.aggregate<Row>([{ $match: paidMatch }, { $group: { _id: { session: '$attribution.sessionId', device: '$attribution.device' } } }, { $group: { _id: { $ifNull: ['$_id.device', '(none)'] }, sessions: { $sum: 1 } } }]),
    AnalyticsEvent.aggregate<Row>([
      { $match: { ...eventMatch(q, 'form_field'), path: '/checkout' } },
      { $group: { _id: '$props.field', touched: { $sum: 1 }, filled: { $sum: { $cond: ['$props.filled', 1, 0] } }, ms: { $sum: { $ifNull: ['$props.ms', 0] } }, sessions: { $addToSet: '$sessionId' } } },
      { $set: { sessions: { $size: '$sessions' } } },
    ]),
    // Reached checkout, never started paying: the last box each one touched.
    (async () => {
      const ids = (await AnalyticsSession.find({ ...sessionMatch(q), checkoutAt: { $exists: true }, orderNumbers: { $exists: false } }).sort({ startedAt: -1 }).limit(5_000).select('_id').lean<Array<{ _id: string }>>()).map((row) => row._id);
      if (!ids.length) return { sessions: 0, lastField: [] as Array<{ field: string; sessions: number }> };
      const last = await AnalyticsEvent.aggregate<Row>([
        { $match: { sessionId: { $in: ids }, type: 'form_field', path: '/checkout' } },
        { $sort: { at: 1 } },
        { $group: { _id: '$sessionId', field: { $last: '$props.field' } } },
        { $group: { _id: '$field', sessions: { $sum: 1 } } },
        { $sort: { sessions: -1 } },
      ]);
      const touched = last.reduce((sum, row) => sum + Number(row.sessions), 0);
      return { sessions: ids.length, lastField: [...last.map((row) => ({ field: String(row._id || '(unnamed)'), sessions: Number(row.sessions) })), ...(ids.length > touched ? [{ field: '(left without typing)', sessions: ids.length - touched }] : [])] };
    })(),
  ]);
  const sessions = Number(totals?.sessions || 0);
  const steps = [
    { key: 'visit', label: 'Visited the shop', sessions },
    { key: 'product', label: 'Viewed a product', sessions: Number(productSessions[0]?.sessions || 0) },
    { key: 'cart', label: 'Added to cart', sessions: Number(totals?.carts || 0) },
    { key: 'checkout', label: 'Reached checkout', sessions: Number(totals?.checkouts || 0) },
    { key: 'payment', label: 'Started payment', sessions: Number(totals?.payments || 0) },
    { key: 'paid', label: 'Paid', sessions: Number(paid?.sessions || 0) },
  ].map((step, index, all) => ({
    ...step,
    ofVisits: percent(step.sessions, sessions),
    ofPrevious: index === 0 ? 100 : Math.min(100, percent(step.sessions, all[index - 1].sessions)),
  }));
  const productBy = new Map(productByDevice.map((row) => [String(row._id), Number(row.sessions)]));
  const paidBy = new Map(paidByDevice.map((row) => [String(row._id), Number(row.sessions)]));
  return {
    steps,
    cartAbandonment: percent(Number(totals?.carts || 0) - Number(totals?.payments || 0), Number(totals?.carts || 0)),
    checkoutAbandonment: percent(Number(totals?.checkouts || 0) - Number(totals?.payments || 0), Number(totals?.checkouts || 0)),
    devices: byDevice.map((row) => ({
      key: String(row._id),
      sessions: Number(row.sessions),
      product: productBy.get(String(row._id)) || 0,
      cart: Number(row.carts),
      checkout: Number(row.checkouts),
      payment: Number(row.payments),
      paid: paidBy.get(String(row._id)) || 0,
    })).sort((a, b) => b.sessions - a.sessions),
    checkoutFields: fields.map((row) => ({ field: String(row._id || '(unnamed)'), touched: row.touched, filled: percent(row.filled, row.touched), avgMs: Math.round(average(row.ms, row.touched)), sessions: row.sessions }))
      .sort((a, b) => (CHECKOUT_FIELDS.indexOf(a.field) + 1 || 99) - (CHECKOUT_FIELDS.indexOf(b.field) + 1 || 99)),
    abandoned,
  };
}

export async function audienceReport(q: ReportQuery) {
  await connectDB();
  const rate = await currencyContext();
  const located = (field: string) => AnalyticsSession.aggregate<Row>([
    { $match: { ...sessionMatch(q), [field]: { $exists: true } } },
    { $group: { _id: { place: `$${field}`, country: '$country' }, sessions: { $sum: 1 }, visitors: { $addToSet: '$visitorId' } } },
    { $set: { visitors: { $size: '$visitors' } } },
    { $sort: { sessions: -1 } }, { $limit: 40 },
  ]).allowDiskUse(true);
  const plain = (field: string, limit = 20) => breakdown(q, rate, field, { limit, withOrders: false });
  const [countries, regions, cities, devices, browsers, systems, apps, brands, screens, connections, languages, visitorTypes, hours] = await Promise.all([
    breakdown(q, rate, 'country', { limit: 60 }),
    located('region'),
    located('city'),
    breakdown(q, rate, 'device', { limit: 5 }),
    plain('browser'),
    plain('os'),
    plain('inApp', 15),
    plain('brand', 15),
    plain('screen', 15),
    plain('connection', 8),
    plain('language', 15),
    AnalyticsSession.aggregate<Row>([
      { $match: sessionMatch(q) },
      { $group: { _id: { $cond: [{ $eq: ['$consent', 'anonymous'] }, 'anonymous', { $cond: ['$newVisitor', 'new', 'returning'] }] }, ...groupTotals } },
    ]),
    AnalyticsSession.aggregate<Row>([
      { $match: sessionMatch(q) },
      { $group: { _id: { day: { $isoDayOfWeek: { date: '$startedAt', timezone: REPORT_TIMEZONE } }, hour: { $hour: { date: '$startedAt', timezone: REPORT_TIMEZONE } } }, sessions: { $sum: 1 } } },
    ]),
  ]);
  const place = (rows: Row[]) => rows.map((row: any) => ({ key: row._id.place, country: row._id.country || '', sessions: row.sessions, visitors: row.visitors }));
  return {
    currency: rate.currency,
    countries,
    regions: place(regions),
    cities: place(cities),
    devices,
    browsers,
    systems,
    apps: apps.filter((row) => row.key !== '(none)'),
    brands: brands.filter((row) => row.key !== '(none)'),
    screens: screens.filter((row) => row.key !== '(none)'),
    connections: connections.filter((row) => row.key !== '(none)'),
    languages: languages.filter((row) => row.key !== '(none)'),
    visitorTypes: visitorTypes.map((row) => ({ key: String(row._id), ...sessionStats(row) })),
    hours: hours.map((row: any) => ({ day: row._id.day, hour: row._id.hour, sessions: row.sessions })),
  };
}

export type SessionListOptions = {
  page: number; limit: number; sort?: string; replay?: boolean; converted?: boolean; cart?: boolean;
  frustrated?: boolean; errors?: boolean; path?: string; minSeconds?: number; visitorId?: string; live?: boolean;
};

export async function sessionList(q: ReportQuery, options: SessionListOptions) {
  await connectDB();
  const match: Record<string, unknown> = options.visitorId ? { visitorId: options.visitorId } : sessionMatch(q);
  if (options.live) {
    delete match.startedAt;
    match.lastSeenAt = { $gte: new Date(Date.now() - ACTIVE_WINDOW_MS) };
  }
  if (options.replay) match.hasReplay = true;
  if (options.converted) match['orderNumbers.0'] = { $exists: true };
  if (options.cart) match.cartAdds = { $gt: 0 };
  if (options.errors) match.jsErrors = { $gt: 0 };
  if (options.frustrated) match.$or = [{ rageClicks: { $gt: 0 } }, { deadClicks: { $gt: 0 } }];
  if (options.minSeconds) match.activeMs = { $gte: options.minSeconds * 1000 };
  if (options.path) {
    const ids = await AnalyticsPageview.distinct('sessionId', { ...pageviewMatch(q), path: options.path });
    match._id = { $in: ids.slice(0, 20_000) };
  }
  const sort: Record<string, 1 | -1> = options.sort === 'engaged' ? { activeMs: -1 } : options.sort === 'pages' ? { pageviews: -1, startedAt: -1 } : { startedAt: -1 };
  const [rows, total] = await Promise.all([
    AnalyticsSession.find(match).sort(sort).skip((options.page - 1) * options.limit).limit(options.limit)
      .select('-landingQuery -clickIds').lean<Row[]>(),
    AnalyticsSession.countDocuments(match),
  ]);
  const orderNumbers = rows.flatMap((row) => row.orderNumbers || []);
  const visitorIds = rows.filter((row) => row.consent === 'full').map((row) => row.visitorId);
  const [paid, visitors] = await Promise.all([
    orderNumbers.length ? Order.find({ orderNumber: { $in: orderNumbers }, paymentStatus: 'paid' }).select('orderNumber').lean<Array<{ orderNumber: string }>>() : [],
    visitorIds.length ? AnalyticsVisitor.find({ _id: { $in: visitorIds } }).select('name email sessions').lean<Row[]>() : [],
  ]);
  const paidSet = new Set(paid.map((order) => order.orderNumber));
  const visitorBy = new Map(visitors.map((visitor) => [String(visitor._id), visitor]));
  return {
    total,
    sessions: rows.map((row) => {
      const visitor = visitorBy.get(String(row.visitorId));
      return {
        ...row,
        id: row._id,
        paidOrders: (row.orderNumbers || []).filter((number: string) => paidSet.has(number)),
        visitorName: visitor?.name || '',
        visitorEmail: visitor?.email || '',
        visitorSessions: visitor?.sessions || 0,
        durationMs: new Date(row.lastSeenAt).getTime() - new Date(row.startedAt).getTime(),
      };
    }),
  };
}

export async function sessionDetail(id: string) {
  await connectDB();
  const session = await AnalyticsSession.findById(id).lean<Row>();
  if (!session) return null;
  const [pageviews, events, recordings, orders, visitor, others] = await Promise.all([
    AnalyticsPageview.find({ sessionId: id }).sort({ startedAt: 1 }).limit(500).lean<Row[]>(),
    AnalyticsEvent.find({ sessionId: id }).sort({ at: 1 }).limit(3_000).select('type at path pageviewId productId props').lean<Row[]>(),
    AnalyticsRecording.aggregate<Row>([
      { $match: { sessionId: id } },
      { $group: { _id: '$recordingId', pieces: { $sum: 1 }, bytes: { $sum: '$size' }, events: { $sum: '$events' }, startedAt: { $min: '$startedAt' }, endedAt: { $max: '$endedAt' } } },
      { $sort: { startedAt: 1 } },
    ]),
    session.orderNumbers?.length
      ? Order.find({ orderNumber: { $in: session.orderNumbers } }).select('orderNumber paymentStatus orderStatus total currency currencyDigits createdAt paidAt items.name items.quantity').lean<Row[]>()
      : [],
    session.consent === 'full' ? AnalyticsVisitor.findById(session.visitorId).lean<Row>() : null,
    AnalyticsSession.find({ visitorId: session.visitorId, _id: { $ne: id } }).sort({ startedAt: -1 }).limit(20)
      .select('startedAt lastSeenAt pageviews activeMs channel source campaign orderNumbers hasReplay entryPath').lean<Row[]>(),
  ]);
  return {
    session: { ...session, id: session._id, durationMs: new Date(session.lastSeenAt).getTime() - new Date(session.startedAt).getTime() },
    pageviews: pageviews.map((view) => ({ ...view, id: view._id })),
    events: events.map((event) => ({ ...event, id: event._id })),
    recordings: recordings.map((recording) => ({ id: String(recording._id), pieces: recording.pieces, bytes: recording.bytes, events: recording.events, startedAt: recording.startedAt, endedAt: recording.endedAt })),
    orders,
    visitor: visitor ? { id: visitor._id, firstSeenAt: visitor.firstSeenAt, sessions: visitor.sessions, firstTouch: visitor.firstTouch, orderNumbers: visitor.orderNumbers || [], email: visitor.email || '', name: visitor.name || '' } : null,
    otherSessions: others.map((other) => ({ ...other, id: other._id })),
  };
}

/** One recording's events as a JSON array, joined from its stored pieces without parsing them again. */
export async function recordingEvents(sessionId: string, recordingId: string): Promise<string | null> {
  await connectDB();
  const pieces = await AnalyticsRecording.find({ sessionId, recordingId }).sort({ seq: 1 }).select('data').lean<Array<{ data: any }>>();
  if (!pieces.length) return null;
  const parts = pieces.map((piece) => {
    const binary = piece.data;
    const bytes: Buffer = Buffer.isBuffer(binary) ? binary : typeof binary?.read === 'function' ? Buffer.from(binary.read(0, binary.length())) : Buffer.from(binary?.buffer ?? binary);
    return gunzipSync(bytes).toString('utf8').trim().slice(1, -1).trim();
  }).filter(Boolean);
  return `[${parts.join(',')}]`;
}

export async function spendEntries() {
  await connectDB();
  const [entries, campaigns] = await Promise.all([
    AnalyticsSpend.find().sort({ from: -1 }).limit(300).lean<Row[]>(),
    AnalyticsSession.distinct('campaign', { startedAt: { $gte: new Date(Date.now() - 180 * DAY_MS) }, campaign: { $exists: true } }),
  ]);
  return { entries: entries.map((entry) => ({ ...entry, id: String(entry._id) })), campaigns: (campaigns as string[]).filter(Boolean).sort().slice(0, 300) };
}
