import { publicSiteUrl } from '@/lib/env';
import { ApiError } from '@/lib/api';
import { logger } from '@/lib/logger';
import connectDB from '@/lib/mongodb';
import MailCampaign from '@/models/MailCampaign';
import MailContact from '@/models/MailContact';
import MailMessage from '@/models/MailMessage';
import { ownerAlertAddress } from '@/lib/email';
import { buildAudienceQuery, countAudience, ensureTypedContacts, typedRecipients, type MailAudience } from '@/lib/mail/audience';
import { syncContactsFromOrders } from '@/lib/mail/contacts';
import { CAMPAIGN_MAIL_RETENTION_MS, enqueueMail } from '@/lib/mail/queue';
import { withCampaignTracking, type MailBlock } from '@/lib/mail/render/blocks';
import { unknownPlaceholders } from '@/lib/mail/render/interpolate';
import { getMailSettings, marketingSender, transactionalSender, type MailSettingsRecord } from '@/lib/mail/settings';
import { CAMPAIGN_PLACEHOLDERS, DEFAULT_FOOTER, buildTemplateMail, loadTemplateContent, newsletterUrls, renderCampaignSnapshot } from '@/lib/mail/templates';
import { wakeMailWorker } from '@/lib/mail/wake';

const PREPARE_CHUNK = 500;
// Rows live for 180 days. Past this age a recount would undercount, so a
// campaign's stored totals become the permanent record.
const RECOUNT_MAX_AGE_MS = 170 * 24 * 60 * 60_000;

export type CampaignInput = {
  name?: string;
  subject?: string;
  preheader?: string;
  footer?: string;
  blocks?: MailBlock[];
  audience?: MailAudience;
};

const event = (actor: string | undefined, action: string, detail?: string) => ({ at: new Date(), actor: actor || 'system', action, ...(detail ? { detail } : {}) });

function notInState(campaign: { status?: string } | null, action: string): ApiError {
  if (!campaign) return new ApiError(404, 'Campaign not found.', 'NOT_FOUND');
  return new ApiError(409, `This campaign is ${campaign.status}, so it can't ${action}.`, 'INVALID_CAMPAIGN_STATE');
}

// Text inside blocks and the subject are the only places a recipient
// placeholder can appear, so this is where a typo is caught before sending.
export function campaignContentProblem(campaign: { subject?: string; preheader?: string; footer?: string; blocks?: MailBlock[] }): string | null {
  if (!campaign.subject?.trim()) return 'Add a subject line before sending.';
  if (!campaign.blocks?.length) return 'Add some content before sending.';
  const texts = [campaign.subject, campaign.preheader || '', campaign.footer || '', ...campaign.blocks.flatMap((block) => {
    if (block.type === 'heading' || block.type === 'text') return [block.text];
    if (block.type === 'button') return [block.label];
    if (block.type === 'coupon') return [block.text || ''];
    return [];
  })];
  for (const text of texts) {
    const unknown = unknownPlaceholders(text, CAMPAIGN_PLACEHOLDERS);
    if (unknown.length) return `Unknown placeholder {{${unknown[0]}}}. Available: ${CAMPAIGN_PLACEHOLDERS.map((name) => `{{${name}}}`).join(', ')}.`;
  }
  return null;
}

export async function createCampaign(input: CampaignInput, actor?: string) {
  await connectDB();
  return MailCampaign.create({
    name: input.name?.trim() || 'Untitled campaign',
    subject: input.subject || '',
    preheader: input.preheader || '',
    footer: input.footer ?? DEFAULT_FOOTER,
    blocks: input.blocks || [],
    audience: input.audience || { segments: ['newsletter'] },
    createdBy: actor,
    events: [event(actor, 'created')],
  });
}

export async function updateCampaign(id: string, input: CampaignInput, actor?: string) {
  await connectDB();
  const fields = Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined));
  const updated = await MailCampaign.findOneAndUpdate(
    // Once sending has begun, recipients must all get the same email.
    { _id: id, status: { $in: ['draft', 'scheduled'] } },
    { $set: { ...fields, updatedAt: new Date() } },
    { returnDocument: 'after' },
  ).lean();
  if (!updated) throw notInState(await MailCampaign.findById(id).select('status').lean() as { status?: string } | null, 'be edited');
  if (actor) await MailCampaign.updateOne({ _id: id }, { $push: { events: event(actor, 'edited') } });
  return updated;
}

export async function deleteCampaign(id: string) {
  await connectDB();
  const removed = await MailCampaign.findOneAndDelete({ _id: id, status: 'draft' }).lean();
  if (!removed) throw notInState(await MailCampaign.findById(id).select('status').lean() as { status?: string } | null, 'be deleted');
  return removed;
}

async function freezeSnapshot(campaign: { name?: string; subject: string; preheader?: string; footer?: string; blocks: MailBlock[] }, settings: MailSettingsRecord) {
  const rendered = renderCampaignSnapshot({
    subject: campaign.subject,
    preheader: campaign.preheader,
    blocks: withCampaignTracking(campaign.blocks, campaign.name || campaign.subject),
    footer: campaign.footer,
    postalAddress: settings.postalAddress,
  });
  return { ...rendered, from: marketingSender(settings), replyTo: settings.replyTo || '' };
}

async function audienceSize(audience: MailAudience, settings: MailSettingsRecord) {
  try {
    await syncContactsFromOrders();
  } catch (error) {
    // A failed sync leaves the list slightly behind, not wrong.
    logger.warn('mail.pre_send_sync_failed', { error: error instanceof Error ? error.message : String(error) });
  }
  return countAudience(audience, settings);
}

/**
 * Starts sending, or schedules it. `confirmCount` is the number admin agreed
 * to, so a list that changed since the preview stops here instead of surprising
 * them with a different send.
 */
export async function startCampaign(id: string, options: { confirmCount?: number; scheduledAt?: Date | null }, actor?: string) {
  await connectDB();
  const campaign = await MailCampaign.findById(id).lean() as any;
  if (!campaign) throw new ApiError(404, 'Campaign not found.', 'NOT_FOUND');
  if (!['draft', 'scheduled'].includes(campaign.status)) throw notInState(campaign, 'be started');
  const problem = campaignContentProblem(campaign);
  if (problem) throw new ApiError(400, problem, 'CAMPAIGN_INCOMPLETE');

  const settings = await getMailSettings();
  if (!marketingSender(settings)) throw new ApiError(409, 'Set a sender address in Mail Settings first.', 'NO_SENDER');
  if (typedRecipients(campaign.audience).length && !campaign.audience.extraEmailsConfirmed) {
    throw new ApiError(400, 'Confirm that the people you added by address expect to hear from you.', 'TYPED_RECIPIENTS_UNCONFIRMED');
  }
  const count = await audienceSize(campaign.audience, settings);
  if (count.eligible === 0) throw new ApiError(409, 'No one in this audience can be emailed right now.', 'NO_RECIPIENTS');
  if (options.confirmCount !== undefined && options.confirmCount !== count.eligible) {
    throw new ApiError(409, `The audience is now ${count.eligible} people, not ${options.confirmCount}. Please check and confirm again.`, 'COUNT_CHANGED');
  }

  if (options.scheduledAt && options.scheduledAt.getTime() > Date.now()) {
    const scheduled = await MailCampaign.findOneAndUpdate(
      { _id: id, status: { $in: ['draft', 'scheduled'] } },
      {
        $set: { status: 'scheduled', scheduledAt: options.scheduledAt, updatedAt: new Date() },
        $push: { events: event(actor, 'scheduled', options.scheduledAt.toISOString()) },
      },
      { returnDocument: 'after' },
    ).lean();
    if (!scheduled) throw notInState(await MailCampaign.findById(id).select('status').lean() as { status?: string } | null, 'be scheduled');
    return scheduled;
  }

  const started = await beginCampaign(campaign, settings, actor, ['draft', 'scheduled']);
  if (!started) throw notInState(await MailCampaign.findById(id).select('status').lean() as { status?: string } | null, 'be started');
  wakeMailWorker();
  return started;
}

// The atomic state check is what makes a double-click or two admins safe: only
// one caller can move the campaign out of draft.
async function beginCampaign(campaign: any, settings: MailSettingsRecord, actor: string | undefined, from: string[]) {
  // Before the start time is set, because the list only takes contacts that existed by then.
  await ensureTypedContacts(campaign.audience);
  const now = new Date();
  return MailCampaign.findOneAndUpdate(
    { _id: campaign._id, status: { $in: from } },
    {
      $set: {
        status: 'preparing',
        snapshot: await freezeSnapshot(campaign, settings),
        startedAt: now,
        updatedAt: now,
      },
      $unset: { scheduledAt: 1, prepareCursor: 1, preparedAt: 1 },
      $push: { events: event(actor, 'started') },
    },
    { returnDocument: 'after' },
  ).lean();
}

export async function startDueScheduledCampaigns(now = new Date()): Promise<number> {
  const due = await MailCampaign.find({ status: 'scheduled', scheduledAt: { $lte: now } }).limit(10).lean() as any[];
  if (!due.length) return 0;
  const settings = await getMailSettings();
  let started = 0;
  for (const campaign of due) {
    try {
      await syncContactsFromOrders().catch(() => undefined);
      if (await beginCampaign(campaign, settings, 'scheduler', ['scheduled'])) started += 1;
    } catch (error) {
      logger.error('mail.scheduled_start_failed', { campaignId: String(campaign._id), error: error instanceof Error ? error.message : String(error) });
    }
  }
  return started;
}

export async function pauseCampaign(id: string, actor?: string) {
  await connectDB();
  const paused = await MailCampaign.findOneAndUpdate(
    { _id: id, status: { $in: ['preparing', 'sending'] } },
    {
      $set: { status: 'paused', pausedAt: new Date(), pauseReason: 'manual', pauseMessage: 'Paused by admin.', updatedAt: new Date() },
      $unset: { resumeAt: 1 },
      $push: { events: event(actor, 'paused') },
    },
    { returnDocument: 'after' },
  ).lean();
  if (!paused) throw notInState(await MailCampaign.findById(id).select('status').lean() as { status?: string } | null, 'be paused');
  return paused;
}

export async function resumeCampaign(id: string, actor?: string) {
  await connectDB();
  const current = await MailCampaign.findById(id).select('status preparedAt').lean() as { status?: string; preparedAt?: Date } | null;
  const resumed = await MailCampaign.findOneAndUpdate(
    { _id: id, status: 'paused' },
    {
      // A pause during list building has to finish building first.
      $set: { status: current?.preparedAt ? 'sending' : 'preparing', consecutiveFailures: 0, updatedAt: new Date() },
      $unset: { pausedAt: 1, pauseReason: 1, pauseMessage: 1, resumeAt: 1 },
      $push: { events: event(actor, 'resumed') },
    },
    { returnDocument: 'after' },
  ).lean();
  if (!resumed) throw notInState(current, 'be resumed');
  wakeMailWorker();
  return resumed;
}

async function requeueRows(id: string, fromStatus: 'failed' | 'unknown', actor: string | undefined, action: string, nothingMessage: string) {
  await connectDB();
  const campaign = await MailCampaign.findById(id).select('status').lean() as { status?: string } | null;
  if (!campaign) throw new ApiError(404, 'Campaign not found.', 'NOT_FOUND');
  if (!['completed', 'paused', 'sending'].includes(String(campaign.status))) throw notInState(campaign, 'retry anything');
  const result = await MailMessage.updateMany(
    { campaignId: id, status: fromStatus },
    {
      $set: { status: 'queued', attempts: 0, nextAttemptAt: new Date(), updatedAt: new Date() },
      // A new key is what makes this a real second send. The docs don't say
      // whether a refused send uses up its key, and this is admin's own choice.
      $inc: { keyGeneration: 1 },
      $unset: { lastError: 1, lastErrorKind: 1, ambiguousSince: 1, claimToken: 1, claimedAt: 1 },
    },
  );
  if (!result.modifiedCount) throw new ApiError(409, nothingMessage, 'NOTHING_TO_RETRY');
  await MailCampaign.updateOne(
    { _id: id, status: 'completed' },
    { $set: { status: 'sending', updatedAt: new Date() }, $inc: { round: 1 }, $unset: { completedAt: 1 } },
  );
  await MailCampaign.updateOne({ _id: id }, { $push: { events: event(actor, action, `${result.modifiedCount} recipients`) } });
  await recountCampaign(id);
  wakeMailWorker();
  return { requeued: result.modifiedCount };
}

export function retryFailedRecipients(id: string, actor?: string) {
  return requeueRows(id, 'failed', actor, 'retried_failed', 'There are no failed recipients to retry.');
}

export function sendUnknownRecipientsAnyway(id: string, actor?: string) {
  return requeueRows(id, 'unknown', actor, 'sent_unknown_anyway', 'There are no unconfirmed recipients.');
}

export async function cancelCampaign(id: string, actor?: string) {
  await connectDB();
  // A scheduled send hasn't started, so cancelling just puts it back in drafts.
  const unscheduled = await MailCampaign.findOneAndUpdate(
    { _id: id, status: 'scheduled' },
    { $set: { status: 'draft', updatedAt: new Date() }, $unset: { scheduledAt: 1 }, $push: { events: event(actor, 'unscheduled') } },
    { returnDocument: 'after' },
  ).lean();
  if (unscheduled) return unscheduled;

  const cancelled = await MailCampaign.findOneAndUpdate(
    { _id: id, status: { $in: ['preparing', 'sending', 'paused'] } },
    {
      $set: { status: 'cancelled', completedAt: new Date(), updatedAt: new Date() },
      $unset: { resumeAt: 1 },
      $push: { events: event(actor, 'cancelled') },
    },
    { returnDocument: 'after' },
  ).lean();
  if (!cancelled) throw notInState(await MailCampaign.findById(id).select('status').lean() as { status?: string } | null, 'be cancelled');
  await cancelQueuedRows(id);
  return (await MailCampaign.findById(id).lean());
}

export async function cancelQueuedRows(id: unknown) {
  await MailMessage.updateMany({ campaignId: id, status: 'queued' }, { $set: { status: 'cancelled', updatedAt: new Date() } });
  await recountCampaign(id);
}

/**
 * Counters are always recomputed from the rows rather than incremented, so they
 * can't drift from what actually happened, whatever crashed along the way.
 */
export async function recountCampaign(id: unknown) {
  const campaign = await MailCampaign.findById(id).select('createdAt counters').lean() as any;
  if (!campaign) return null;
  if (Date.now() - new Date(campaign.createdAt).getTime() > RECOUNT_MAX_AGE_MS) return campaign.counters;

  const groups = await MailMessage.aggregate([
    { $match: { campaignId: campaign._id } },
    {
      $group: {
        _id: { status: '$status', delivery: '$deliveryStatus' },
        count: { $sum: 1 },
        opened: { $sum: { $cond: [{ $ifNull: ['$openedAt', false] }, 1, 0] } },
        clicked: { $sum: { $cond: [{ $ifNull: ['$clickedAt', false] }, 1, 0] } },
      },
    },
  ]) as Array<{ _id: { status: string; delivery?: string }; count: number; opened: number; clicked: number }>;

  const counters: Record<string, number> = {
    total: 0, queued: 0, sending: 0, sent: 0, failed: 0, skipped: 0, cancelled: 0, unknown: 0,
    delivered: 0, bounced: 0, complained: 0, opened: 0, clicked: 0,
  };
  for (const group of groups) {
    counters.total += group.count;
    counters[group._id.status] = (counters[group._id.status] || 0) + group.count;
    if (group._id.delivery === 'delivered') counters.delivered += group.count;
    if (group._id.delivery === 'bounced' || group._id.delivery === 'suppressed') counters.bounced += group.count;
    if (group._id.delivery === 'complained') counters.complained += group.count;
    counters.opened += group.opened;
    counters.clicked += group.clicked;
  }
  await MailCampaign.updateOne({ _id: campaign._id }, { $set: { counters } });
  return counters;
}

export type AutoPauseReason = 'provider_config' | 'provider_outage' | 'too_many_rejections' | 'daily_quota' | 'monthly_quota' | 'daily_cap';

export async function autoPauseCampaign(id: unknown, reason: AutoPauseReason, message: string, resumeAt?: Date) {
  const paused = await MailCampaign.findOneAndUpdate(
    { _id: id, status: { $in: ['preparing', 'sending'] } },
    {
      $set: { status: 'paused', pausedAt: new Date(), pauseReason: reason, pauseMessage: message, updatedAt: new Date(), ...(resumeAt ? { resumeAt } : {}) },
      ...(resumeAt ? {} : { $unset: { resumeAt: 1 } }),
      $push: { events: event('system', `auto_paused:${reason}`, message) },
    },
    { returnDocument: 'after' },
  ).lean() as any;
  if (!paused) return null;
  logger.error('mail.campaign_auto_paused', { campaignId: String(paused._id), reason, resumeAt: resumeAt?.toISOString() });
  await queueCampaignReport(paused, `Paused automatically. ${message}`, `paused:${reason}:${new Date().toISOString().slice(0, 10)}`);
  return paused;
}

export async function autoResumeDueCampaigns(now = new Date()): Promise<number> {
  const due = await MailCampaign.find({ status: 'paused', resumeAt: { $lte: now } }).limit(10).select('_id').lean() as Array<{ _id: string }>;
  let resumed = 0;
  for (const { _id } of due) {
    try {
      await resumeCampaign(String(_id), 'system');
      resumed += 1;
    } catch (error) {
      // Another worker got there first, or admin just acted on it.
      if (!(error instanceof ApiError)) throw error;
    }
  }
  return resumed;
}

/** Marks a campaign finished once no row can still be sent. */
export async function completeCampaignIfDone(id: unknown): Promise<boolean> {
  const counters = await recountCampaign(id);
  if (!counters || counters.queued > 0 || counters.sending > 0) return false;
  const completed = await MailCampaign.findOneAndUpdate(
    { _id: id, status: 'sending' },
    { $set: { status: 'completed', completedAt: new Date(), updatedAt: new Date() }, $push: { events: event('system', 'completed') } },
    { returnDocument: 'after' },
  ).lean() as any;
  if (!completed) return false;
  const parts = [`${counters.sent} sent`, `${counters.failed} failed`, `${counters.skipped} skipped`];
  if (counters.unknown) parts.push(`${counters.unknown} unconfirmed`);
  await queueCampaignReport(completed, `Finished. ${parts.join(', ')}.`, `finished:${completed.round ?? 1}`);
  return true;
}

async function queueCampaignReport(campaign: { _id: unknown; name?: string }, summary: string, dedupeSuffix: string) {
  try {
    const settings = await getMailSettings();
    if (!settings.automation.ownerCampaignReport) return;
    const from = transactionalSender(settings);
    if (!from) return;
    const content = await loadTemplateContent('owner-campaign-report');
    const mail = buildTemplateMail('owner-campaign-report', {
      vars: {
        campaignName: campaign.name || 'Untitled',
        summary,
        adminUrl: `${publicSiteUrl()}/admin/mail/campaigns/${String(campaign._id)}`,
      },
    }, content);
    await enqueueMail({
      templateKey: 'owner-campaign-report',
      to: ownerAlertAddress(),
      from,
      ...mail,
      dedupeKey: `campaign:${String(campaign._id)}:${dedupeSuffix}`,
      refType: 'campaign',
      refId: campaign._id,
    });
  } catch (error) {
    // A report is a courtesy. It must never interfere with the send itself.
    logger.warn('mail.campaign_report_failed', { campaignId: String(campaign._id), error: error instanceof Error ? error.message : String(error) });
  }
}

const isDuplicateOnly = (error: unknown) => {
  const writeErrors = (error as { writeErrors?: Array<{ code?: number; err?: { code?: number } }> }).writeErrors;
  if (writeErrors?.length) return writeErrors.every((entry) => (entry.code ?? entry.err?.code) === 11000);
  return (error as { code?: number }).code === 11000;
};

/**
 * Builds the recipient list a chunk at a time, remembering where it got to. A
 * restart continues from the cursor, and the unique index on campaign + address
 * makes re-inserting any row from an interrupted chunk harmless.
 */
export async function prepareCampaignChunk(campaign: any, settings: MailSettingsRecord): Promise<{ done: boolean; added: number }> {
  const filter = {
    ...buildAudienceQuery(campaign.audience, settings),
    // The list is a snapshot of who qualified when sending started.
    createdAt: { $lte: campaign.startedAt },
    ...(campaign.prepareCursor ? { _id: { $gt: campaign.prepareCursor } } : {}),
  };
  const contacts = await MailContact.find(filter)
    .sort({ _id: 1 })
    .limit(PREPARE_CHUNK)
    .select('email firstName lastName unsubscribeToken')
    .lean() as Array<{ _id: unknown; email: string; firstName?: string; lastName?: string; unsubscribeToken: string }>;
  const typed = new Set(typedRecipients(campaign.audience));

  if (!contacts.length) {
    await MailCampaign.updateOne(
      { _id: campaign._id, status: 'preparing' },
      { $set: { status: 'sending', preparedAt: new Date(), updatedAt: new Date() }, $unset: { prepareCursor: 1 } },
    );
    await completeCampaignIfDone(campaign._id);
    return { done: true, added: 0 };
  }

  const now = new Date();
  const rows = contacts.map((contact) => {
    const urls = newsletterUrls(contact.unsubscribeToken);
    return {
      kind: 'campaign',
      templateKey: 'campaign',
      campaignId: campaign._id,
      contactId: contact._id,
      to: contact.email,
      ...(typed.has(contact.email) ? { typedIn: true } : {}),
      refType: 'campaign',
      refId: campaign._id,
      status: 'queued',
      nextAttemptAt: now,
      vars: {
        firstName: contact.firstName || '',
        lastName: contact.lastName || '',
        email: contact.email,
        unsubscribeUrl: urls.unsubscribeUrl,
        oneClickUrl: urls.oneClickUrl,
      },
      expireAt: new Date(now.getTime() + CAMPAIGN_MAIL_RETENTION_MS),
      createdAt: now,
      updatedAt: now,
    };
  });
  try {
    await MailMessage.insertMany(rows, { ordered: false });
  } catch (error) {
    if (!isDuplicateOnly(error)) throw error;
  }
  await MailCampaign.updateOne(
    { _id: campaign._id, status: 'preparing' },
    { $set: { prepareCursor: contacts[contacts.length - 1]._id, updatedAt: new Date() } },
  );
  await recountCampaign(campaign._id);
  return { done: false, added: rows.length };
}
