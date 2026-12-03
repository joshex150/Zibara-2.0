import { NextRequest } from 'next/server';
import { isValidObjectId } from 'mongoose';
import connectDB from '@/lib/mongodb';
import SiteContent from '@/models/SiteContent';
import { requireAdmin } from '@/lib/adminAuth';
import { ApiError, handleApiError, parseJson, success } from '@/lib/api';
import { siteContentUpdateSchema } from '@/lib/schemas';
import { revalidateTag } from 'next/cache';

type Context = { params: Promise<{ id: string }> };
async function validId(context: Context) {
  const { id } = await context.params;
  if (!isValidObjectId(id)) throw new ApiError(400, 'Invalid content identifier.', 'VALIDATION_ERROR');
  return id;
}

export async function GET(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    await connectDB();
    const content = await SiteContent.findById(await validId(context)).lean();
    if (!content) throw new ApiError(404, 'Content not found.', 'NOT_FOUND');
    return success(content);
  } catch (error) { return handleApiError(error, 'admin.site_content.read_failed'); }
}

export async function PUT(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const body = await parseJson(request, siteContentUpdateSchema);
    await connectDB();
    const content = await SiteContent.findByIdAndUpdate(
      await validId(context),
      { $set: { ...body, updatedAt: new Date() } },
      { returnDocument: 'after', runValidators: true },
    ).lean();
    if (!content) throw new ApiError(404, 'Content not found.', 'NOT_FOUND');
    revalidateTag('site-content', { expire: 0 });
    return success(content);
  } catch (error) { return handleApiError(error, 'admin.site_content.update_failed'); }
}

export async function DELETE(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    await connectDB();
    const content = await SiteContent.findByIdAndDelete(await validId(context)).lean();
    if (!content) throw new ApiError(404, 'Content not found.', 'NOT_FOUND');
    revalidateTag('site-content', { expire: 0 });
    return success({ deleted: true });
  } catch (error) { return handleApiError(error, 'admin.site_content.delete_failed'); }
}
