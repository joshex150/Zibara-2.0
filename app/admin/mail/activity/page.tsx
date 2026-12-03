'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { RotateCcw, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import PageLoadingState from '@/components/PageLoadingState';
import { Pagination, StatusBadge, cardClass, filterBar, formatDate, inputClass, listClass, mailApi } from '@/components/admin/mail/shared';

const STATUSES = ['', 'queued', 'sending', 'sent', 'failed', 'unknown', 'skipped', 'cancelled'];
const STATUS_LABELS: Record<string, string> = { '': 'All statuses', unknown: 'Unconfirmed', queued: 'Waiting' };
const KINDS = [
  { value: '', label: 'All emails' },
  { value: 'transactional', label: 'Order and account' },
  { value: 'campaign', label: 'Campaigns' },
  { value: 'test', label: 'Test sends' },
];
const PAGE_SIZE = 50;

function ActivityContent() {
  const params = useSearchParams();
  const [messages, setMessages] = useState<any[] | null>(null);
  const [total, setTotal] = useState(0);
  const [status, setStatus] = useState(params.get('status') || '');
  const [kind, setKind] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const load = useCallback(async () => {
    try {
      const query = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
      if (status) query.set('status', status);
      if (kind) query.set('kind', kind);
      if (search.trim()) query.set('q', search.trim());
      const result = await mailApi<any[]>(`/api/admin/mail/messages?${query}`);
      setMessages(result.data);
      setTotal(result.total);
    } catch (error) {
      toast.error((error as Error).message);
      setMessages((current) => current ?? []);
    }
  }, [kind, page, search, status]);

  useEffect(() => {
    const timer = window.setTimeout(load, 200);
    const interval = window.setInterval(load, 10_000);
    return () => { window.clearTimeout(timer); window.clearInterval(interval); };
  }, [load]);

  const act = async (id: string, action: 'retry' | 'discard') => {
    try {
      await mailApi(`/api/admin/mail/messages/${id}`, { body: { action } });
      toast.success(action === 'retry' ? 'Queued to send again' : 'Discarded');
      await load();
    } catch (error) {
      toast.error((error as Error).message);
    }
  };

  if (!messages) return <PageLoadingState label="Loading activity" />;

  return (
    <div>
      <div className={filterBar}>
 <input aria-label="Search by email" placeholder="Search by email" className={`${inputClass} col-span-2 lg:col-span-1`} value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
        <select aria-label="Filter by status" className={inputClass} value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
 {STATUSES.map((value) => <option key={value} value={value}>{STATUS_LABELS[value] || value.charAt(0).toUpperCase() + value.slice(1)}</option>)}
        </select>
        <select aria-label="Filter by type" className={inputClass} value={kind} onChange={(event) => { setKind(event.target.value); setPage(1); }}>
 {KINDS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </div>

      {messages.length === 0 ? (
        <div className={`${cardClass} text-center text-sm text-zibara-cream/85`}>No emails match.</div>
      ) : (
        <ul className={listClass}>
 {messages.map((message) => (
            <li key={message._id} className="flex items-start justify-between gap-3 px-3 py-3 md:px-4" data-testid="activity-row">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{message.subject || message.templateKey}</p>
                <p className="truncate text-xs text-zibara-cream/85">{message.to}{message.attempts ? ` · ${message.attempts} ${message.attempts === 1 ? 'attempt' : 'attempts'}` : ''}</p>
                {(message.skipReason || message.lastError) && <p className="mt-0.5 text-xs text-zibara-cream/85">{message.skipReason || message.lastError}</p>}
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                <div className="flex items-center gap-1">
                <StatusBadge status={['delivered', 'bounced', 'complained'].includes(message.deliveryStatus) ? message.deliveryStatus : message.status} />
                {['failed', 'unknown'].includes(message.status) && message.kind !== 'test' && (
                  <button
                    aria-label={`Retry email to ${message.to}`}
                    title={message.status === 'unknown' ? 'We never heard back about this one, so it may already have arrived.' : 'Send again'}
                    onClick={() => act(message._id, 'retry')}
                    className="-my-1 p-2 text-zibara-cream/85 hover:text-zibara-cream"
                  >
                    <RotateCcw size={14} />
                  </button>
                )}
                {message.status === 'queued' && (
                  <button aria-label={`Discard email to ${message.to}`} title="Discard, so it is never sent" onClick={() => act(message._id, 'discard')} className="-my-1 p-2 text-zibara-cream/85 hover:text-red-300">
                    <Trash2 size={14} />
                  </button>
                )}
                </div>
                <span className="whitespace-nowrap text-xs text-zibara-cream/85">{formatDate(message.sentAt || message.createdAt)}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Pagination page={page} limit={PAGE_SIZE} total={total} onChange={setPage} />
    </div>
  );
}

export default function MailActivityPage() {
  return (
    <Suspense fallback={<PageLoadingState label="Loading activity" />}>
      <ActivityContent />
    </Suspense>
  );
}
