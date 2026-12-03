import { NextRequest } from 'next/server';
import { getServerSession } from 'next-auth';
import { requireAdmin } from '@/lib/adminAuth';
import { authOptions } from '@/lib/auth';
import { ApiError, handleApiError, parseJson, success } from '@/lib/api';
import { campaignContentProblem } from '@/lib/mail/campaigns';
import { sendTestMail } from '@/lib/mail/queue';
import type { MailBlock } from '@/lib/mail/render/blocks';
import { interpolateHtml, interpolateText, sanitizeHeaderValue } from '@/lib/mail/render/interpolate';
import { getMailSettings, marketingSender } from '@/lib/mail/settings';
import { DEFAULT_FOOTER, renderCampaignSnapshot } from '@/lib/mail/templates';
import { isTransportConfigured } from '@/lib/mail/transport';
import { enforceRateLimit } from '@/lib/rateLimit';
import { mailCampaignPreviewSchema } from '@/lib/schemas';

const SAMPLE = { firstName: 'Ada', lastName: 'Obi', email: 'ada@example.com', unsubscribeUrl: '#unsubscribe-preview' };

// Renders unsaved campaign content for the preview. With `email` it also sends
// that exact content as a test.
export async function POST(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const body = await parseJson(request, mailCampaignPreviewSchema, 2_000_000);
    const settings = await getMailSettings();
    const snapshot = renderCampaignSnapshot({
      subject: body.subject || '(no subject yet)',
      preheader: body.preheader,
      blocks: body.blocks as MailBlock[],
      footer: body.footer ?? DEFAULT_FOOTER,
      postalAddress: settings.postalAddress,
    });
    const mail = {
      subject: sanitizeHeaderValue(interpolateText(snapshot.subject, SAMPLE)),
      html: interpolateHtml(snapshot.html, SAMPLE),
      text: interpolateText(snapshot.text, SAMPLE),
    };
    if (request.nextUrl.searchParams.get('send') !== '1') return success(mail);

    await enforceRateLimit(request, 'mail-test-send', 30, 10 * 60_000);
    const problem = campaignContentProblem({ subject: body.subject, preheader: body.preheader, footer: body.footer, blocks: body.blocks as MailBlock[] });
    if (problem) throw new ApiError(400, problem, 'CAMPAIGN_INCOMPLETE');
    const session = await getServerSession(authOptions);
    const to = body.email || session?.user?.email;
    if (!to) throw new ApiError(400, 'Recipient email required.', 'VALIDATION_ERROR');
    if (!isTransportConfigured()) throw new ApiError(503, 'RESEND_API_KEY is not set, so nothing can be sent yet.', 'NOT_CONFIGURED');
    const from = marketingSender(settings);
    if (!from) throw new ApiError(503, 'Set a sender address in Mail Settings first.', 'NO_SENDER');
    const result = await sendTestMail({ templateKey: 'campaign', to, from, replyTo: settings.replyTo || undefined, subject: `[Test] ${mail.subject}`, html: mail.html, text: mail.text });
    if (!result.ok) throw new ApiError(502, result.message, 'SEND_FAILED');
    return success({ ...mail, sentTo: to });
  } catch (error) { return handleApiError(error, 'admin.mail.campaign_preview_failed'); }
}
