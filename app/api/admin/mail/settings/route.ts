import { NextRequest } from 'next/server';
import connectDB from '@/lib/mongodb';
import MailSettings, { DEFAULT_MAIL_AUTOMATION } from '@/models/MailSettings';
import { currentAdminEmail, requireAdmin } from '@/lib/adminAuth';
import { ApiError, handleApiError, parseJson, success } from '@/lib/api';
import { logger } from '@/lib/logger';
import { MAX_SEND_RATE, getMailSettings } from '@/lib/mail/settings';
import { wakeMailWorker } from '@/lib/mail/wake';
import { mailSettingsSchema } from '@/lib/schemas';

function publicSettings(settings: Awaited<ReturnType<typeof getMailSettings>>) {
  return {
    transactionalFrom: settings.transactionalFrom || '',
    marketingFrom: settings.marketingFrom || '',
    defaultFrom: process.env.EMAIL_FROM?.trim() || '',
    replyTo: settings.replyTo || '',
    postalAddress: settings.postalAddress || '',
    batchSize: settings.batchSize,
    sendRate: settings.sendRate,
    maxSendRate: MAX_SEND_RATE,
    dailyCampaignCap: settings.dailyCampaignCap,
    quotaReserve: settings.quotaReserve,
    doubleOptIn: settings.doubleOptIn,
    buyerMarketing: settings.buyerMarketing,
    automation: settings.automation,
    emergencyStop: settings.emergencyStop,
    emergencyStopAt: settings.emergencyStopAt ?? null,
    emergencyStopBy: settings.emergencyStopBy ?? null,
  };
}

export async function GET(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    return success(publicSettings(await getMailSettings()), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return handleApiError(error, 'admin.mail.settings_read_failed'); }
}

export async function PUT(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const { automation, emergencyStop, ...fields } = await parseJson(request, mailSettingsSchema);
    await connectDB();
    // There's no record to update, so saving would look fine and change nothing.
    if ((await getMailSettings()).storageError) throw new ApiError(503, 'Settings can\'t be saved until the storage problem shown on the Overview tab is fixed.', 'MAIL_STORAGE_UNAVAILABLE');
    const set: Record<string, unknown> = { ...fields, updatedAt: new Date() };
    // Written key by key, so saving one switch can't overwrite another admin's.
    for (const [key, value] of Object.entries(automation || {})) {
      if (key in DEFAULT_MAIL_AUTOMATION) set[`automation.${key}`] = value;
    }
    const unset: Record<string, 1> = {};
    if (emergencyStop !== undefined) {
      const actor = await currentAdminEmail();
      set.emergencyStop = emergencyStop;
      if (emergencyStop) {
        set.emergencyStopAt = new Date();
        if (actor) set.emergencyStopBy = actor;
      } else {
        unset.emergencyStopAt = 1;
        unset.emergencyStopBy = 1;
      }
      logger.warn(emergencyStop ? 'mail.emergency_stop_on' : 'mail.emergency_stop_off');
    }
    await MailSettings.updateOne({ key: 'default' }, { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) }, { runValidators: true });
    wakeMailWorker();
    return success(publicSettings(await getMailSettings()));
  } catch (error) { return handleApiError(error, 'admin.mail.settings_update_failed'); }
}
