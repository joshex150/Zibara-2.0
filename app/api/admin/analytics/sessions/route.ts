import { reportRoute } from '@/lib/analytics/http';
import { sessionList } from '@/lib/analytics/reports';

export const GET = reportRoute('admin.analytics.sessions_failed', (q, params) => {
  const flag = (name: string) => params.get(name) === '1';
  const page = Math.max(1, Number.parseInt(params.get('page') || '1', 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(params.get('limit') || '25', 10) || 25));
  const visitorId = params.get('visitorId') || undefined;
  return sessionList(q, {
    page, limit,
    sort: params.get('sort') || undefined,
    replay: flag('replay'), converted: flag('converted'), cart: flag('cart'), frustrated: flag('frustrated'), errors: flag('errors'), live: flag('live'),
    path: params.get('path')?.slice(0, 300) || undefined,
    minSeconds: Math.max(0, Number(params.get('min')) || 0),
    visitorId: visitorId && /^[A-Za-z0-9_-]{8,40}$/.test(visitorId) ? visitorId : undefined,
  });
});
