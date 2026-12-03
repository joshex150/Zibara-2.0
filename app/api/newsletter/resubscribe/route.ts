import { NextRequest } from 'next/server';
import { ApiError, handleApiError, parseJson, success } from '@/lib/api';
import { resubscribeByToken } from '@/lib/mail/contacts';
import { enforceRateLimit } from '@/lib/rateLimit';
import { newsletterTokenSchema } from '@/lib/schemas';

// Holding the token proves this person received our email, so they can undo an
// unsubscribe from the same page without a fresh confirmation.
export async function POST(request: NextRequest) {
  try {
    await enforceRateLimit(request, 'newsletter-token', 60, 10 * 60_000);
    const { token } = await parseJson(request, newsletterTokenSchema, 2_000);
    if (!(await resubscribeByToken(token))) throw new ApiError(404, 'This link is not valid.', 'INVALID_TOKEN');
    return success({ subscribed: true });
  } catch (error) { return handleApiError(error, 'newsletter.resubscribe_failed'); }
}
