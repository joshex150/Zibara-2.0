import { NextRequest } from 'next/server';
import connectDB from '@/lib/mongodb';
import Collection from '@/models/Collection';
import { requireAdmin } from '@/lib/adminAuth';
import { handleApiError, paginationFrom, parseJson, success } from '@/lib/api';
import { collectionSchema } from '@/lib/schemas';
import { revalidateTag } from 'next/cache';

function slugify(value: string) {
  return value.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
}

export async function GET(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    await connectDB();
    const { searchParams } = new URL(request.url);
    const { page, limit, skip } = paginationFrom(request, { page: 1, limit: 50, max: 100 });
    const query: Record<string, unknown> = {};
    for (const key of ['featured', 'published'] as const) {
      const value = searchParams.get(key);
      if (value === 'true' || value === 'false') query[key] = value === 'true';
    }
    const slug = searchParams.get('slug');
    if (slug) query.slug = slug.slice(0, 200);
    const [collections, total] = await Promise.all([
      Collection.find(query).populate('productIds').sort({ year: -1, createdAt: -1 }).skip(skip).limit(limit).lean(),
      Collection.countDocuments(query),
    ]);
    return success(collections, { headers: { 'X-Total-Count': String(total), 'X-Page': String(page), 'X-Page-Size': String(limit) } });
  } catch (error) {
    return handleApiError(error, 'admin.collections.list_failed');
  }
}

export async function POST(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const body = await parseJson(request, collectionSchema);
    await connectDB();
    const collection = await Collection.create({ ...body, slug: slugify(body.slug || body.name) });
    revalidateTag('collections', { expire: 0 });
    return success(collection, { status: 201 });
  } catch (error) {
    return handleApiError(error, 'admin.collections.create_failed');
  }
}
