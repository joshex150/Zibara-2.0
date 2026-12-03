import { NextRequest } from 'next/server';
import { isValidObjectId } from 'mongoose';
import connectDB from '@/lib/mongodb';
import CustomOrder from '@/models/CustomOrder';
import { currentAdminEmail, requireAdmin } from '@/lib/adminAuth';
import { ApiError, handleApiError, parseJson, success } from '@/lib/api';
import { applyCustomOrderStatusChange } from '@/lib/mail/orderMail';
import { customOrderAdminUpdateSchema } from '@/lib/schemas';

type Context = { params: Promise<{ id: string }> };
async function validId(context: Context) {
  const { id } = await context.params;
  if (!isValidObjectId(id)) throw new ApiError(400, 'Invalid custom-order identifier.', 'VALIDATION_ERROR');
  return id;
}

export async function GET(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    await connectDB();
    const order = await CustomOrder.findById(await validId(context)).lean();
    if (!order) throw new ApiError(404, 'Custom order not found.', 'NOT_FOUND');
    return success(order);
  } catch (error) { return handleApiError(error, 'admin.custom_orders.read_failed'); }
}

export async function PUT(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const { status, notify, resendEmail, statusNote, ...fields } = await parseJson(request, customOrderAdminUpdateSchema);
    await connectDB();
    const id = await validId(context);
    if (status || resendEmail) {
      const current = await CustomOrder.findById(id).select('status').lean() as { status?: string } | null;
      if (!current) throw new ApiError(404, 'Custom order not found.', 'NOT_FOUND');
      await applyCustomOrderStatusChange(id, {
        status: status ?? String(current.status),
        notify,
        resend: resendEmail,
        note: statusNote,
        actor: await currentAdminEmail(),
      });
    }
    const order = await CustomOrder.findByIdAndUpdate(id, { $set: { ...fields, updatedAt: new Date() } }, { returnDocument: 'after', runValidators: true }).lean();
    if (!order) throw new ApiError(404, 'Custom order not found.', 'NOT_FOUND');
    return success(order);
  } catch (error) { return handleApiError(error, 'admin.custom_orders.update_failed'); }
}

export async function DELETE(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    await connectDB();
    const order = await CustomOrder.findByIdAndDelete(await validId(context)).lean();
    if (!order) throw new ApiError(404, 'Custom order not found.', 'NOT_FOUND');
    return success({ deleted: true });
  } catch (error) { return handleApiError(error, 'admin.custom_orders.delete_failed'); }
}
