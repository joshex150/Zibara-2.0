import { createHash, timingSafeEqual } from 'node:crypto';

const digest = (value: string) => createHash('sha256').update(value).digest();

/**
 * Whether a scheduler call carries CRON_SECRET (Vercel Cron sends it as
 * "Authorization: Bearer <secret>"). With no secret set, nothing is authorized.
 */
export function cronAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  const provided = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') || request.headers.get('x-cron-secret') || '';
  return timingSafeEqual(digest(provided), digest(secret));
}
