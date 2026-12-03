'use client';

import { useState } from 'react';
import Link from 'next/link';
import { BarList, TrendChart } from '@/components/admin/analytics/charts';
import {
  Card, Delta, Dimmed, LoadError, countryName, dimensionLabel, flag, formatCompactMoney, formatCount, formatDuration, formatPercent,
  money, useReport, useReportHref, useReportQuery,
} from '@/components/admin/analytics/ui';

type Totals = { visitors: number; sessions: number; pageviews: number; avgEngagedMs: number; bounceRate: number; orders: number; revenue: number; conversionRate: number; avgOrderValue: number; viewsPerSession: number };
type Row = { key: string; sessions: number; orders: number; revenue: number; conversionRate: number; label?: string };
type Overview = {
  storageError: string | null;
  currency: string;
  bucket: 'hour' | 'day' | 'week';
  totals: Totals;
  previous: Totals;
  series: Array<Totals & { t: string }>;
  previousSeries: Array<Totals & { t: string }>;
  pages: Array<{ key: string; views: number; visitors: number; avgEngagedMs: number }>;
  sources: Row[];
  channels: Row[];
  countries: Row[];
  devices: Row[];
  products: Array<{ key: string; name: string; views: number; visitors: number }>;
};

type MetricKey = 'visitors' | 'sessions' | 'pageviews' | 'avgEngagedMs' | 'bounceRate' | 'orders' | 'revenue' | 'conversionRate';

export default function AnalyticsOverviewPage() {
  const { data, error, loading, reload } = useReport<Overview>('overview');
  const { update } = useReportQuery();
  const href = useReportHref();
  const [metric, setMetric] = useState<MetricKey>('visitors');
  const currency = data?.currency || 'NGN';
  const metrics: Array<{ key: MetricKey; label: string; format: (value: number) => string; axis?: (value: number) => string; inverse?: boolean; points?: boolean }> = [
    { key: 'visitors', label: 'Visitors', format: formatCount },
    { key: 'sessions', label: 'Visits', format: formatCount },
    { key: 'pageviews', label: 'Page views', format: formatCount },
    { key: 'avgEngagedMs', label: 'Engaged time per visit', format: formatDuration },
    { key: 'bounceRate', label: 'Bounce rate', format: formatPercent, inverse: true, points: true },
    { key: 'orders', label: 'Orders', format: formatCount },
    { key: 'revenue', label: 'Revenue', format: (value) => money(value, currency), axis: (value) => formatCompactMoney(value, currency) },
    { key: 'conversionRate', label: 'Conversion rate', format: formatPercent, points: true },
  ];
  const selected = metrics.find((item) => item.key === metric)!;

  if (!data) return error ? <LoadError message={error} retry={reload} /> : <p className="py-10 text-center text-sm">Loading analytics…</p>;
  const nothingYet = data.totals.sessions === 0 && data.previous.sessions === 0 && data.totals.orders === 0;

  return (
    <Dimmed loading={loading}>
      {error && <LoadError message={error} retry={reload} />}
      {data.storageError && (
        <div role="alert" className="mb-5 bg-zibara-blood px-4 py-3 text-sm text-zibara-cream">
          <p className="font-semibold">Nothing is being recorded: the database won&apos;t create the analytics collections.</p>
          <p className="mt-1">This usually means a MongoDB Atlas cluster is at its 500-collection limit. Point <code>MONGODB_URI</code> at a database with room and redeploy. The shop itself is unaffected. Database said: {data.storageError}</p>
        </div>
      )}
      {nothingYet && !data.storageError && (
        <div className="mb-5 border border-zibara-cream/10 bg-zibara-cream/5 px-4 py-3 text-sm">
          No visits recorded in this period yet. Tracking starts with the first visitor after this update. <Link href="/admin/analytics/live" className="underline">Watch it live</Link>.
        </div>
      )}

      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {metrics.map((item) => (
          <button
            key={item.key}
            type="button"
            aria-pressed={metric === item.key}
            onClick={() => setMetric(item.key)}
            data-testid="kpi"
            className={`min-w-0  border border-solid p-3 text-left transition-colors md:p-4 ${metric === item.key ? 'border-zibara-cream/50 bg-zibara-cream/10' : 'border-zibara-cream/10 bg-zibara-cream/5 hover:bg-zibara-cream/5'}`}
          >
            <span className="block truncate text-[11px] font-semibold uppercase tracking-wider text-zibara-cream/85">{item.label}</span>
            <span className="mt-1 block truncate text-xl font-bold md:text-2xl">{item.format(data.totals[item.key])}</span>
            <span className="mt-0.5 block"><Delta current={data.totals[item.key]} previous={data.previous[item.key]} inverse={item.inverse} points={item.points} /></span>
          </button>
        ))}
      </div>

      <Card className="mt-4" title={selected.label}>
        <TrendChart
          label={selected.label}
          bucket={data.bucket}
          format={selected.format}
          axisFormat={selected.axis}
          points={data.series.map((point, index) => ({ t: point.t, value: point[metric], previous: data.previousSeries[index]?.[metric] ?? null }))}
        />
      </Card>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title="Where visits came from" action={<Link href={href('/admin/analytics/sources')} className="text-xs underline">All sources</Link>}>
          <BarList
            header={['Channel', 'Visits']}
            rows={data.channels.filter((row) => row.sessions > 0).map((row) => ({ key: row.key, label: row.label || dimensionLabel('channel', row.key), value: row.sessions, detail: row.orders ? `${row.orders} sold · ${money(row.revenue, currency)}` : undefined }))}
            onSelect={(row) => update({ channel: row.key })}
          />
        </Card>
        <Card title="Top sources" action={<Link href={href('/admin/analytics/sources')} className="text-xs underline">More</Link>}>
          <BarList
            header={['Source', 'Visits']}
            rows={data.sources.filter((row) => row.sessions > 0).map((row) => ({ key: row.key, label: dimensionLabel('source', row.key), value: row.sessions, detail: row.orders ? `${formatPercent(row.conversionRate)} buy` : undefined }))}
            onSelect={(row) => update({ source: row.key })}
          />
        </Card>
        <Card title="Top pages" action={<Link href={href('/admin/analytics/pages')} className="text-xs underline">All pages</Link>}>
          <BarList
            header={['Page', 'Views']}
            rows={data.pages.map((row) => ({ key: row.key, label: row.key, value: row.views, detail: formatDuration(row.avgEngagedMs), href: href('/admin/analytics/pages/view', { path: row.key }) }))}
          />
        </Card>
        <Card title="Most viewed products" action={<Link href={href('/admin/analytics/products')} className="text-xs underline">All products</Link>}>
          <BarList
            header={['Product', 'Views']}
            rows={data.products.map((row) => ({ key: row.key, label: row.name, value: row.views, detail: `${formatCount(row.visitors)} people`, href: href('/admin/analytics/pages/view', { path: `/product/${row.key}` }) }))}
          />
        </Card>
        <Card title="Countries" action={<Link href={href('/admin/analytics/visitors')} className="text-xs underline">More</Link>}>
          <BarList
            header={['Country', 'Visits']}
            rows={data.countries.filter((row) => row.sessions > 0).map((row) => ({ key: row.key, label: `${flag(row.key)} ${countryName(row.key)}`.trim(), value: row.sessions }))}
            onSelect={(row) => update({ country: row.key })}
          />
        </Card>
        <Card title="Devices">
          <BarList
            header={['Device', 'Visits']}
            rows={data.devices.map((row) => ({ key: row.key, label: dimensionLabel('device', row.key), value: row.sessions, display: `${formatCount(row.sessions)} · ${formatPercent(data.totals.sessions ? (row.sessions / data.totals.sessions) * 100 : 0)}` }))}
            onSelect={(row) => update({ device: row.key })}
          />
        </Card>
      </div>
      <p className="mt-4 text-xs text-zibara-cream/85">
        Click a channel, source, country or device to filter every report by it. Average order value: {money(data.totals.avgOrderValue, currency)}. Pages per visit: {data.totals.viewsPerSession}.
      </p>
    </Dimmed>
  );
}
