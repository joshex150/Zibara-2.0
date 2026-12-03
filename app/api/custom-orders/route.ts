import { NextRequest } from 'next/server';
import connectDB from '@/lib/mongodb';
import CustomOrder from '@/models/CustomOrder';
import { handleApiError, parseJson, success } from '@/lib/api';
import { logger } from '@/lib/logger';
import { enqueueCustomOrderReceived } from '@/lib/mail/orderMail';
import { enforceRateLimit } from '@/lib/rateLimit';
import { customOrderSchema } from '@/lib/schemas';

export async function POST(request: NextRequest) {
  try {
    await enforceRateLimit(request, 'custom-order', 5, 30 * 60_000);
    const body = await parseJson(request, customOrderSchema, 150_000);
    await connectDB();
    const referenceImages = [...body.referenceImages];
    if (body.referenceImage && !referenceImages.includes(body.referenceImage)) referenceImages.unshift(body.referenceImage);
    const { referenceImage: _legacyImage, ...allowed } = body;
    const customOrder = await CustomOrder.create({ ...allowed, email: body.email.toLowerCase(), referenceImages: referenceImages.slice(0, 10) });
    // The request is saved either way. A problem queueing the email is not the
    // customer's to deal with.
    await enqueueCustomOrderReceived(customOrder.toObject()).catch((error: unknown) => {
      logger.error('custom_orders.received_email_failed', { customOrderId: String(customOrder._id), error: error instanceof Error ? error.message : String(error) });
    });
    return success(customOrder, { status: 201 });
  } catch (error) { return handleApiError(error, 'custom_orders.create_failed'); }
}
