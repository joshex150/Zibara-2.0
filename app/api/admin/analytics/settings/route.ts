import { NextRequest } from 'next/server';
import connectDB from '@/lib/mongodb';
import AnalyticsSettings from '@/models/AnalyticsSettings';
import CurrencyRate from '@/models/CurrencyRate';
import { requireAdmin } from '@/lib/adminAuth';
import { ApiError, handleApiError, parseJson, success } from '@/lib/api';
import { analyticsSettingsSchema } from '@/lib/schemas';
import { clearAnalyticsSettingsCache, getAnalyticsSettings } from '@/lib/analytics/settings';
import { analyticsStorage } from '@/lib/analytics/storage';
import { geoStatus } from '@/lib/analytics/geo';

async function view() {
  const settings = await getAnalyticsSettings({ fresh: true });
  const [storage, currencies] = await Promise.all([
    analyticsStorage(),
    CurrencyRate.find({ $or: [{ isActive: true }, { code: 'NGN' }] }).select('code name').sort({ code: 1 }).lean<Array<{ code: string; name: string }>>(),
  ]);
  return {
    enabled: settings.enabled,
    consentMode: settings.consentMode,
    countAdmins: settings.countAdmins,
    replayEnabled: settings.replayEnabled,
    replaySampleRate: settings.replaySampleRate,
    replayStorageMb: settings.replayStorageMb,
    replayDays: settings.replayDays,
    eventsDays: settings.eventsDays,
    sessionsDays: settings.sessionsDays,
    reportingCurrency: settings.reportingCurrency,
    lastCleanupAt: settings.lastCleanupAt ?? null,
    storageError: settings.storageError ?? null,
    storage,
    geo: geoStatus(),
    currencies: [{ code: 'USD', name: 'US Dollar' }, ...currencies.filter((currency) => currency.code !== 'USD')],
  };
}

export async function GET(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    return success(await view(), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return handleApiError(error, 'admin.analytics.settings_read_failed'); }
}

export async function PUT(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const fields = await parseJson(request, analyticsSettingsSchema);
    await connectDB();
    if ((await getAnalyticsSettings({ fresh: true })).storageError) throw new ApiError(503, 'Settings can\'t be saved until the database accepts the analytics collections.', 'ANALYTICS_STORAGE_UNAVAILABLE');
    await AnalyticsSettings.updateOne({ key: 'default' }, { $set: { ...fields, updatedAt: new Date() } }, { runValidators: true });
    clearAnalyticsSettingsCache();
    return success(await view());
  } catch (error) { return handleApiError(error, 'admin.analytics.settings_update_failed'); }
}
