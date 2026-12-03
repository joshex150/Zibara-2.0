import { reportRoute } from '@/lib/analytics/http';
import { productsReport } from '@/lib/analytics/reports';

export const GET = reportRoute('admin.analytics.products_failed', (q) => productsReport(q));
