import { reportRoute } from '@/lib/analytics/http';
import { funnelReport } from '@/lib/analytics/reports';

export const GET = reportRoute('admin.analytics.funnel_failed', (q) => funnelReport(q));
