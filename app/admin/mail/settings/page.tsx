'use client';

import { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import toast from 'react-hot-toast';
import PageLoadingState from '@/components/PageLoadingState';
import { Toggle, cardClass, hintClass, inputClass, labelClass, mailApi, primaryButton, sectionTitle } from '@/components/admin/mail/shared';

type Settings = {
  transactionalFrom: string;
  marketingFrom: string;
  defaultFrom: string;
  replyTo: string;
  postalAddress: string;
  batchSize: number;
  sendRate: number;
  maxSendRate: number;
  dailyCampaignCap: number;
  quotaReserve: number;
  doubleOptIn: boolean;
  buyerMarketing: boolean;
  automation: Record<string, boolean>;
  emergencyStop: boolean;
};

const AUTOMATIONS: Array<{ group: string; items: Array<{ key: string; label: string; hint?: string }> }> = [
  {
    group: 'Order emails',
    items: [
      { key: 'orderConfirmed', label: 'Order confirmed', hint: 'As soon as a payment settles.' },
      { key: 'orderProcessing', label: 'In the studio', hint: 'When you move a paid order to processing.' },
      { key: 'orderShipped', label: 'On its way', hint: 'When you mark a paid order as shipped.' },
      { key: 'orderDelivered', label: 'Delivered', hint: 'When you mark a paid order as delivered.' },
      { key: 'orderCancelled', label: 'Order cancelled', hint: 'When you cancel a paid order.' },
    ],
  },
  {
    group: 'Custom orders',
    items: [
      { key: 'customReceived', label: 'Request received' },
      { key: 'customContacted', label: 'Reviewed', hint: 'Off by default, since you have just spoken to them.' },
      { key: 'customInProgress', label: 'In progress' },
      { key: 'customCompleted', label: 'Completed' },
      { key: 'customCancelled', label: 'Cancelled' },
    ],
  },
  {
    group: 'Newsletter and internal',
    items: [
      { key: 'newsletterWelcome', label: 'Welcome email', hint: 'After someone confirms their subscription.' },
      { key: 'ownerOrderAlert', label: 'New order alert to the owner' },
      { key: 'ownerCampaignReport', label: 'Campaign reports to the owner', hint: 'When a campaign finishes or pauses itself.' },
    ],
  },
];

export default function MailSettingsPage() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    mailApi<Settings>('/api/admin/mail/settings')
      .then(({ data }) => setSettings(data))
      .catch((error: Error) => toast.error(error.message));
  }, []);

  if (!settings) return <PageLoadingState label="Loading mail settings" />;

  const set = (patch: Partial<Settings>) => setSettings({ ...settings, ...patch });

  const save = async () => {
    setSaving(true);
    try {
      const { data } = await mailApi<Settings>('/api/admin/mail/settings', {
        method: 'PUT',
        body: {
          transactionalFrom: settings.transactionalFrom,
          marketingFrom: settings.marketingFrom,
          replyTo: settings.replyTo,
          postalAddress: settings.postalAddress,
          batchSize: settings.batchSize,
          sendRate: settings.sendRate,
          dailyCampaignCap: settings.dailyCampaignCap,
          quotaReserve: settings.quotaReserve,
          doubleOptIn: settings.doubleOptIn,
          buyerMarketing: settings.buyerMarketing,
          automation: settings.automation,
        },
      });
      setSettings(data);
      toast.success('Settings saved');
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const perHour = settings.sendRate * 3600;

  return (
    <div className="space-y-4 md:space-y-5">
      <section className={cardClass}>
 <h2 className={sectionTitle}>Who emails come from</h2>
 <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <label htmlFor="transactional-from" className={labelClass}>Order emails from</label>
 <input id="transactional-from" className={inputClass} placeholder={settings.defaultFrom || 'ZIBARASTUDIO <studio@zibara.store>'} value={settings.transactionalFrom} onChange={(event) => set({ transactionalFrom: event.target.value })} />
 </div>
          <div>
            <label htmlFor="marketing-from" className={labelClass}>Campaigns from</label>
 <input id="marketing-from" className={inputClass} placeholder="Same as order emails" value={settings.marketingFrom} onChange={(event) => set({ marketingFrom: event.target.value })} />
          </div>
          <div>
            <label htmlFor="reply-to" className={labelClass}>Replies go to</label>
 <input id="reply-to" type="email" className={inputClass} placeholder="The sending address" value={settings.replyTo} onChange={(event) => set({ replyTo: event.target.value })} />
          </div>
          <div>
            <label htmlFor="postal-address" className={labelClass}>Postal address (shown in marketing emails)</label>
 <textarea id="postal-address" rows={2} className={inputClass} value={settings.postalAddress} onChange={(event) => set({ postalAddress: event.target.value })} />
 </div>
        </div>
        <p className={`${hintClass} mt-2`}>Sending addresses must be on a domain verified in Resend.</p>
      </section>

      <section className={cardClass}>
 <h2 className={sectionTitle}>Sending speed and limits</h2>
 <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <label htmlFor="send-rate" className={labelClass}>Emails per second (1 to {settings.maxSendRate})</label>
 <input id="send-rate" type="number" min={1} max={settings.maxSendRate} className={inputClass} value={settings.sendRate} onChange={(event) => set({ sendRate: Number(event.target.value) })} />
 <p className={hintClass}>About {perHour.toLocaleString()} an hour. Resend allows 10 a second across your account.</p>
 </div>
          <div>
            <label htmlFor="batch-size" className={labelClass}>Batch size (1 to 100)</label>
 <input id="batch-size" type="number" min={1} max={100} className={inputClass} value={settings.batchSize} onChange={(event) => set({ batchSize: Number(event.target.value) })} />
 <p className={hintClass}>Pause and order emails are checked between batches. Smaller means more responsive.</p>
 </div>
          <div>
            <label htmlFor="daily-cap" className={labelClass}>Campaign emails per day (0 for no limit)</label>
 <input id="daily-cap" type="number" min={0} className={inputClass} value={settings.dailyCampaignCap} onChange={(event) => set({ dailyCampaignCap: Number(event.target.value) })} />
 <p className={hintClass}>A campaign that reaches this pauses, then continues after midnight UTC (1:00 am Lagos).</p>
 </div>
          <div>
            <label htmlFor="quota-reserve" className={labelClass}>Kept back for order emails (Resend free plan)</label>
 <input id="quota-reserve" type="number" min={0} max={100} className={inputClass} value={settings.quotaReserve} onChange={(event) => set({ quotaReserve: Number(event.target.value) })} />
 <p className={hintClass}>Of the free plan&apos;s 100 a day, campaigns leave this many unused.</p>
 </div>
        </div>
      </section>

      <section className={cardClass}>
 <h2 className={sectionTitle}>Who can be emailed</h2>
 <div className="space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="text-sm font-semibold">Include buyers in marketing</p>
              <p className="text-xs text-zibara-cream/85">Customers with a paid order can receive campaigns even if they never ticked a box. Turn off to email only people who opted in.</p>
            </div>
            <Toggle label="Include buyers in marketing" checked={settings.buyerMarketing} onChange={(buyerMarketing) => set({ buyerMarketing })} />
          </div>
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="text-sm font-semibold">Confirm new subscribers by email</p>
              <p className="text-xs text-zibara-cream/85">New signups must click a link before they count. This keeps fake addresses off your list and protects your sending reputation.</p>
            </div>
            <Toggle label="Confirm new subscribers by email" checked={settings.doubleOptIn} onChange={(doubleOptIn) => set({ doubleOptIn })} />
          </div>
        </div>
      </section>

      <section className={cardClass}>
 <h2 className={sectionTitle}>Automatic emails</h2>
 <div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">
          {AUTOMATIONS.map((group) => (
            <div key={group.group}>
              <p className="mb-2 text-xs font-semibold">{group.group}</p>
              <ul className="space-y-3">
                {group.items.map((item) => (
                  <li key={item.key} className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm">{item.label}</p>
                      {item.hint && <p className="text-xs text-zibara-cream/85">{item.hint}</p>}
                    </div>
                    <Toggle label={item.label} checked={Boolean(settings.automation[item.key])} onChange={(value) => set({ automation: { ...settings.automation, [item.key]: value } })} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <p className={`${hintClass} mt-3`}>The status dialog on an order can still override these for a single email.</p>
      </section>

      <div className="flex justify-end">
        <button onClick={save} disabled={saving} className={`${primaryButton} w-full sm:w-auto`}><Save size={13} /> {saving ? 'Saving…' : 'Save settings'}</button>
      </div>
    </div>
  );
}
