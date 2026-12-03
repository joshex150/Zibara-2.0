import type { NextRequest } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { handleApiError, success } from '@/lib/api';
import { parseReportQuery, type ReportQuery } from '@/lib/analytics/query';

/** An admin report route: signed-in admins only, scoped by the period and filters in its URL. */
export function reportRoute(event: string, run: (q: ReportQuery, params: URLSearchParams) => Promise<unknown>) {
  return async function GET(request: NextRequest) {
    const authError = await requireAdmin(request); if (authError) return authError;
    try {
      const data = await run(parseReportQuery(request), new URL(request.url).searchParams);
      return success(data, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) { return handleApiError(error, event); }
  };
}
