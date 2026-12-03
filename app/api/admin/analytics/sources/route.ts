import { reportRoute } from '@/lib/analytics/http';
import { sourcesReport } from '@/lib/analytics/reports';

export const GET = reportRoute('admin.analytics.sources_failed', (q) => sourcesReport(q));
