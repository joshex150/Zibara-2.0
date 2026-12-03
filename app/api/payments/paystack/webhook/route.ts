import { createHmac, timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/mongodb';
import { settlePaystackPayment } from '@/lib/paystack';
import { paystackWebhookSchema } from '@/lib/schemas';
import { requiredEnv } from '@/lib/env';
import { logger } from '@/lib/logger';

// Paystack signs webhooks with an HMAC-SHA512 of the raw body, keyed with the
// account's secret key, in the x-paystack-signature header.
function validSignature(request: NextRequest, rawBody: string, secret: string) {
  const received = request.headers.get('x-paystack-signature');
  if (!received) return false;
  const expected = createHmac('sha512', secret).update(rawBody).digest('hex');
  const left = Buffer.from(received);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function POST(request: NextRequest) {
  const length = Number(request.headers.get('content-length') || 0);
  if (length > 250_000) return NextResponse.json({ success: false }, { status: 413 });
  const rawBody = await request.text();
  let secret: string;
  try {
    secret = requiredEnv('PAYSTACK_SECRET_KEY');
  } catch {
    // A 500 keeps Paystack retrying, which is what should happen while the
    // key is missing — a 401 here would have it give up on a real payment.
    logger.error('payment.paystack_webhook_unconfigured', {});
    return NextResponse.json({ success: false }, { status: 500 });
  }
  if (Buffer.byteLength(rawBody) > 250_000 || !validSignature(request, rawBody, secret)) {
    return NextResponse.json({ success: false }, { status: 401 });
  }
  try {
    const payload = paystackWebhookSchema.parse(JSON.parse(rawBody));
    const reference = payload.data.reference;
    if (payload.event !== 'charge.success' || !reference) return NextResponse.json({ success: true });
    await connectDB();
    // The webhook payload is only a trigger — settlement re-verifies the
    // transaction against Paystack's API before touching the order.
    await settlePaystackPayment(reference);
    return NextResponse.json({ success: true });
  } catch (error) {
    logger.error('payment.paystack_webhook_failed', { error: error instanceof Error ? error.message : String(error) });
    return NextResponse.json({ success: false }, { status: 500 });
  }
}
