import { NextRequest } from 'next/server';
import { isValidObjectId } from 'mongoose';
import connectDB from '@/lib/mongodb';
import MailCampaign from '@/models/MailCampaign';
import { currentAdminEmail, requireAdmin } from '@/lib/adminAuth';
import { ApiError, handleApiError, parseJson, success } from '@/lib/api';
import { deleteCampaign, recountCampaign, updateCampaign, type CampaignInput } from '@/lib/mail/campaigns';
import { mailCampaignSchema } from '@/lib/schemas';
import { wakeMailWorker } from '@/lib/mail/wake';

type Context = { params: Promise<{ id: string }> };

async function validId(context: Context) {
  const { id } = await context.params;
  if (!isValidObjectId(id)) throw new ApiError(400, 'Invalid campaign identifier.', 'VALIDATION_ERROR');
  return id;
}

export async function GET(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const id = await validId(context);
    await connectDB();
    const campaign = await MailCampaign.findById(id).select('-snapshot.html -snapshot.text').lean() as any;
    if (!campaign) throw new ApiError(404, 'Campaign not found.', 'NOT_FOUND');
    // A campaign larger than one send pass keeps going while it is watched
    // (serverless hosts have no background worker; elsewhere this is a no-op).
    if (['preparing', 'sending'].includes(campaign.status)) wakeMailWorker();
    // Counted from the records on every read, so what admin sees can't be stale.
    const counters = ['draft', 'scheduled'].includes(campaign.status) ? campaign.counters : await recountCampaign(id);
    return success({ ...campaign, counters }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return handleApiError(error, 'admin.mail.campaign_read_failed'); }
}

export async function PUT(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const id = await validId(context);
    const body = await parseJson(request, mailCampaignSchema, 2_000_000);
    return success(await updateCampaign(id, body as CampaignInput, await currentAdminEmail()));
  } catch (error) { return handleApiError(error, 'admin.mail.campaign_update_failed'); }
}

export async function DELETE(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    await deleteCampaign(await validId(context));
    return success({ deleted: true });
  } catch (error) { return handleApiError(error, 'admin.mail.campaign_delete_failed'); }
}
