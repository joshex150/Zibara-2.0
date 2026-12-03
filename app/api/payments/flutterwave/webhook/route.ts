import { createHmac, timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/mongodb';
import { failFlutterwavePayment, finalizeFlutterwaveWebhook } from '@/lib/flutterwave';
import { flutterwaveWebhookSchema } from '@/lib/schemas';
import { requiredEnv } from '@/lib/env';
import { logger } from '@/lib/logger';

function safeEqual(received: string | null, expected: string) {
  if (!received) return false;
  const left = Buffer.from(received);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

function validSignature(request: NextRequest, rawBody: string, secret: string) {
  const signature = request.headers.get('flutterwave-signature');
  if (signature) {
    return safeEqual(signature, createHmac('sha256', secret).update(rawBody).digest('base64'));
  }
  return safeEqual(request.headers.get('verif-hash'), secret);
}

export async function POST(request: NextRequest) {
  const length = Number(request.headers.get('content-length') || 0);
  if (length > 250_000) return NextResponse.json({ success: false }, { status: 413 });
  const rawBody = await request.text();
  if (Buffer.byteLength(rawBody) > 250_000 || !validSignature(request, rawBody, requiredEnv('FLUTTERWAVE_SECRET_HASH'))) {
    return NextResponse.json({ success: false }, { status: 401 });
  }
  try {
    const payload = flutterwaveWebhookSchema.parse(JSON.parse(rawBody));
    const transactionId = String(payload.data.id);
    const reference = payload.data.tx_ref || payload.data.reference;
    if (!reference) return NextResponse.json({ success: true });
    await connectDB();
    const status = String(payload.data.status || '').toLowerCase();
    if (['failed', 'cancelled'].includes(status)) await failFlutterwavePayment(reference, status);
    else await finalizeFlutterwaveWebhook(transactionId, reference);
    return NextResponse.json({ success: true });
  } catch (error) {
    logger.error('payment.flutterwave_webhook_failed', { error: error instanceof Error ? error.message : String(error) });
    return NextResponse.json({ success: false }, { status: 500 });
  }
}
