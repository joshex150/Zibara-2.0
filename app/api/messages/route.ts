import { NextRequest } from 'next/server';
import connectDB from '@/lib/mongodb';
import Message from '@/models/Message';
import { handleApiError, parseJson, success } from '@/lib/api';
import { enforceRateLimit } from '@/lib/rateLimit';
import { messageSchema } from '@/lib/schemas';

export async function POST(request: NextRequest) {
  try {
    await enforceRateLimit(request, 'contact-message', 5, 10 * 60_000);
    const body = await parseJson(request, messageSchema);
    await connectDB();
    const message = await Message.create({ ...body, email: body.email.toLowerCase() });
    return success(message, { status: 201 });
  } catch (error) { return handleApiError(error, 'messages.create_failed'); }
}
