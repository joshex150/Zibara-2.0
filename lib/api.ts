import { NextResponse } from 'next/server';
import { z, type ZodType } from 'zod';
import { logger } from '@/lib/logger';

export class ApiError extends Error {
  constructor(public status: number, message: string, public code = 'REQUEST_FAILED') {
    super(message);
  }
}

export async function parseJson<T>(request: Request, schema: ZodType<T>, maxBytes = 100_000): Promise<T> {
  const length = Number(request.headers.get('content-length') || 0);
  if (length > maxBytes) throw new ApiError(413, 'Request body is too large.', 'PAYLOAD_TOO_LARGE');
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new ApiError(400, 'Request body must be valid JSON.', 'INVALID_JSON');
  }
  const result = schema.safeParse(body);
  if (!result.success) {
    const message = result.error.issues[0]?.message || 'Request data is invalid.';
    throw new ApiError(400, message, 'VALIDATION_ERROR');
  }
  return result.data;
}

export function paginationFrom(request: Request, defaults = { page: 1, limit: 24, max: 100 }) {
  const params = new URL(request.url).searchParams;
  const page = Math.max(1, Number.parseInt(params.get('page') || String(defaults.page), 10) || defaults.page);
  const limit = Math.min(defaults.max, Math.max(1, Number.parseInt(params.get('limit') || String(defaults.limit), 10) || defaults.limit));
  return { page, limit, skip: (page - 1) * limit };
}

export function success<T>(data: T, init?: ResponseInit) {
  return NextResponse.json({ success: true, data }, init);
}

export function handleApiError(error: unknown, event: string) {
  if (error instanceof ApiError) {
    return NextResponse.json({ success: false, error: error.message, code: error.code }, { status: error.status });
  }
  if (error instanceof z.ZodError) {
    return NextResponse.json({ success: false, error: error.issues[0]?.message || 'Request data is invalid.', code: 'VALIDATION_ERROR' }, { status: 400 });
  }
  const reference = crypto.randomUUID();
  logger.error(event, { reference, error: error instanceof Error ? error.message : String(error) });
  return NextResponse.json({ success: false, error: 'The request could not be completed.', code: 'INTERNAL_ERROR', reference }, { status: 500 });
}
