import { randomBytes } from 'node:crypto';
import { logger } from '@/lib/logger';
import connectDB from '@/lib/mongodb';
import AnalyticsSettings from '@/models/AnalyticsSettings';

export const REPORT_TIMEZONE = 'Africa/Lagos';
export const SESSION_TIMEOUT_MS = 30 * 60_000;

export type AnalyticsSettingsRecord = {
  enabled: boolean;
  consentMode: 'ask' | 'off';
  countAdmins: boolean;
  replayEnabled: boolean;
  replaySampleRate: number;
  replayStorageMb: number;
  replayDays: number;
  eventsDays: number;
  sessionsDays: number;
  reportingCurrency: string;
  salt?: string;
  saltDay?: string;
  lastCleanupAt?: Date;
  updatedAt?: Date;
  storageError?: string;
};

export const ANALYTICS_DEFAULTS = {
  enabled: true,
  consentMode: 'ask' as const,
  countAdmins: false,
  replayEnabled: true,
  replaySampleRate: 100,
  replayStorageMb: 1024,
  replayDays: 30,
  eventsDays: 90,
  sessionsDays: 730,
  reportingCurrency: 'NGN',
};

// The collector reads settings on every request, so a short cache keeps that
// off the database. A change made on another server shows here within this.
const CACHE_MS = 30_000;
let cache: { at: number; value: AnalyticsSettingsRecord } | null = null;

export function clearAnalyticsSettingsCache() { cache = null; }

export async function getAnalyticsSettings(options: { fresh?: boolean } = {}): Promise<AnalyticsSettingsRecord> {
  if (!options.fresh && cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  await connectDB();
  let settings: any = await AnalyticsSettings.findOne({ key: 'default' }).lean();
  let storageError: string | undefined;
  if (!settings) {
    try {
      settings = await AnalyticsSettings.findOneAndUpdate(
        { key: 'default' },
        { $setOnInsert: { key: 'default' } },
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
      ).lean();
    } catch (error) {
      if ((error as { code?: number }).code === 11000) settings = await AnalyticsSettings.findOne({ key: 'default' }).lean();
      else {
        storageError = error instanceof Error ? error.message : String(error);
        logger.error('analytics.settings_unavailable', { error: storageError });
      }
    }
  }
  const value: AnalyticsSettingsRecord = { ...ANALYTICS_DEFAULTS, ...settings, ...(storageError ? { storageError } : {}) };
  cache = { at: Date.now(), value };
  return value;
}

/** A Lagos calendar day as YYYY-MM-DD. */
export function reportDay(date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: REPORT_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

let saltCache: { day: string; salt: string } | null = null;

/**
 * Today's salt for anonymous visitor ids. Every server shares it, so a visitor
 * counts once wherever their requests land, and it's replaced each day, so
 * nobody can be followed from one day to the next.
 */
export async function dailySalt(): Promise<string> {
  const day = reportDay();
  if (saltCache?.day === day) return saltCache.salt;
  await connectDB();
  const fresh = randomBytes(24).toString('base64url');
  await AnalyticsSettings.updateOne({ key: 'default', saltDay: { $ne: day } }, { $set: { salt: fresh, saltDay: day } }).catch(() => undefined);
  const stored: any = await AnalyticsSettings.findOne({ key: 'default' }).select('salt saltDay').lean();
  const salt = stored?.saltDay === day && stored.salt ? stored.salt : fresh;
  saltCache = { day, salt };
  return salt;
}

export function resetAnalyticsState() {
  cache = null;
  saltCache = null;
}
