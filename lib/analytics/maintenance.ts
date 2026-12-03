import { logger } from '@/lib/logger';
import connectDB from '@/lib/mongodb';
import AnalyticsEvent from '@/models/AnalyticsEvent';
import AnalyticsPageview from '@/models/AnalyticsPageview';
import AnalyticsRecording from '@/models/AnalyticsRecording';
import AnalyticsSession from '@/models/AnalyticsSession';
import AnalyticsSettings from '@/models/AnalyticsSettings';
import AnalyticsSpend from '@/models/AnalyticsSpend';
import AnalyticsVisitor from '@/models/AnalyticsVisitor';
import { ensureGeoDatabase } from '@/lib/analytics/geo';
import { getAnalyticsSettings } from '@/lib/analytics/settings';
import { replayBytesUsed, resetStorageCache } from '@/lib/analytics/storage';

const DAY_MS = 24 * 60 * 60_000;
const CLEANUP_EVERY_MS = 60 * 60_000;
const GEO_EVERY_MS = DAY_MS;

export async function ensureAnalyticsIndexes() {
  await connectDB();
  // createCollection and ensureIndexes aren't cached like init(), so a database
  // that refused them once can succeed on the next run.
  await Promise.all([AnalyticsSession, AnalyticsPageview, AnalyticsEvent, AnalyticsVisitor, AnalyticsRecording, AnalyticsSpend, AnalyticsSettings].map(async (model) => {
    await model.createCollection();
    await model.ensureIndexes();
  }));
}

/** Removes data older than each kind's retention, and the oldest recordings once they pass their space limit. */
export async function runAnalyticsCleanup(now = new Date()) {
  await connectDB();
  const settings = await getAnalyticsSettings({ fresh: true });
  const before = (days: number) => new Date(now.getTime() - days * DAY_MS);
  const [events, pageviews, sessions, visitors, recordings] = await Promise.all([
    AnalyticsEvent.deleteMany({ at: { $lt: before(settings.eventsDays) } }),
    AnalyticsPageview.deleteMany({ startedAt: { $lt: before(settings.sessionsDays) } }),
    AnalyticsSession.deleteMany({ startedAt: { $lt: before(settings.sessionsDays) } }),
    AnalyticsVisitor.deleteMany({ lastSeenAt: { $lt: before(settings.sessionsDays) } }),
    AnalyticsRecording.deleteMany({ createdAt: { $lt: before(settings.replayDays) } }),
  ]);
  if (recordings.deletedCount) {
    await AnalyticsSession.updateMany({ hasReplay: true, startedAt: { $lt: before(settings.replayDays) } }, { $set: { hasReplay: false, replayBytes: 0 } });
  }

  // Over the limit, whole visits are removed, oldest recorded first, until a
  // tenth of the space is free, so new visits can be recorded again. Only as
  // many as that takes: a recent recording is the one most worth keeping.
  let trimmed = 0;
  const cap = settings.replayStorageMb * 1024 * 1024;
  let used = await replayBytesUsed(true);
  while (used > cap * 0.9) {
    const oldest = await AnalyticsRecording.aggregate<{ _id: string; bytes: number }>([
      { $group: { _id: '$sessionId', bytes: { $sum: '$size' }, first: { $min: '$createdAt' } } },
      { $sort: { first: 1 } },
      { $limit: 500 },
    ]).allowDiskUse(true);
    if (!oldest.length) break;
    const ids: string[] = [];
    let freed = 0;
    for (const session of oldest) {
      if (used - freed <= cap * 0.9) break;
      ids.push(session._id);
      freed += session.bytes;
    }
    const removed = await AnalyticsRecording.deleteMany({ sessionId: { $in: ids } });
    await AnalyticsSession.updateMany({ _id: { $in: ids } }, { $set: { hasReplay: false, replayBytes: 0 } });
    trimmed += removed.deletedCount;
    used = await replayBytesUsed(true);
  }
  resetStorageCache();
  await AnalyticsSettings.updateOne({ key: 'default' }, { $set: { lastCleanupAt: now } });
  const removed = { events: events.deletedCount, pageviews: pageviews.deletedCount, sessions: sessions.deletedCount, visitors: visitors.deletedCount, recordings: recordings.deletedCount + trimmed };
  if (Object.values(removed).some(Boolean)) logger.info('analytics.cleanup', removed);
  return removed;
}

const state: { started: boolean; timers: NodeJS.Timeout[] } = { started: false, timers: [] };

export function startAnalyticsMaintenance() {
  if (state.started || process.env.ANALYTICS_MAINTENANCE_ENABLED === '0') return;
  state.started = true;
  const cleanup = () => runAnalyticsCleanup().catch((error) => logger.error('analytics.cleanup_failed', { error: error instanceof Error ? error.message : String(error) }));
  const prepare = () => ensureAnalyticsIndexes().catch((error) => logger.error('analytics.indexes_failed', { error: error instanceof Error ? error.message : String(error) }));
  void prepare();
  void ensureGeoDatabase();
  const later = setTimeout(() => { void cleanup(); }, 60_000);
  const hourly = setInterval(() => { void prepare().then(cleanup); }, CLEANUP_EVERY_MS);
  const daily = setInterval(() => { void ensureGeoDatabase(); }, GEO_EVERY_MS);
  for (const timer of [later, hourly, daily]) timer.unref?.();
  state.timers.push(later, hourly, daily);
}

export function stopAnalyticsMaintenance() {
  state.timers.forEach((timer) => clearTimeout(timer));
  state.timers = [];
  state.started = false;
}
