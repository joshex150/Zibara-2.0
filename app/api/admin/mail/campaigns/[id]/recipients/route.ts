import { NextRequest } from 'next/server';
import { isValidObjectId } from 'mongoose';
import connectDB from '@/lib/mongodb';
import MailMessage, { MAIL_MESSAGE_STATUSES } from '@/models/MailMessage';
import { requireAdmin } from '@/lib/adminAuth';
import { ApiError, handleApiError, paginationFrom, success } from '@/lib/api';

type Context = { params: Promise<{ id: string }> };

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export async function GET(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const { id } = await context.params;
    if (!isValidObjectId(id)) throw new ApiError(400, 'Invalid campaign identifier.', 'VALIDATION_ERROR');
    await connectDB();
    const { page, limit, skip } = paginationFrom(request, { page: 1, limit: 25, max: 100 });
    const params = request.nextUrl.searchParams;
    const query: Record<string, unknown> = { campaignId: id };
    const status = params.get('status');
    if (status && (MAIL_MESSAGE_STATUSES as readonly string[]).includes(status)) query.status = status;
    const search = params.get('q')?.trim().toLowerCase().slice(0, 200);
    if (search) query.to = { $regex: escapeRegex(search) };
    const [recipients, total] = await Promise.all([
      MailMessage.find(query).sort({ _id: 1 }).skip(skip).limit(limit)
        .select('to status deliveryStatus attempts lastError lastErrorKind skipReason sentAt nextAttemptAt openedAt clickedAt').lean(),
      MailMessage.countDocuments(query),
    ]);
    return success(recipients, { headers: { 'X-Total-Count': String(total), 'X-Page': String(page), 'X-Page-Size': String(limit), 'Cache-Control': 'no-store' } });
  } catch (error) { return handleApiError(error, 'admin.mail.campaign_recipients_failed'); }
}
