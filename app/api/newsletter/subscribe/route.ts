import { NextRequest } from 'next/server';
import { handleApiError, parseJson, success } from '@/lib/api';
import { subscribeToNewsletter } from '@/lib/mail/contacts';
import { enforceRateLimit } from '@/lib/rateLimit';
import { newsletterSubscribeSchema } from '@/lib/schemas';

// The answer is identical for a new address, an existing one and a bot, so this
// form can't be used to find out who is on the list.
const ACCEPTED = { accepted: true };

export async function POST(request: NextRequest) {
  try {
    await enforceRateLimit(request, 'newsletter-subscribe', 5, 10 * 60_000);
    const { email, firstName, source, website } = await parseJson(request, newsletterSubscribeSchema, 5_000);
    if (website) return success(ACCEPTED);
    await subscribeToNewsletter({ email, firstName, source });
    return success(ACCEPTED);
  } catch (error) { return handleApiError(error, 'newsletter.subscribe_failed'); }
}
