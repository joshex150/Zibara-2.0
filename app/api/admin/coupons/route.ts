import { NextRequest } from 'next/server';
import connectDB from '@/lib/mongodb';
import { requireAdmin } from '@/lib/adminAuth';
import Coupon from '@/models/Coupon';
import { handleApiError, paginationFrom, parseJson, success } from '@/lib/api';
import { couponSchema } from '@/lib/schemas';

function normalizeOptional(value: unknown) { return value === '' || value === null ? undefined : value; }

export async function GET(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    await connectDB();
    const { page, limit, skip } = paginationFrom(request, { page: 1, limit: 50, max: 200 });
    const [coupons, total] = await Promise.all([
      Coupon.find().sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Coupon.countDocuments(),
    ]);
    return success(coupons, { headers: { 'X-Total-Count': String(total), 'X-Page': String(page), 'X-Page-Size': String(limit) } });
  } catch (error) { return handleApiError(error, 'admin.coupons.list_failed'); }
}

export async function POST(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const body = await parseJson(request, couponSchema);
    await connectDB();
    const coupon = await Coupon.create({
      ...body,
      startsAt: normalizeOptional(body.startsAt),
      endsAt: normalizeOptional(body.endsAt),
      maximumDiscount: normalizeOptional(body.maximumDiscount),
      usageLimit: normalizeOptional(body.usageLimit),
    });
    return success(coupon, { status: 201 });
  } catch (error) { return handleApiError(error, 'admin.coupons.create_failed'); }
}
