import { NextRequest } from 'next/server';
import { isValidObjectId } from 'mongoose';
import connectDB from '@/lib/mongodb';
import Collection from '@/models/Collection';
import { requireAdmin } from '@/lib/adminAuth';
import { ApiError, handleApiError, parseJson, success } from '@/lib/api';
import { collectionUpdateSchema } from '@/lib/schemas';
import { revalidateTag } from 'next/cache';

type Context = { params: Promise<{ id: string }> };
async function validId(context: Context) {
  const { id } = await context.params;
  if (!isValidObjectId(id)) throw new ApiError(400, 'Invalid collection identifier.', 'VALIDATION_ERROR');
  return id;
}
const slugify = (value: string) => value.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

export async function GET(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    await connectDB();
    const collection = await Collection.findById(await validId(context)).populate('productIds').lean();
    if (!collection) throw new ApiError(404, 'Collection not found.', 'NOT_FOUND');
    return success(collection);
  } catch (error) { return handleApiError(error, 'admin.collections.read_failed'); }
}

export async function PUT(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const body = await parseJson(request, collectionUpdateSchema);
    const update = { ...body, ...(body.slug ? { slug: slugify(body.slug) } : {}), updatedAt: new Date() };
    await connectDB();
    const collection = await Collection.findByIdAndUpdate(await validId(context), { $set: update }, { returnDocument: 'after', runValidators: true }).populate('productIds').lean();
    if (!collection) throw new ApiError(404, 'Collection not found.', 'NOT_FOUND');
    revalidateTag('collections', { expire: 0 });
    return success(collection);
  } catch (error) { return handleApiError(error, 'admin.collections.update_failed'); }
}

export async function DELETE(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    await connectDB();
    const collection = await Collection.findByIdAndDelete(await validId(context)).lean();
    if (!collection) throw new ApiError(404, 'Collection not found.', 'NOT_FOUND');
    revalidateTag('collections', { expire: 0 });
    return success({ deleted: true });
  } catch (error) { return handleApiError(error, 'admin.collections.delete_failed'); }
}
