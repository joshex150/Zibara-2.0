import { NextRequest } from 'next/server';
import { isValidObjectId } from 'mongoose';
import { currentAdminEmail, requireAdmin } from '@/lib/adminAuth';
import { ApiError, handleApiError, parseJson, success } from '@/lib/api';
import {
  cancelCampaign,
  pauseCampaign,
  resumeCampaign,
  retryFailedRecipients,
  sendUnknownRecipientsAnyway,
  startCampaign,
} from '@/lib/mail/campaigns';
import { mailCampaignStartSchema } from '@/lib/schemas';

type Context = { params: Promise<{ id: string; action: string }> };

export async function POST(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const { id, action } = await context.params;
    if (!isValidObjectId(id)) throw new ApiError(400, 'Invalid campaign identifier.', 'VALIDATION_ERROR');
    const actor = await currentAdminEmail();
    switch (action) {
      case 'start': {
        const body = await parseJson(request, mailCampaignStartSchema);
        return success(await startCampaign(id, { confirmCount: body.confirmCount, scheduledAt: body.scheduledAt ? new Date(body.scheduledAt) : null }, actor));
      }
      case 'pause':
        return success(await pauseCampaign(id, actor));
      case 'resume':
        return success(await resumeCampaign(id, actor));
      case 'retry-failed':
        return success(await retryFailedRecipients(id, actor));
      case 'send-unknown':
        return success(await sendUnknownRecipientsAnyway(id, actor));
      case 'cancel':
        return success(await cancelCampaign(id, actor));
      default:
        throw new ApiError(404, 'Unknown campaign action.', 'NOT_FOUND');
    }
  } catch (error) { return handleApiError(error, 'admin.mail.campaign_action_failed'); }
}
