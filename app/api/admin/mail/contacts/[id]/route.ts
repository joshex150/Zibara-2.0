import { NextRequest } from 'next/server';
import { isValidObjectId } from 'mongoose';
import connectDB from '@/lib/mongodb';
import CustomOrder from '@/models/CustomOrder';
import MailContact from '@/models/MailContact';
import MailMessage from '@/models/MailMessage';
import Order from '@/models/Order';
import { currentAdminEmail, requireAdmin } from '@/lib/adminAuth';
import { ApiError, handleApiError, parseJson, success } from '@/lib/api';
import { mailContactUpdateSchema } from '@/lib/schemas';

type Context = { params: Promise<{ id: string }> };

async function validId(context: Context) {
  const { id } = await context.params;
  if (!isValidObjectId(id)) throw new ApiError(400, 'Invalid contact identifier.', 'VALIDATION_ERROR');
  return id;
}

export async function GET(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const id = await validId(context);
    await connectDB();
    const contact = await MailContact.findById(id).select('-confirmTokenHash -unsubscribeToken').lean() as any;
    if (!contact) throw new ApiError(404, 'Contact not found.', 'NOT_FOUND');
    const [messages, orders, customOrders] = await Promise.all([
      MailMessage.find({ to: contact.email }).sort({ createdAt: -1 }).limit(25).select('templateKey subject status deliveryStatus skipReason lastError sentAt createdAt campaignId').lean(),
      Order.find({ 'customer.email': contact.email }).sort({ createdAt: -1 }).limit(10).select('orderNumber orderStatus paymentStatus total currency currencyDigits createdAt').lean(),
      CustomOrder.find({ email: contact.email }).sort({ createdAt: -1 }).limit(10).select('itemType status createdAt').lean(),
    ]);
    return success({ contact, messages, orders, customOrders }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return handleApiError(error, 'admin.mail.contact_read_failed'); }
}

export async function PUT(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const id = await validId(context);
    const { status, ...fields } = await parseJson(request, mailContactUpdateSchema);
    await connectDB();
    const current = await MailContact.findById(id).select('status').lean() as { status?: string } | null;
    if (!current) throw new ApiError(404, 'Contact not found.', 'NOT_FOUND');
    const now = new Date();
    const update: Record<string, any> = { $set: { ...fields, updatedAt: now } };
    if (status === 'unsubscribed') {
      Object.assign(update.$set, { status, unsubscribedAt: now, suppressionReason: `Unsubscribed by ${(await currentAdminEmail()) || 'admin'}.` });
    } else if (status === 'subscribed') {
      // Someone who complained about spam is never put back by hand.
      if (current.status === 'complained') throw new ApiError(409, 'This person marked an email as spam, so they can\'t be subscribed again.', 'CONTACT_COMPLAINED');
      Object.assign(update.$set, { status });
      update.$unset = { unsubscribedAt: 1, suppressedAt: 1, suppressionReason: 1 };
    }
    const contact = await MailContact.findByIdAndUpdate(id, update, { returnDocument: 'after', runValidators: true }).select('-confirmTokenHash -unsubscribeToken').lean();
    return success(contact);
  } catch (error) { return handleApiError(error, 'admin.mail.contact_update_failed'); }
}
