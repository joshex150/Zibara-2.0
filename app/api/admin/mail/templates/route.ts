import { NextRequest } from 'next/server';
import connectDB from '@/lib/mongodb';
import MailTemplate from '@/models/MailTemplate';
import { requireAdmin } from '@/lib/adminAuth';
import { handleApiError, success } from '@/lib/api';
import { getMailSettings } from '@/lib/mail/settings';
import { MAIL_TEMPLATES } from '@/lib/mail/templates';

export async function GET(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    await connectDB();
    const [overrides, settings] = await Promise.all([MailTemplate.find({}).select('key updatedAt updatedBy').lean(), getMailSettings()]);
    const edited = new Map((overrides as any[]).map((override) => [override.key, override]));
    return success(MAIL_TEMPLATES.map((template) => ({
      key: template.key,
      group: template.group,
      name: template.name,
      description: template.description,
      automation: template.automation ?? null,
      enabled: template.automation ? Boolean(settings.automation[template.automation]) : null,
      customized: edited.has(template.key),
      updatedAt: edited.get(template.key)?.updatedAt ?? null,
      updatedBy: edited.get(template.key)?.updatedBy ?? null,
    })));
  } catch (error) { return handleApiError(error, 'admin.mail.templates_list_failed'); }
}
