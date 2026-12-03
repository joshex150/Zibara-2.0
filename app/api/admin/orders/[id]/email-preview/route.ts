import { NextRequest } from 'next/server';
import { isValidObjectId } from 'mongoose';
import { z } from 'zod';
import connectDB from '@/lib/mongodb';
import Order from '@/models/Order';
import { requireAdmin } from '@/lib/adminAuth';
import { ApiError, handleApiError, parseJson, success } from '@/lib/api';
import { ORDER_STATUS_TEMPLATES, orderMailData } from '@/lib/mail/orderMail';
import { buildTemplateMail, loadTemplateContent } from '@/lib/mail/templates';

type Context = { params: Promise<{ id: string }> };

const previewSchema = z.object({
  status: z.string().trim().max(40),
  note: z.string().trim().max(2_000).optional(),
  tracking: z.object({ carrier: z.string().max(120).optional(), number: z.string().max(120).optional(), url: z.string().max(2_048).optional() }).optional(),
});

export async function POST(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const { id } = await context.params;
    if (!isValidObjectId(id)) throw new ApiError(400, 'Invalid order identifier.', 'VALIDATION_ERROR');
    const { status, note, tracking } = await parseJson(request, previewSchema);
    await connectDB();
    const order = await Order.findById(id).lean() as any;
    if (!order) throw new ApiError(404, 'Order not found.', 'NOT_FOUND');
    const mapping = ORDER_STATUS_TEMPLATES[status];
    if (!mapping) throw new ApiError(404, 'This status has no email.', 'NOT_FOUND');
    const content = await loadTemplateContent(mapping.template);
    const mail = buildTemplateMail(mapping.template, { order: orderMailData({ ...order, tracking: tracking ?? order.tracking }, note) }, content);
    return success(mail);
  } catch (error) { return handleApiError(error, 'admin.orders.email_preview_failed'); }
}
