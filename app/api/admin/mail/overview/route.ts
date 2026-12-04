import { NextRequest } from 'next/server';
import connectDB from '@/lib/mongodb';
import MailCampaign from '@/models/MailCampaign';
import MailContact from '@/models/MailContact';
import MailMessage from '@/models/MailMessage';
import { requireAdmin } from '@/lib/adminAuth';
import { handleApiError, success } from '@/lib/api';
import { recountCampaign } from '@/lib/mail/campaigns';
import { getMailSettings, marketingSender, transactionalSender } from '@/lib/mail/settings';
import { isTransportConfigured } from '@/lib/mail/transport';
import { isServerless } from '@/lib/env';
import { wakeMailWorker } from '@/lib/mail/wake';

const WORKER_STALE_MS = 2 * 60_000;

export async function GET(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    await connectDB();
    // With no background worker (serverless), the queue moves while someone
    // watches it here, as well as whenever new mail is queued.
    const onDemand = isServerless();
    if (onDemand) wakeMailWorker();
    const settings = await getMailSettings();
    const since = new Date(Date.now() - 7 * 24 * 60 * 60_000);
    const [active, messageGroups, deliveryGroups, contactGroups, held, heldOldest, attention] = await Promise.all([
      MailCampaign.find({ status: { $in: ['scheduled', 'preparing', 'sending', 'paused'] } }).sort({ startedAt: -1 }).limit(10).select('name status counters scheduledAt pauseReason pauseMessage resumeAt').lean(),
      MailMessage.aggregate([{ $match: { createdAt: { $gte: since }, kind: { $ne: 'test' } } }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
      MailMessage.aggregate([{ $match: { createdAt: { $gte: since }, kind: { $ne: 'test' }, deliveryStatus: { $exists: true } } }, { $group: { _id: '$deliveryStatus', count: { $sum: 1 } } }]),
      MailContact.aggregate([{ $group: { _id: { status: '$status', consent: '$consent' }, count: { $sum: 1 } } }]),
      MailMessage.countDocuments({ kind: 'transactional', status: { $in: ['queued', 'sending'] } }),
      MailMessage.findOne({ kind: 'transactional', status: 'queued' }).sort({ createdAt: 1 }).select('createdAt lastError').lean(),
      MailMessage.countDocuments({ kind: 'transactional', status: { $in: ['failed', 'unknown'] } }),
    ]);
    const running = await Promise.all((active as any[]).map(async (campaign) => ({
      ...campaign,
      counters: ['preparing', 'sending', 'paused'].includes(campaign.status) ? await recountCampaign(campaign._id) : campaign.counters,
    })));
    const tally = (groups: Array<{ _id: string; count: number }>) => Object.fromEntries(groups.map((group) => [group._id, group.count]));
    const contacts = { subscribed: 0, optedIn: 0, buyerOnly: 0, noConsent: 0, pending: 0, unsubscribed: 0, bounced: 0, complained: 0, invalid: 0, total: 0 };
    for (const { _id, count } of contactGroups as Array<{ _id: { status: string; consent: string }; count: number }>) {
      contacts.total += count;
      if (_id.status === 'subscribed') {
        contacts.subscribed += count;
        if (_id.consent === 'opted_in') contacts.optedIn += count;
        else if (_id.consent === 'buyer_only') contacts.buyerOnly += count;
        else contacts.noConsent += count;
      } else if (_id.status in contacts) {
        contacts[_id.status as keyof typeof contacts] += count;
      }
    }
    const heartbeat = settings.workerHeartbeatAt ? new Date(settings.workerHeartbeatAt).getTime() : 0;
    return success({
      health: {
        storageError: settings.storageError ?? null,
        apiKey: isTransportConfigured(),
        transactionalSender: transactionalSender(settings),
        marketingSender: marketingSender(settings),
        workerHeartbeatAt: settings.workerHeartbeatAt ?? null,
        workerHealthy: onDemand ? Boolean(process.env.CRON_SECRET?.trim()) : Date.now() - heartbeat < WORKER_STALE_MS,
        workerMode: onDemand ? 'on-demand' : 'background',
        webhookSecret: Boolean(process.env.RESEND_WEBHOOK_SECRET?.trim()),
        lastWebhookAt: settings.lastWebhookAt ?? null,
        cronSecret: Boolean(process.env.CRON_SECRET?.trim()),
        postalAddress: Boolean(settings.postalAddress?.trim()),
        lastSyncAt: settings.lastSyncAt ?? null,
        quota: settings.quota ?? null,
        emergencyStop: settings.emergencyStop,
        emergencyStopAt: settings.emergencyStopAt ?? null,
        emergencyStopBy: settings.emergencyStopBy ?? null,
      },
      running,
      last7Days: { ...tally(messageGroups), delivery: tally(deliveryGroups) },
      contacts,
      orderMail: { held, oldestHeldAt: (heldOldest as any)?.createdAt ?? null, lastError: (heldOldest as any)?.lastError ?? null, attention },
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return handleApiError(error, 'admin.mail.overview_failed'); }
}
