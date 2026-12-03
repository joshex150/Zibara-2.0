import { NextRequest } from 'next/server';
import { isValidObjectId } from 'mongoose';
import { z } from 'zod';
import connectDB from '@/lib/mongodb';
import CustomOrder from '@/models/CustomOrder';
import { requireAdmin } from '@/lib/adminAuth';
import { ApiError, handleApiError, parseJson, success } from '@/lib/api';
import { CUSTOM_ORDER_STATUS_TEMPLATES } from '@/lib/mail/orderMail';
import { buildTemplateMail, loadTemplateContent } from '@/lib/mail/templates';

type Context = { params: Promise<{ id: string }> };

const previewSchema = z.object({ status: z.string().trim().max(40), note: z.string().trim().max(2_000).optional() });

export async function POST(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const { id } = await context.params;
    if (!isValidObjectId(id)) throw new ApiError(400, 'Invalid custom-order identifier.', 'VALIDATION_ERROR');
    const { status, note } = await parseJson(request, previewSchema);
    await connectDB();
    const order = await CustomOrder.findById(id).lean() as any;
    if (!order) throw new ApiError(404, 'Custom order not found.', 'NOT_FOUND');
    const mapping = CUSTOM_ORDER_STATUS_TEMPLATES[status];
    if (!mapping) throw new ApiError(404, 'This status has no email.', 'NOT_FOUND');
    const content = await loadTemplateContent(mapping.template);
    const mail = buildTemplateMail(mapping.template, {
      vars: { firstName: order.firstName, lastName: order.lastName, email: order.email, itemType: String(order.itemType || '').toLowerCase() },
      note,
    }, content);
    return success(mail);
  } catch (error) { return handleApiError(error, 'admin.custom_orders.email_preview_failed'); }
}
