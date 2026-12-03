import { NextRequest } from 'next/server';
import connectDB from '@/lib/mongodb';
import Collection from '@/models/Collection';
import { handleApiError, paginationFrom, success } from '@/lib/api';

export async function GET(request: NextRequest) {
  try {
    await connectDB();
    const { page, limit, skip } = paginationFrom(request, { page: 1, limit: 50, max: 100 });
    const [collections, total] = await Promise.all([
      Collection.find({ published: true }).populate('productIds').sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Collection.countDocuments({ published: true }),
    ]);
    return success(collections, { headers: {
      'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
      'X-Total-Count': String(total), 'X-Page': String(page), 'X-Page-Size': String(limit),
    } });
  } catch (error) { return handleApiError(error, 'collections.list_failed'); }
}
