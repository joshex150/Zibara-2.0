import { NextRequest } from 'next/server';
import { PUBLIC_FRESH } from '@/lib/cacheHeaders';
import connectDB from '@/lib/mongodb';
import Category from '@/models/Category';
import { handleApiError, paginationFrom, success } from '@/lib/api';

export async function GET(request: NextRequest) {
  try {
    await connectDB();
    const { page, limit, skip } = paginationFrom(request, { page: 1, limit: 100, max: 200 });
    const [categories, total] = await Promise.all([
      Category.find({ isActive: true }).sort({ order: 1, name: 1 }).skip(skip).limit(limit).lean(),
      Category.countDocuments({ isActive: true }),
    ]);
    return success(categories, { headers: {
      'Cache-Control': PUBLIC_FRESH,
      'X-Total-Count': String(total), 'X-Page': String(page), 'X-Page-Size': String(limit),
    } });
  } catch (error) { return handleApiError(error, 'categories.list_failed'); }
}
