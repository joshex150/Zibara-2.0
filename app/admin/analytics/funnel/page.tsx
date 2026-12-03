'use client';

import Link from 'next/link';
import { BarList, FunnelBars } from '@/components/admin/analytics/charts';
import { Card, DataTable, Dimmed, LoadError, dimensionLabel, formatCount, formatDuration, formatPercent, useReport, useReportHref } from '@/components/admin/analytics/ui';
import { hintClass } from '@/components/admin/mail/shared';

type Funnel = {
  steps: Array<{ key: string; label: string; sessions: number; ofVisits: number; ofPrevious: number }>;
  cartAbandonment: number;
  checkoutAbandonment: number;
  devices: Array<{ key: string; sessions: number; product: number; cart: number; checkout: number; payment: number; paid: number }>;
  checkoutFields: Array<{ field: string; touched: number; filled: number; avgMs: number; sessions: number }>;
  abandoned: { sessions: number; lastField: Array<{ field: string; sessions: number }> };
};

const FIELD_NAMES: Record<string, string> = {
  firstName: 'First name', lastName: 'Last name', email: 'Email', phone: 'Phone', instagram: 'Instagram', marketingOptIn: 'Newsletter box', address: 'Address',
  country: 'Country', state: 'State', city: 'City', zipCode: 'Postal code', gateway: 'Payment method', '(left without typing)': 'Left without typing anything',
};
const fieldName = (field: string) => FIELD_NAMES[field] || field;

export default function AnalyticsFunnelPage() {
  const { data, error, loading, reload } = useReport<Funnel>('funnel');
  const href = useReportHref();
  if (!data) return error ? <LoadError message={error} retry={reload} /> : <p className="py-10 text-center text-sm">Loading…</p>;
  const rate = (part: number, whole: number) => formatPercent(whole ? Math.round((part / whole) * 1000) / 10 : 0);

  return (
    <Dimmed loading={loading}>
      {error && <LoadError message={error} retry={reload} />}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card title="From visit to sale">
          <FunnelBars steps={data.steps} />
        </Card>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2">
            <div className=" border border-zibara-cream/10 bg-zibara-cream/5 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-zibara-cream/85">Carts left behind</p>
              <p className="mt-1 text-2xl font-bold">{formatPercent(data.cartAbandonment)}</p>
              <p className="text-xs text-zibara-cream/85">of visits that added something never went to pay</p>
            </div>
            <div className=" border border-zibara-cream/10 bg-zibara-cream/5 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-zibara-cream/85">Checkouts left</p>
              <p className="mt-1 text-2xl font-bold">{formatPercent(data.checkoutAbandonment)}</p>
              <p className="text-xs text-zibara-cream/85">of visits that reached checkout never went to pay</p>
            </div>
          </div>
          <Card title="Where checkout was left">
            <p className={`${hintClass} mb-2`}>The last box touched in {formatCount(data.abandoned.sessions)} visits that reached checkout but didn&apos;t go on to pay.</p>
            <BarList rows={data.abandoned.lastField.map((row) => ({ key: row.field, label: fieldName(row.field), value: row.sessions }))} empty="Nobody left checkout in this period." />
            <Link href={href('/admin/analytics/sessions', { path: '/checkout', cart: '1' })} className="mt-2 inline-block py-1 text-xs underline">Watch visits that reached checkout</Link>
          </Card>
        </div>
      </div>

      <Card className="mt-4" title="By device">
        <DataTable
          rows={data.devices}
          rowKey={(row) => row.key}
          columns={[
            { key: 'device', label: 'Device', width: '16%', render: (row) => dimensionLabel('device', row.key) },
            { key: 'sessions', label: 'Visits', align: 'right', render: (row) => formatCount(row.sessions) },
            { key: 'product', label: 'Viewed product', align: 'right', render: (row) => rate(row.product, row.sessions) },
            { key: 'cart', label: 'Added to cart', align: 'right', render: (row) => rate(row.cart, row.sessions) },
            { key: 'checkout', label: 'Checkout', align: 'right', render: (row) => rate(row.checkout, row.sessions) },
            { key: 'payment', label: 'Went to pay', align: 'right', render: (row) => rate(row.payment, row.sessions) },
            { key: 'paid', label: 'Paid', align: 'right', primary: true, render: (row) => rate(row.paid, row.sessions) },
          ]}
        />
      </Card>

      <Card className="mt-4" title="Checkout boxes">
        <p className={`${hintClass} mb-2`}>How many visits used each box, whether it was filled in, and how long it took. A box that takes long or is often left empty is worth making easier.</p>
        <DataTable
          rows={data.checkoutFields}
          rowKey={(row) => row.field}
          empty="Nobody reached checkout in this period."
          columns={[
            { key: 'field', label: 'Box', width: '30%', render: (row) => fieldName(row.field) },
            { key: 'sessions', label: 'Visits', align: 'right', primary: true, render: (row) => formatCount(row.sessions) },
            { key: 'filled', label: 'Filled in', align: 'right', render: (row) => formatPercent(row.filled) },
            { key: 'time', label: 'Time in box', align: 'right', render: (row) => formatDuration(row.avgMs) },
          ]}
        />
      </Card>
    </Dimmed>
  );
}
