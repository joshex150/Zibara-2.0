'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, OctagonAlert, TriangleAlert, X } from 'lucide-react';
import toast from 'react-hot-toast';
import PageLoadingState from '@/components/PageLoadingState';
import { ProgressBar, Stat, StatusBadge, cardClass, dangerButton, dangerOutlineButton, formatDate, formatNumber, headingClass, hintClass, mailApi, secondaryButton, sectionTitle } from '@/components/admin/mail/shared';

type Overview = {
  health: {
    storageError: string | null;
    apiKey: boolean;
    transactionalSender: string;
    marketingSender: string;
    workerHeartbeatAt: string | null;
    workerHealthy: boolean;
    workerMode?: 'on-demand' | 'background';
    webhookSecret: boolean;
    lastWebhookAt: string | null;
    cronSecret: boolean;
    postalAddress: boolean;
    lastSyncAt: string | null;
    quota: { dailyUsed?: number; dailyAt?: string; monthlyUsed?: number; monthlyAt?: string } | null;
    emergencyStop: boolean;
    emergencyStopAt: string | null;
    emergencyStopBy: string | null;
  };
  running: Array<{ _id: string; name: string; status: string; counters: any; scheduledAt?: string; pauseMessage?: string; resumeAt?: string }>;
  last7Days: Record<string, any> & { delivery?: Record<string, number> };
  contacts: { subscribed: number; optedIn: number; buyerOnly: number; noConsent: number; pending: number; unsubscribed: number; bounced: number; complained: number; invalid: number; total: number };
  orderMail: { held: number; oldestHeldAt: string | null; lastError: string | null; attention: number };
};

type SetupItem = {
  label: string;
  ok: boolean;
  // Needed for the site to work properly, as opposed to worth doing soon.
  critical?: boolean;
  detail?: string;
  action?: { href: string; label: string };
};

function setupItems(health: Overview['health']): SetupItem[] {
  const onDemand = health.workerMode === 'on-demand';
  const workerDetail = onDemand
    ? 'On this host mail is sent right after it is queued, and a daily check sends anything left. Set CRON_SECRET on the server so that daily check can run.'
    : health.storageError
    ? 'Waiting for mail storage. It starts by itself once that is fixed.'
    : health.workerHeartbeatAt
      ? `Last ran ${formatDate(health.workerHeartbeatAt)}. It should run every 30 seconds, so check the server logs.`
      : 'It starts with the server, so give it a minute. If this stays, check that MAIL_WORKER_ENABLED is not set to 0.';
  return [
    {
      label: 'Mail storage',
      ok: !health.storageError,
      critical: true,
      detail: health.storageError
        ? `The database won't create the mail collections, so no email can be saved or sent. Orders are safe. Once this is fixed, receipts from the last 48 hours and status emails from the last 7 days go out. Database said: ${health.storageError.slice(0, 300)}`
        : undefined,
    },
    { label: 'Resend API key', ok: health.apiKey, critical: true, detail: health.apiKey ? undefined : 'Set RESEND_API_KEY on the server. Emails stay queued until then.' },
    {
      label: 'Sender address',
      ok: Boolean(health.transactionalSender),
      critical: true,
      detail: health.transactionalSender || 'Set EMAIL_FROM on the server, or add a sender in Settings.',
      action: health.transactionalSender ? undefined : { href: '/admin/mail/settings', label: 'Open Settings' },
    },
    {
      label: 'Mail worker',
      ok: health.workerHealthy,
      critical: true,
      detail: !health.workerHealthy
        ? workerDetail
        : onDemand
          ? `Sends as mail is queued, with a daily check${health.workerHeartbeatAt ? `. Last ran ${formatDate(health.workerHeartbeatAt)}` : ''}`
          : `Last ran ${formatDate(health.workerHeartbeatAt)}`,
    },
    {
      label: 'Delivery tracking',
      ok: health.webhookSecret,
      detail: health.webhookSecret
        ? (health.lastWebhookAt ? `Last event ${formatDate(health.lastWebhookAt)}` : 'Ready. No events received yet.')
        : `In Resend, add a webhook pointing to ${window.location.origin}/api/webhooks/resend, then set RESEND_WEBHOOK_SECRET on the server. Until then, bounces and spam complaints aren't tracked.`,
    },
    {
      label: 'Postal address',
      ok: health.postalAddress,
      detail: health.postalAddress ? undefined : 'US law requires one in marketing emails.',
      action: health.postalAddress ? undefined : { href: '/admin/mail/settings', label: 'Add in Settings' },
    },
    {
      label: 'Addresses from orders',
      ok: Boolean(health.lastSyncAt),
      detail: health.lastSyncAt ? `Last synced ${formatDate(health.lastSyncAt)}` : 'Not synced yet. It runs by itself once the worker is going.',
      action: health.lastSyncAt ? undefined : { href: '/admin/mail/audience', label: 'Open Audience' },
    },
  ];
}

function SetupRow({ item }: { item: SetupItem }) {
  return (
    <li className="flex items-start gap-2.5 py-3 text-sm first:pt-0 last:pb-0" data-testid="health-row" data-ok={item.ok}>
      <span className="mt-0.5 shrink-0">{item.critical ? <X size={15} className="text-red-300" /> : <TriangleAlert size={15} className="text-orange-200" />}</span>
      <span className="min-w-0">
        <span className="font-semibold">{item.label}</span>
        {item.detail && <span className="mt-0.5 block text-xs text-zibara-cream/85">{item.detail}</span>}
        {item.action && <Link href={item.action.href} className="-mb-1.5 inline-block py-1.5 text-xs font-semibold underline">{item.action.label}</Link>}
      </span>
    </li>
  );
}

export default function MailOverviewPage() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const [armed, setArmed] = useState(false);

  const load = useCallback(async () => {
    try {
      const { data } = await mailApi<Overview>('/api/admin/mail/overview');
      setOverview(data);
      setError('');
    } catch (caught) {
      setError((caught as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(load, 5000);
    return () => window.clearInterval(timer);
  }, [load]);

  const setEmergencyStop = async (next: boolean) => {
    try {
      await mailApi('/api/admin/mail/settings', { method: 'PUT', body: { emergencyStop: next } });
      toast.success(next ? 'All sending stopped' : 'Sending resumed');
      setArmed(false);
      await load();
    } catch (caught) {
      toast.error((caught as Error).message);
    }
  };

  if (!overview) return error ? <p role="alert" className={cardClass}>{error}</p> : <PageLoadingState label="Loading mail overview" />;

  const { health, contacts, orderMail, running, last7Days } = overview;
  const items = setupItems(health);
  const toFix = items.filter((item) => !item.ok).sort((a, b) => Number(Boolean(b.critical)) - Number(Boolean(a.critical)));
  const ready = items.filter((item) => item.ok);

  return (
    <div className="space-y-4 md:space-y-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Can be emailed" value={contacts.subscribed} hint={`${formatNumber(contacts.optedIn)} opted in · ${formatNumber(contacts.buyerOnly)} buyer only`} />
        <Stat label="Sent, 7 days" value={Number(last7Days.sent || 0)} hint={`${formatNumber(last7Days.delivery?.delivered)} delivered`} />
        <Stat label="Failed, 7 days" value={Number(last7Days.failed || 0) + Number(last7Days.unknown || 0)} hint={`${formatNumber(last7Days.delivery?.bounced)} bounced · ${formatNumber(last7Days.delivery?.complained)} spam`} />
        <Stat label="Order emails waiting" value={orderMail.held} hint={orderMail.attention ? `${formatNumber(orderMail.attention)} need attention` : 'Sent as they arrive'} />
      </div>

      {orderMail.attention > 0 && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 bg-orange-900/30 px-4 py-3 text-sm text-orange-200">
          <span>{formatNumber(orderMail.attention)} order {orderMail.attention === 1 ? 'email' : 'emails'} failed or could not be confirmed.</span>
          <Link href="/admin/mail/activity?status=failed" className="-my-2 py-2 font-semibold underline">Review them</Link>
        </div>
      )}

      <div className="grid grid-cols-1 items-start gap-4 md:gap-5 lg:grid-cols-2">
        <section className={cardClass}>
 <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className={headingClass}>Setup</h2>
 <span className="shrink-0 text-xs text-zibara-cream/85">{ready.length} of {items.length} ready</span>
          </div>
          {toFix.length > 0 && <ul className="divide-y divide-zibara-cream/5">{toFix.map((item) => <SetupRow key={item.label} item={item} />)}</ul>}
          {ready.length > 0 && (
            <ul className={`flex flex-wrap gap-x-4 gap-y-1 text-xs ${toFix.length ? 'mt-3 border-t border-zibara-cream/5 pt-3' : ''}`}>
              {ready.map((item) => (
                <li key={item.label} title={item.detail} className="flex items-center gap-1.5" data-testid="health-row" data-ok={item.ok}>
                  <Check size={13} className="shrink-0 text-[#c8cc8a]" /> {item.label}
                </li>
              ))}
            </ul>
          )}
          {health.quota && (health.quota.dailyUsed !== undefined || health.quota.monthlyUsed !== undefined) && (
            <p className="mt-3 border-t border-zibara-cream/5 pt-3 text-xs text-zibara-cream/85">
              Resend usage:{health.quota.dailyUsed !== undefined ? ` ${formatNumber(health.quota.dailyUsed)} today` : ''}{health.quota.monthlyUsed !== undefined ? ` · ${formatNumber(health.quota.monthlyUsed)} this month` : ''}
            </p>
          )}
        </section>

        <section className={cardClass}>
 <h2 className={sectionTitle}>Campaigns in progress</h2>
 {running.length === 0 ? (
            <p className="text-sm text-zibara-cream/85">Nothing is sending right now. <Link href="/admin/mail/campaigns" className="font-semibold underline">Start a campaign</Link></p>
          ) : (
            <ul className="space-y-4">
              {running.map((campaign) => {
                const counters = campaign.counters || {};
                const done = Number(counters.sent || 0) + Number(counters.failed || 0) + Number(counters.skipped || 0);
                return (
                  <li key={campaign._id}>
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <Link href={`/admin/mail/campaigns/${campaign._id}`} className="-my-2 min-w-0 truncate py-2 text-sm font-semibold hover:underline">{campaign.name}</Link>
                      <StatusBadge status={campaign.status} />
                    </div>
                    {campaign.status === 'scheduled' ? (
                      <p className="text-xs text-zibara-cream/85">Sends {formatDate(campaign.scheduledAt)}</p>
                    ) : (
                      <>
                        <ProgressBar value={done} total={Number(counters.total || 0)} />
                        <p className="mt-1.5 text-xs text-zibara-cream/85">{formatNumber(done)} of {formatNumber(counters.total)}</p>
                      </>
                    )}
                    {campaign.pauseMessage && <p className="mt-1 text-xs text-orange-200">{campaign.pauseMessage}{campaign.resumeAt ? ` Resumes ${formatDate(campaign.resumeAt)}.` : ''}</p>}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      <section className={`${cardClass} flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between`}>
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-sm font-semibold"><OctagonAlert size={15} className="shrink-0" /> Emergency stop</h2>
          <p className={hintClass}>
 {health.emergencyStop
              ? `On since ${formatDate(health.emergencyStopAt)}${health.emergencyStopBy ? ` (${health.emergencyStopBy})` : ''}. Every email is held, nothing is lost.`
              : 'Holds all email, including order emails, until you lift it. Nothing is lost.'}
          </p>
        </div>
        {health.emergencyStop ? (
          <button onClick={() => setEmergencyStop(false)} className={secondaryButton}>Resume all sending</button>
 ) : armed ? (
          <div className="grid grid-cols-2 gap-2 sm:flex">
            <button onClick={() => setArmed(false)} className={secondaryButton}>Keep sending</button>
 <button onClick={() => setEmergencyStop(true)} className={`${dangerButton} px-3`}>Yes, stop everything</button>
          </div>
        ) : (
          <button onClick={() => setArmed(true)} className={dangerOutlineButton}>Stop all sending</button>
 )}
      </section>
    </div>
  );
}
