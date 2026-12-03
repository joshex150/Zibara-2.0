import { NextRequest } from 'next/server';
import { PUBLIC_FRESH } from '@/lib/cacheHeaders';
import connectDB from '@/lib/mongodb';
import Collection from '@/models/Collection';
import { ApiError, handleApiError, success } from '@/lib/api';

export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  try {
    const { slug } = await params;
    if (!/^[a-z0-9-]{1,200}$/.test(slug)) throw new ApiError(400, 'Invalid collection identifier.', 'VALIDATION_ERROR');
    await connectDB();
    const collection = await Collection.findOne({ slug, published: true }).populate('productIds').lean();
    if (!collection) throw new ApiError(404, 'Collection not found.', 'NOT_FOUND');
    return success(collection, { headers: { 'Cache-Control': PUBLIC_FRESH } });
  } catch (error) { return handleApiError(error, 'collections.read_failed'); }
}
