'use client';

import { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import StoreImage from '@/components/StoreImage';
import { BarList } from '@/components/admin/analytics/charts';
import { Card, DataTable, Dimmed, LoadError, downloadCsv, formatCount, formatDuration, formatPercent, money, useReport, useReportHref } from '@/components/admin/analytics/ui';
import { hintClass, smallButton } from '@/components/admin/mail/shared';

type Product = {
  id: string; name: string; image: string; category: string; inStock: boolean; views: number; viewers: number; avgEngagedMs: number; avgScroll: number;
  cartAdds: number; unitsAdded: number; cartRemoves: number; orders: number; unitsSold: number; revenue: number; cartRate: number; purchaseRate: number;
};
type Products = { currency: string; products: Product[]; boughtTogether: Array<{ a: string; b: string; aName: string; bName: string; orders: number }> };

const SORTS = [
  { key: 'revenue', label: 'Revenue' },
  { key: 'unitsSold', label: 'Units sold' },
  { key: 'views', label: 'Views' },
  { key: 'cartAdds', label: 'Added to cart' },
  { key: 'purchaseRate', label: 'Conversion' },
] as const;

export default function AnalyticsProductsPage() {
  const { data, error, loading, reload } = useReport<Products>('products');
  const href = useReportHref();
  const [sort, setSort] = useState<typeof SORTS[number]['key']>('revenue');
  const currency = data?.currency || 'NGN';
  const products = useMemo(() => [...(data?.products || [])].sort((a, b) => b[sort] - a[sort] || b.views - a.views), [data, sort]);
  // Plenty of people look, few buy: the price, photos or sizes may be putting them off.
  const opportunities = useMemo(() => (data?.products || []).filter((product) => product.viewers >= 5 && product.purchaseRate < 2).sort((a, b) => b.viewers - a.viewers).slice(0, 8), [data]);

  if (!data) return error ? <LoadError message={error} retry={reload} /> : <p className="py-10 text-center text-sm">Loading…</p>;
  const exportCsv = () => downloadCsv('products.csv', ['Product', 'Category', 'Views', 'People', 'Engaged seconds', 'Added to cart', 'Units added', 'Removed', 'Orders', 'Units sold', `Revenue (${currency})`, 'Add-to-cart %', 'Conversion %'],
    products.map((product) => [product.name, product.category, product.views, product.viewers, Math.round(product.avgEngagedMs / 1000), product.cartAdds, product.unitsAdded, product.cartRemoves, product.orders, product.unitsSold, Math.round(product.revenue), product.cartRate, product.purchaseRate]));

  return (
    <Dimmed loading={loading}>
      {error && <LoadError message={error} retry={reload} />}
      <Card
        title="Products"
        action={(
          <div className="flex items-center gap-2">
            <label className="sr-only" htmlFor="product-sort">Sort by</label>
            <select id="product-sort" value={sort} onChange={(event) => setSort(event.target.value as typeof sort)} className="h-9 w-auto py-0 text-xs">
              {SORTS.map((option) => <option key={option.key} value={option.key}>By {option.label.toLowerCase()}</option>)}
            </select>
            <button type="button" onClick={exportCsv} className={smallButton}><Download size={14} />CSV</button>
 </div>
        )}
      >
        <p className={`${hintClass} mb-3`}>Add-to-cart and conversion are out of the visits that opened the product. Revenue is after discounts, without shipping.</p>
        <DataTable
          rows={products}
          rowKey={(product) => product.id}
          rowHref={(product) => href('/admin/analytics/pages/view', { path: `/product/${product.id}` })}
          limit={25}
          columns={[
            {
              key: 'product', label: 'Product', width: '26%', render: (product) => (
                <span className="flex min-w-0 items-center gap-3">
                  <span className="relative h-10 w-10 shrink-0 overflow-hidden bg-zibara-cream/5">{product.image && <StoreImage src={product.image} alt="" sizes="40px" />}</span>
                  <span className="min-w-0"><span className="block truncate font-semibold">{product.name}</span><span className="block truncate text-xs text-zibara-cream/85">{product.category}{product.inStock ? '' : ' · out of stock'}</span></span>
                </span>
              ),
            },
            { key: 'revenue', label: 'Revenue', align: 'right', primary: true, render: (product) => money(product.revenue, currency) },
            { key: 'sold', label: 'Sold', align: 'right', render: (product) => formatCount(product.unitsSold) },
            { key: 'views', label: 'Views', align: 'right', render: (product) => formatCount(product.views) },
            { key: 'carts', label: 'Carted', align: 'right', render: (product) => formatCount(product.cartAdds) },
            { key: 'cartRate', label: 'Add to cart', align: 'right', render: (product) => formatPercent(product.cartRate) },
            { key: 'conversion', label: 'Conversion', align: 'right', render: (product) => formatPercent(product.purchaseRate) },
            { key: 'engaged', label: 'Time on page', align: 'right', render: (product) => formatDuration(product.avgEngagedMs) },
          ]}
        />
      </Card>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title="Looked at, rarely bought">
          <p className={`${hintClass} mb-3`}>At least 5 people opened these and under 2% bought. Worth checking the price, photos and sizes.</p>
          <BarList rows={opportunities.map((product) => ({ key: product.id, label: product.name, value: product.viewers, display: `${formatCount(product.viewers)} people`, detail: `${formatPercent(product.cartRate)} carted`, href: href('/admin/analytics/pages/view', { path: `/product/${product.id}` }) }))} empty="Nothing stands out in this period." />
        </Card>
        <Card title="Bought together">
          {data.boughtTogether.length ? (
            <ul className="divide-y divide-zibara-cream/5">
              {data.boughtTogether.map((pair) => (
                <li key={`${pair.a}-${pair.b}`} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span className="min-w-0 truncate">{pair.aName} <span className="text-zibara-cream/85">+</span> {pair.bName}</span>
                  <span className="shrink-0 font-semibold tabular-nums">{pair.orders} order{pair.orders === 1 ? '' : 's'}</span>
                </li>
              ))}
            </ul>
          ) : <p className={`${hintClass} py-6 text-center`}>No orders with more than one product in this period.</p>}
        </Card>
      </div>
    </Dimmed>
  );
}
