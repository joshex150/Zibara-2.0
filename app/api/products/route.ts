import { NextRequest } from 'next/server';
import { PUBLIC_FRESH } from '@/lib/cacheHeaders';
import connectDB from '@/lib/mongodb';
import Product from '@/models/Product';
import { handleApiError, paginationFrom, success } from '@/lib/api';

export async function GET(request: NextRequest) {
  try {
    await connectDB();
    const { page, limit, skip } = paginationFrom(request, { page: 1, limit: 100, max: 200 });
    const search = request.nextUrl.searchParams.get('q')?.trim().slice(0, 100);
    const query = search ? { $text: { $search: search } } : {};
    const [products, total] = await Promise.all([
      Product.find(query).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Product.countDocuments(query),
    ]);
    return success(products, { headers: {
      'Cache-Control': PUBLIC_FRESH,
      'X-Total-Count': String(total), 'X-Page': String(page), 'X-Page-Size': String(limit),
    } });
  } catch (error) { return handleApiError(error, 'products.list_failed'); }
}
