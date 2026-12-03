import { NextRequest } from 'next/server';
import { isValidObjectId } from 'mongoose';
import connectDB from '@/lib/mongodb';
import Product from '@/models/Product';
import { ApiError, handleApiError, success } from '@/lib/api';

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!isValidObjectId(id)) throw new ApiError(400, 'Invalid product identifier.', 'VALIDATION_ERROR');
    await connectDB();
    const product = await Product.findById(id).lean();
    if (!product) throw new ApiError(404, 'Product not found.', 'NOT_FOUND');
    return success(product, { headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300' } });
  } catch (error) { return handleApiError(error, 'products.read_failed'); }
}
