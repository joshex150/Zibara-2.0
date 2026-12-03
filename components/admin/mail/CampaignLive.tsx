'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Download, Pause, Play, RotateCcw, TriangleAlert, XCircle } from 'lucide-react';
import toast from 'react-hot-toast';
import { Pagination, ProgressBar, Stat, StatusBadge, cardClass, dangerButton, formatDate, formatNumber, headingClass, inputClass, mailApi, primaryButton, secondaryButton } from '@/components/admin/mail/shared';

const RECIPIENT_FILTERS = ['', 'queued', 'sending', 'sent', 'failed', 'skipped', 'unknown', 'cancelled'];
const FILTER_LABELS: Record<string, string> = { '': 'All', unknown: 'Unconfirmed', queued: 'Waiting' };
const PAGE_SIZE = 25;

const PAUSE_TITLES: Record<string, string> = {
  manual: 'Paused',
  provider_config: 'Paused: Resend refused the settings',
  provider_outage: 'Paused: Resend is having problems',
  too_many_rejections: 'Paused: too many emails refused',
  daily_quota: 'Paused: daily limit reached',
  monthly_quota: 'Paused: monthly limit reached',
  daily_cap: 'Paused: daily limit reached',
};

function formatDuration(seconds: number) {
  if (seconds < 60) return 'under a minute left';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `~${minutes} min left`;
  return `~${Math.floor(minutes / 60)} h ${minutes % 60} min left`;
}

export default function CampaignLive({ initial }: { initial: any }) {
  const [campaign, setCampaign] = useState<any>(initial);
  const [recipients, setRecipients] = useState<any[]>([]);
  const [recipientTotal, setRecipientTotal] = useState(0);
  const [filter, setFilter] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState('');
  const [armedCancel, setArmedCancel] = useState(false);
  const [armedUnknown, setArmedUnknown] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const sample = useRef<{ at: number; done: number } | null>(null);

  const id = initial._id;
  const counters = campaign.counters || {};
  const done = Number(counters.sent || 0) + Number(counters.failed || 0) + Number(counters.skipped || 0) + Number(counters.unknown || 0) + Number(counters.cancelled || 0);
  const waiting = Number(counters.queued || 0) + Number(counters.sending || 0);
  const running = ['preparing', 'sending'].includes(campaign.status);

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
      if (filter) params.set('status', filter);
      if (search.trim()) params.set('q', search.trim());
      const [{ data: fresh }, list] = await Promise.all([
        mailApi(`/api/admin/mail/campaigns/${id}`),
        mailApi<any[]>(`/api/admin/mail/campaigns/${id}/recipients?${params}`),
      ]);
      setCampaign(fresh);
      setRecipients(list.data);
      setRecipientTotal(list.total);

      // Measured, not assumed, so it reflects any slowdowns.
      const c = fresh.counters || {};
      const completed = Number(c.sent || 0) + Number(c.failed || 0) + Number(c.skipped || 0);
      const left = Number(c.queued || 0) + Number(c.sending || 0);
      const now = Date.now();
      if (sample.current && completed > sample.current.done && fresh.status === 'sending') {
        const rate = (completed - sample.current.done) / ((now - sample.current.at) / 1000);
        setSecondsLeft(rate > 0 ? left / rate : null);
      } else if (fresh.status !== 'sending') {
        setSecondsLeft(null);
      }
      if (!sample.current || now - sample.current.at > 15_000) sample.current = { at: now, done: completed };
    } catch (error) {
      toast.error((error as Error).message);
    }
  }, [id, page, filter, search]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(load, running ? 3000 : 10_000);
    return () => window.clearInterval(timer);
  }, [load, running]);

  const act = async (action: string, success: string) => {
    setBusy(action);
    try {
      await mailApi(`/api/admin/mail/campaigns/${id}/${action}`, { body: {} });
      toast.success(success);
      setArmedCancel(false);
      setArmedUnknown(false);
      await load();
    } catch (error) {
      toast.error((error as Error).message);
      await load();
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="space-y-4 md:space-y-5" data-testid="campaign-live">
      <div>
        <Link href="/admin/mail/campaigns" className="-my-2 mb-0 inline-flex items-center gap-1 py-3 text-xs text-zibara-cream/85 hover:text-zibara-cream"><ArrowLeft size={12} /> All campaigns</Link>
        <div className="flex items-start justify-between gap-3">
          <h2 className="min-w-0 text-lg font-bold">{campaign.name}</h2>
          <StatusBadge status={campaign.status} label={campaign.status === 'completed' && (counters.failed || counters.unknown) ? 'completed with failures' : campaign.status === 'preparing' ? 'building list' : undefined} />
        </div>
        <p className="text-sm text-zibara-cream/85">{campaign.subject}</p>
      </div>

      {campaign.status === 'paused' && (
        <div role="alert" className=" bg-orange-900/30 px-4 py-3 text-sm text-orange-200" data-testid="pause-banner">
          <p className="flex items-center gap-2 font-semibold"><TriangleAlert size={15} className="shrink-0" /> {PAUSE_TITLES[campaign.pauseReason] || 'Paused'}</p>
          {campaign.pauseMessage && campaign.pauseReason !== 'manual' && <p className="mt-1">{campaign.pauseMessage}</p>}
          <p className="mt-1">{campaign.resumeAt ? `It resumes on its own at ${formatDate(campaign.resumeAt)}, or you can resume now.` : 'Nothing already sent will be sent again when you resume.'}</p>
        </div>
      )}

      <section className={cardClass}>
 <ProgressBar value={done} total={Number(counters.total || 0)} />
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="font-semibold" data-testid="progress-text">
            {campaign.status === 'preparing' ? `Building the recipient list: ${formatNumber(counters.total)} so far` : `${formatNumber(done)} of ${formatNumber(counters.total)}`}
          </span>
          {running && secondsLeft !== null && waiting > 0 && <span className="text-xs text-zibara-cream/85">{formatDuration(secondsLeft)}</span>}
        </div>
        <div className="mt-4 grid grid-cols-1 gap-2 min-[360px]:grid-cols-2 sm:flex sm:flex-wrap">
          {running && <button disabled={Boolean(busy)} onClick={() => act('pause', 'Paused')} className={primaryButton}><Pause size={13} /> Pause</button>}
 {campaign.status === 'paused' && <button disabled={Boolean(busy)} onClick={() => act('resume', 'Resumed')} className={primaryButton}><Play size={13} /> Resume</button>}
 {Number(counters.failed) > 0 && ['paused', 'sending', 'completed'].includes(campaign.status) && (
            <button disabled={Boolean(busy)} onClick={() => act('retry-failed', 'Failed recipients queued again')} className={secondaryButton}><RotateCcw size={13} /> Retry {formatNumber(counters.failed)} failed</button>
 )}
          {Number(counters.unknown) > 0 && ['paused', 'sending', 'completed'].includes(campaign.status) && (
            armedUnknown ? (
              <button disabled={Boolean(busy)} onClick={() => act('send-unknown', 'Queued again')} className={`${dangerButton} bg-orange-700 hover:bg-orange-800`}>Yes, risk a duplicate</button>
            ) : (
              <button onClick={() => setArmedUnknown(true)} className={secondaryButton} title="We never heard back about these, so they may already have arrived.">Send {formatNumber(counters.unknown)} unconfirmed</button>
            )
          )}
          {Number(counters.failed) + Number(counters.unknown) > 0 && (
            <a href={`/api/admin/mail/campaigns/${id}/export`} className={secondaryButton}><Download size={13} /> Export failed</a>
 )}
          {['preparing', 'sending', 'paused'].includes(campaign.status) && (
            armedCancel ? (
              <button disabled={Boolean(busy)} onClick={() => act('cancel', 'Campaign cancelled')} className={dangerButton}>Yes, cancel the rest</button>
 ) : (
              <button onClick={() => setArmedCancel(true)} className={secondaryButton}><XCircle size={13} /> Cancel</button>
 )
          )}
        </div>
      </section>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Sent" value={Number(counters.sent || 0)} hint={counters.delivered ? `${formatNumber(counters.delivered)} delivered` : undefined} />
        <Stat label="Waiting" value={waiting} />
        <Stat label="Failed" value={Number(counters.failed || 0)} hint={counters.unknown ? `${formatNumber(counters.unknown)} unconfirmed` : undefined} />
        <Stat label="Skipped" value={Number(counters.skipped || 0)} hint={counters.bounced || counters.complained ? `${formatNumber(counters.bounced)} bounced · ${formatNumber(counters.complained)} spam` : undefined} />
      </div>

      <section className={cardClass}>
 <div className="mb-3 flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
          <h3 className={headingClass}>Recipients</h3>
 <div className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] md:w-[26rem]">
            <select aria-label="Filter recipients" value={filter} onChange={(event) => { setFilter(event.target.value); setPage(1); }} className={inputClass}>
 {RECIPIENT_FILTERS.map((value) => <option key={value} value={value}>{FILTER_LABELS[value] || value.charAt(0).toUpperCase() + value.slice(1)}</option>)}
            </select>
            <input aria-label="Search recipients" placeholder="Search email" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} className={inputClass} />
 </div>
        </div>
        {recipients.length === 0 ? (
          <p className="py-4 text-center text-sm text-zibara-cream/85">No recipients to show.</p>
        ) : (
          <ul className="divide-y divide-zibara-cream/5">
            {recipients.map((recipient) => (
              <li key={recipient._id} className="flex items-start justify-between gap-3 py-2.5 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{recipient.to}</p>
                  {(recipient.lastError || recipient.skipReason) && <p className="mt-0.5 text-xs text-zibara-cream/85">{recipient.skipReason || recipient.lastError}</p>}
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1 text-xs text-zibara-cream/85">
                  <StatusBadge status={recipient.deliveryStatus === 'delivered' || recipient.deliveryStatus === 'bounced' || recipient.deliveryStatus === 'complained' ? recipient.deliveryStatus : recipient.status} />
                  {recipient.sentAt && <span className="whitespace-nowrap">{formatDate(recipient.sentAt)}</span>}
                </div>
              </li>
            ))}
          </ul>
        )}
        <Pagination page={page} limit={PAGE_SIZE} total={recipientTotal} onChange={setPage} />
      </section>

      {campaign.events?.length > 0 && (
        <details className={cardClass}>
 <summary className={`cursor-pointer ${headingClass}`}>History</summary>
          <ul className="mt-3 space-y-1 text-xs text-zibara-cream/85">
            {[...campaign.events].reverse().map((event: any, index: number) => (
              <li key={index}>{formatDate(event.at)} · <span className="font-semibold">{String(event.action).replace(/_/g, ' ').replace(':', ': ')}</span> by {event.actor}{event.detail ? ` · ${event.detail}` : ''}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
