import { NextRequest } from 'next/server';
import connectDB from '@/lib/mongodb';
import MailTemplate from '@/models/MailTemplate';
import { currentAdminEmail, requireAdmin } from '@/lib/adminAuth';
import { ApiError, handleApiError, parseJson, success } from '@/lib/api';
import { getMailSettings } from '@/lib/mail/settings';
import { getTemplateDefinition, loadTemplateContent, validateTemplateContent } from '@/lib/mail/templates';
import { mailTemplateContentSchema } from '@/lib/schemas';

type Context = { params: Promise<{ key: string }> };

async function definitionFrom(context: Context) {
  const { key } = await context.params;
  const definition = getTemplateDefinition(key);
  if (!definition) throw new ApiError(404, 'Template not found.', 'NOT_FOUND');
  return definition;
}

export async function GET(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const definition = await definitionFrom(context);
    const [content, settings, override] = await Promise.all([
      loadTemplateContent(definition.key),
      getMailSettings(),
      MailTemplate.findOne({ key: definition.key }).select('updatedAt updatedBy').lean(),
    ]);
    return success({
      key: definition.key,
      group: definition.group,
      name: definition.name,
      description: definition.description,
      automation: definition.automation ?? null,
      enabled: definition.automation ? Boolean(settings.automation[definition.automation]) : null,
      placeholders: definition.placeholders,
      fields: definition.fields,
      defaults: definition.defaults,
      content,
      customized: Boolean(override),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return handleApiError(error, 'admin.mail.template_read_failed'); }
}

export async function PUT(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const definition = await definitionFrom(context);
    const body = await parseJson(request, mailTemplateContentSchema);
    const problem = validateTemplateContent(definition.key, body);
    if (problem) throw new ApiError(400, problem, 'UNKNOWN_PLACEHOLDER');
    const fields = Object.fromEntries(Object.entries(body).filter(([field]) => (definition.fields as string[]).includes(field)));
    await connectDB();
    await MailTemplate.updateOne(
      { key: definition.key },
      { $set: { ...fields, updatedAt: new Date(), updatedBy: await currentAdminEmail() }, $setOnInsert: { key: definition.key } },
      { upsert: true },
    );
    return success({ content: await loadTemplateContent(definition.key), customized: true });
  } catch (error) { return handleApiError(error, 'admin.mail.template_update_failed'); }
}

export async function DELETE(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const definition = await definitionFrom(context);
    await connectDB();
    await MailTemplate.deleteOne({ key: definition.key });
    // Back to the wording in code, not to anything saved on the old page.
    if (definition.key === 'order-confirmed') {
      const { default: SiteContent } = await import('@/models/SiteContent');
      await SiteContent.deleteMany({ key: { $in: ['email_order_subject', 'email_order_intro', 'email_order_footer'] } });
    }
    return success({ content: await loadTemplateContent(definition.key), customized: false });
  } catch (error) { return handleApiError(error, 'admin.mail.template_reset_failed'); }
}
