import { NextRequest } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { ApiError, handleApiError, parseJson, success } from '@/lib/api';
import { importContacts } from '@/lib/mail/contacts';
import { csvToImportRows } from '@/lib/mail/csv';
import { mailContactImportSchema } from '@/lib/schemas';

export async function POST(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const { csv, tags } = await parseJson(request, mailContactImportSchema, 6_000_000);
    const rows = csvToImportRows(csv);
    if (!rows.length) throw new ApiError(400, 'No rows were found in that file.', 'VALIDATION_ERROR');
    if (rows.length > 100_000) throw new ApiError(400, 'That file has too many rows. Please split it up.', 'VALIDATION_ERROR');
    const withTags = tags?.length ? rows.map((row) => ({ ...row, tags: [...(row.tags || []), ...tags] })) : rows;
    return success(await importContacts(withTags, { source: 'import' }));
  } catch (error) { return handleApiError(error, 'admin.mail.contact_import_failed'); }
}
