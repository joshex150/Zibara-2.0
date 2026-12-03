import { NextRequest } from 'next/server';
import connectDB from '@/lib/mongodb';
import MailContact from '@/models/MailContact';
import { requireAdmin } from '@/lib/adminAuth';
import { handleApiError } from '@/lib/api';
import { toCsv } from '@/lib/mail/csv';

export async function GET(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    await connectDB();
    const contacts = await MailContact.find({}).sort({ createdAt: -1 }).limit(200_000)
      .select('email firstName lastName status consent consentSource consentAt sources tags country paidOrderCount customOrderCount lastOrderAt createdAt').lean() as any[];
    const iso = (value?: Date) => (value ? new Date(value).toISOString() : '');
    const csv = toCsv([
      ['email', 'first_name', 'last_name', 'status', 'consent', 'consent_source', 'consent_at', 'sources', 'tags', 'country', 'paid_orders', 'custom_orders', 'last_order_at', 'created_at'],
      ...contacts.map((contact) => [
        contact.email, contact.firstName, contact.lastName, contact.status, contact.consent, contact.consentSource, iso(contact.consentAt),
        (contact.sources || []).join(';'), (contact.tags || []).join(';'), contact.country, contact.paidOrderCount, contact.customOrderCount, iso(contact.lastOrderAt), iso(contact.createdAt),
      ]),
    ]);
    return new Response(csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="zibara-contacts.csv"', 'Cache-Control': 'no-store' } });
  } catch (error) { return handleApiError(error, 'admin.mail.contact_export_failed'); }
}
