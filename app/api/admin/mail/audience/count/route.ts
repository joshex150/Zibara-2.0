import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/adminAuth';
import { handleApiError, parseJson, success } from '@/lib/api';
import { countAudience, type MailAudience } from '@/lib/mail/audience';
import { syncContactsFromOrders } from '@/lib/mail/contacts';
import { getMailSettings } from '@/lib/mail/settings';
import { logger } from '@/lib/logger';
import { mailAudienceSchema } from '@/lib/schemas';

const bodySchema = z.object({ audience: mailAudienceSchema, sync: z.boolean().optional() });

export async function POST(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const { audience, sync } = await parseJson(request, bodySchema);
    if (sync) {
      await syncContactsFromOrders().catch((error: unknown) => {
        logger.warn('mail.count_sync_failed', { error: error instanceof Error ? error.message : String(error) });
      });
    }
    return success(await countAudience(audience as MailAudience, await getMailSettings()), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return handleApiError(error, 'admin.mail.audience_count_failed'); }
}
