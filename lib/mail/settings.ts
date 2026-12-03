import { logger } from '@/lib/logger';
import connectDB from '@/lib/mongodb';
import MailSettings, { DEFAULT_MAIL_AUTOMATION, type MailAutomationKey } from '@/models/MailSettings';
import { isLoopbackProviderConfigured } from '@/lib/mail/transport';

// Resend's default limit is 10 requests a second across the whole account.
// Stopping short of it leaves room for order emails sent at the same moment.
export const MAX_SEND_RATE = 9;

export type MailSettingsRecord = {
  transactionalFrom: string;
  marketingFrom: string;
  replyTo: string;
  postalAddress: string;
  batchSize: number;
  sendRate: number;
  dailyCampaignCap: number;
  quotaReserve: number;
  doubleOptIn: boolean;
  buyerMarketing: boolean;
  automation: Record<MailAutomationKey, boolean>;
  emergencyStop: boolean;
  emergencyStopAt?: Date;
  emergencyStopBy?: string;
  lockOwner?: string;
  lockUntil?: Date;
  workerHeartbeatAt?: Date;
  lastSyncAt?: Date;
  lastWebhookAt?: Date;
  quota?: { dailyUsed?: number; dailyAt?: Date; monthlyUsed?: number; monthlyAt?: Date };
  updatedAt?: Date;
  // Why settings couldn't be saved. These are the defaults when this is set.
  storageError?: string;
};

// Filled in on every read, so a settings document saved before a new option
// existed still behaves correctly.
const SETTING_DEFAULTS = {
  transactionalFrom: '',
  marketingFrom: '',
  replyTo: '',
  postalAddress: '',
  batchSize: 25,
  sendRate: 5,
  dailyCampaignCap: 0,
  quotaReserve: 20,
  doubleOptIn: true,
  buyerMarketing: true,
  emergencyStop: false,
};

export async function getMailSettings(): Promise<MailSettingsRecord> {
  await connectDB();
  let settings: any;
  // Reading must not depend on being able to write, because order status changes
  // call this too. Only the very first call has anything to create.
  settings = await MailSettings.findOne({ key: 'default' }).lean();
  let storageError: string | undefined;
  if (!settings) {
    try {
      settings = await MailSettings.findOneAndUpdate(
        { key: 'default' },
        { $setOnInsert: { key: 'default' } },
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
      ).lean();
    } catch (error) {
      if ((error as { code?: number }).code === 11000) {
        // Two callers can race to create the singleton. The loser just reads it.
        settings = await MailSettings.findOne({ key: 'default' }).lean();
      } else {
        // The database won't create it, as when a cluster is at its collection
        // limit. Nothing was ever saved, so the defaults are the right answer.
        storageError = error instanceof Error ? error.message : String(error);
        logger.error('mail.settings_unavailable', { error: storageError });
      }
    }
  }
  return {
    ...SETTING_DEFAULTS,
    ...settings,
    automation: { ...DEFAULT_MAIL_AUTOMATION, ...(settings?.automation || {}) },
    ...(storageError ? { storageError } : {}),
  };
}

export function transactionalSender(settings: Pick<MailSettingsRecord, 'transactionalFrom'>): string {
  return settings.transactionalFrom?.trim() || process.env.EMAIL_FROM?.trim() || '';
}

export function marketingSender(settings: Pick<MailSettingsRecord, 'transactionalFrom' | 'marketingFrom'>): string {
  return settings.marketingFrom?.trim() || transactionalSender(settings);
}

export function effectiveSendRate(settings: Pick<MailSettingsRecord, 'sendRate'>): number {
  // Only the local mock can be driven faster, so load tests stay quick while
  // production can never be pushed past the provider's limit.
  const ceiling = isLoopbackProviderConfigured() ? 5_000 : MAX_SEND_RATE;
  return Math.min(ceiling, Math.max(1, Number(settings.sendRate) || 5));
}
