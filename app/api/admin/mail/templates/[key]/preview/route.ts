import { NextRequest } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { ApiError, handleApiError, parseJson, success } from '@/lib/api';
import { getMailSettings } from '@/lib/mail/settings';
import { buildTemplateMail, getTemplateDefinition, loadTemplateContent, sampleTemplateData, validateTemplateContent } from '@/lib/mail/templates';
import { mailTemplateContentSchema } from '@/lib/schemas';

type Context = { params: Promise<{ key: string }> };

// Renders through the same function real emails use, so a preview can't drift
// from what is actually sent. It renders unsaved edits, with sample data.
export async function POST(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const { key } = await context.params;
    if (!getTemplateDefinition(key)) throw new ApiError(404, 'Template not found.', 'NOT_FOUND');
    const edits = await parseJson(request, mailTemplateContentSchema);
    const problem = validateTemplateContent(key, edits);
    if (problem) throw new ApiError(400, problem, 'UNKNOWN_PLACEHOLDER');
    const settings = await getMailSettings();
    const content = { ...(await loadTemplateContent(key)), ...edits };
    return success(buildTemplateMail(key, sampleTemplateData(key, settings.postalAddress), content));
  } catch (error) { return handleApiError(error, 'admin.mail.template_preview_failed'); }
}
