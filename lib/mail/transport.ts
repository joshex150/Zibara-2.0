import { randomUUID } from 'node:crypto';
import { appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

export type MailPayload = {
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  headers?: Record<string, string>;
  tags?: Array<{ name: string; value: string }>;
};

export type QuotaUsage = { dailyUsed?: number; monthlyUsed?: number };

export type MailFailureKind =
  // Wait as long as the provider asks. Not the email's fault, so it costs no attempt.
  | 'rate_limited'
  // Timeout, network error or 5xx. Worth retrying with the same key.
  | 'transient'
  // Bad key, unverified domain or a bad From address. No retry can help until
  // an admin fixes it, and every other email would fail the same way.
  | 'config'
  | 'daily_quota'
  | 'monthly_quota'
  // The provider refused this email. Other recipients are unaffected.
  | 'rejected'
  // The same key arrived with a different body, so an earlier attempt reached
  // the provider and a resend could duplicate it. Needs a human decision.
  | 'idempotency_conflict'
  // An earlier attempt with this key is still being processed.
  | 'idempotency_in_progress';

export type SendResult =
  | { ok: true; providerId: string; quota: QuotaUsage }
  | {
    ok: false;
    kind: MailFailureKind;
    message: string;
    quota: QuotaUsage;
    retryAfterMs?: number;
    /** No answer came back, so the provider may well have accepted this email. */
    ambiguous?: boolean;
    /** The refusal was about the recipient address itself. */
    badAddress?: boolean;
  };

const DEFAULT_API_BASE = 'https://api.resend.com';
const SEND_TIMEOUT_MS = 15_000;

function loopbackBase(): URL | null {
  const value = process.env.RESEND_API_BASE?.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    return ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ? url : null;
  } catch {
    return null;
  }
}

export function isLoopbackProviderConfigured(): boolean {
  return loopbackBase() !== null;
}

// Tests can point at a local mock, but only a loopback address is honoured, so
// a stray variable in production can't redirect customer email anywhere.
export function resendApiBase(): string {
  return loopbackBase()?.toString().replace(/\/$/, '') || DEFAULT_API_BASE;
}

function isCaptureMode(): boolean {
  return process.env.E2E_TEST_MODE === '1' && process.env.NODE_ENV !== 'production' && !loopbackBase();
}

export function isTransportConfigured(): boolean {
  return isCaptureMode() || Boolean(process.env.RESEND_API_KEY?.trim());
}

function readQuota(headers: Headers): QuotaUsage {
  const read = (name: string) => {
    const value = headers.get(name);
    const parsed = value === null ? Number.NaN : Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  };
  return { dailyUsed: read('x-resend-daily-quota'), monthlyUsed: read('x-resend-monthly-quota') };
}

function retryAfterMs(headers: Headers): number | undefined {
  const seconds = Number(headers.get('retry-after'));
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined;
}

/**
 * Turns a Resend error response into what the worker should do about it.
 *
 * The 400/422 split matters most. A bad From address is reported the same way
 * as a bad recipient, and treating it as the recipient's fault would mark the
 * whole list invalid, so anything naming the sender is a configuration fault.
 */
export function classifyResendFailure(
  status: number,
  body: { name?: string; message?: string } | null,
  headers: Headers = new Headers(),
): Extract<SendResult, { ok: false }> {
  const name = body?.name || '';
  const message = body?.message || `Resend rejected the email (HTTP ${status}).`;
  const quota = readQuota(headers);
  const failure = (kind: MailFailureKind, extra: Partial<Extract<SendResult, { ok: false }>> = {}) =>
    ({ ok: false as const, kind, message, quota, ...extra });

  if (status === 429) {
    if (name === 'daily_quota_exceeded') return failure('daily_quota');
    if (name === 'monthly_quota_exceeded') return failure('monthly_quota');
    return failure('rate_limited', { retryAfterMs: retryAfterMs(headers) ?? 1000 });
  }
  if (status === 409) {
    if (name === 'invalid_idempotent_request') return failure('idempotency_conflict');
    if (name === 'concurrent_idempotent_requests') return failure('idempotency_in_progress');
    return failure('transient');
  }
  if (status >= 500) return failure('transient');
  if (status === 401 || status === 403 || status === 404 || status === 405) return failure('config');
  if (status === 400 || status === 422) {
    if (/`?from`?\b|\bsender\b|\bdomain\b|reply_to|api key/i.test(message)) return failure('config');
    return failure('rejected', { badAddress: /`?to`?\b|recipient|email address|invalid email/i.test(message) });
  }
  return failure('transient');
}

async function captureForTests(payload: MailPayload): Promise<SendResult> {
  const artifactDir = process.env.E2E_ARTIFACT_DIR ?? path.join(process.cwd(), '.test-artifacts');
  await mkdir(artifactDir, { recursive: true });
  await appendFile(
    path.join(artifactDir, 'emails.jsonl'),
    `${JSON.stringify({ to: payload.to, subject: payload.subject, text: payload.text, headers: payload.headers, tags: payload.tags })}\n`,
    'utf8',
  );
  return { ok: true, providerId: `captured-${randomUUID()}`, quota: {} };
}

// Mail is delivered through Resend's HTTP API, one recipient per call, so every
// failure belongs to exactly one person and every retry can be deduplicated.
export async function sendMail(payload: MailPayload, idempotencyKey: string): Promise<SendResult> {
  if (isCaptureMode()) return captureForTests(payload);

  let response: Response;
  try {
    response = await fetch(`${resendApiBase()}/emails`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify({
        from: payload.from,
        to: payload.to,
        subject: payload.subject,
        html: payload.html,
        text: payload.text,
        ...(payload.replyTo ? { reply_to: payload.replyTo } : {}),
        ...(payload.headers ? { headers: payload.headers } : {}),
        ...(payload.tags?.length ? { tags: payload.tags } : {}),
      }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
  } catch (error) {
    return {
      ok: false,
      kind: 'transient',
      message: error instanceof Error ? `Could not reach Resend: ${error.message}` : 'Could not reach Resend.',
      quota: {},
      ambiguous: true,
    };
  }

  const body = await response.json().catch(() => null) as { id?: string; name?: string; message?: string } | null;
  if (response.ok && body?.id) return { ok: true, providerId: body.id, quota: readQuota(response.headers) };
  if (response.ok) {
    // Accepted, but the answer was unreadable, so we can't say what happened.
    return { ok: false, kind: 'transient', message: 'Resend returned an unreadable response.', quota: readQuota(response.headers), ambiguous: true };
  }
  return classifyResendFailure(response.status, body, response.headers);
}
