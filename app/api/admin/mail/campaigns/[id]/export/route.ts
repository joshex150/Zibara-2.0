import { NextRequest } from 'next/server';
import { isValidObjectId } from 'mongoose';
import connectDB from '@/lib/mongodb';
import MailMessage from '@/models/MailMessage';
import { requireAdmin } from '@/lib/adminAuth';
import { ApiError, handleApiError } from '@/lib/api';
import { toCsv } from '@/lib/mail/csv';

type Context = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const { id } = await context.params;
    if (!isValidObjectId(id)) throw new ApiError(400, 'Invalid campaign identifier.', 'VALIDATION_ERROR');
    await connectDB();
    const rows = await MailMessage.find({ campaignId: id, status: { $in: ['failed', 'unknown'] } })
      .sort({ _id: 1 }).limit(100_000).select('to status lastError attempts updatedAt').lean() as any[];
    const csv = toCsv([
      ['email', 'status', 'reason', 'attempts', 'last_tried'],
      ...rows.map((row) => [row.to, row.status, row.lastError, row.attempts, new Date(row.updatedAt).toISOString()]),
    ]);
    return new Response(csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="campaign-${id}-failed.csv"`, 'Cache-Control': 'no-store' } });
  } catch (error) { return handleApiError(error, 'admin.mail.campaign_export_failed'); }
}
