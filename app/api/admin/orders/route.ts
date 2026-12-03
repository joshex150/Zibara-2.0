import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/mongodb';
import Order from '@/models/Order';
import { requireAdmin } from '@/lib/adminAuth';
import { handleApiError, paginationFrom, success } from '@/lib/api';

export async function GET(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    await connectDB();
    const { searchParams } = new URL(request.url);
    const { page, limit, skip } = paginationFrom(request, { page: 1, limit: 50, max: 100 });
    const query: Record<string, unknown> = {};
    const status = searchParams.get('status');
    const paymentStatus = searchParams.get('paymentStatus');
    if (status && ['pending', 'processing', 'shipped', 'delivered', 'cancelled'].includes(status)) query.orderStatus = status;
    if (paymentStatus && ['pending', 'paid', 'failed', 'refunded'].includes(paymentStatus)) query.paymentStatus = paymentStatus;
    // Archived orders are kept out of the working list but stay reachable, so
    // taking a finished order off the list never means losing it.
    query.archivedAt = { $exists: searchParams.get('archived') === '1' };
    const [orders, total] = await Promise.all([
      Order.find(query).populate('items.productId').sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Order.countDocuments(query),
    ]);
    return success(orders, { headers: { 'X-Total-Count': String(total), 'X-Page': String(page), 'X-Page-Size': String(limit) } });
  } catch (error) { return handleApiError(error, 'admin.orders.list_failed'); }
}

export async function POST(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  return NextResponse.json({ success: false, error: 'Manual order creation is disabled. Orders must originate from a server-priced checkout.' }, { status: 405 });
}
