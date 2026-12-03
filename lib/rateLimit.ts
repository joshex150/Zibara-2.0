import { createHash } from 'node:crypto';
import connectDB from '@/lib/mongodb';
import RateLimitBucket from '@/models/RateLimitBucket';
import { ApiError } from '@/lib/api';

function requestIdentity(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  const address = request.headers.get('x-real-ip') || forwarded || 'unknown';
  return createHash('sha256').update(address).digest('hex').slice(0, 24);
}

export async function enforceRateLimit(request: Request, scope: string, limit: number, windowMs: number) {
  const now = Date.now();
  const bucketStart = Math.floor(now / windowMs) * windowMs;
  const key = `${scope}:${requestIdentity(request)}:${bucketStart}`;
  let count = 0;
  try {
    await connectDB();
    const bucket = await RateLimitBucket.findOneAndUpdate(
      { key },
      { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(bucketStart + windowMs * 2) } },
      { returnDocument: 'after', upsert: true, setDefaultsOnInsert: true },
    ).lean<{ count: number }>();
    count = bucket?.count || 0;
  } catch (error) {
    // The counter is a guard, not the feature: when it cannot be stored (the
    // database refuses a new collection, a write times out) the request goes
    // ahead rather than failing sign-in or checkout outright. The route's own
    // database work still fails loudly if the database itself is down.
    console.error(JSON.stringify({
      level: 'error',
      event: 'rate_limit.store_failed',
      scope,
      error: error instanceof Error ? error.message : String(error),
    }));
    return;
  }
  if (count > limit) {
    throw new ApiError(429, 'Too many requests. Please try again later.', 'RATE_LIMITED');
  }
}
