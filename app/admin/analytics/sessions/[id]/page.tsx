'use client';

import { useRef } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { AlertTriangle, ArrowLeft, CreditCard, Eye, FileText, Mail, MousePointerClick, Play, Search, ShoppingBag, ShoppingCart, Trash2, Zap } from 'lucide-react';
import { ReplayPlayer, type ReplayHandle } from '@/components/admin/analytics/ReplayPlayer';
import { Card, Empty, LoadError, analyticsApi, countryName, dimensionLabel, flag, formatDuration, money, useReport, visitorLabel } from '@/components/admin/analytics/ui';
import { StatusBadge, dangerOutlineButton, hintClass } from '@/components/admin/mail/shared';

type Detail = {
  session: Record<string, any> & { id: string; startedAt: string; lastSeenAt: string; durationMs: number; consent: string };
  pageviews: Array<{ id: string; path: string; title?: string; startedAt: string; activeMs: number; scrollPct: number; scrollMs: number; clicks: number }>;
  events: Array<{ id: string; type: string; at: string; path?: string; props?: Record<string, any> }>;
  recordings: Array<{ id: string; startedAt: string; endedAt: string; pieces: number; bytes: number; events: number }>;
  orders: Array<{ orderNumber: string; paymentStatus: string; orderStatus: string; total: number; currency: string; createdAt: string; paidAt?: string; items?: Array<{ name: string; quantity: number }> }>;
  visitor: { id: string; firstSeenAt: string; sessions: number; firstTouch?: Record<string, any>; orderNumbers: string[]; email: string; name: string } | null;
  otherSessions: Array<{ id: string; startedAt: string; pageviews: number; activeMs: number; source?: string; campaign?: string; orderNumbers?: string[]; hasReplay?: boolean }>;
};

const EVENT_TEXT: Record<string, { label: string; Icon: typeof Eye }> = {
  click: { label: 'Clicked', Icon: MousePointerClick },
  rage_click: { label: 'Rage-clicked', Icon: Zap },
  dead_click: { label: 'Clicked something that did nothing', Icon: Zap },
  outbound: { label: 'Left for', Icon: Eye },
  search: { label: 'Searched for', Icon: Search },
  add_to_cart: { label: 'Added to cart', Icon: ShoppingCart },
  remove_from_cart: { label: 'Removed from cart', Icon: ShoppingCart },
  cart_quantity: { label: 'Changed quantity of', Icon: ShoppingCart },
  begin_checkout: { label: 'Opened checkout', Icon: ShoppingBag },
  payment_started: { label: 'Went to pay for', Icon: CreditCard },
  form_field: { label: 'Filled in', Icon: FileText },
  form_submit: { label: 'Sent a form', Icon: FileText },
  newsletter_signup: { label: 'Joined the newsletter', Icon: Mail },
  custom_order_submitted: { label: 'Sent a custom order request', Icon: FileText },
  contact_message_sent: { label: 'Sent a message', Icon: Mail },
  error: { label: 'Error', Icon: AlertTriangle },
};

function eventDetail(event: Detail['events'][number]) {
  const props = event.props || {};
  switch (event.type) {
    case 'click': case 'rage_click': case 'dead_click': return props.label || props.tag || '';
    case 'outbound': return props.href || '';
    case 'search': return `"${props.q || ''}"`;
    case 'add_to_cart': case 'remove_from_cart': return [props.name, props.size, props.color].filter(Boolean).join(', ');
    case 'cart_quantity': return `${props.name || ''} (${props.from} → ${props.to})`;
    case 'payment_started': return props.orderNumber || '';
    case 'form_field': return `${props.field}${props.filled ? '' : ' (left empty)'}`;
    case 'error': return props.msg || '';
    default: return props.location || '';
  }
}

const when = (value: string) => new Date(value).toLocaleString(undefined, { timeZone: 'Africa/Lagos', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const clock = (value: string) => new Date(value).toLocaleTimeString(undefined, { timeZone: 'Africa/Lagos', hour: 'numeric', minute: '2-digit', second: '2-digit' });

export default function AnalyticsSessionPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const player = useRef<ReplayHandle>(null);
  const { data, error, reload } = useReport<Detail>(`sessions/${encodeURIComponent(id)}`);

  if (!data) return error ? <LoadError message={error} retry={reload} /> : <p className="py-10 text-center text-sm">Loading…</p>;
  const { session } = data;
  const hasRecording = data.recordings.length > 0;
  const timeline = [
    ...data.pageviews.map((view) => ({ kind: 'page' as const, at: view.startedAt, view })),
    ...data.events.filter((event) => event.type !== 'click' || data.events.length < 400).map((event) => ({ kind: 'event' as const, at: event.at, event })),
  ].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());

  const remove = async () => {
    if (!window.confirm('Delete this visit, its recording and everything recorded in it? This can\'t be undone.')) return;
    try {
      await analyticsApi(`/api/admin/analytics/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
      toast.success('Visit deleted.');
      router.push('/admin/analytics/sessions');
    } catch (caught) { toast.error((caught as Error).message); }
  };
  const facts: Array<[string, React.ReactNode]> = [
    ['When', when(session.startedAt)],
    ['Length', `${formatDuration(session.durationMs)} (${formatDuration(session.activeMs)} engaged)`],
    ['Came from', `${dimensionLabel('channel', session.channel || '(none)')} · ${dimensionLabel('source', session.source || '(direct)')}${session.medium && session.medium !== '(none)' ? ` / ${session.medium}` : ''}`],
    ['Campaign', session.campaign ? `${session.campaign}${session.content ? ` · ${session.content}` : ''}` : '—'],
    ['Landed on', session.entryPath || '/'],
    ['Referring page', session.referrer || '—'],
    ['Where', `${flag(session.country)} ${[session.city, session.region].filter(Boolean).join(', ')}${session.city || session.region ? ', ' : ''}${countryName(session.country)}`],
    ['Device', [dimensionLabel('device', session.device || '(none)'), session.brand, session.os, session.inApp ? `${dimensionLabel('inApp', session.inApp)} app` : session.browser].filter(Boolean).join(' · ')],
    ['Screen', [session.screen?.replace('x', ' × '), session.connection ? `${session.connection} connection` : '', session.language].filter(Boolean).join(' · ') || '—'],
    ['Pages', `${session.pageviews} · ${session.clicks} clicks`],
  ];

  return (
    <div>
      <div className="mb-4 flex items-start gap-2">
        <button type="button" onClick={() => router.back()} aria-label="Back" className="-m-2 shrink-0 p-2"><ArrowLeft size={18} /></button>
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-bold [overflow-wrap:anywhere]">{data.visitor ? visitorLabel({ visitorName: data.visitor.name, visitorEmail: data.visitor.email, consent: session.consent, newVisitor: session.newVisitor }) : visitorLabel({ consent: session.consent, newVisitor: session.newVisitor })}</h2>
          <p className="text-xs text-zibara-cream/85">{when(session.startedAt)}{session.consent === 'anonymous' ? ' · didn\'t accept cookies, so not recorded' : ''}</p>
        </div>
        <button type="button" onClick={remove} className={`${dangerOutlineButton} h-9 px-3`}><Trash2 size={14} /><span className="hidden sm:inline">Delete visit</span></button>
      </div>
      {error && <LoadError message={error} retry={reload} />}

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="min-w-0 space-y-4">
          {hasRecording ? (
            <Card title="Recording">
              <ReplayPlayer ref={player} sessionId={session.id} recordings={data.recordings} pageviews={data.pageviews} />
            </Card>
          ) : (
            <Card title="Recording"><p className={hintClass}>{session.consent === 'anonymous' ? 'Only visitors who accept cookies are recorded.' : 'No recording for this visit. Recording may be off, sampled out, or the visit ended before the recorder loaded.'}</p></Card>
 )}
          <Card title="What happened">
            {timeline.length ? (
              <ol className="relative space-y-0.5 border-l border-zibara-cream/10 pl-4">
                {timeline.map((item) => {
                  if (item.kind === 'page') {
                    const view = item.view;
                    return (
                      <li key={`page-${view.id}`} className="relative py-2">
                        <span className="absolute -left-[21px] top-3 h-2.5 w-2.5 rounded-full bg-zibara-crimson" aria-hidden="true" />
                        <div className="flex items-start justify-between gap-3">
                          <p className="min-w-0 text-sm font-semibold [overflow-wrap:anywhere]">{view.path}</p>
                          <span className="shrink-0 text-xs tabular-nums">{clock(view.startedAt)}</span>
                        </div>
                        <p className="text-xs text-zibara-cream/85">{formatDuration(view.activeMs)} engaged · scrolled {view.scrollPct}% · {formatDuration(view.scrollMs)} scrolling · {view.clicks} clicks</p>
                        {hasRecording && <button type="button" onClick={() => player.current?.seekTo(new Date(view.startedAt).getTime())} className="mt-1 inline-flex items-center gap-1 py-1 text-xs underline"><Play size={12} />Play from here</button>}
                      </li>
                    );
                  }
                  const event = item.event;
                  const text = EVENT_TEXT[event.type] || { label: event.type, Icon: Eye };
                  const problem = ['rage_click', 'dead_click', 'error'].includes(event.type);
                  return (
                    <li key={`event-${event.id}`} className="flex items-start gap-2 py-1.5 text-sm">
                      <text.Icon size={14} className={`mt-0.5 shrink-0 ${problem ? 'text-red-300' : ''}`} aria-hidden="true" />
                      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{text.label} {eventDetail(event)}</span>
                      {hasRecording && <button type="button" onClick={() => player.current?.seekTo(new Date(event.at).getTime())} aria-label={`Play from ${text.label}`} className="-my-1 shrink-0 p-1"><Play size={12} /></button>}
                      <span className="shrink-0 text-xs tabular-nums">{clock(event.at)}</span>
                    </li>
                  );
                })}
              </ol>
            ) : <Empty>Nothing was recorded in this visit.</Empty>}
          </Card>
        </div>

        <div className="min-w-0 space-y-4">
          <Card title="About this visit">
            <dl className="divide-y divide-zibara-cream/5 text-sm">
              {facts.map(([label, value]) => (
                <div key={label} className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-3 py-2">
                  <dt className="text-xs font-semibold uppercase tracking-wider text-zibara-cream/85">{label}</dt>
                  <dd className="[overflow-wrap:anywhere]">{value}</dd>
                </div>
              ))}
            </dl>
          </Card>
          {data.orders.length > 0 && (
            <Card title="Orders from this visit">
              <ul className="divide-y divide-zibara-cream/5">
                {data.orders.map((order) => (
                  <li key={order.orderNumber} className="py-2 text-sm">
                    <div className="flex items-center justify-between gap-3">
                      <span className="font-semibold">{order.orderNumber}</span>
                      <StatusBadge status={order.paymentStatus === 'paid' ? 'completed' : 'pending'} label={order.paymentStatus === 'paid' ? 'paid' : 'not paid'} />
                    </div>
                    <p className="text-xs text-zibara-cream/85">{money(order.total, order.currency)} · {(order.items || []).map((item) => `${item.quantity}× ${item.name}`).join(', ')}</p>
                  </li>
                ))}
              </ul>
              <Link href="/admin/orders" className="mt-2 inline-block py-1 text-xs underline">Open orders</Link>
            </Card>
          )}
          {data.visitor && (
            <Card title="This visitor">
              <p className="text-sm">{data.visitor.sessions} visit{data.visitor.sessions === 1 ? '' : 's'} since {when(data.visitor.firstSeenAt)}.</p>
              {data.visitor.firstTouch?.source && <p className="mt-1 text-sm">First found the shop through {dimensionLabel('source', data.visitor.firstTouch.source)}{data.visitor.firstTouch.campaign ? ` (${data.visitor.firstTouch.campaign})` : ''}.</p>}
              {data.visitor.orderNumbers.length > 0 && <p className="mt-1 text-sm">Orders: {data.visitor.orderNumbers.join(', ')}</p>}
              {data.otherSessions.length > 0 && (
                <ul className="mt-3 divide-y divide-zibara-cream/5 border-t border-zibara-cream/5">
                  {data.otherSessions.map((other) => (
                    <li key={other.id}>
                      <Link href={`/admin/analytics/sessions/${encodeURIComponent(other.id)}`} className="flex items-center justify-between gap-3 py-2 text-sm hover:underline">
                        <span className="min-w-0 truncate">{when(other.startedAt)} · from {dimensionLabel('source', other.source || '(direct)')}</span>
                        <span className="shrink-0 text-xs">{other.pageviews} pages{other.orderNumbers?.length ? ' · ordered' : ''}{other.hasReplay ? ' · ▶' : ''}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              <Link href={`/admin/analytics/sessions?visitorId=${encodeURIComponent(data.visitor.id)}`} className="mt-2 inline-block py-1 text-xs underline">All visits by this visitor</Link>
              <p className={`${hintClass} mt-2`}>Visitor ID: <code className="[overflow-wrap:anywhere]">{data.visitor.id}</code></p>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
