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
  await connectDB();
  const now = Date.now();
  const bucketStart = Math.floor(now / windowMs) * windowMs;
  const key = `${scope}:${requestIdentity(request)}:${bucketStart}`;
  const bucket = await RateLimitBucket.findOneAndUpdate(
    { key },
    { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(bucketStart + windowMs * 2) } },
    { returnDocument: 'after', upsert: true, setDefaultsOnInsert: true },
  ).lean<{ count: number }>();
  if ((bucket?.count || 0) > limit) {
    throw new ApiError(429, 'Too many requests. Please try again later.', 'RATE_LIMITED');
  }
}
