'use client';

import { useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { Copy, Download, Trash2 } from 'lucide-react';
import { BarList } from '@/components/admin/analytics/charts';
import {
  Card, DataTable, Dimmed, LoadError, analyticsApi, dimensionLabel, downloadCsv, formatCount, formatDuration, formatPercent, money,
  useReport, useReportQuery, type Column,
} from '@/components/admin/analytics/ui';
import { hintClass, inputClass, labelClass, primaryButton, secondaryButton, smallButton } from '@/components/admin/mail/shared';

type Row = { key: string; label?: string; sessions: number; visitors: number; bounceRate: number; avgEngagedMs: number; cartRate: number; orders: number; revenue: number; conversionRate: number };
type Campaign = Row & { via: string[]; spend: number; roas: number | null; costPerOrder: number | null; costPerVisit: number | null; platforms: string[] };
type Sources = { currency: string; channels: Row[]; sourceMedium: Array<Row & { source: string; medium: string; channel: string }>; campaigns: Campaign[]; referrers: Row[]; landingPages: Row[] };
type Spend = { entries: Array<{ id: string; campaign: string; platform: string; amount: number; currency: string; from: string; to: string; notes: string }>; campaigns: string[] };

const PLATFORMS = ['Instagram', 'Facebook', 'TikTok', 'Google', 'WhatsApp', 'Snapchat', 'X', 'Influencer', 'Other'];

export default function AnalyticsSourcesPage() {
  const { data, error, loading, reload } = useReport<Sources>('sources');
  const spend = useReport<Spend>('spend');
  const { update } = useReportQuery();
  const currency = data?.currency || 'NGN';

  const traffic = (extra: Column<Row>[] = []): Column<Row>[] => [
    { key: 'sessions', label: 'Visits', align: 'right', primary: true, render: (row) => formatCount(row.sessions) },
    { key: 'bounce', label: 'Bounce', align: 'right', render: (row) => formatPercent(row.bounceRate) },
    { key: 'engaged', label: 'Engaged', align: 'right', render: (row) => formatDuration(row.avgEngagedMs) },
    { key: 'cart', label: 'Add to cart', align: 'right', render: (row) => formatPercent(row.cartRate) },
    { key: 'orders', label: 'Orders', align: 'right', render: (row) => formatCount(row.orders) },
    { key: 'revenue', label: 'Revenue', align: 'right', render: (row) => money(row.revenue, currency) },
    { key: 'conversion', label: 'Conversion', align: 'right', render: (row) => formatPercent(row.conversionRate) },
    ...extra,
  ];

  if (!data) return error ? <LoadError message={error} retry={reload} /> : <p className="py-10 text-center text-sm">Loading…</p>;
  const exportRows = (name: string, rows: Row[]) => downloadCsv(`${name}.csv`, ['Name', 'Visits', 'Visitors', 'Bounce rate %', 'Engaged seconds', 'Add to cart %', 'Orders', `Revenue (${currency})`, 'Conversion %'],
    rows.map((row) => [row.label || row.key, row.sessions, row.visitors, row.bounceRate, Math.round(row.avgEngagedMs / 1000), row.cartRate, row.orders, Math.round(row.revenue), row.conversionRate]));
  const exportButton = (name: string, rows: Row[]) => <button type="button" onClick={() => exportRows(name, rows)} className={smallButton}><Download size={14} />CSV</button>;

 return (
    <Dimmed loading={loading}>
      {error && <LoadError message={error} retry={reload} />}
      <Card title="Channels" action={exportButton('channels', data.channels)}>
        <DataTable
          rows={data.channels}
          rowKey={(row) => row.key}
          onRowClick={(row) => update({ channel: row.key })}
          columns={[{ key: 'channel', label: 'Channel', width: '22%', render: (row) => row.label || dimensionLabel('channel', row.key) }, ...traffic()]}
        />
      </Card>

      <Card className="mt-4" title="Campaigns and ad spend" action={exportButton('campaigns', data.campaigns)}>
        <p className={`${hintClass} mb-3`}>A campaign is the <code>utm_campaign</code> in a link. Enter what you spent on it below to see the return on each naira.</p>
        <DataTable
          rows={data.campaigns}
          rowKey={(row) => row.key}
          onRowClick={(row) => update({ campaign: row.key })}
          empty="No tagged campaigns yet. Use the link builder below for your ads and posts."
          columns={[
            { key: 'campaign', label: 'Campaign', width: '20%', render: (row) => <span><span className="block truncate font-semibold">{row.key}</span>{row.via.length > 0 && <span className="block truncate text-xs text-zibara-cream/85">{row.via.join(', ')}</span>}</span> },
            { key: 'sessions', label: 'Visits', align: 'right', render: (row) => formatCount(row.sessions) },
            { key: 'orders', label: 'Orders', align: 'right', render: (row) => formatCount(row.orders) },
            { key: 'revenue', label: 'Revenue', align: 'right', primary: true, render: (row) => money(row.revenue, currency) },
            { key: 'spend', label: 'Spend', align: 'right', render: (row) => (row.spend ? money(row.spend, currency) : '—') },
            { key: 'roas', label: 'Return (ROAS)', align: 'right', render: (row) => (row.roas === null ? '—' : <strong className={row.roas >= 1 ? 'text-[#c8cc8a]' : 'text-red-300'}>{row.roas.toFixed(2)}×</strong>) },
 { key: 'cpo', label: 'Cost per order', align: 'right', render: (row) => (row.costPerOrder === null ? '—' : money(row.costPerOrder, currency)) },
            { key: 'cpv', label: 'Cost per visit', align: 'right', render: (row) => (row.costPerVisit === null ? '—' : money(row.costPerVisit, currency)) },
            { key: 'conversion', label: 'Conversion', align: 'right', render: (row) => formatPercent(row.conversionRate) },
          ]}
        />
        <SpendEditor spend={spend.data} currency={currency} onChange={() => { spend.reload(); reload(); }} />
      </Card>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title="Other websites that sent visitors">
          <BarList rows={data.referrers.map((row) => ({ key: row.key, label: row.key, value: row.sessions, detail: row.orders ? `${row.orders} sold` : undefined }))} empty="No other websites have sent visitors in this period." />
        </Card>
        <Card title="Landing pages" action={exportButton('landing-pages', data.landingPages)}>
          <BarList rows={data.landingPages.filter((row) => row.sessions > 0).map((row) => ({ key: row.key, label: row.key === '(none)' ? 'Unknown' : row.key, value: row.sessions, detail: `${formatPercent(row.bounceRate)} bounce` }))} />
        </Card>
      </div>

      <Card className="mt-4" title="Source / medium" action={exportButton('source-medium', data.sourceMedium)}>
        <DataTable
          rows={data.sourceMedium}
          rowKey={(row) => row.key}
          limit={15}
          onRowClick={(row) => update({ source: row.source })}
          columns={[{ key: 'source', label: 'Source / medium', width: '22%', render: (row) => `${dimensionLabel('source', row.source)} / ${row.medium}` }, ...traffic()]}
        />
      </Card>

      <LinkBuilder />
    </Dimmed>
  );
}

function SpendEditor({ spend, currency, onChange }: { spend: Spend | null; currency: string; onChange: () => void }) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date());
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ campaign: '', platform: 'Instagram', amount: '', from: today, to: today, notes: '' });
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      await analyticsApi('/api/admin/analytics/spend', { body: form });
      toast.success('Spend saved.');
      setForm((current) => ({ ...current, amount: '', notes: '' }));
      onChange();
    } catch (error) { toast.error((error as Error).message); } finally { setSaving(false); }
  };
  const remove = async (id: string) => {
    if (!window.confirm('Delete this spend entry?')) return;
    try { await analyticsApi(`/api/admin/analytics/spend/${id}`, { method: 'DELETE' }); onChange(); }
    catch (error) { toast.error((error as Error).message); }
  };
  return (
    <div className="mt-4 border-t border-zibara-cream/5 pt-4">
      <button type="button" onClick={() => setOpen((value) => !value)} className={secondaryButton} aria-expanded={open}>{open ? 'Close' : 'Add ad spend'}</button>
 {open && (
        <form onSubmit={save} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className="block"><span className={labelClass}>Campaign name, as in its links</span>
 <input required list="known-campaigns" value={form.campaign} onChange={(event) => setForm({ ...form, campaign: event.target.value })} className={inputClass} placeholder="summer drop" />
            <datalist id="known-campaigns">{spend?.campaigns.map((name) => <option key={name} value={name} />)}</datalist>
          </label>
          <label className="block"><span className={labelClass}>Platform</span>
 <select value={form.platform} onChange={(event) => setForm({ ...form, platform: event.target.value })} className={inputClass}>{PLATFORMS.map((name) => <option key={name}>{name}</option>)}</select>
 </label>
          <label className="block"><span className={labelClass}>Amount spent ({currency})</span>
 <input required type="number" min="0" step="any" inputMode="decimal" value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} className={inputClass} />
 </label>
          <label className="block"><span className={labelClass}>From</span><input required type="date" value={form.from} onChange={(event) => setForm({ ...form, from: event.target.value })} className={inputClass} /></label>
 <label className="block"><span className={labelClass}>To (inclusive)</span><input required type="date" value={form.to} onChange={(event) => setForm({ ...form, to: event.target.value })} className={inputClass} /></label>
 <label className="block"><span className={labelClass}>Notes</span><input value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} className={inputClass} placeholder="Optional" /></label>
          <p className={`${hintClass} sm:col-span-2 lg:col-span-3`}>Spend is shared evenly across its days, so a period that covers part of it counts that part.</p>
          <div className="sm:col-span-2 lg:col-span-3"><button type="submit" disabled={saving} className={`${primaryButton} w-full sm:w-auto`}>{saving ? 'Saving…' : 'Save spend'}</button></div>
        </form>
      )}
      {spend?.entries.length ? (
        <details className="mt-4">
          <summary className="cursor-pointer py-2 text-xs font-semibold uppercase tracking-wider">Spend entered ({spend.entries.length})</summary>
          <ul className="mt-2 divide-y divide-zibara-cream/5">
            {spend.entries.map((entry) => (
              <li key={entry.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{entry.campaign} <span className="font-normal text-zibara-cream/85">· {entry.platform}</span></span>
                  <span className="block text-xs text-zibara-cream/85">{money(entry.amount, entry.currency)} · {new Date(entry.from).toLocaleDateString(undefined, { timeZone: 'Africa/Lagos' })} to {new Date(entry.to).toLocaleDateString(undefined, { timeZone: 'Africa/Lagos' })}{entry.notes ? ` · ${entry.notes}` : ''}</span>
                </span>
                <button type="button" onClick={() => remove(entry.id)} aria-label={`Delete spend for ${entry.campaign}`} className="-m-1 shrink-0 p-2"><Trash2 size={16} /></button>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

const PRESETS = [
  { label: 'Instagram ad', source: 'instagram', medium: 'paid_social' },
  { label: 'Instagram post or bio', source: 'instagram', medium: 'social' },
  { label: 'Facebook ad', source: 'facebook', medium: 'paid_social' },
  { label: 'TikTok ad', source: 'tiktok', medium: 'paid_social' },
  { label: 'TikTok video or bio', source: 'tiktok', medium: 'social' },
  { label: 'WhatsApp status or broadcast', source: 'whatsapp', medium: 'broadcast' },
  { label: 'Influencer', source: '', medium: 'influencer' },
  { label: 'QR code on packaging or flyers', source: 'packaging', medium: 'qr' },
  { label: 'Email', source: 'newsletter', medium: 'email' },
];

const TEMPLATES = [
  { name: 'Meta (Facebook and Instagram) ads', where: 'Ads Manager > ad > Tracking > URL parameters', value: 'utm_source={{site_source_name}}&utm_medium=paid_social&utm_campaign={{campaign.name}}&utm_term={{adset.name}}&utm_content={{ad.name}}' },
  { name: 'TikTok ads', where: 'Ads Manager > ad > Destination > URL parameters', value: 'utm_source=tiktok&utm_medium=paid_social&utm_campaign=__CAMPAIGN_NAME__&utm_term=__AID_NAME__&utm_content=__CID_NAME__' },
  { name: 'Google ads', where: 'Keep auto-tagging on, then Campaign settings > Final URL suffix', value: 'utm_source=google&utm_medium=cpc&utm_campaign={campaignid}' },
];

async function copy(text: string) {
  try { await navigator.clipboard.writeText(text); toast.success('Copied.'); }
  catch { toast.error('Copy failed. Select the text and copy it instead.'); }
}

function LinkBuilder() {
  const [preset, setPreset] = useState(PRESETS[0]);
  const [page, setPage] = useState('/');
  const [source, setSource] = useState(PRESETS[0].source);
  const [campaign, setCampaign] = useState('');
  const [content, setContent] = useState('');
  const link = useMemo(() => {
    if (typeof window === 'undefined') return '';
    let url: URL;
    try { url = new URL(page.startsWith('http') ? page : `${window.location.origin}${page.startsWith('/') ? page : `/${page}`}`); }
    catch { return ''; }
    const slug = (value: string) => value.trim().toLowerCase().replace(/\s+/g, '-');
    if (source.trim()) url.searchParams.set('utm_source', slug(source));
    url.searchParams.set('utm_medium', preset.medium);
    if (campaign.trim()) url.searchParams.set('utm_campaign', slug(campaign));
    if (content.trim()) url.searchParams.set('utm_content', slug(content));
    return url.toString();
  }, [page, source, preset, campaign, content]);
  return (
    <Card className="mt-4" title="Link builder">
      <p className={`${hintClass} mb-4`}>Tag every link you share, so each ad, post, influencer and QR code shows up here by name, with its sales.</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="block"><span className={labelClass}>Where it goes</span><input value={page} onChange={(event) => setPage(event.target.value)} className={inputClass} placeholder="/shop or a product link" /></label>
        <label className="block"><span className={labelClass}>What it is</span>
 <select value={preset.label} onChange={(event) => { const next = PRESETS.find((item) => item.label === event.target.value)!; setPreset(next); setSource(next.source); }} className={inputClass}>
 {PRESETS.map((item) => <option key={item.label}>{item.label}</option>)}
          </select>
        </label>
        <label className="block"><span className={labelClass}>{preset.medium === 'influencer' ? 'Influencer\'s name' : 'Source'}</span><input value={source} onChange={(event) => setSource(event.target.value)} className={inputClass} /></label>
 <label className="block"><span className={labelClass}>Campaign</span><input value={campaign} onChange={(event) => setCampaign(event.target.value)} className={inputClass} placeholder="summer drop" /></label>
        <label className="block"><span className={labelClass}>Version (optional)</span><input value={content} onChange={(event) => setContent(event.target.value)} className={inputClass} placeholder="video 1" /></label>
      </div>
      <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center">
        <code className="block min-w-0 flex-1 bg-zibara-cream/10 px-3 py-2.5 text-xs [overflow-wrap:anywhere]" data-testid="built-link">{link}</code>
        <button type="button" onClick={() => copy(link)} className={primaryButton}><Copy size={14} />Copy link</button>
 </div>
      <h3 className="mb-2 mt-6 text-xs font-bold uppercase tracking-[0.15em] text-zibara-cream/85">For ads, paste these once and every ad tags itself</h3>
      <ul className="space-y-3">
        {TEMPLATES.map((template) => (
          <li key={template.name} className=" border border-zibara-cream/10 bg-zibara-cream/5 p-3">
            <p className="text-sm font-semibold">{template.name}</p>
            <p className="text-xs text-zibara-cream/85">{template.where}</p>
            <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center">
              <code className="block min-w-0 flex-1 bg-zibara-cream/10 px-2 py-2 text-xs [overflow-wrap:anywhere]">{template.value}</code>
              <button type="button" onClick={() => copy(template.value)} className={smallButton}><Copy size={14} />Copy</button>
 </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
