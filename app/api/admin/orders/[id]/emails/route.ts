import { NextRequest } from 'next/server';
import { isValidObjectId } from 'mongoose';
import connectDB from '@/lib/mongodb';
import Order from '@/models/Order';
import { requireAdmin } from '@/lib/adminAuth';
import { ApiError, handleApiError, success } from '@/lib/api';
import { normalizeEmail } from '@/lib/mail/contacts';
import { ORDER_STATUS_TEMPLATES, decideStatusEmail, listOrderEmails } from '@/lib/mail/orderMail';
import { getMailSettings } from '@/lib/mail/settings';

type Context = { params: Promise<{ id: string }> };

// The history behind the order's Emails section, and what the status dialog
// should suggest. The decision comes from the same function the save uses, so
// the dialog can't promise something different from what will happen.
export async function GET(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const { id } = await context.params;
    if (!isValidObjectId(id)) throw new ApiError(400, 'Invalid order identifier.', 'VALIDATION_ERROR');
    await connectDB();
    const order = await Order.findById(id).select('customer.email paymentStatus orderStatus').lean() as any;
    if (!order) throw new ApiError(404, 'Order not found.', 'NOT_FOUND');
    const messages = await listOrderEmails('order', id) as any[];
    const status = new URL(request.url).searchParams.get('status') || order.orderStatus;
    const mapping = ORDER_STATUS_TEMPLATES[status];
    const settings = await getMailSettings();
    const decision = decideStatusEmail({
      hasTemplate: Boolean(mapping),
      automationOn: mapping ? Boolean(settings.automation[mapping.automation]) : false,
      paid: ['paid', 'refunded'].includes(String(order.paymentStatus)),
      hasEmail: Boolean(normalizeEmail(order.customer?.email)),
    });
    const previous = mapping ? messages.find((message) => message.templateKey === mapping.template && ['queued', 'sending', 'sent'].includes(message.status)) : null;
    return success({
      messages,
      status,
      hasTemplate: Boolean(mapping),
      to: order.customer?.email,
      defaultSend: decision.send,
      reason: decision.reason,
      alreadyEmailedAt: previous ? (previous.sentAt || previous.createdAt) : null,
    });
  } catch (error) { return handleApiError(error, 'admin.orders.emails_failed'); }
}
