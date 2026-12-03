import { reportRoute } from '@/lib/analytics/http';
import { audienceReport } from '@/lib/analytics/reports';

export const GET = reportRoute('admin.analytics.audience_failed', (q) => audienceReport(q));
