'use client';

import Link from 'next/link';
import { ShoppingBag, ShoppingCart, PlayCircle, Search, Mail, AlertTriangle, CreditCard, Eye, Zap, MessageSquare, Scissors } from 'lucide-react';
import { BarList, MinuteBars } from '@/components/admin/analytics/charts';
import { Card, Dimmed, Empty, LoadError, countryName, dimensionLabel, flag, formatCount, formatDuration, money, timeAgo, useReport, useTicker } from '@/components/admin/analytics/ui';
import { listClass } from '@/components/admin/mail/shared';

type Visitor = {
  id: string; startedAt: string; lastSeenAt: string; exitPath?: string; entryPath?: string; channel?: string; source?: string; campaign?: string;
  country?: string; city?: string; device?: string; browser?: string; inApp?: string; pageviews: number; activeMs: number; cartAdds: number; orderNumbers?: string[]; hasReplay?: boolean;
};
type Live = {
  currency: string;
  countAdmins: boolean;
  lastActivityAt: string | null;
  activeNow: number;
  visitors: Visitor[];
  pages: Array<{ key: string; visitors: number }>;
  sources: Array<{ key: string; visitors: number }>;
  countries: Array<{ key: string; visitors: number }>;
  devices: Array<{ key: string; visitors: number }>;
  perMinute: Array<{ t: string; views: number }>;
  feed: Array<{ kind: string; at: string; path?: string; sessionId: string; country?: string; device?: string; detail?: string }>;
  today: { sessions: number; orders: number; revenue: number };
};

const FEED: Record<string, { label: string; Icon: typeof Eye }> = {
  pageview: { label: 'Viewed', Icon: Eye },
  add_to_cart: { label: 'Added to cart', Icon: ShoppingCart },
  remove_from_cart: { label: 'Removed from cart', Icon: ShoppingCart },
  begin_checkout: { label: 'Opened checkout', Icon: ShoppingBag },
  payment_started: { label: 'Went to pay', Icon: CreditCard },
  newsletter_signup: { label: 'Joined the newsletter', Icon: Mail },
  search: { label: 'Searched', Icon: Search },
  rage_click: { label: 'Clicked repeatedly in frustration', Icon: Zap },
  error: { label: 'Hit an error', Icon: AlertTriangle },
  custom_order_submitted: { label: 'Sent a custom order', Icon: Scissors },
  contact_message_sent: { label: 'Sent a message', Icon: MessageSquare },
};

export default function AnalyticsLivePage() {
  const { data, error, loading, reload } = useReport<Live>('live', { pollMs: 5_000 });
  useTicker(1_000);
  if (!data) return error ? <LoadError message={error} retry={reload} /> : <p className="py-10 text-center text-sm">Loading…</p>;
  const currency = data.currency;
  return (
    <Dimmed loading={loading && !data}>
      {error && <LoadError message={error} retry={reload} />}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-zibara-cream/85">
            <span className="relative flex h-2.5 w-2.5" aria-hidden="true"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-zibara-olive opacity-60" /><span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-zibara-olive" /></span>
            On the site now
          </p>
          <p className="mt-1 text-5xl font-bold" data-testid="live-count">{formatCount(data.activeNow)}</p>
          <p className="mt-1 text-xs text-zibara-cream/85">
            Active in the last 5 minutes. Refreshes every 5 seconds.
            {data.activeNow === 0 && data.lastActivityAt ? ` Last activity ${timeAgo(data.lastActivityAt)}.` : ''}
          </p>
          {!data.countAdmins && (
            <p className="mt-2 bg-zibara-cream/10 px-3 py-2 text-xs" data-testid="admin-not-counted">
              Browsers signed in to the admin, like this one, aren&apos;t counted. To see yourself here, open the shop in a private window, or turn on <Link href="/admin/analytics/settings" className="underline">Count admin visits</Link>.
            </p>
          )}
          <dl className="mt-4 grid grid-cols-3 gap-2 border-t border-zibara-cream/5 pt-3 text-sm">
            <div><dt className="text-[10px] font-semibold uppercase tracking-wider text-zibara-cream/85">Visits today</dt><dd className="font-semibold">{formatCount(data.today.sessions)}</dd></div>
            <div><dt className="text-[10px] font-semibold uppercase tracking-wider text-zibara-cream/85">Orders today</dt><dd className="font-semibold">{formatCount(data.today.orders)}</dd></div>
            <div className="min-w-0"><dt className="text-[10px] font-semibold uppercase tracking-wider text-zibara-cream/85">Sales today</dt><dd className="truncate font-semibold">{money(data.today.revenue, currency)}</dd></div>
          </dl>
        </Card>
        <Card title="Page views a minute" className="lg:col-span-2"><MinuteBars points={data.perMinute} /></Card>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card title="Viewing now"><BarList limit={6} rows={data.pages.map((row) => ({ key: row.key, label: row.key === '(none)' ? 'Unknown' : row.key, value: row.visitors }))} empty="Nobody right now." /></Card>
        <Card title="Came from"><BarList limit={6} rows={data.sources.map((row) => ({ key: row.key, label: dimensionLabel('source', row.key), value: row.visitors }))} empty="Nobody right now." /></Card>
        <Card title="Where"><BarList limit={6} rows={data.countries.map((row) => ({ key: row.key, label: `${flag(row.key)} ${countryName(row.key)}`.trim(), value: row.visitors }))} empty="Nobody right now." /></Card>
        <Card title="Device"><BarList limit={6} rows={data.devices.map((row) => ({ key: row.key, label: dimensionLabel('device', row.key), value: row.visitors }))} empty="Nobody right now." /></Card>
      </div>

      <div className="mt-4 grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <Card title="Visitors right now">
          {data.visitors.length ? (
            <ul className={listClass}>
 {data.visitors.map((visitor) => (
                <li key={visitor.id}>
                  <Link href={`/admin/analytics/sessions/${encodeURIComponent(visitor.id)}`} className="block px-3 py-3 hover:bg-zibara-cream/5">
                    <div className="flex items-start justify-between gap-3">
                      <p className="min-w-0 truncate text-sm font-semibold">{visitor.exitPath || visitor.entryPath || '/'}</p>
                      <span className="shrink-0 text-xs">{timeAgo(visitor.lastSeenAt)}</span>
                    </div>
                    <p className="mt-0.5 truncate text-xs text-zibara-cream/85">
                      {flag(visitor.country)} {visitor.city ? `${visitor.city}, ` : ''}{countryName(visitor.country)} · {dimensionLabel('device', visitor.device || '(none)')}{visitor.inApp ? ` · ${dimensionLabel('inApp', visitor.inApp)} app` : ''} · from {dimensionLabel('source', visitor.source || '(direct)')}
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs">
                      <span>{visitor.pageviews} page{visitor.pageviews === 1 ? '' : 's'} · {formatDuration(visitor.activeMs)} engaged</span>
                      {visitor.cartAdds > 0 && <span className="inline-flex items-center gap-1 font-semibold"><ShoppingCart size={12} />{visitor.cartAdds} in cart</span>}
                      {visitor.orderNumbers?.length ? <span className="inline-flex items-center gap-1 font-semibold"><CreditCard size={12} />Ordering</span> : null}
                      {visitor.hasReplay && <span className="inline-flex items-center gap-1"><PlayCircle size={12} />Recording</span>}
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          ) : <Empty>Nobody is on the site right now.</Empty>}
        </Card>
        <Card title="What's happening">
          {data.feed.length ? (
            <ul className="space-y-0.5">
              {data.feed.map((item, index) => {
                const kind = FEED[item.kind] || { label: item.kind, Icon: Eye };
                return (
                  <li key={`${item.at}-${index}`}>
                    <Link href={`/admin/analytics/sessions/${encodeURIComponent(item.sessionId)}`} className="flex items-start gap-3 px-1.5 py-2 hover:bg-zibara-cream/5">
                      <kind.Icon size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm">{kind.label}{item.kind === 'pageview' ? ` ${item.path}` : item.detail ? `: ${item.detail}` : ''}</span>
                        <span className="block truncate text-xs text-zibara-cream/85">{flag(item.country)} {countryName(item.country)} · {dimensionLabel('device', item.device || '(none)')}{item.kind !== 'pageview' && item.path ? ` · ${item.path}` : ''}</span>
                      </span>
                      <span className="shrink-0 text-xs">{timeAgo(item.at)}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : <Empty>Nothing in the last 30 minutes.</Empty>}
        </Card>
      </div>
    </Dimmed>
  );
}
