import { NextRequest, NextResponse } from 'next/server';
import { logger } from '@/lib/logger';
import connectDB from '@/lib/mongodb';
import { applyResendEvent, verifySvixSignature, type ResendEvent } from '@/lib/mail/webhook';

const MAX_BODY_BYTES = 1_000_000;

// Delivery events from Resend. The signature covers the exact bytes received,
// so the body is read as text and only parsed once it has been verified.
export async function POST(request: NextRequest) {
  const secret = process.env.RESEND_WEBHOOK_SECRET?.trim();
  if (!secret) {
    // Unavailable rather than rejected, so Resend keeps retrying until it's set.
    logger.warn('mail.webhook_secret_missing');
    return NextResponse.json({ success: false, error: 'Webhook is not configured.' }, { status: 503 });
  }
  const body = await request.text();
  if (body.length > MAX_BODY_BYTES) return NextResponse.json({ success: false, error: 'Payload too large.' }, { status: 413 });
  const valid = verifySvixSignature({
    secret,
    id: request.headers.get('svix-id'),
    timestamp: request.headers.get('svix-timestamp'),
    signature: request.headers.get('svix-signature'),
    body,
  });
  if (!valid) {
    logger.warn('mail.webhook_signature_invalid');
    return NextResponse.json({ success: false, error: 'Invalid signature.' }, { status: 401 });
  }
  let event: ResendEvent;
  try {
    event = JSON.parse(body);
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid JSON.' }, { status: 400 });
  }
  try {
    await connectDB();
    const { matched } = await applyResendEvent(event);
    return NextResponse.json({ success: true, matched });
  } catch (error) {
    // A non-2xx makes Resend retry, which is what we want after a database hiccup.
    logger.error('mail.webhook_failed', { type: event.type, error: error instanceof Error ? error.message : String(error) });
    return NextResponse.json({ success: false, error: 'Could not process the event.' }, { status: 500 });
  }
}
