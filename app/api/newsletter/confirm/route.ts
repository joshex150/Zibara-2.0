import { NextRequest } from 'next/server';
import { ApiError, handleApiError, parseJson, success } from '@/lib/api';
import { confirmSubscription } from '@/lib/mail/contacts';
import { enforceRateLimit } from '@/lib/rateLimit';
import { newsletterTokenSchema } from '@/lib/schemas';

// POST only: mail security scanners open every link in an email, so opening the
// confirmation link must not be what confirms it.
export async function POST(request: NextRequest) {
  try {
    await enforceRateLimit(request, 'newsletter-token', 60, 10 * 60_000);
    const { token } = await parseJson(request, newsletterTokenSchema, 2_000);
    if (!(await confirmSubscription(token))) throw new ApiError(404, 'This link has expired or has already been used.', 'INVALID_TOKEN');
    return success({ confirmed: true });
  } catch (error) { return handleApiError(error, 'newsletter.confirm_failed'); }
}
