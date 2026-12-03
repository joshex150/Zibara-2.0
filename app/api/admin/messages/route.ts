import { NextRequest } from 'next/server';
import connectDB from '@/lib/mongodb';
import Message from '@/models/Message';
import { requireAdmin } from '@/lib/adminAuth';
import { handleApiError, paginationFrom, success } from '@/lib/api';

export async function GET(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    await connectDB();
    const { page, limit, skip } = paginationFrom(request, { page: 1, limit: 50, max: 200 });
    const [messages, total] = await Promise.all([
      Message.find({}).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Message.countDocuments({}),
    ]);
    return success(messages, { headers: { 'X-Total-Count': String(total), 'X-Page': String(page), 'X-Page-Size': String(limit) } });
  } catch (error) { return handleApiError(error, 'admin.messages.list_failed'); }
}
