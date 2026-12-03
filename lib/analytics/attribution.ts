import { logger } from '@/lib/logger';
import AnalyticsSession from '@/models/AnalyticsSession';
import AnalyticsVisitor from '@/models/AnalyticsVisitor';
import Order from '@/models/Order';

type Ids = { visitorId?: string; sessionId?: string };
type Customer = { email?: string; firstName?: string; lastName?: string };

/**
 * Credits an order to the visit that placed it. Runs inside checkout, so it
 * never throws: a missing or broken analytics record only means the order
 * shows as unattributed.
 */
export async function attributeOrder(orderId: unknown, orderNumber: string, ids: Ids | undefined, customer?: Customer) {
  if (!ids?.sessionId) return;
  try {
    const session: any = await AnalyticsSession.findById(ids.sessionId).lean();
    // A remembered visitor's id has to match its visit, so nobody can claim another shopper's.
    if (!session || (session.consent === 'full' && session.visitorId !== ids.visitorId)) return;
    const visitor: any = session.consent === 'full' ? await AnalyticsVisitor.findById(session.visitorId).lean() : null;
    const pick = (source: Record<string, unknown>, keys: string[]) => Object.fromEntries(keys.filter((key) => source?.[key] !== undefined && source?.[key] !== null).map((key) => [key, source[key]]));
    const attribution = {
      visitorId: session.visitorId,
      sessionId: session._id,
      consent: session.consent,
      ...pick(session, ['channel', 'source', 'medium', 'campaign', 'term', 'content', 'referrerHost', 'clickIds', 'device', 'browser', 'os', 'inApp', 'country', 'region', 'city']),
      ...(session.entryPath ? { landingPath: session.entryPath } : {}),
      sessionStartedAt: session.startedAt,
      ...(visitor?.firstTouch ? { firstTouch: visitor.firstTouch, visitorSessions: visitor.sessions, firstSeenAt: visitor.firstSeenAt } : {}),
      at: new Date(),
    };
    // The first attempt's visit keeps the credit if payment is retried later.
    await Order.updateOne({ _id: orderId, 'attribution.sessionId': { $exists: false } }, { $set: { attribution } });
    await AnalyticsSession.updateOne({ _id: session._id }, { $addToSet: { orderNumbers: orderNumber } });
    if (visitor) {
      const name = [customer?.firstName, customer?.lastName].filter(Boolean).join(' ').slice(0, 200);
      await AnalyticsVisitor.updateOne({ _id: visitor._id }, {
        $addToSet: { orderNumbers: orderNumber },
        ...(customer?.email ? { $set: { email: customer.email.toLowerCase(), ...(name ? { name } : {}) } } : {}),
      });
    }
  } catch (error) {
    logger.warn('analytics.attribution_failed', { orderNumber, error: error instanceof Error ? error.message : String(error) });
  }
}
