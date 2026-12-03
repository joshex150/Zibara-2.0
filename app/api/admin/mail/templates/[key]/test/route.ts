import { NextRequest } from 'next/server';
import { getServerSession } from 'next-auth';
import { requireAdmin } from '@/lib/adminAuth';
import { authOptions } from '@/lib/auth';
import { ApiError, handleApiError, parseJson, success } from '@/lib/api';
import { sendTestMail } from '@/lib/mail/queue';
import { getMailSettings, marketingSender, transactionalSender } from '@/lib/mail/settings';
import { buildTemplateMail, getTemplateDefinition, loadTemplateContent, sampleTemplateData, validateTemplateContent } from '@/lib/mail/templates';
import { isTransportConfigured } from '@/lib/mail/transport';
import { enforceRateLimit } from '@/lib/rateLimit';
import { mailTestSendSchema } from '@/lib/schemas';

type Context = { params: Promise<{ key: string }> };

export async function POST(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    await enforceRateLimit(request, 'mail-test-send', 30, 10 * 60_000);
    const { key } = await context.params;
    const definition = getTemplateDefinition(key);
    if (!definition) throw new ApiError(404, 'Template not found.', 'NOT_FOUND');
    const body = await parseJson(request, mailTestSendSchema);
    const problem = validateTemplateContent(key, body.content || {});
    if (problem) throw new ApiError(400, problem, 'UNKNOWN_PLACEHOLDER');
    const session = await getServerSession(authOptions);
    const to = body.email || session?.user?.email;
    if (!to) throw new ApiError(400, 'Recipient email required.', 'VALIDATION_ERROR');
    if (!isTransportConfigured()) throw new ApiError(503, 'RESEND_API_KEY is not set, so nothing can be sent yet.', 'NOT_CONFIGURED');
    const settings = await getMailSettings();
    const from = definition.group === 'starter' ? marketingSender(settings) : transactionalSender(settings);
    if (!from) throw new ApiError(503, 'Set a sender address in Mail Settings first.', 'NO_SENDER');
    const content = { ...(await loadTemplateContent(key)), ...body.content };
    const mail = buildTemplateMail(key, sampleTemplateData(key, settings.postalAddress), content);
    const result = await sendTestMail({
      templateKey: key,
      to,
      from,
      replyTo: settings.replyTo || undefined,
      subject: `[Test] ${mail.subject}`,
      html: mail.html,
      text: mail.text,
    });
    if (!result.ok) throw new ApiError(502, result.message, 'SEND_FAILED');
    return success({ sentTo: to });
  } catch (error) { return handleApiError(error, 'admin.mail.template_test_failed'); }
}
