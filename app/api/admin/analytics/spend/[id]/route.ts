import { NextRequest } from 'next/server';
import { isValidObjectId } from 'mongoose';
import connectDB from '@/lib/mongodb';
import AnalyticsSpend from '@/models/AnalyticsSpend';
import { requireAdmin } from '@/lib/adminAuth';
import { ApiError, handleApiError, success } from '@/lib/api';

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const { id } = await params;
    if (!isValidObjectId(id)) throw new ApiError(404, 'Spend entry not found.', 'NOT_FOUND');
    await connectDB();
    const removed = await AnalyticsSpend.deleteOne({ _id: id });
    if (!removed.deletedCount) throw new ApiError(404, 'Spend entry not found.', 'NOT_FOUND');
    return success({ id });
  } catch (error) { return handleApiError(error, 'admin.analytics.spend_delete_failed'); }
}
