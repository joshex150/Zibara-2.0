import { NextRequest } from 'next/server';
import connectDB from '@/lib/mongodb';
import Product from '@/models/Product';
import { requireAdmin } from '@/lib/adminAuth';
import { handleApiError, paginationFrom, parseJson, success } from '@/lib/api';
import { productSchema } from '@/lib/schemas';
import { revalidateTag } from 'next/cache';
import { assertValidProductDiscount } from '@/lib/productValidation';

export async function GET(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    await connectDB();
    const { searchParams } = new URL(request.url);
    const { page, limit, skip } = paginationFrom(request, { page: 1, limit: 50, max: 100 });
    const query: Record<string, unknown> = {};
    const category = searchParams.get('category');
    const featured = searchParams.get('featured');
    if (category) query.category = category.slice(0, 200);
    if (featured === 'true' || featured === 'false') query.featured = featured === 'true';
    const [products, total] = await Promise.all([
      Product.find(query).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Product.countDocuments(query),
    ]);
    return success(products, { headers: { 'X-Total-Count': String(total), 'X-Page': String(page), 'X-Page-Size': String(limit) } });
  } catch (error) {
    return handleApiError(error, 'admin.products.list_failed');
  }
}

export async function POST(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const body = await parseJson(request, productSchema);
    assertValidProductDiscount(body.price, body.discount);
    await connectDB();
    const product = await Product.create(body);
    revalidateTag('products', { expire: 0 });
    return success(product, { status: 201 });
  } catch (error) {
    return handleApiError(error, 'admin.products.create_failed');
  }
}
