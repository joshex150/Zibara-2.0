import { NextRequest } from 'next/server';
import connectDB from '@/lib/mongodb';
import SiteContent from '@/models/SiteContent';
import { requireAdmin } from '@/lib/adminAuth';
import { ensureSiteContentRegistry } from '@/lib/siteContentRegistry';
import { handleApiError, paginationFrom, parseJson, success } from '@/lib/api';
import { siteContentSchema } from '@/lib/schemas';
import { revalidateTag } from 'next/cache';

export async function GET(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    await connectDB();
    await ensureSiteContentRegistry();
    const { searchParams } = new URL(request.url);
    const { page, limit, skip } = paginationFrom(request, { page: 1, limit: 200, max: 500 });
    const query: Record<string, string> = {};
    const section = searchParams.get('section');
    const key = searchParams.get('key');
    if (section) query.section = section.slice(0, 100);
    if (key) query.key = key.slice(0, 150);
    const [content, total] = await Promise.all([
      SiteContent.find(query).sort({ section: 1, key: 1 }).skip(skip).limit(limit).lean(),
      SiteContent.countDocuments(query),
    ]);
    return success(content, { headers: { 'X-Total-Count': String(total), 'X-Page': String(page), 'X-Page-Size': String(limit) } });
  } catch (error) { return handleApiError(error, 'admin.site_content.list_failed'); }
}

export async function POST(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const body = await parseJson(request, siteContentSchema);
    await connectDB();
    const content = await SiteContent.findOneAndUpdate(
      { key: body.key },
      { $set: { ...body, updatedAt: new Date() } },
      { returnDocument: 'after', upsert: true, runValidators: true, setDefaultsOnInsert: true },
    );
    revalidateTag('site-content', { expire: 0 });
    return success(content);
  } catch (error) { return handleApiError(error, 'admin.site_content.upsert_failed'); }
}
