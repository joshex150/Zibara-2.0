'use client';

import { BarList, HourGrid } from '@/components/admin/analytics/charts';
import { Card, DataTable, Dimmed, LoadError, countryName, dimensionLabel, flag, formatCount, formatDuration, formatPercent, money, useReport, useReportQuery } from '@/components/admin/analytics/ui';
import { hintClass } from '@/components/admin/mail/shared';

type Row = { key: string; sessions: number; visitors: number; bounceRate: number; avgEngagedMs: number; orders: number; revenue: number; conversionRate: number };
type Place = { key: string; country: string; sessions: number; visitors: number };
type Audience = {
  currency: string;
  countries: Row[]; regions: Place[]; cities: Place[]; devices: Row[]; browsers: Row[]; systems: Row[]; apps: Row[]; brands: Row[];
  screens: Row[]; connections: Row[]; languages: Row[]; visitorTypes: Row[];
  hours: Array<{ day: number; hour: number; sessions: number }>;
};

const languageNames = typeof Intl !== 'undefined' && 'DisplayNames' in Intl ? new Intl.DisplayNames(['en'], { type: 'language' }) : null;
const languageName = (code: string) => { try { return languageNames?.of(code) || code; } catch { return code; } };
const CONNECTIONS: Record<string, string> = { '4g': '4G or faster', '3g': '3G', '2g': '2G', 'slow-2g': 'Very slow' };
const VISITOR_TYPES: Record<string, string> = { new: 'First visit', returning: 'Came back', anonymous: 'Didn\'t accept cookies' };

export default function AnalyticsVisitorsPage() {
  const { data, error, loading, reload } = useReport<Audience>('audience');
  const { update } = useReportQuery();
  if (!data) return error ? <LoadError message={error} retry={reload} /> : <p className="py-10 text-center text-sm">Loading…</p>;
  const total = data.devices.reduce((sum, row) => sum + row.sessions, 0);
  const share = (value: number) => formatPercent(total ? Math.round((value / total) * 1000) / 10 : 0);
  const rows = (items: Row[], name: string, label: (key: string) => string = (key) => dimensionLabel(name, key)) =>
    items.filter((row) => row.sessions > 0).map((row) => ({ key: row.key, label: label(row.key), value: row.sessions, display: `${formatCount(row.sessions)} · ${share(row.sessions)}` }));

  return (
    <Dimmed loading={loading}>
      {error && <LoadError message={error} retry={reload} />}
      <Card title="Countries">
        <DataTable
          rows={data.countries}
          rowKey={(row) => row.key}
          onRowClick={(row) => update({ country: row.key })}
          limit={10}
          columns={[
            { key: 'country', label: 'Country', width: '24%', render: (row) => `${flag(row.key)} ${row.key === '(not tracked)' ? 'Not tracked' : countryName(row.key)}`.trim() },
            { key: 'sessions', label: 'Visits', align: 'right', primary: true, render: (row) => formatCount(row.sessions) },
            { key: 'visitors', label: 'People', align: 'right', render: (row) => formatCount(row.visitors) },
            { key: 'engaged', label: 'Engaged', align: 'right', render: (row) => formatDuration(row.avgEngagedMs) },
            { key: 'orders', label: 'Orders', align: 'right', render: (row) => formatCount(row.orders) },
            { key: 'revenue', label: 'Revenue', align: 'right', render: (row) => money(row.revenue, data.currency) },
            { key: 'conversion', label: 'Conversion', align: 'right', render: (row) => formatPercent(row.conversionRate) },
          ]}
        />
      </Card>

      <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        <Card title="States and regions"><BarList rows={data.regions.map((row) => ({ key: `${row.country}-${row.key}`, label: `${flag(row.country)} ${row.key}`, value: row.sessions }))} empty="Places appear once the location database has loaded." /></Card>
        <Card title="Cities"><BarList rows={data.cities.map((row) => ({ key: `${row.country}-${row.key}`, label: `${flag(row.country)} ${row.key}`, value: row.sessions }))} empty="Places appear once the location database has loaded." /></Card>
        <Card title="New and returning">
          <BarList rows={data.visitorTypes.map((row) => ({ key: row.key, label: VISITOR_TYPES[row.key] || row.key, value: row.sessions, display: `${formatCount(row.sessions)} · ${share(row.sessions)}` }))} onSelect={(row) => update({ visitor: row.key })} />
          <p className={`${hintClass} mt-2`}>Only visitors who accept cookies can be recognised when they come back.</p>
        </Card>
        <Card title="Devices"><BarList rows={rows(data.devices, 'device')} onSelect={(row) => update({ device: row.key })} /></Card>
        <Card title="Browsers"><BarList rows={rows(data.browsers, 'browser')} onSelect={(row) => update({ browser: row.key })} /></Card>
        <Card title="Inside apps">
          <BarList rows={rows(data.apps, 'inApp', (key) => `${dimensionLabel('inApp', key)} app`)} empty="No visits from inside apps in this period." />
          <p className={`${hintClass} mt-2`}>Ads and links opened inside Instagram, TikTok and other apps, rather than a normal browser.</p>
        </Card>
        <Card title="Systems"><BarList rows={rows(data.systems, 'os')} onSelect={(row) => update({ os: row.key })} /></Card>
        <Card title="Phone makers"><BarList rows={rows(data.brands, 'brand')} empty="Not known yet for this period." /></Card>
        <Card title="Connection speed"><BarList rows={rows(data.connections, 'connection', (key) => CONNECTIONS[key] || key)} empty="Browsers that report it are mostly Chrome-based." /></Card>
        <Card title="Screen sizes"><BarList rows={rows(data.screens, 'screen', (key) => key.replace('x', ' × '))} /></Card>
        <Card title="Languages"><BarList rows={rows(data.languages, 'language', languageName)} /></Card>
      </div>

      <Card className="mt-4" title="When people visit (Lagos time)">
        <HourGrid cells={data.hours} />
      </Card>
      <p className="mt-4 text-xs text-zibara-cream/85">
        Locations come from each visitor&apos;s internet address using <a href="https://db-ip.com" target="_blank" rel="noopener noreferrer" className="underline">IP Geolocation by DB-IP</a>, looked up on this server. Phone networks often route through Lagos, so cities are a guide.
      </p>
    </Dimmed>
  );
}
