'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Plus, X } from 'lucide-react';
import toast from 'react-hot-toast';
import PageLoadingState from '@/components/PageLoadingState';
import { Pagination, ProgressBar, StatusBadge, cardClass, formatDate, formatNumber, listClass, mailApi, primaryButton } from '@/components/admin/mail/shared';

type CampaignRow = {
  _id: string;
  name: string;
  subject: string;
  status: string;
  counters?: Record<string, number>;
  scheduledAt?: string;
  startedAt?: string;
  completedAt?: string;
  createdAt: string;
  pauseReason?: string;
};

type Starter = { key: string; name: string; description: string };

const PAGE_SIZE = 25;

export default function MailCampaignsPage() {
  const router = useRouter();
  const [campaigns, setCampaigns] = useState<CampaignRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [starters, setStarters] = useState<Starter[] | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await mailApi<CampaignRow[]>(`/api/admin/mail/campaigns?page=${page}&limit=${PAGE_SIZE}`);
      setCampaigns(result.data);
      setTotal(result.total);
    } catch (error) {
      toast.error((error as Error).message);
      setCampaigns((current) => current ?? []);
    }
  }, [page]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(load, 8000);
    return () => window.clearInterval(timer);
  }, [load]);

  const openStarters = async () => {
    try {
      const { data } = await mailApi<Array<Starter & { group: string }>>('/api/admin/mail/templates');
      setStarters(data.filter((template) => template.group === 'starter'));
    } catch (error) {
      toast.error((error as Error).message);
    }
  };

  const create = async (fromTemplate?: string) => {
    setCreating(true);
    try {
      const { data } = await mailApi<{ _id: string }>('/api/admin/mail/campaigns', { body: fromTemplate ? { fromTemplate } : { name: 'Untitled campaign', blocks: [] } });
      router.push(`/admin/mail/campaigns/${data._id}`);
    } catch (error) {
      toast.error((error as Error).message);
      setCreating(false);
    }
  };

  if (!campaigns) return <PageLoadingState label="Loading campaigns" />;

  return (
    <div>
      <div className="mb-4 flex justify-end">
        <button onClick={openStarters} className={`${primaryButton} w-full sm:w-auto`}><Plus size={14} /> New campaign</button>
      </div>

      {campaigns.length === 0 ? (
        <div className={`${cardClass} text-center text-sm text-zibara-cream/85`}>No campaigns yet. Start your first one above.</div>
      ) : (
        <ul className={listClass}>
 {campaigns.map((campaign) => {
            const counters = campaign.counters || {};
            const done = Number(counters.sent || 0) + Number(counters.failed || 0) + Number(counters.skipped || 0);
            const running = ['preparing', 'sending', 'paused'].includes(campaign.status);
            return (
              <li key={campaign._id}>
                <Link href={`/admin/mail/campaigns/${campaign._id}`} className="block px-3 py-3 transition-colors hover:bg-zibara-cream/5 md:px-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">{campaign.name}</p>
                      <p className="truncate text-xs text-zibara-cream/85">{campaign.subject || 'No subject yet'}</p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1 text-xs text-zibara-cream/85">
                      <StatusBadge status={campaign.status} />
                      {campaign.status === 'completed' && <span className="whitespace-nowrap">{formatNumber(counters.sent)} sent{counters.failed ? ` · ${formatNumber(counters.failed)} failed` : ''}</span>}
                      {campaign.status === 'scheduled' && <span className="whitespace-nowrap">Sends {formatDate(campaign.scheduledAt)}</span>}
                      {campaign.status === 'draft' && <span className="whitespace-nowrap">{formatDate(campaign.createdAt)}</span>}
                    </div>
                  </div>
                  {running && <div className="mt-3"><ProgressBar value={done} total={Number(counters.total || 0)} /></div>}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      <Pagination page={page} limit={PAGE_SIZE} total={total} onChange={setPage} />

      {starters && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-zibara-black/80 p-4" role="dialog" aria-modal="true" aria-label="Choose how to start">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto bg-zibara-deep p-4 md:p-5">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-sm font-bold uppercase tracking-[0.15em]">Choose how to start</h2>
              <button aria-label="Close" onClick={() => setStarters(null)} className="-m-2 shrink-0 p-2 text-zibara-cream/85 hover:text-zibara-cream"><X size={18} /></button>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {starters.map((starter) => (
                <button key={starter.key} disabled={creating} onClick={() => create(starter.key)} className={`${cardClass} text-left transition-colors hover:bg-zibara-cream/10 disabled:opacity-50`}>
                  <p className="text-sm font-semibold">{starter.name}</p>
                  <p className="mt-1 text-xs text-zibara-cream/85">{starter.description}</p>
                </button>
              ))}
              <button disabled={creating} onClick={() => create()} className={`${cardClass} text-left transition-colors hover:bg-zibara-cream/10 disabled:opacity-50`}>
                <p className="text-sm font-semibold">Blank</p>
                <p className="mt-1 text-xs text-zibara-cream/85">Start with an empty email.</p>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
