import { NextRequest } from 'next/server';
import connectDB from '@/lib/mongodb';
import CustomOrder from '@/models/CustomOrder';
import { requireAdmin } from '@/lib/adminAuth';
import { handleApiError, paginationFrom, success } from '@/lib/api';

export async function GET(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    await connectDB();
    const { page, limit, skip } = paginationFrom(request, { page: 1, limit: 50, max: 200 });
    const [orders, total] = await Promise.all([
      CustomOrder.find({}).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      CustomOrder.countDocuments({}),
    ]);
    return success(orders, { headers: { 'X-Total-Count': String(total), 'X-Page': String(page), 'X-Page-Size': String(limit) } });
  } catch (error) { return handleApiError(error, 'admin.custom_orders.list_failed'); }
}
