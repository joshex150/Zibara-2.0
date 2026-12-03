import { NextRequest } from 'next/server';
import connectDB from '@/lib/mongodb';
import Category from '@/models/Category';
import { requireAdmin } from '@/lib/adminAuth';
import { handleApiError, paginationFrom, parseJson, success } from '@/lib/api';
import { categorySchema } from '@/lib/schemas';
import { revalidateTag } from 'next/cache';

const slugify = (value: string) => value.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

export async function GET(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    await connectDB();
    const { page, limit, skip } = paginationFrom(request, { page: 1, limit: 100, max: 200 });
    const [categories, total] = await Promise.all([
      Category.find({}).sort({ order: 1, name: 1 }).skip(skip).limit(limit).lean(),
      Category.countDocuments({}),
    ]);
    return success(categories, { headers: { 'X-Total-Count': String(total), 'X-Page': String(page), 'X-Page-Size': String(limit) } });
  } catch (error) { return handleApiError(error, 'admin.categories.list_failed'); }
}

export async function POST(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const body = await parseJson(request, categorySchema);
    await connectDB();
    const category = await Category.create({ ...body, slug: slugify(body.name) });
    revalidateTag('categories', { expire: 0 });
    return success(category, { status: 201 });
  } catch (error) { return handleApiError(error, 'admin.categories.create_failed'); }
}
