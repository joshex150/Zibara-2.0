import { NextRequest } from 'next/server';
import connectDB from '@/lib/mongodb';
import MailMessage, { MAIL_MESSAGE_STATUSES } from '@/models/MailMessage';
import { requireAdmin } from '@/lib/adminAuth';
import { handleApiError, paginationFrom, success } from '@/lib/api';

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export async function GET(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    await connectDB();
    const { page, limit, skip } = paginationFrom(request, { page: 1, limit: 50, max: 100 });
    const params = request.nextUrl.searchParams;
    const query: Record<string, unknown> = {};
    const status = params.get('status');
    if (status && (MAIL_MESSAGE_STATUSES as readonly string[]).includes(status)) query.status = status;
    const kind = params.get('kind');
    if (kind && ['transactional', 'campaign', 'test'].includes(kind)) query.kind = kind;
    const search = params.get('q')?.trim().toLowerCase().slice(0, 200);
    if (search) query.to = { $regex: escapeRegex(search) };
    const [messages, total] = await Promise.all([
      MailMessage.find(query).sort({ createdAt: -1 }).skip(skip).limit(limit)
        .select('kind templateKey to subject status deliveryStatus attempts lastError lastErrorKind skipReason sentAt nextAttemptAt createdAt campaignId refType refId').lean(),
      MailMessage.countDocuments(query),
    ]);
    return success(messages, { headers: { 'X-Total-Count': String(total), 'X-Page': String(page), 'X-Page-Size': String(limit), 'Cache-Control': 'no-store' } });
  } catch (error) { return handleApiError(error, 'admin.mail.messages_list_failed'); }
}
