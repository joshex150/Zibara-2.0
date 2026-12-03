import { NextRequest } from 'next/server';
import { PUBLIC_FRESH } from '@/lib/cacheHeaders';
import connectDB from '@/lib/mongodb';
import SiteContent from '@/models/SiteContent';
import { ensureSiteContentRegistry } from '@/lib/siteContentRegistry';
import { ApiError, handleApiError, paginationFrom } from '@/lib/api';

const safeKey = /^[a-z0-9_]{1,150}$/;

export async function GET(request: NextRequest) {
  try {
    await connectDB();
    // Adding missing default keys is housekeeping; reading must not fail on it.
    await ensureSiteContentRegistry().catch(() => undefined);
    const section = request.nextUrl.searchParams.get('section')?.trim() || '';
    const key = request.nextUrl.searchParams.get('key')?.trim() || '';
    if ((section && !safeKey.test(section)) || (key && !safeKey.test(key))) throw new ApiError(400, 'Invalid content selector.', 'VALIDATION_ERROR');
    const query: Record<string, string> = {};
    if (section) query.section = section;
    if (key) query.key = key;
    const { page, limit, skip } = paginationFrom(request, { page: 1, limit: 500, max: 500 });
    const [content, total] = await Promise.all([
      SiteContent.find(query).sort({ section: 1, key: 1 }).skip(skip).limit(limit).lean(),
      SiteContent.countDocuments(query),
    ]);
    const map = Object.fromEntries(content.map((item) => [item.key, item.value]));
    return Response.json({ success: true, data: content, map }, { headers: {
      'Cache-Control': PUBLIC_FRESH,
      'X-Total-Count': String(total), 'X-Page': String(page), 'X-Page-Size': String(limit),
    } });
  } catch (error) { return handleApiError(error, 'site_content.list_failed'); }
}
