import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/adminAuth';
import { handleApiError, parseJson, success } from '@/lib/api';
import { listAudienceMembers, type MailAudience } from '@/lib/mail/audience';
import { getMailSettings } from '@/lib/mail/settings';
import { mailAudienceSchema } from '@/lib/schemas';

const bodySchema = z.object({
  audience: mailAudienceSchema,
  search: z.string().trim().max(200).optional(),
  page: z.number().int().min(1).max(10_000).optional().default(1),
});

// The people a campaign's groups match, so admin can pick who gets it.
export async function POST(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const { audience, search, page } = await parseJson(request, bodySchema);
    const data = await listAudienceMembers(audience as MailAudience, await getMailSettings(), { search, page, limit: 50 });
    return success(data, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return handleApiError(error, 'admin.mail.audience_members_failed'); }
}
