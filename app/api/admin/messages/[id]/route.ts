import { NextRequest } from 'next/server';
import { isValidObjectId } from 'mongoose';
import connectDB from '@/lib/mongodb';
import Message from '@/models/Message';
import { requireAdmin } from '@/lib/adminAuth';
import { ApiError, handleApiError, parseJson, success } from '@/lib/api';
import { messageAdminUpdateSchema } from '@/lib/schemas';

type Context = { params: Promise<{ id: string }> };
async function validId(context: Context) {
  const { id } = await context.params;
  if (!isValidObjectId(id)) throw new ApiError(400, 'Invalid message identifier.', 'VALIDATION_ERROR');
  return id;
}

export async function PUT(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const body = await parseJson(request, messageAdminUpdateSchema);
    await connectDB();
    const message = await Message.findByIdAndUpdate(await validId(context), { $set: body }, { returnDocument: 'after', runValidators: true }).lean();
    if (!message) throw new ApiError(404, 'Message not found.', 'NOT_FOUND');
    return success(message);
  } catch (error) { return handleApiError(error, 'admin.messages.update_failed'); }
}

export async function DELETE(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    await connectDB();
    const message = await Message.findByIdAndDelete(await validId(context)).lean();
    if (!message) throw new ApiError(404, 'Message not found.', 'NOT_FOUND');
    return success({ deleted: true });
  } catch (error) { return handleApiError(error, 'admin.messages.delete_failed'); }
}
