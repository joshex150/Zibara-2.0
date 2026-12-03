import { NextRequest } from 'next/server';
import { isValidObjectId } from 'mongoose';
import connectDB from '@/lib/mongodb';
import CustomOrder from '@/models/CustomOrder';
import { requireAdmin } from '@/lib/adminAuth';
import { ApiError, handleApiError, success } from '@/lib/api';
import { normalizeEmail } from '@/lib/mail/contacts';
import { CUSTOM_ORDER_STATUS_TEMPLATES, decideStatusEmail, listOrderEmails } from '@/lib/mail/orderMail';
import { getMailSettings } from '@/lib/mail/settings';

type Context = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const { id } = await context.params;
    if (!isValidObjectId(id)) throw new ApiError(400, 'Invalid custom-order identifier.', 'VALIDATION_ERROR');
    await connectDB();
    const order = await CustomOrder.findById(id).select('email status').lean() as any;
    if (!order) throw new ApiError(404, 'Custom order not found.', 'NOT_FOUND');
    const messages = await listOrderEmails('custom-order', id) as any[];
    const status = new URL(request.url).searchParams.get('status') || order.status;
    const mapping = CUSTOM_ORDER_STATUS_TEMPLATES[status];
    const settings = await getMailSettings();
    const decision = decideStatusEmail({
      hasTemplate: Boolean(mapping),
      automationOn: mapping ? Boolean(settings.automation[mapping.automation]) : false,
      paid: true,
      hasEmail: Boolean(normalizeEmail(order.email)),
    });
    const previous = mapping ? messages.find((message) => message.templateKey === mapping.template && ['queued', 'sending', 'sent'].includes(message.status)) : null;
    return success({
      messages,
      status,
      hasTemplate: Boolean(mapping),
      to: order.email,
      defaultSend: decision.send,
      reason: decision.reason,
      alreadyEmailedAt: previous ? (previous.sentAt || previous.createdAt) : null,
    });
  } catch (error) { return handleApiError(error, 'admin.custom_orders.emails_failed'); }
}
