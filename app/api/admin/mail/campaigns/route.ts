import { NextRequest } from 'next/server';
import { z } from 'zod';
import connectDB from '@/lib/mongodb';
import MailCampaign from '@/models/MailCampaign';
import { currentAdminEmail, requireAdmin } from '@/lib/adminAuth';
import { ApiError, handleApiError, paginationFrom, parseJson, success } from '@/lib/api';
import { createCampaign } from '@/lib/mail/campaigns';
import { getTemplateDefinition, loadTemplateContent } from '@/lib/mail/templates';
import { mailCampaignSchema } from '@/lib/schemas';

export async function GET(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    await connectDB();
    const { page, limit, skip } = paginationFrom(request, { page: 1, limit: 25, max: 100 });
    const [campaigns, total] = await Promise.all([
      MailCampaign.find({}).sort({ createdAt: -1 }).skip(skip).limit(limit).select('name subject status counters scheduledAt startedAt completedAt createdAt pauseReason').lean(),
      MailCampaign.countDocuments({}),
    ]);
    return success(campaigns, { headers: { 'X-Total-Count': String(total), 'X-Page': String(page), 'X-Page-Size': String(limit), 'Cache-Control': 'no-store' } });
  } catch (error) { return handleApiError(error, 'admin.mail.campaigns_list_failed'); }
}

const createSchema = mailCampaignSchema.extend({ fromTemplate: z.string().trim().max(60).optional() });

export async function POST(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const { fromTemplate, ...input } = await parseJson(request, createSchema, 2_000_000);
    if (fromTemplate) {
      const definition = getTemplateDefinition(fromTemplate);
      if (!definition?.starterBlocks) throw new ApiError(400, 'That template cannot start a campaign.', 'VALIDATION_ERROR');
      const content = await loadTemplateContent(fromTemplate);
      input.subject ??= content.subject;
      input.preheader ??= content.preheader;
      input.footer ??= content.footer;
      input.blocks ??= definition.starterBlocks(content) as any;
      input.name ??= definition.name;
    }
    const campaign = await createCampaign(input as Parameters<typeof createCampaign>[0], await currentAdminEmail());
    return success(campaign, { status: 201 });
  } catch (error) { return handleApiError(error, 'admin.mail.campaign_create_failed'); }
}
