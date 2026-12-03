import { NextRequest } from 'next/server';
import { isValidObjectId } from 'mongoose';
import connectDB from '@/lib/mongodb';
import Category from '@/models/Category';
import Product from '@/models/Product';
import { requireAdmin } from '@/lib/adminAuth';
import { ApiError, handleApiError, parseJson, success } from '@/lib/api';
import { categoryUpdateSchema } from '@/lib/schemas';
import { revalidateTag } from 'next/cache';

type Context = { params: Promise<{ id: string }> };
async function validId(context: Context) {
  const { id } = await context.params;
  if (!isValidObjectId(id)) throw new ApiError(400, 'Invalid category identifier.', 'VALIDATION_ERROR');
  return id;
}
const slugify = (value: string) => value.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

export async function GET(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    await connectDB();
    const category = await Category.findById(await validId(context)).lean();
    if (!category) throw new ApiError(404, 'Category not found.', 'NOT_FOUND');
    return success(category);
  } catch (error) { return handleApiError(error, 'admin.categories.read_failed'); }
}

export async function PUT(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const body = await parseJson(request, categoryUpdateSchema);
    await connectDB();
    const id = await validId(context);
    const current = await Category.findById(id);
    if (!current) throw new ApiError(404, 'Category not found.', 'NOT_FOUND');
    const update = { ...body, ...(body.name ? { slug: slugify(body.name) } : {}), updatedAt: new Date() };
    const category = await Category.findByIdAndUpdate(id, { $set: update }, { returnDocument: 'after', runValidators: true });
    if (body.name && body.name !== current.name) {
      await Product.updateMany({ category: current.name }, { $set: { category: body.name, updatedAt: new Date() } });
    }
    revalidateTag('categories', { expire: 0 });
    revalidateTag('products', { expire: 0 });
    return success(category);
  } catch (error) { return handleApiError(error, 'admin.categories.update_failed'); }
}

export async function DELETE(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    await connectDB();
    const id = await validId(context);
    const category = await Category.findById(id);
    if (!category) throw new ApiError(404, 'Category not found.', 'NOT_FOUND');
    const productCount = await Product.countDocuments({ category: category.name });
    if (productCount) throw new ApiError(409, `Cannot delete a category used by ${productCount} product(s).`, 'CATEGORY_IN_USE');
    await category.deleteOne();
    revalidateTag('categories', { expire: 0 });
    return success({ deleted: true });
  } catch (error) { return handleApiError(error, 'admin.categories.delete_failed'); }
}
