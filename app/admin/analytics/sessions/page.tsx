'use client';

import { useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, CreditCard, PlayCircle, ShoppingCart, Zap } from 'lucide-react';
import { Dimmed, Empty, LoadError, countryName, dimensionLabel, flag, formatDuration, useReport, useReportQuery, visitorLabel } from '@/components/admin/analytics/ui';
import { Pagination, filterBar, hintClass, inputClass, listClass } from '@/components/admin/mail/shared';

type Session = {
  id: string; startedAt: string; durationMs: number; activeMs: number; pageviews: number; entryPath?: string; channel?: string; source?: string; campaign?: string;
  country?: string; city?: string; device?: string; browser?: string; inApp?: string; os?: string; cartAdds: number; rageClicks: number; deadClicks: number; jsErrors: number;
  hasReplay: boolean; consent: string; newVisitor?: boolean; paidOrders: string[]; orderNumbers?: string[]; visitorName: string; visitorEmail: string;
};
type SessionList = { total: number; sessions: Session[] };

const FLAGS = [
  { key: 'replay', label: 'Has a recording' },
  { key: 'converted', label: 'Placed an order' },
  { key: 'cart', label: 'Added to cart' },
  { key: 'frustrated', label: 'Got frustrated' },
  { key: 'errors', label: 'Hit an error' },
];

export default function AnalyticsSessionsPage() {
  const { params, update } = useReportQuery();
  const [page, setPage] = useState(1);
  const [pathInput, setPathInput] = useState(params.get('path') || '');
  const extra = new URLSearchParams({ page: String(page), limit: '25' });
  for (const key of ['replay', 'converted', 'cart', 'frustrated', 'errors', 'path', 'min', 'sort', 'visitorId']) { const value = params.get(key); if (value) extra.set(key, value); }
  const { data, error, loading, reload } = useReport<SessionList>('sessions', { extra: extra.toString() });
  const set = (changes: Record<string, string | null>) => { setPage(1); update(changes); };

  return (
    <Dimmed loading={loading}>
      {error && <LoadError message={error} retry={reload} />}
      <p className={`${hintClass} mb-3`}>Every visit in the period. Visitors who accepted cookies are recorded, with anything they typed hidden.</p>
      <div className={filterBar}>
 <form className="col-span-2" onSubmit={(event) => { event.preventDefault(); set({ path: pathInput.trim() || null }); }}>
          <label className="sr-only" htmlFor="session-path">Visited page</label>
          <input id="session-path" value={pathInput} onChange={(event) => setPathInput(event.target.value)} onBlur={() => set({ path: pathInput.trim() || null })} placeholder="Visited a page, like /checkout" className={inputClass} />
 </form>
        <select aria-label="Engaged for at least" value={params.get('min') || ''} onChange={(event) => set({ min: event.target.value || null })} className={inputClass}>
 <option value="">Any length</option>
          <option value="10">Engaged 10s or more</option>
          <option value="60">Engaged 1 min or more</option>
          <option value="300">Engaged 5 min or more</option>
        </select>
        <select aria-label="Order" value={params.get('sort') || 'newest'} onChange={(event) => set({ sort: event.target.value === 'newest' ? null : event.target.value })} className={inputClass}>
 <option value="newest">Newest first</option>
          <option value="engaged">Most engaged</option>
          <option value="pages">Most pages</option>
        </select>
      </div>
      <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Only visits that">
        {FLAGS.map((item) => {
          const on = params.get(item.key) === '1';
          return (
            <button key={item.key} type="button" aria-pressed={on} onClick={() => set({ [item.key]: on ? null : '1' })}
              className={`h-9 rounded-full border border-solid px-3 text-xs font-semibold ${on ? 'border-zibara-cream/50 bg-zibara-crimson text-zibara-cream' : 'border-zibara-cream/20 hover:bg-zibara-cream/5'}`}>
              {item.label}
            </button>
          );
        })}
        {params.get('visitorId') && <button type="button" onClick={() => set({ visitorId: null })} className="h-9 rounded-full border border-solid border-zibara-cream/50 px-3 text-xs font-semibold">One visitor only ×</button>}
      </div>

      {!data ? <p className="py-10 text-center text-sm">Loading…</p> : data.sessions.length ? (
        <>
          <ul className={listClass} data-testid="session-list">
            {data.sessions.map((session) => (
              <li key={session.id}>
                <Link href={`/admin/analytics/sessions/${encodeURIComponent(session.id)}`} className="flex items-start gap-3 px-3 py-3 hover:bg-zibara-cream/5 md:px-4">
                  <span className="mt-0.5 shrink-0" aria-hidden="true">{session.hasReplay ? <PlayCircle size={20} /> : <span className="block h-5 w-5 rounded-full border border-zibara-cream/15" />}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-start justify-between gap-3">
                      <span className="min-w-0 truncate text-sm font-semibold">{visitorLabel(session)}</span>
                      <span className="shrink-0 text-xs tabular-nums">{new Date(session.startedAt).toLocaleString(undefined, { timeZone: 'Africa/Lagos', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</span>
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-zibara-cream/85">
                      {flag(session.country)} {session.city ? `${session.city}, ` : ''}{countryName(session.country)} · {dimensionLabel('device', session.device || '(none)')} · {session.inApp ? `${dimensionLabel('inApp', session.inApp)} app` : session.browser || 'Unknown browser'}
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-zibara-cream/85">
                      From {dimensionLabel('source', session.source || '(direct)')}{session.campaign ? ` · ${session.campaign}` : ''} · landed on {session.entryPath || '/'}
                    </span>
                    <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                      <span>{session.pageviews} page{session.pageviews === 1 ? '' : 's'} · {formatDuration(session.activeMs)} engaged</span>
                      {session.paidOrders.length > 0 && <span className="inline-flex items-center gap-1 font-semibold text-[#c8cc8a]"><CreditCard size={12} />Bought</span>}
                      {!session.paidOrders.length && session.orderNumbers?.length ? <span className="inline-flex items-center gap-1 font-semibold"><CreditCard size={12} />Went to pay</span> : null}
                      {session.cartAdds > 0 && <span className="inline-flex items-center gap-1"><ShoppingCart size={12} />{session.cartAdds} added</span>}
                      {session.rageClicks + session.deadClicks > 0 && <span className="inline-flex items-center gap-1 text-red-300"><Zap size={12} />Frustrated</span>}
                      {session.jsErrors > 0 && <span className="inline-flex items-center gap-1 text-red-300"><AlertTriangle size={12} />{session.jsErrors} error{session.jsErrors === 1 ? '' : 's'}</span>}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          <Pagination page={page} limit={25} total={data.total} onChange={setPage} />
        </>
      ) : <Empty>No visits match these filters in this period.</Empty>}
    </Dimmed>
  );
}
