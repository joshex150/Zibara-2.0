import { Types } from 'mongoose';
import { ApiError } from '@/lib/api';
import { ownerAlertAddress } from '@/lib/email';
import { logger } from '@/lib/logger';
import { gatewayLabel } from '@/lib/paymentGateways';
import connectDB from '@/lib/mongodb';
import CustomOrder from '@/models/CustomOrder';
import MailMessage from '@/models/MailMessage';
import Order from '@/models/Order';
import type { MailAutomationKey } from '@/models/MailSettings';
import { normalizeEmail } from '@/lib/mail/contacts';
import { enqueueMail, recordSkippedMail } from '@/lib/mail/queue';
import type { OrderMailData } from '@/lib/mail/render/order';
import { getMailSettings, transactionalSender, type MailSettingsRecord } from '@/lib/mail/settings';
import { buildTemplateMail, loadTemplateContent } from '@/lib/mail/templates';

export const RECEIPT_SWEEP_WINDOW_MS = 48 * 60 * 60_000;
const STATUS_SWEEP_WINDOW_MS = 7 * 24 * 60 * 60_000;
// Gives a request that is mid-way through queueing its own email time to finish
// before the sweep steps in.
const STATUS_SWEEP_GRACE_MS = 60_000;

export const ORDER_STATUS_TEMPLATES: Record<string, { template: string; automation: MailAutomationKey }> = {
  processing: { template: 'order-processing', automation: 'orderProcessing' },
  shipped: { template: 'order-shipped', automation: 'orderShipped' },
  delivered: { template: 'order-delivered', automation: 'orderDelivered' },
  cancelled: { template: 'order-cancelled', automation: 'orderCancelled' },
};

export const CUSTOM_ORDER_STATUS_TEMPLATES: Record<string, { template: string; automation: MailAutomationKey }> = {
  contacted: { template: 'custom-order-contacted', automation: 'customContacted' },
  in_progress: { template: 'custom-order-in-progress', automation: 'customInProgress' },
  completed: { template: 'custom-order-completed', automation: 'customCompleted' },
  cancelled: { template: 'custom-order-cancelled', automation: 'customCancelled' },
};

export type StatusEmailDecision = { send: boolean; reason?: string };

/**
 * Whether a status change should email the customer. `notify` is admin's choice
 * from the order dialog and can override the defaults in either direction,
 * except that "pending" has no email to send.
 */
export function decideStatusEmail(input: {
  hasTemplate: boolean;
  automationOn: boolean;
  paid: boolean;
  hasEmail: boolean;
  notify?: boolean;
}): StatusEmailDecision {
  if (!input.hasTemplate) return { send: false };
  if (!input.hasEmail) return { send: false, reason: 'No valid customer email on this order.' };
  if (input.notify === true) return { send: true };
  if (input.notify === false) return { send: false, reason: 'Admin chose not to email the customer.' };
  if (!input.paid) return { send: false, reason: 'Order has not been paid.' };
  if (!input.automationOn) return { send: false, reason: 'This email is switched off in Mail Settings.' };
  return { send: true };
}

type OrderDoc = any;

export function orderMailData(order: OrderDoc, note?: string): OrderMailData {
  return {
    orderNumber: order.orderNumber,
    customer: {
      firstName: order.customer?.firstName || 'there',
      lastName: order.customer?.lastName || '',
      email: order.customer?.email,
    },
    items: (order.items || []).map((item: any) => ({
      name: item.name, quantity: item.quantity, price: item.price, discount: item.discount, size: item.size, color: item.color,
    })),
    total: order.total,
    currency: order.currency,
    currencyDigits: order.currencyDigits,
    paymentMethod: gatewayLabel(order.paymentMethod),
    tracking: order.tracking,
    note,
  };
}

const isPaid = (order: OrderDoc) => ['paid', 'refunded'].includes(String(order.paymentStatus));

/**
 * Queues the order confirmation and owner alert for a paid order. Safe to call
 * any number of times, from anywhere, because each email has its own dedupe
 * key. An order that already has a receipt from before this queue existed is
 * left alone, since no key exists to catch that repeat.
 */
export async function enqueueOrderReceipt(order: OrderDoc): Promise<void> {
  if (order.receiptSentAt) return;
  const settings = await getMailSettings();
  const email = normalizeEmail(order.customer?.email);
  const receiptKey = `order:${String(order._id)}:receipt`;

  if (email) {
    if (settings.automation.orderConfirmed) {
      const content = await loadTemplateContent('order-confirmed');
      const mail = buildTemplateMail('order-confirmed', { order: orderMailData(order) }, content);
      await enqueueMail({
        templateKey: 'order-confirmed',
        to: email,
        from: transactionalSender(settings),
        replyTo: settings.replyTo || undefined,
        ...mail,
        dedupeKey: receiptKey,
        refType: 'order',
        refId: order._id,
      });
    } else {
      await recordSkippedMail({ templateKey: 'order-confirmed', to: email, dedupeKey: receiptKey, reason: 'This email is switched off in Mail Settings.', refType: 'order', refId: order._id });
    }
  }

  // Independent of the customer's email: one failing never affects the other.
  if (settings.automation.ownerOrderAlert) {
    const content = await loadTemplateContent('owner-order-alert');
    const mail = buildTemplateMail('owner-order-alert', {
      alert: {
        orderNumber: order.orderNumber,
        customer: order.customer,
        items: orderMailData(order).items,
        total: order.total,
        currency: order.currency,
        currencyDigits: order.currencyDigits,
        couponCode: order.couponCode,
        express: order.express,
        paymentMethod: gatewayLabel(order.paymentMethod),
        createdAt: order.createdAt,
      },
    }, content);
    await enqueueMail({
      templateKey: 'owner-order-alert',
      to: ownerAlertAddress(),
      from: transactionalSender(settings),
      ...mail,
      dedupeKey: `order:${String(order._id)}:owner-alert`,
      refType: 'order',
      refId: order._id,
    });
  }
}

type StatusEntry = { _id: unknown; status: string; note?: string; resend?: boolean };

async function queueOrderStatusEntry(order: OrderDoc, entry: StatusEntry, settings: MailSettingsRecord) {
  const mapping = ORDER_STATUS_TEMPLATES[entry.status];
  const email = normalizeEmail(order.customer?.email);
  if (!mapping || !email) {
    await Order.updateOne({ _id: order._id, 'statusHistory._id': entry._id }, { $set: { 'statusHistory.$.notifyState': 'none' } });
    return;
  }
  const content = await loadTemplateContent(mapping.template);
  const mail = buildTemplateMail(mapping.template, { order: orderMailData(order, entry.note) }, content);
  const base = `order:${String(order._id)}:status:${entry.status}`;
  const { created } = await enqueueMail({
    templateKey: mapping.template,
    to: email,
    from: transactionalSender(settings),
    replyTo: settings.replyTo || undefined,
    ...mail,
    // One email per status per order, so flipping back and forth can't repeat
    // it. Only an explicit "send again" gets a key of its own.
    dedupeKey: entry.resend ? `${base}:resend:${String(entry._id)}` : base,
    refType: 'order',
    refId: order._id,
  });
  await Order.updateOne(
    { _id: order._id, 'statusHistory._id': entry._id },
    { $set: { 'statusHistory.$.notifyState': created ? 'queued' : 'duplicate' } },
  );
}

export type OrderStatusChange = {
  status: string;
  notify?: boolean;
  resend?: boolean;
  note?: string;
  tracking?: { carrier?: string; number?: string; url?: string };
  actor?: string;
};

/**
 * Changes an order's status and emails the customer if that's due.
 *
 * The change and a "this still needs emailing" marker are written in one atomic
 * update, and only match when the status really is changing. That gives the two
 * guarantees: two admins can't both trigger the email, and a crash right after
 * the write still gets the email, because the sweep finds the marker.
 */
export async function applyOrderStatusChange(orderId: string, change: OrderStatusChange) {
  await connectDB();
  const before = await Order.findById(orderId).lean() as OrderDoc;
  if (!before) throw new ApiError(404, 'Order not found.', 'NOT_FOUND');
  const settings = await getMailSettings();
  const now = new Date();
  const mapping = ORDER_STATUS_TEMPLATES[change.status];
  const trackingSet = change.tracking ? { tracking: change.tracking } : {};
  const changing = before.orderStatus !== change.status;

  if (!changing && !change.resend) {
    if (!change.tracking) return { order: before, changed: false };
    const order = await Order.findByIdAndUpdate(orderId, { $set: { ...trackingSet, updatedAt: now } }, { returnDocument: 'after', runValidators: true }).lean();
    return { order, changed: false };
  }

  const decision = decideStatusEmail({
    hasTemplate: Boolean(mapping),
    automationOn: mapping ? Boolean(settings.automation[mapping.automation]) : false,
    paid: isPaid(before),
    hasEmail: Boolean(normalizeEmail(before.customer?.email)),
    notify: change.resend ? true : change.notify,
  });
  const entry = {
    _id: new Types.ObjectId(),
    status: change.status,
    from: before.orderStatus,
    at: now,
    actor: change.actor,
    note: change.note,
    resend: Boolean(change.resend),
    notifyState: decision.send ? 'pending' : 'none',
    notifyReason: decision.reason,
  };

  const order = await Order.findOneAndUpdate(
    changing ? { _id: orderId, orderStatus: { $ne: change.status } } : { _id: orderId },
    { $set: { orderStatus: change.status, updatedAt: now, ...trackingSet }, $push: { statusHistory: entry } },
    { returnDocument: 'after', runValidators: true },
  ).lean() as OrderDoc;
  if (!order) return { order: await Order.findById(orderId).lean(), changed: false };

  if (decision.send) {
    try {
      await queueOrderStatusEntry(order, entry, settings);
    } catch (error) {
      // The status change itself stands. The sweep retries from the marker.
      logger.error('mail.order_status_queue_failed', { orderNumber: order.orderNumber, status: change.status, error: error instanceof Error ? error.message : String(error) });
    }
  } else if (decision.reason && mapping && normalizeEmail(order.customer?.email)) {
    await recordSkippedMail({
      templateKey: mapping.template,
      to: normalizeEmail(order.customer.email) as string,
      dedupeKey: `order:${String(order._id)}:status:${change.status}:skip:${String(entry._id)}`,
      reason: decision.reason,
      refType: 'order',
      refId: order._id,
    }).catch(() => undefined);
  }
  return { order, changed: changing };
}

function customOrderVars(order: OrderDoc) {
  return { firstName: order.firstName, lastName: order.lastName, email: order.email, itemType: String(order.itemType || '').toLowerCase() };
}

async function queueCustomOrderMail(order: OrderDoc, template: string, dedupeKey: string, settings: MailSettingsRecord, note?: string) {
  const content = await loadTemplateContent(template);
  const mail = buildTemplateMail(template, { vars: customOrderVars(order), note }, content);
  return enqueueMail({
    templateKey: template,
    to: normalizeEmail(order.email) as string,
    from: transactionalSender(settings),
    replyTo: settings.replyTo || undefined,
    ...mail,
    dedupeKey,
    refType: 'custom-order',
    refId: order._id,
  });
}

export async function enqueueCustomOrderReceived(order: OrderDoc): Promise<void> {
  const email = normalizeEmail(order.email);
  if (!email) return;
  const settings = await getMailSettings();
  const dedupeKey = `custom-order:${String(order._id)}:received`;
  if (settings.automation.customReceived) {
    await queueCustomOrderMail(order, 'custom-order-received', dedupeKey, settings);
  } else {
    await recordSkippedMail({ templateKey: 'custom-order-received', to: email, dedupeKey, reason: 'This email is switched off in Mail Settings.', refType: 'custom-order', refId: order._id });
  }
}

async function queueCustomStatusEntry(order: OrderDoc, entry: StatusEntry, settings: MailSettingsRecord) {
  const mapping = CUSTOM_ORDER_STATUS_TEMPLATES[entry.status];
  if (!mapping || !normalizeEmail(order.email)) {
    await CustomOrder.updateOne({ _id: order._id, 'statusHistory._id': entry._id }, { $set: { 'statusHistory.$.notifyState': 'none' } });
    return;
  }
  const base = `custom-order:${String(order._id)}:status:${entry.status}`;
  const { created } = await queueCustomOrderMail(order, mapping.template, entry.resend ? `${base}:resend:${String(entry._id)}` : base, settings, entry.note);
  await CustomOrder.updateOne(
    { _id: order._id, 'statusHistory._id': entry._id },
    { $set: { 'statusHistory.$.notifyState': created ? 'queued' : 'duplicate' } },
  );
}

/** The same guarantees as applyOrderStatusChange, for custom orders. */
export async function applyCustomOrderStatusChange(orderId: string, change: Omit<OrderStatusChange, 'tracking'>) {
  await connectDB();
  const before = await CustomOrder.findById(orderId).lean() as OrderDoc;
  if (!before) throw new ApiError(404, 'Custom order not found.', 'NOT_FOUND');
  const settings = await getMailSettings();
  const now = new Date();
  const mapping = CUSTOM_ORDER_STATUS_TEMPLATES[change.status];
  const changing = before.status !== change.status;
  if (!changing && !change.resend) return { order: before, changed: false };

  const decision = decideStatusEmail({
    hasTemplate: Boolean(mapping),
    automationOn: mapping ? Boolean(settings.automation[mapping.automation]) : false,
    // There's no payment on a custom order request.
    paid: true,
    hasEmail: Boolean(normalizeEmail(before.email)),
    notify: change.resend ? true : change.notify,
  });
  const entry = {
    _id: new Types.ObjectId(),
    status: change.status,
    from: before.status,
    at: now,
    actor: change.actor,
    note: change.note,
    resend: Boolean(change.resend),
    notifyState: decision.send ? 'pending' : 'none',
    notifyReason: decision.reason,
  };

  const order = await CustomOrder.findOneAndUpdate(
    changing ? { _id: orderId, status: { $ne: change.status } } : { _id: orderId },
    { $set: { status: change.status, updatedAt: now }, $push: { statusHistory: entry } },
    { returnDocument: 'after', runValidators: true },
  ).lean() as OrderDoc;
  if (!order) return { order: await CustomOrder.findById(orderId).lean(), changed: false };

  if (decision.send) {
    try {
      await queueCustomStatusEntry(order, entry, settings);
    } catch (error) {
      logger.error('mail.custom_order_status_queue_failed', { customOrderId: String(order._id), status: change.status, error: error instanceof Error ? error.message : String(error) });
    }
  } else if (decision.reason && mapping && normalizeEmail(order.email)) {
    await recordSkippedMail({
      templateKey: mapping.template,
      to: normalizeEmail(order.email) as string,
      dedupeKey: `custom-order:${String(order._id)}:status:${change.status}:skip:${String(entry._id)}`,
      reason: decision.reason,
      refType: 'custom-order',
      refId: order._id,
    }).catch(() => undefined);
  }
  return { order, changed: changing };
}

/**
 * Catches email that should have been queued but wasn't, because a server died
 * at exactly the wrong moment. Bounded by time on purpose: the first deploy must
 * not email customers about orders from months ago.
 */
export async function sweepOrderMail(now = new Date()): Promise<{ receipts: number; statuses: number }> {
  let receipts = 0;
  let statuses = 0;
  const settings = await getMailSettings();

  const owedReceipts = await Order.find({
    paymentStatus: 'paid',
    paymentMethod: { $ne: 'test' },
    paidAt: { $gte: new Date(now.getTime() - RECEIPT_SWEEP_WINDOW_MS) },
    receiptSentAt: { $exists: false },
  }).limit(50).lean() as OrderDoc[];
  for (const order of owedReceipts) {
    try {
      await enqueueOrderReceipt(order);
      receipts += 1;
    } catch (error) {
      logger.error('mail.receipt_sweep_failed', { orderNumber: order.orderNumber, error: error instanceof Error ? error.message : String(error) });
    }
  }

  const window = { notifyState: 'pending', at: { $gte: new Date(now.getTime() - STATUS_SWEEP_WINDOW_MS), $lte: new Date(now.getTime() - STATUS_SWEEP_GRACE_MS) } };

  const ordersWithPending = await Order.find({ statusHistory: { $elemMatch: window } }).limit(50).lean() as OrderDoc[];
  for (const order of ordersWithPending) {
    for (const entry of order.statusHistory || []) {
      if (entry.notifyState !== 'pending') continue;
      try {
        // The status has moved on since, so that news is out of date.
        if (order.orderStatus !== entry.status && !entry.resend) {
          await Order.updateOne({ _id: order._id, 'statusHistory._id': entry._id }, { $set: { 'statusHistory.$.notifyState': 'superseded' } });
        } else {
          await queueOrderStatusEntry(order, entry, settings);
          statuses += 1;
        }
      } catch (error) {
        logger.error('mail.status_sweep_failed', { orderNumber: order.orderNumber, error: error instanceof Error ? error.message : String(error) });
      }
    }
  }

  const customWithPending = await CustomOrder.find({ statusHistory: { $elemMatch: window } }).limit(50).lean() as OrderDoc[];
  for (const order of customWithPending) {
    for (const entry of order.statusHistory || []) {
      if (entry.notifyState !== 'pending') continue;
      try {
        if (order.status !== entry.status && !entry.resend) {
          await CustomOrder.updateOne({ _id: order._id, 'statusHistory._id': entry._id }, { $set: { 'statusHistory.$.notifyState': 'superseded' } });
        } else {
          await queueCustomStatusEntry(order, entry, settings);
          statuses += 1;
        }
      } catch (error) {
        logger.error('mail.custom_status_sweep_failed', { customOrderId: String(order._id), error: error instanceof Error ? error.message : String(error) });
      }
    }
  }

  return { receipts, statuses };
}

export async function listOrderEmails(refType: 'order' | 'custom-order', refId: string) {
  await connectDB();
  return MailMessage.find({ refType, refId })
    .sort({ createdAt: -1 })
    .limit(50)
    .select('templateKey to subject status deliveryStatus skipReason lastError sentAt createdAt dedupeKey')
    .lean();
}
