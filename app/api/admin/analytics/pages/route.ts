import { reportRoute } from '@/lib/analytics/http';
import { pageDetailReport, pagesReport } from '@/lib/analytics/reports';

// With ?path= it's one page in depth: scroll reach, clicks, heatmap points and speed.
export const GET = reportRoute('admin.analytics.pages_failed', (q, params) => {
  const path = params.get('path');
  const device = ['mobile', 'tablet', 'desktop'].includes(params.get('device') || '') ? params.get('device')! : 'mobile';
  return path ? pageDetailReport(q, path.slice(0, 300), device) : pagesReport(q);
});
