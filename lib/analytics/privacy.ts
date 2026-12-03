import connectDB from '@/lib/mongodb';
import { logger } from '@/lib/logger';
import AnalyticsEvent from '@/models/AnalyticsEvent';
import AnalyticsPageview from '@/models/AnalyticsPageview';
import AnalyticsRecording from '@/models/AnalyticsRecording';
import AnalyticsSession from '@/models/AnalyticsSession';
import AnalyticsVisitor from '@/models/AnalyticsVisitor';
import Order from '@/models/Order';
import { resetStorageCache } from '@/lib/analytics/storage';

/** Deletes visits and everything recorded in them. Their orders keep where they came from, but not who. */
export async function forgetSessions(sessionIds: string[]) {
  await connectDB();
  if (!sessionIds.length) return { sessions: 0, pageviews: 0, events: 0, recordings: 0 };
  const [sessions, pageviews, events, recordings] = await Promise.all([
    AnalyticsSession.deleteMany({ _id: { $in: sessionIds } }),
    AnalyticsPageview.deleteMany({ sessionId: { $in: sessionIds } }),
    AnalyticsEvent.deleteMany({ sessionId: { $in: sessionIds } }),
    AnalyticsRecording.deleteMany({ sessionId: { $in: sessionIds } }),
  ]);
  await Order.updateMany({ 'attribution.sessionId': { $in: sessionIds } }, { $unset: { 'attribution.sessionId': 1, 'attribution.visitorId': 1 } });
  resetStorageCache();
  return { sessions: sessions.deletedCount, pageviews: pageviews.deletedCount, events: events.deletedCount, recordings: recordings.deletedCount };
}

/** A visitor's right to be forgotten: by their browser's id, or the email they ordered with. */
export async function forgetVisitor({ visitorId, email }: { visitorId?: string; email?: string }) {
  await connectDB();
  const visitors = await AnalyticsVisitor.find({ $or: [...(visitorId ? [{ _id: visitorId }] : []), ...(email ? [{ email }] : [])] }).select('_id').lean<Array<{ _id: string }>>();
  const ids = [...new Set([...visitors.map((visitor) => visitor._id), ...(visitorId ? [visitorId] : [])])];
  const sessionIds = (await AnalyticsSession.find({ visitorId: { $in: ids } }).select('_id').lean<Array<{ _id: string }>>()).map((session) => session._id);
  const removed = await forgetSessions(sessionIds);
  const visitorsRemoved = await AnalyticsVisitor.deleteMany({ _id: { $in: ids } });
  await Order.updateMany({ 'attribution.visitorId': { $in: ids } }, { $unset: { 'attribution.sessionId': 1, 'attribution.visitorId': 1 } });
  logger.info('analytics.visitor_forgotten', { visitors: visitorsRemoved.deletedCount, sessions: removed.sessions });
  return { ...removed, visitors: visitorsRemoved.deletedCount };
}
