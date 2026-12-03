import { NextRequest } from 'next/server';
import { ApiError, handleApiError, success } from '@/lib/api';
import { unsubscribeByToken } from '@/lib/mail/contacts';
import { enforceRateLimit } from '@/lib/rateLimit';
import { newsletterTokenSchema } from '@/lib/schemas';

async function tokenFrom(request: NextRequest): Promise<string> {
  const fromQuery = new URL(request.url).searchParams.get('token');
  if (fromQuery) return fromQuery;
  const body = await request.json().catch(() => null);
  return newsletterTokenSchema.parse(body ?? {}).token;
}

/**
 * Handles both the button on the unsubscribe page and one-click unsubscribe
 * from mail apps, which POST `List-Unsubscribe=One-Click` with the token in the
 * URL and no session. It is always a POST, because scanners open links. Doing it
 * twice is fine. The limit is generous since mail providers share addresses.
 */
export async function POST(request: NextRequest) {
  try {
    await enforceRateLimit(request, 'newsletter-unsubscribe', 300, 60_000);
    if (!(await unsubscribeByToken(await tokenFrom(request)))) throw new ApiError(404, 'This unsubscribe link is not valid.', 'INVALID_TOKEN');
    return success({ unsubscribed: true });
  } catch (error) { return handleApiError(error, 'newsletter.unsubscribe_failed'); }
}
