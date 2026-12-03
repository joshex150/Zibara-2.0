'use client';

import Link from 'next/link';
import { Download } from 'lucide-react';
import { VITALS, VitalRow, vitalRating, type Vital } from '@/components/admin/analytics/charts';
import { Card, DataTable, Dimmed, Empty, LoadError, downloadCsv, formatCount, formatDuration, formatPercent, timeAgo, useReport, useReportHref } from '@/components/admin/analytics/ui';
import { hintClass, smallButton } from '@/components/admin/mail/shared';

type PageRow = { key: string; title: string; views: number; visitors: number; avgEngagedMs: number; avgScroll: number; avgScrollMs: number; reached75: number; clicks: number; entries: number; bounceRate: number; exitRate: number };
type Pages = {
  pages: PageRow[];
  vitals: Record<'lcp' | 'inp' | 'cls' | 'fcp' | 'ttfb', Vital>;
  errors: Array<{ message: string; count: number; sessions: number; paths: string[]; browsers: string[]; lastAt: string; example: string; src: string }>;
};

export default function AnalyticsPagesPage() {
  const { data, error, loading, reload } = useReport<Pages>('pages');
  const href = useReportHref();
  if (!data) return error ? <LoadError message={error} retry={reload} /> : <p className="py-10 text-center text-sm">Loading…</p>;
  const exportCsv = () => downloadCsv('pages.csv', ['Page', 'Title', 'Views', 'People', 'Engaged seconds', 'Average scroll %', 'Reached 75% %', 'Seconds scrolling', 'Clicks', 'Entrances', 'Bounce %', 'Exit %'],
    data.pages.map((row) => [row.key, row.title, row.views, row.visitors, Math.round(row.avgEngagedMs / 1000), row.avgScroll, row.reached75, Math.round(row.avgScrollMs / 1000), row.clicks, row.entries, row.bounceRate, row.exitRate]));

  return (
    <Dimmed loading={loading}>
      {error && <LoadError message={error} retry={reload} />}
      <Card title="Pages" action={<button type="button" onClick={exportCsv} className={smallButton}><Download size={14} />CSV</button>}>
 <p className={`${hintClass} mb-3`}>Engaged time counts only while the page is on screen and someone is using it. Open a page for its heatmap, scroll depth and clicks.</p>
        <DataTable
          rows={data.pages}
          rowKey={(row) => row.key}
          rowHref={(row) => href('/admin/analytics/pages/view', { path: row.key })}
          limit={30}
          columns={[
            { key: 'page', label: 'Page', width: '24%', render: (row) => <span><span className="block truncate font-semibold">{row.key}</span>{row.title && <span className="block truncate text-xs text-zibara-cream/85">{row.title}</span>}</span> },
            { key: 'views', label: 'Views', align: 'right', primary: true, render: (row) => formatCount(row.views) },
            { key: 'people', label: 'People', align: 'right', render: (row) => formatCount(row.visitors) },
            { key: 'engaged', label: 'Engaged', align: 'right', render: (row) => formatDuration(row.avgEngagedMs) },
            { key: 'scroll', label: 'Scrolled', align: 'right', render: (row) => formatPercent(row.avgScroll) },
            { key: 'scrolling', label: 'Scrolling', align: 'right', render: (row) => formatDuration(row.avgScrollMs) },
            { key: 'bounce', label: 'Bounce', align: 'right', render: (row) => (row.entries ? formatPercent(row.bounceRate) : '—') },
            { key: 'exit', label: 'Exit', align: 'right', render: (row) => formatPercent(row.exitRate) },
          ]}
        />
      </Card>

      <div className="mt-4 grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <Card title="Page speed, for 3 in 4 visits">
          <p className={hintClass}>Measured in visitors&apos; own browsers. Three quarters of visits were at least this fast.</p>
 <div className="divide-y divide-zibara-cream/5">
            {VITALS.map((vital) => {
              const value = data.vitals[vital.key];
              return <VitalRow key={vital.key} name={vital.name} description={vital.description} value={value.p75} unit={vital.unit} rating={vitalRating(value)} good={value.good} poor={value.poor} />;
            })}
          </div>
        </Card>
        <Card title="Errors shoppers ran into">
          {data.errors.length ? (
            <ul className="divide-y divide-zibara-cream/5">
              {data.errors.map((item) => (
                <li key={item.message} className="py-3">
                  <p className="text-sm font-semibold [overflow-wrap:anywhere]">{item.message}</p>
                  <p className="mt-0.5 text-xs text-zibara-cream/85">{item.count} times in {item.sessions} visit{item.sessions === 1 ? '' : 's'} · last {timeAgo(item.lastAt)} · {item.paths.join(', ')}{item.browsers.length ? ` · ${item.browsers.join(', ')}` : ''}</p>
                  {item.example && <Link href={`/admin/analytics/sessions/${encodeURIComponent(item.example)}`} className="mt-1 inline-block py-1 text-xs underline">See a visit where it happened</Link>}
                </li>
              ))}
            </ul>
          ) : <Empty>No errors in this period.</Empty>}
        </Card>
      </div>
    </Dimmed>
  );
}
