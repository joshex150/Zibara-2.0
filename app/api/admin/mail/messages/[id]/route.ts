import { NextRequest } from 'next/server';
import { isValidObjectId } from 'mongoose';
import { z } from 'zod';
import connectDB from '@/lib/mongodb';
import MailMessage from '@/models/MailMessage';
import { requireAdmin } from '@/lib/adminAuth';
import { ApiError, handleApiError, parseJson, success } from '@/lib/api';
import { recountCampaign } from '@/lib/mail/campaigns';
import { wakeMailWorker } from '@/lib/mail/wake';

type Context = { params: Promise<{ id: string }> };

const actionSchema = z.object({ action: z.enum(['retry', 'discard']) });

export async function POST(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const { id } = await context.params;
    if (!isValidObjectId(id)) throw new ApiError(400, 'Invalid message identifier.', 'VALIDATION_ERROR');
    const { action } = await parseJson(request, actionSchema);
    await connectDB();
    const now = new Date();
    const updated = action === 'retry'
      ? await MailMessage.findOneAndUpdate(
        { _id: id, kind: { $ne: 'test' }, status: { $in: ['failed', 'unknown'] } },
        {
          $set: { status: 'queued', attempts: 0, nextAttemptAt: now, updatedAt: now },
          // A deliberate second send, so it gets a key of its own.
          $inc: { keyGeneration: 1 },
          $unset: { lastError: 1, lastErrorKind: 1, ambiguousSince: 1, claimToken: 1, claimedAt: 1 },
        },
        { returnDocument: 'after' },
      ).lean() as any
      : await MailMessage.findOneAndUpdate(
        { _id: id, status: 'queued' },
        { $set: { status: 'cancelled', skipReason: 'Discarded by admin.', updatedAt: now } },
        { returnDocument: 'after' },
      ).lean() as any;
    if (!updated) throw new ApiError(409, action === 'retry' ? 'Only a failed or unconfirmed email can be retried.' : 'Only an email still waiting can be discarded.', 'INVALID_MESSAGE_STATE');
    if (updated.campaignId) await recountCampaign(updated.campaignId);
    if (action === 'retry') wakeMailWorker();
    return success({ status: updated.status });
  } catch (error) { return handleApiError(error, 'admin.mail.message_action_failed'); }
}
