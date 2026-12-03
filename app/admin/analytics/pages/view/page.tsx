'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ArrowLeft, ExternalLink } from 'lucide-react';
import { BarList, VITALS, VitalRow, vitalRating, type Vital } from '@/components/admin/analytics/charts';
import { Heatmap, type HeatPoint } from '@/components/admin/analytics/Heatmap';
import { Card, DataTable, Dimmed, Empty, LoadError, formatCount, formatDuration, formatPercent, useReport, useReportHref } from '@/components/admin/analytics/ui';
import { hintClass } from '@/components/admin/mail/shared';

type Detail = {
  path: string; device: string; title: string; views: number; visitors: number; avgEngagedMs: number; avgScroll: number; avgScrollMs: number; clicks: number;
  entries: number; bounceRate: number; exitRate: number;
  reach: Array<{ depth: number; percent: number }>;
  clickTargets: Array<{ label: string; tag: string; clicks: number; sessions: number; href: string }>;
  rageClicks: Array<{ label: string; count: number; example: string }>;
  deadClicks: Array<{ label: string; count: number; example: string }>;
  points: HeatPoint[];
  fields: Array<{ field: string; touched: number; filled: number; avgMs: number; sessions: number }>;
  vitals: Record<'lcp' | 'inp' | 'cls' | 'fcp' | 'ttfb', Vital>;
  errors: Array<{ message: string; count: number; example: string }>;
  next: Array<{ key: string; views: number }>;
  previous: Array<{ key: string; views: number }>;
  outbound: Array<{ key: string; clicks: number }>;
};
type Device = 'mobile' | 'tablet' | 'desktop';

const segmented = (active: boolean) => `h-9 flex-1  px-3 text-xs font-semibold uppercase tracking-wider transition-colors sm:flex-none ${active ? 'bg-zibara-crimson text-zibara-cream' : 'text-zibara-cream hover:bg-zibara-cream/5'}`;

export default function AnalyticsPageDetail() {
  const params = useSearchParams();
  const path = params.get('path') || '/';
  const [device, setDevice] = useState<Device>('mobile');
  const [mode, setMode] = useState<'clicks' | 'scroll'>('clicks');
  const { data, error, loading, reload } = useReport<Detail>('pages', { extra: new URLSearchParams({ path, device }).toString() });
  const href = useReportHref();

  if (!data) return error ? <LoadError message={error} retry={reload} /> : <p className="py-10 text-center text-sm">Loading…</p>;
  const stats = [
    ['Views', formatCount(data.views)],
    ['People', formatCount(data.visitors)],
    ['Engaged per view', formatDuration(data.avgEngagedMs)],
    ['Scrolled, on average', formatPercent(data.avgScroll)],
    ['Time spent scrolling', formatDuration(data.avgScrollMs)],
    ['Clicks', formatCount(data.clicks)],
    ['Bounce, when landed on', data.entries ? formatPercent(data.bounceRate) : '—'],
    ['Left the site from here', formatPercent(data.exitRate)],
  ];

  return (
    <Dimmed loading={loading}>
      <div className="mb-4 flex items-start gap-2">
        <Link href={href('/admin/analytics/pages')} aria-label="All pages" className="-m-2 shrink-0 p-2"><ArrowLeft size={18} /></Link>
        <div className="min-w-0">
          <h2 className="text-base font-bold [overflow-wrap:anywhere]">{data.path}</h2>
          {data.title && <p className="text-xs text-zibara-cream/85">{data.title}</p>}
        </div>
        <a href={data.path} target="_blank" rel="noopener noreferrer" aria-label="Open the page" className="-m-1 ml-auto shrink-0 p-2"><ExternalLink size={16} /></a>
      </div>
      {error && <LoadError message={error} retry={reload} />}

      <dl className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {stats.map(([label, value]) => (
          <div key={label} className="min-w-0 border border-zibara-cream/10 bg-zibara-cream/5 p-3">
            <dt className="truncate text-[11px] font-semibold uppercase tracking-wider text-zibara-cream/85">{label}</dt>
            <dd className="mt-1 truncate text-lg font-bold">{value}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-4 grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card title={mode === 'clicks' ? 'Where people click' : 'How far down people get'}>
          <div className="mb-3 grid grid-cols-1 gap-2 sm:flex sm:justify-between">
            <div className="flex border border-solid border-zibara-cream/15 p-0.5" role="group" aria-label="What to show">
              <button type="button" aria-pressed={mode === 'clicks'} onClick={() => setMode('clicks')} className={segmented(mode === 'clicks')}>Clicks</button>
 <button type="button" aria-pressed={mode === 'scroll'} onClick={() => setMode('scroll')} className={segmented(mode === 'scroll')}>Scroll</button>
 </div>
            <div className="flex border border-solid border-zibara-cream/15 p-0.5" role="group" aria-label="Screen size">
              {(['mobile', 'tablet', 'desktop'] as Device[]).map((option) => (
                <button key={option} type="button" aria-pressed={device === option} onClick={() => setDevice(option)} className={segmented(device === option)}>{option === 'mobile' ? 'Phone' : option === 'tablet' ? 'Tablet' : 'Desktop'}</button>
 ))}
            </div>
          </div>
          <Heatmap path={data.path} device={device} points={data.points} reach={data.reach} mode={mode} />
          {mode === 'clicks' && !data.points.length && <p className={`${hintClass} mt-2`}>No clicks on this page at this screen size in the period.</p>}
        </Card>

        <div className="space-y-4">
          <Card title="Scroll reach">
            <p className={`${hintClass} mb-2`}>Share of views that got at least this far down the page.</p>
            <BarList limit={11} rows={data.reach.filter((row) => row.depth > 0).map((row) => ({ key: String(row.depth), label: `${row.depth}% down`, value: row.percent, display: formatPercent(row.percent) }))} />
          </Card>
          <Card title="What gets clicked">
            <DataTable
              rows={data.clickTargets}
              rowKey={(row) => `${row.label}-${row.tag}`}
              limit={10}
              empty="No clicks in this period."
              columns={[
                { key: 'label', label: 'Element', width: '55%', render: (row) => <span><span className="block truncate font-semibold">{row.label}</span><span className="block truncate text-xs text-zibara-cream/85">{row.tag}{row.href ? ` → ${row.href}` : ''}</span></span> },
                { key: 'clicks', label: 'Clicks', align: 'right', primary: true, render: (row) => formatCount(row.clicks) },
                { key: 'sessions', label: 'Visits', align: 'right', render: (row) => formatCount(row.sessions) },
              ]}
            />
          </Card>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <Card title="Frustration">
          <p className={`${hintClass} mb-2`}>Rage clicks are three or more quick clicks on one spot. Dead clicks hit something that looks clickable but isn&apos;t.</p>
          {data.rageClicks.length || data.deadClicks.length ? (
            <ul className="divide-y divide-zibara-cream/5">
              {[...data.rageClicks.map((row) => ({ ...row, kind: 'Rage' })), ...data.deadClicks.map((row) => ({ ...row, kind: 'Dead' }))].map((row) => (
                <li key={`${row.kind}-${row.label}`} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span className="min-w-0 truncate"><span className="font-semibold">{row.kind} click</span> on {row.label}</span>
                  <span className="flex shrink-0 items-center gap-3"><span className="tabular-nums">{row.count}×</span>{row.example && <Link href={`/admin/analytics/sessions/${encodeURIComponent(row.example)}`} className="py-1 text-xs underline">Watch</Link>}</span>
                </li>
              ))}
            </ul>
          ) : <Empty>No rage or dead clicks on this page.</Empty>}
        </Card>
        <Card title="Before and after">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div><h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-zibara-cream/85">Came from</h3><BarList limit={5} rows={data.previous.map((row) => ({ key: row.key, label: row.key, value: row.views, href: href('/admin/analytics/pages/view', { path: row.key }) }))} empty="Mostly landed here." /></div>
            <div><h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-zibara-cream/85">Went on to</h3><BarList limit={5} rows={data.next.map((row) => ({ key: row.key, label: row.key, value: row.views, href: href('/admin/analytics/pages/view', { path: row.key }) }))} empty="Mostly left from here." /></div>
          </div>
          {data.outbound.length > 0 && (
            <div className="mt-4"><h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-zibara-cream/85">Links out (WhatsApp, Instagram, email)</h3><BarList limit={5} rows={data.outbound.map((row) => ({ key: row.key, label: row.key, value: row.clicks }))} /></div>
          )}
        </Card>
        {data.fields.length > 0 && (
          <Card title="Form boxes">
            <p className={`${hintClass} mb-2`}>Which boxes people used, whether they filled them in, and how long they took. What anyone typed is never recorded.</p>
            <DataTable
              rows={data.fields}
              rowKey={(row) => row.field}
              columns={[
                { key: 'field', label: 'Box', width: '34%', render: (row) => row.field },
                { key: 'sessions', label: 'Visits', align: 'right', primary: true, render: (row) => formatCount(row.sessions) },
                { key: 'filled', label: 'Filled in', align: 'right', render: (row) => formatPercent(row.filled) },
                { key: 'time', label: 'Time in box', align: 'right', render: (row) => formatDuration(row.avgMs) },
              ]}
            />
          </Card>
        )}
        <Card title="Speed on this page">
          <div className="divide-y divide-zibara-cream/5">
            {VITALS.map((vital) => {
              const value = data.vitals[vital.key];
              return <VitalRow key={vital.key} name={vital.name} description={vital.description} value={value.p75} unit={vital.unit} rating={vitalRating(value)} good={value.good} poor={value.poor} />;
            })}
          </div>
          {data.errors.length > 0 && (
            <div className="mt-3 border-t border-zibara-cream/5 pt-3">
              <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-zibara-cream/85">Errors here</h3>
              <ul className="space-y-1 text-sm">{data.errors.map((item) => <li key={item.message} className="[overflow-wrap:anywhere]">{item.count}× {item.message} {item.example && <Link href={`/admin/analytics/sessions/${encodeURIComponent(item.example)}`} className="text-xs underline">Watch</Link>}</li>)}</ul>
            </div>
          )}
        </Card>
      </div>
    </Dimmed>
  );
}
