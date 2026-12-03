'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import toast from 'react-hot-toast';
import { ArrowLeft, Plus, Save, Trash2 } from 'lucide-react';
import PageLoadingState from '@/components/PageLoadingState';

type GatewayId = 'paystack' | 'flutterwave';
type GatewayStatus = { id: GatewayId; label: string; description: string; enabled: boolean; configured: boolean; blockedReason?: string };
type Config = {
  nigeriaShippingFee: number; internationalShippingFee: number;
  nigeriaFreeShippingThreshold: number; internationalFreeShippingThreshold: number;
  expressEnabled: boolean; expressFeePerUnit: number;
  standardProductionMessage: string; expressProductionMessage: string;
  paystackEnabled: boolean; flutterwaveEnabled: boolean;
  paystackSettlementCurrency: 'NGN' | 'USD';
  gatewayStatus?: GatewayStatus[];
};
const GATEWAY_ENABLED_FIELD: Record<GatewayId, 'paystackEnabled' | 'flutterwaveEnabled'> = {
  paystack: 'paystackEnabled',
  flutterwave: 'flutterwaveEnabled',
};
const SETTLEMENT_CURRENCIES: Array<{ code: 'NGN' | 'USD'; note: string }> = [
  { code: 'NGN', note: 'The default for a Nigerian business. International cards are accepted against the naira charge and the customer’s own bank sets their conversion rate.' },
  { code: 'USD', note: 'Only after you switch USD payments on in the Paystack dashboard. Paystack settles USD into your domiciliary account.' },
];
type Coupon = {
  _id?: string; code: string; type: 'fixed' | 'percentage'; value: number; active: boolean;
  startsAt?: string; endsAt?: string; minimumSubtotal: number; maximumDiscount?: number; usageLimit?: number; usedCount?: number;
};
const blankCoupon: Coupon = { code: '', type: 'percentage', value: 10, active: true, minimumSubtotal: 0 };

export default function CommerceAdminPage() {
  const [config, setConfig] = useState<Config | null>(null);
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [draft, setDraft] = useState<Coupon>({ ...blankCoupon });
  const load = async () => {
    const [configRes, couponRes] = await Promise.all([fetch('/api/admin/commerce'), fetch('/api/admin/coupons')]);
    const [configData, couponData] = await Promise.all([configRes.json(), couponRes.json()]);
    if (configData.success) setConfig(configData.data);
    if (couponData.success) setCoupons(couponData.data);
  };
  useEffect(() => { load(); }, []);
  const saveConfig = async () => {
    const response = await fetch('/api/admin/commerce', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(config) });
    const data = await response.json();
    if (!data.success) return toast.error(data.error);
    toast.success('Commerce settings saved');
    // Reload so gateway live/off badges reflect what the server now serves.
    await load();
  };
  const saveCoupon = async (coupon: Coupon) => {
    const response = await fetch(coupon._id ? `/api/admin/coupons/${coupon._id}` : '/api/admin/coupons', {
      method: coupon._id ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(coupon),
    });
    const data = await response.json();
    if (!data.success) return toast.error(data.error);
    toast.success('Coupon saved'); setDraft({ ...blankCoupon }); await load();
  };
  const removeCoupon = async (id: string) => {
    await fetch(`/api/admin/coupons/${id}`, { method: 'DELETE' }); await load(); toast.success('Coupon deleted');
  };
  if (!config) return <PageLoadingState label="Loading commerce settings" />;
  const gatewayCard = (status: GatewayStatus) => {
    const enabledField = GATEWAY_ENABLED_FIELD[status.id];
    const enabled = config[enabledField] !== false;
    // A gateway only reaches customers when it is switched on here AND its
    // secret key exists on the server, so both are surfaced separately.
    const reachesCustomers = enabled && status.configured;
    return <div key={status.id} className=" border border-zibara-cream/10 bg-zibara-cream/10 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="font-bold">{status.label}</h3>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${reachesCustomers ? 'bg-zibara-olive/30 text-[#c8cc8a]' : 'bg-zibara-gold/15 text-zibara-gold'}`}>
              {reachesCustomers ? 'Live' : enabled ? 'Not configured' : 'Off'}
            </span>
          </div>
          <p className="mt-0.5 text-xs opacity-65">{status.description}</p>
        </div>
        <button type="button" aria-pressed={enabled} aria-label={`${enabled ? 'Disable' : 'Enable'} ${status.label}`} onClick={() => setConfig({ ...config, [enabledField]: !enabled })}
          className="flex items-center gap-2 border border-zibara-cream/10 bg-zibara-deep px-3 py-2 text-sm font-semibold">
          <span>{enabled ? 'Shown at checkout' : 'Hidden'}</span>
          <span aria-hidden="true" className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors ${enabled ? 'bg-zibara-crimson' : 'bg-zibara-cream/20'}`}>
            <span className={`absolute left-0 top-1 block h-4 w-4 rounded-full bg-zibara-deep shadow transition-transform ${enabled ? 'translate-x-6' : 'translate-x-1'}`} />
          </span>
        </button>
      </div>
      {!status.configured && <p className="mt-3 bg-zibara-gold/15 p-2.5 text-xs text-zibara-gold">
        Add <code className="font-mono font-semibold">{status.id === 'paystack' ? 'PAYSTACK_SECRET_KEY' : 'FLUTTERWAVE_SECRET_KEY'}</code> to the server environment before this gateway can take payments.
      </p>}
      {status.id === 'paystack'
        ? <div className="mt-4">
          <p className="text-sm font-semibold">Settlement currency</p>
          <p className="mb-2 text-xs opacity-65">Match this to your Paystack dashboard. Paystack charges every customer in this currency and pays out in it; a customer shopping in another currency is charged the converted amount.</p>
          <div className="flex flex-wrap gap-2">
            {SETTLEMENT_CURRENCIES.map((option) => {
              const active = (config.paystackSettlementCurrency || 'NGN') === option.code;
              return <button type="button" key={option.code} aria-pressed={active} onClick={() => setConfig({ ...config, paystackSettlementCurrency: option.code })}
                className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition ${active ? 'border-zibara-cream/50 bg-zibara-crimson text-zibara-cream' : 'border-zibara-cream/15 bg-zibara-deep text-zibara-cream'}`}>
                {option.code}
              </button>;
            })}
          </div>
          <p className="mt-2 text-xs opacity-70">{SETTLEMENT_CURRENCIES.find((option) => option.code === (config.paystackSettlementCurrency || 'NGN'))?.note}</p>
        </div>
        : <p className="mt-4 text-xs opacity-70">Flutterwave charges each customer in the currency they shopped in.</p>}
    </div>;
  };
  const field = (label: string, key: keyof Config) => (
    <label className="block text-sm font-semibold text-zibara-cream">{label}
      <input type="number" min="0" step="0.01" value={config[key] as number}
        onChange={(e) => setConfig({ ...config, [key]: Number(e.target.value) })}
        className="mt-1 w-full border p-2 font-normal" />
    </label>
  );
  const couponEditor = (coupon: Coupon, setCoupon: (value: Coupon) => void) => (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <label className="min-w-0 text-sm font-semibold">
        <span className="mb-1.5 block">Coupon code</span>
        <input placeholder="E.G. WELCOME10" value={coupon.code} onChange={(e) => setCoupon({ ...coupon, code: e.target.value.toUpperCase() })} className="h-11 w-full border border-zibara-cream/10 bg-zibara-deep px-3 font-mono uppercase tracking-wide outline-none transition focus:border-zibara-cream/50 focus:ring-2 focus:ring-zibara-gold/50" />
      </label>
      <label className="min-w-0 text-sm font-semibold">
        <span className="mb-1.5 block">Discount type</span>
        <select value={coupon.type} onChange={(e) => setCoupon({ ...coupon, type: e.target.value as Coupon['type'] })} className="h-11 w-full border border-zibara-cream/10 bg-zibara-deep px-3 font-normal outline-none transition focus:border-zibara-cream/50 focus:ring-2 focus:ring-zibara-gold/50">
          <option value="percentage">Percentage</option>
          <option value="fixed">Fixed amount (USD)</option>
        </select>
      </label>
      <label className="min-w-0 text-sm font-semibold">
        <span className="mb-1.5 block">Discount value</span>
        <input type="number" min="0" placeholder={coupon.type === 'percentage' ? '10%' : '10.00 USD'} value={coupon.value} onChange={(e) => setCoupon({ ...coupon, value: Number(e.target.value) })} className="h-11 w-full border border-zibara-cream/10 bg-zibara-deep px-3 font-normal outline-none transition focus:border-zibara-cream/50 focus:ring-2 focus:ring-zibara-gold/50" />
      </label>
      <div className="min-w-0 text-sm font-semibold">
        <span className="mb-1.5 block">Status</span>
        <button type="button" aria-pressed={coupon.active} onClick={() => setCoupon({ ...coupon, active: !coupon.active })} className="flex h-11 w-full min-w-0 items-center justify-between gap-3 border border-zibara-cream/10 bg-zibara-deep px-3 text-left font-normal outline-none transition focus:ring-2 focus:ring-zibara-gold/50">
          <span className="min-w-0 flex-1">{coupon.active ? 'Active' : 'Inactive'}</span>
          <span aria-hidden="true" className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors ${coupon.active ? 'bg-zibara-crimson' : 'bg-zibara-cream/20'}`}>
            <span className={`absolute left-0 top-1 block h-4 w-4 rounded-full bg-zibara-deep shadow transition-transform ${coupon.active ? 'translate-x-6' : 'translate-x-1'}`} />
          </span>
        </button>
      </div>
      <label className="min-w-0 text-sm font-semibold">
        <span className="mb-1.5 block">Minimum order (USD)</span>
        <input type="number" min="0" placeholder="0.00" value={coupon.minimumSubtotal} onChange={(e) => setCoupon({ ...coupon, minimumSubtotal: Number(e.target.value) })} className="h-11 w-full border border-zibara-cream/10 bg-zibara-deep px-3 font-normal outline-none transition focus:border-zibara-cream/50 focus:ring-2 focus:ring-zibara-gold/50" />
      </label>
      <label className="min-w-0 text-sm font-semibold">
        <span className="mb-1.5 block">Maximum discount (USD)</span>
        <input type="number" min="0" placeholder="No maximum" value={coupon.maximumDiscount ?? ''} onChange={(e) => setCoupon({ ...coupon, maximumDiscount: e.target.value ? Number(e.target.value) : undefined })} className="h-11 w-full border border-zibara-cream/10 bg-zibara-deep px-3 font-normal outline-none transition focus:border-zibara-cream/50 focus:ring-2 focus:ring-zibara-gold/50" />
      </label>
      <label className="min-w-0 text-sm font-semibold sm:col-span-2 xl:col-span-2">
        <span className="mb-1.5 block">Usage limit</span>
        <input type="number" min="1" placeholder="Unlimited" value={coupon.usageLimit ?? ''} onChange={(e) => setCoupon({ ...coupon, usageLimit: e.target.value ? Number(e.target.value) : undefined })} className="h-11 w-full border border-zibara-cream/10 bg-zibara-deep px-3 font-normal outline-none transition focus:border-zibara-cream/50 focus:ring-2 focus:ring-zibara-gold/50" />
      </label>
      <label className="min-w-0 text-sm font-semibold sm:col-span-1 xl:col-span-2">
        <span className="mb-1.5 block">Starts at <span className="font-normal opacity-60">(optional)</span></span>
        <input type="datetime-local" value={coupon.startsAt?.slice(0, 16) || ''} onChange={(e) => setCoupon({ ...coupon, startsAt: e.target.value || undefined })} className="h-11 w-full min-w-0 border border-zibara-cream/10 bg-zibara-deep px-3 font-normal outline-none transition focus:border-zibara-cream/50 focus:ring-2 focus:ring-zibara-gold/50" />
      </label>
      <label className="min-w-0 text-sm font-semibold sm:col-span-1 xl:col-span-2">
        <span className="mb-1.5 block">Ends at <span className="font-normal opacity-60">(optional)</span></span>
        <input type="datetime-local" value={coupon.endsAt?.slice(0, 16) || ''} onChange={(e) => setCoupon({ ...coupon, endsAt: e.target.value || undefined })} className="h-11 w-full min-w-0 border border-zibara-cream/10 bg-zibara-deep px-3 font-normal outline-none transition focus:border-zibara-cream/50 focus:ring-2 focus:ring-zibara-gold/50" />
      </label>
    </div>
  );
  return <main className="min-h-screen bg-zibara-black p-4 md:p-8 pt-24 md:pt-28 text-zibara-cream">
    <div className="mx-auto max-w-6xl space-y-8">
      <div className="flex items-center gap-3"><Link href="/admin" className=" bg-zibara-deep p-2"><ArrowLeft /></Link><h1 className="text-2xl font-bold uppercase tracking-wider">Commerce</h1></div>
      <section className=" bg-zibara-deep p-5 space-y-5">
        <h2 className="text-xl font-bold">Shipping & production</h2>
        <p className="text-xs">All values below are base USD and are converted using the order currency rate snapshot.</p>
        <div className="grid md:grid-cols-3 gap-4">{field('Nigeria shipping fee', 'nigeriaShippingFee')}{field('International shipping fee', 'internationalShippingFee')}{field('Nigeria free-shipping threshold (0 disables)', 'nigeriaFreeShippingThreshold')}{field('International free-shipping threshold (0 disables)', 'internationalFreeShippingThreshold')}{field('Express fee per unit', 'expressFeePerUnit')}</div>
        <label className="flex gap-2"><input type="checkbox" checked={config.expressEnabled} onChange={(e) => setConfig({ ...config, expressEnabled: e.target.checked })} /> Enable express production</label>
        <textarea value={config.standardProductionMessage} onChange={(e) => setConfig({ ...config, standardProductionMessage: e.target.value })} className="w-full border p-2" placeholder="Standard production message" />
        <textarea value={config.expressProductionMessage} onChange={(e) => setConfig({ ...config, expressProductionMessage: e.target.value })} className="w-full border p-2" placeholder="Express production message" />
        <button onClick={saveConfig} className="flex items-center gap-2 bg-zibara-crimson px-4 py-2 text-zibara-cream"><Save size={16}/> Save settings</button>
      </section>
      <section className="space-y-4 bg-zibara-deep p-4 shadow-sm sm:p-6">
        <div>
          <h2 className="text-xl font-bold">Payment gateways</h2>
          <p className="mt-1 text-sm opacity-70">Choose which gateways customers can pay with. Changes apply to new checkouts immediately. Every gateway that is on is offered in every checkout currency — which currencies a gateway can actually charge is the gateway&apos;s own setting, not one this dashboard should second-guess.</p>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">{(config.gatewayStatus || []).map(gatewayCard)}</div>
        {!(config.paystackEnabled !== false || config.flutterwaveEnabled !== false) && <p role="alert" className=" bg-zibara-crimson/25 p-3 text-sm font-semibold text-red-300">Every gateway is off — customers cannot check out at all.</p>}
        <button onClick={saveConfig} className="flex items-center gap-2 bg-zibara-crimson px-4 py-2 text-zibara-cream"><Save size={16}/> Save gateways</button>
      </section>
      <section className="space-y-6 bg-zibara-deep p-4 shadow-sm sm:p-6">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-xl font-bold">Coupons</h2>
            <p className="mt-1 text-sm opacity-70">Create checkout codes and control their value, schedule and usage.</p>
          </div>
          <span className="w-fit rounded-full bg-zibara-cream/5 px-3 py-1 text-xs font-semibold">
            {coupons.length} {coupons.length === 1 ? 'coupon' : 'coupons'}
          </span>
        </div>

        <div className="overflow-hidden border border-zibara-cream/10 bg-zibara-cream/5 shadow-sm">
          <div className="border-b border-zibara-cream/5 px-4 py-3 sm:px-5">
            <h3 className="font-bold">Create a new coupon</h3>
            <p className="mt-0.5 text-xs opacity-65">Amounts are configured in base USD and converted at checkout.</p>
          </div>
          <div className="p-4 sm:p-5">{couponEditor(draft, setDraft)}</div>
          <div className="flex justify-end border-t border-zibara-cream/5 bg-zibara-cream/5 px-4 py-3 sm:px-5">
            <button onClick={() => saveCoupon(draft)} className="flex w-full items-center justify-center gap-2 bg-zibara-crimson px-5 py-2.5 font-semibold text-zibara-cream transition hover:bg-zibara-blood sm:w-auto"><Plus size={17}/> Add coupon</button>
          </div>
        </div>

        <div className="space-y-4">
          {coupons.length === 0 && <div className=" border border-dashed border-zibara-cream/15 p-8 text-center text-sm opacity-70">No coupons have been created yet.</div>}
          {coupons.map((coupon, index) => <div key={coupon._id} className="overflow-hidden border border-zibara-cream/10 bg-zibara-cream/10 shadow-sm">
            <div className="flex flex-col gap-2 border-b border-zibara-cream/5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
              <div className="flex min-w-0 items-center gap-2">
                <h3 className="truncate font-mono font-bold tracking-wide">{coupon.code || 'UNTITLED COUPON'}</h3>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${coupon.active ? 'bg-zibara-olive/30 text-[#c8cc8a]' : 'bg-zibara-cream/10 text-zibara-cream/65'}`}>{coupon.active ? 'Active' : 'Inactive'}</span>
              </div>
              <p className="text-xs font-medium opacity-65">Used {coupon.usedCount || 0}{coupon.usageLimit ? ` of ${coupon.usageLimit}` : ''}</p>
            </div>
            <div className="p-4 sm:p-5">
              {couponEditor(coupon, (value) => setCoupons(coupons.map((item, i) => i === index ? value : item)))}
            </div>
            <div className="flex flex-col-reverse gap-2 border-t border-zibara-cream/5 bg-zibara-cream/5 px-4 py-3 sm:flex-row sm:justify-end sm:px-5">
              <button onClick={() => coupon._id && removeCoupon(coupon._id)} className="flex items-center justify-center gap-2 border border-red-700/25 px-4 py-2.5 font-semibold text-red-300 transition hover:bg-zibara-crimson/25"><Trash2 size={16}/> Delete</button>
              <button onClick={() => saveCoupon(coupon)} className="flex items-center justify-center gap-2 bg-zibara-crimson px-5 py-2.5 font-semibold text-zibara-cream transition hover:bg-zibara-blood"><Save size={16}/> Save changes</button>
            </div>
          </div>)}
        </div>
      </section>
    </div>
  </main>;
}
