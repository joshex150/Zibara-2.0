import { NextRequest } from 'next/server';
import connectDB from '@/lib/mongodb';
import AnalyticsSpend from '@/models/AnalyticsSpend';
import { currentAdminEmail, requireAdmin } from '@/lib/adminAuth';
import { handleApiError, parseJson, success } from '@/lib/api';
import { analyticsSpendSchema } from '@/lib/schemas';
import { getAnalyticsSettings } from '@/lib/analytics/settings';
import { lagosMidnight } from '@/lib/analytics/query';
import { spendEntries } from '@/lib/analytics/reports';

const day = (value: string) => {
  const [year, month, date] = value.slice(0, 10).split('-').map(Number);
  return lagosMidnight(year, month, date);
};

export async function GET(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    return success(await spendEntries(), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return handleApiError(error, 'admin.analytics.spend_read_failed'); }
}

// Spend is entered in the reporting currency, so it's compared with sales in the same money.
export async function POST(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const input = await parseJson(request, analyticsSpendSchema);
    await connectDB();
    const settings = await getAnalyticsSettings();
    const entry = await AnalyticsSpend.create({
      campaign: input.campaign.toLowerCase(),
      platform: input.platform,
      amount: input.amount,
      currency: settings.reportingCurrency,
      from: day(input.from),
      to: day(input.to),
      notes: input.notes,
      createdBy: await currentAdminEmail(),
    });
    return success({ ...entry.toObject(), id: String(entry._id) }, { status: 201 });
  } catch (error) { return handleApiError(error, 'admin.analytics.spend_create_failed'); }
}
