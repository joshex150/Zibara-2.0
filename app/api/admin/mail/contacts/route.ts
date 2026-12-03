import { NextRequest } from 'next/server';
import connectDB from '@/lib/mongodb';
import MailContact, { MAIL_CONSENT_LEVELS, MAIL_CONTACT_STATUSES } from '@/models/MailContact';
import { requireAdmin } from '@/lib/adminAuth';
import { ApiError, handleApiError, paginationFrom, parseJson, success } from '@/lib/api';
import { importContacts } from '@/lib/mail/contacts';
import { mailContactCreateSchema } from '@/lib/schemas';

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const SOURCES = ['newsletter', 'order', 'custom-order', 'import', 'manual'];

export async function GET(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    await connectDB();
    const { page, limit, skip } = paginationFrom(request, { page: 1, limit: 25, max: 100 });
    const params = request.nextUrl.searchParams;
    const query: Record<string, unknown> = {};
    const status = params.get('status');
    if (status && (MAIL_CONTACT_STATUSES as readonly string[]).includes(status)) query.status = status;
    const consent = params.get('consent');
    if (consent && (MAIL_CONSENT_LEVELS as readonly string[]).includes(consent)) query.consent = consent;
    const source = params.get('source');
    if (source && SOURCES.includes(source)) query.sources = source;
    const tag = params.get('tag')?.trim();
    if (tag) query.tags = tag.slice(0, 60);
    const search = params.get('q')?.trim().slice(0, 200);
    if (search) {
      const pattern = { $regex: escapeRegex(search), $options: 'i' };
      query.$or = [{ email: pattern }, { firstName: pattern }, { lastName: pattern }];
    }
    const [contacts, total] = await Promise.all([
      MailContact.find(query).sort({ createdAt: -1 }).skip(skip).limit(limit)
        .select('email firstName lastName status consent sources tags paidOrderCount customOrderCount lastOrderAt createdAt').lean(),
      MailContact.countDocuments(query),
    ]);
    return success(contacts, { headers: { 'X-Total-Count': String(total), 'X-Page': String(page), 'X-Page-Size': String(limit), 'Cache-Control': 'no-store' } });
  } catch (error) { return handleApiError(error, 'admin.mail.contacts_list_failed'); }
}

export async function POST(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const { email, firstName, lastName, tags } = await parseJson(request, mailContactCreateSchema);
    const result = await importContacts([{ email, firstName, lastName, tags }], { source: 'manual' });
    if (result.suppressed) throw new ApiError(409, 'This address has unsubscribed, bounced or complained, so it can\'t be added back.', 'CONTACT_SUPPRESSED');
    return success(result, { status: 201 });
  } catch (error) { return handleApiError(error, 'admin.mail.contact_create_failed'); }
}
