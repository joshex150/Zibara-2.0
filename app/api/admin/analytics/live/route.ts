import { reportRoute } from '@/lib/analytics/http';
import { liveReport } from '@/lib/analytics/reports';

export const GET = reportRoute('admin.analytics.live_failed', () => liveReport());
