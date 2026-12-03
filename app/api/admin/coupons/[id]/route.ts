import { NextRequest } from 'next/server';
import { isValidObjectId } from 'mongoose';
import connectDB from '@/lib/mongodb';
import { requireAdmin } from '@/lib/adminAuth';
import Coupon from '@/models/Coupon';
import { ApiError, handleApiError, parseJson, success } from '@/lib/api';
import { couponUpdateSchema } from '@/lib/schemas';

type Context = { params: Promise<{ id: string }> };
async function validId(context: Context) {
  const { id } = await context.params;
  if (!isValidObjectId(id)) throw new ApiError(400, 'Invalid coupon identifier.', 'VALIDATION_ERROR');
  return id;
}
function normalizeOptional(value: unknown) { return value === '' || value === null ? undefined : value; }

export async function PUT(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const body = await parseJson(request, couponUpdateSchema);
    if (!Object.keys(body).length) throw new ApiError(400, 'No permitted update was supplied.', 'VALIDATION_ERROR');
    const update = { ...body } as Record<string, unknown>;
    for (const key of ['startsAt', 'endsAt', 'maximumDiscount', 'usageLimit']) {
      if (key in update) update[key] = normalizeOptional(update[key]);
    }
    await connectDB();
    const coupon = await Coupon.findByIdAndUpdate(await validId(context), { $set: { ...update, updatedAt: new Date() } }, { returnDocument: 'after', runValidators: true }).lean();
    if (!coupon) throw new ApiError(404, 'Coupon not found.', 'NOT_FOUND');
    return success(coupon);
  } catch (error) { return handleApiError(error, 'admin.coupons.update_failed'); }
}

export async function DELETE(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    await connectDB();
    const coupon = await Coupon.findByIdAndDelete(await validId(context)).lean();
    if (!coupon) throw new ApiError(404, 'Coupon not found.', 'NOT_FOUND');
    return success({ deleted: true });
  } catch (error) { return handleApiError(error, 'admin.coupons.delete_failed'); }
}
