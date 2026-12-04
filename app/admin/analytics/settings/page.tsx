'use client';

import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Card, LoadError, analyticsApi, formatCount } from '@/components/admin/analytics/ui';
import { ProgressBar, Toggle, formatDate, hintClass, inputClass, labelClass, primaryButton, secondaryButton } from '@/components/admin/mail/shared';
import { isDeviceExcluded, setDeviceExcluded } from '@/lib/analytics/client/tracker';

type Settings = {
  enabled: boolean; consentMode: 'ask' | 'off'; countAdmins: boolean; replayEnabled: boolean; replaySampleRate: number; replayStorageMb: number; replayDays: number;
  eventsDays: number; sessionsDays: number; reportingCurrency: string; lastCleanupAt: string | null; storageError: string | null;
  storage: { collections: Array<{ name: string; label: string; documents: number; bytes: number }>; database: { dataBytes: number; storageBytes: number } | null; replayBytes: number };
  geo: { ready: boolean; builtAt: string | null; error: string | null; source?: 'edge' };
  currencies: Array<{ code: string; name: string }>;
};
type Form = Pick<Settings, 'enabled' | 'consentMode' | 'countAdmins' | 'replayEnabled' | 'replaySampleRate' | 'replayStorageMb' | 'replayDays' | 'eventsDays' | 'sessionsDays' | 'reportingCurrency'>;

const megabytes = (bytes: number) => `${(bytes / 1024 / 1024).toLocaleString(undefined, { maximumFractionDigits: bytes < 10 * 1024 * 1024 ? 1 : 0 })} MB`;

function Switch({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (next: boolean) => void }) {
  return (
    <div className="flex items-start justify-between gap-4 py-3">
      <div className="min-w-0"><p className="text-sm font-semibold">{label}</p><p className={hintClass}>{hint}</p></div>
 <Toggle checked={checked} onChange={onChange} label={label} />
    </div>
  );
}

export default function AnalyticsSettingsPage() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [excluded, setExcluded] = useState(false);
  const [forget, setForget] = useState('');

  const load = () => analyticsApi<Settings>('/api/admin/analytics/settings')
    .then(({ data }) => { setSettings(data); setForm(data); setError(''); })
    .catch((caught: Error) => setError(caught.message));
  useEffect(() => { void load(); setExcluded(isDeviceExcluded()); }, []);

  if (!settings || !form) return error ? <LoadError message={error} retry={load} /> : <p className="py-10 text-center text-sm">Loading…</p>;
  const set = (patch: Partial<Form>) => setForm({ ...form, ...patch });
  const save = async () => {
    setSaving(true);
    try {
      const { data } = await analyticsApi<Settings>('/api/admin/analytics/settings', { method: 'PUT', body: form });
      setSettings(data);
      setForm(data);
      toast.success('Analytics settings saved.');
    } catch (caught) { toast.error((caught as Error).message); } finally { setSaving(false); }
  };
  const forgetVisitor = async (event: React.FormEvent) => {
    event.preventDefault();
    const value = forget.trim();
    if (!value || !window.confirm(`Delete every visit, page view and recording for ${value}? This can't be undone.`)) return;
    try {
      const { data } = await analyticsApi<{ sessions: number; recordings: number; visitors: number }>('/api/admin/analytics/forget', { body: value.includes('@') ? { email: value } : { visitorId: value } });
      toast.success(data.visitors || data.sessions ? `Deleted ${data.sessions} visit${data.sessions === 1 ? '' : 's'} and ${data.recordings} recording piece${data.recordings === 1 ? '' : 's'}.` : 'Nothing was found for that visitor.');
      setForget('');
    } catch (caught) { toast.error((caught as Error).message); }
  };
  const number = (key: keyof Form, label: string, hint: string, min: number, max: number, suffix: string) => (
    <label className="block">
      <span className={labelClass}>{label}</span>
 <span className="flex items-center gap-2">
        <input type="number" inputMode="numeric" min={min} max={max} value={String(form[key])} onChange={(event) => set({ [key]: Number(event.target.value) } as Partial<Form>)} className={inputClass} />
 <span className="shrink-0 text-xs">{suffix}</span>
      </span>
      <span className={`${hintClass} block`}>{hint}</span>
    </label>
  );
  const recordingUse = settings.storage.replayBytes;
  const recordingCap = settings.replayStorageMb * 1024 * 1024;

  return (
    <div className="space-y-4">
      {settings.storageError && <LoadError message={`The database won't store analytics: ${settings.storageError}`} />}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <Card title="Tracking">
          <div className="divide-y divide-zibara-cream/5">
            <Switch label="Track visits" hint="Off stops everything: nothing is sent or stored, and no banner shows." checked={form.enabled} onChange={(enabled) => set({ enabled })} />
            <Switch label="Ask visitors first" hint="Shows a cookie banner. Until someone accepts, they're counted anonymously: nothing is stored on their device and they're never recorded. Turning this off records everyone and should be backed by your legal advice and privacy policy." checked={form.consentMode === 'ask'} onChange={(ask) => set({ consentMode: ask ? 'ask' : 'off' })} />
            <Switch label="Count admin visits" hint="Off by default, so your own browsing doesn't skew the numbers. Turn it on to see yourself on the Live tab when testing from a phone or laptop that's signed in here." checked={form.countAdmins} onChange={(countAdmins) => set({ countAdmins })} />
            <Switch label="Record visits" hint="Plays back visits from people who accepted. Typing is always hidden, and so are order and tracking pages." checked={form.replayEnabled} onChange={(replayEnabled) => set({ replayEnabled })} />
          </div>
          <div className="mt-2 grid grid-cols-1 gap-4 sm:grid-cols-2">
            {number('replaySampleRate', 'Share of visits recorded', 'Lower it if recordings fill up too fast.', 0, 100, '%')}
            {number('replayStorageMb', 'Space for recordings', 'The oldest are removed to stay within this.', 50, 100_000, 'MB')}
          </div>
        </Card>
        <Card title="How long to keep data">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {number('sessionsDays', 'Visits and page views', 'Reports cover up to this far back.', 30, 1_100, 'days')}
            {number('eventsDays', 'Clicks and other actions', 'Heatmaps, funnels and timelines.', 7, 1_100, 'days')}
            {number('replayDays', 'Recordings', 'Usually the largest by far.', 1, 365, 'days')}
            <label className="block">
              <span className={labelClass}>Show money in</span>
 <select value={form.reportingCurrency} onChange={(event) => set({ reportingCurrency: event.target.value })} className={inputClass}>
 {settings.currencies.map((currency) => <option key={currency.code} value={currency.code}>{currency.code} · {currency.name}</option>)}
              </select>
              <span className={`${hintClass} block`}>Sales in other currencies convert at today&apos;s rate.</span>
            </label>
          </div>
          <p className={`${hintClass} mt-3`}>Orders always keep where they came from, even after their visit is deleted. Old data is removed hourly{settings.lastCleanupAt ? `, last at ${formatDate(settings.lastCleanupAt)}` : ''}.</p>
        </Card>
      </div>
      <div className="flex justify-end"><button type="button" onClick={save} disabled={saving} className={`${primaryButton} w-full sm:w-auto`}>{saving ? 'Saving…' : 'Save settings'}</button></div>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <Card title="Space used">
          <p className="mb-1 flex justify-between text-sm"><span>Recordings</span><span className="tabular-nums">{megabytes(recordingUse)} of {megabytes(recordingCap)}</span></p>
          <ProgressBar value={recordingUse} total={recordingCap} />
          <ul className="mt-4 divide-y divide-zibara-cream/5 text-sm">
            {settings.storage.collections.map((collection) => (
              <li key={collection.name} className="flex justify-between gap-3 py-2"><span className="min-w-0 truncate">{collection.label}</span><span className="shrink-0 tabular-nums">{formatCount(collection.documents)} · {megabytes(collection.bytes)}</span></li>
            ))}
          </ul>
          {settings.storage.database && <p className={`${hintClass} mt-2`}>The whole database, shop included, uses {megabytes(settings.storage.database.storageBytes)} on disk. Check that your Railway volume has room to grow.</p>}
        </Card>
        <Card title="Locations">
          <p className="text-sm">{settings.geo.ready && settings.geo.source === 'edge' ? 'City lookups are on, from the location your host (Vercel) gives each visit.' : settings.geo.ready ? `City lookups are on, from DB-IP's database of ${settings.geo.builtAt ? new Date(settings.geo.builtAt).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) : 'this month'}.` : 'Only countries for now, from each visitor\'s time zone.'}</p>
          {!settings.geo.ready && settings.geo.error && <p className={`${hintClass} mt-1`}>{settings.geo.error}</p>}
          <p className={`${hintClass} mt-2`}>The database downloads by itself on the live server and refreshes monthly. Addresses are looked up on this server and never sent anywhere.</p>
        </Card>
        <Card title="This browser">
          <Switch label="Don't count my visits" hint="For your own phone or laptop when you browse the shop without being signed in. Signed-in admins are left out unless Count admin visits is on." checked={excluded} onChange={(next) => { setDeviceExcluded(next); setExcluded(next); toast.success(next ? 'Visits from this browser won\'t be counted.' : 'Visits from this browser count again.'); }} />
        </Card>
        <Card title="Delete someone's data">
          <p className={`${hintClass} mb-3`}>When a customer asks to be forgotten. Enter the email they ordered with, or a visitor ID from a visit page. Their orders stay, without the link to their visits.</p>
          <form onSubmit={forgetVisitor} className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
            <label className="sr-only" htmlFor="forget-visitor">Email or visitor ID</label>
            <input id="forget-visitor" value={forget} onChange={(event) => setForget(event.target.value)} placeholder="ada@example.com" className={inputClass} />
 <button type="submit" className={secondaryButton}>Delete their data</button>
 </form>
        </Card>
      </div>
    </div>
  );
}
