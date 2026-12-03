import { NextRequest } from 'next/server';
import { isValidObjectId } from 'mongoose';
import connectDB from '@/lib/mongodb';
import Product from '@/models/Product';
import { requireAdmin } from '@/lib/adminAuth';
import { ApiError, handleApiError, parseJson, success } from '@/lib/api';
import { productUpdateSchema } from '@/lib/schemas';
import { revalidateTag } from 'next/cache';
import { assertValidProductDiscount } from '@/lib/productValidation';

type Context = { params: Promise<{ id: string }> };

async function validId(context: Context) {
  const { id } = await context.params;
  if (!isValidObjectId(id)) throw new ApiError(400, 'Invalid product identifier.', 'VALIDATION_ERROR');
  return id;
}

export async function GET(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    await connectDB();
    const product = await Product.findById(await validId(context)).lean();
    if (!product) throw new ApiError(404, 'Product not found.', 'NOT_FOUND');
    return success(product);
  } catch (error) {
    return handleApiError(error, 'admin.products.read_failed');
  }
}

export async function PUT(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const body = await parseJson(request, productUpdateSchema);
    if (!Object.keys(body).length) throw new ApiError(400, 'No permitted update was supplied.', 'VALIDATION_ERROR');
    await connectDB();
    const existing = await Product.findById(await validId(context)).select('price discount').lean();
    if (!existing) throw new ApiError(404, 'Product not found.', 'NOT_FOUND');
    assertValidProductDiscount(Number(body.price ?? existing.price), body.discount ?? existing.discount);
    const product = await Product.findByIdAndUpdate(
      await validId(context),
      { $set: { ...body, updatedAt: new Date() } },
      { returnDocument: 'after', runValidators: true },
    ).lean();
    if (!product) throw new ApiError(404, 'Product not found.', 'NOT_FOUND');
    revalidateTag('products', { expire: 0 });
    return success(product);
  } catch (error) {
    return handleApiError(error, 'admin.products.update_failed');
  }
}

export async function DELETE(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    await connectDB();
    const product = await Product.findByIdAndDelete(await validId(context)).lean();
    if (!product) throw new ApiError(404, 'Product not found.', 'NOT_FOUND');
    revalidateTag('products', { expire: 0 });
    return success({ deleted: true });
  } catch (error) {
    return handleApiError(error, 'admin.products.delete_failed');
  }
}
