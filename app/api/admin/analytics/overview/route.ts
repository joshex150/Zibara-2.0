import { reportRoute } from '@/lib/analytics/http';
import { overviewReport } from '@/lib/analytics/reports';

export const GET = reportRoute('admin.analytics.overview_failed', (q) => overviewReport(q));
