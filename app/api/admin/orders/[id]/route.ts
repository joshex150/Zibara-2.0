import { NextRequest } from 'next/server';
import { isValidObjectId } from 'mongoose';
import connectDB from '@/lib/mongodb';
import Order from '@/models/Order';
import { currentAdminEmail, requireAdmin } from '@/lib/adminAuth';
import { ApiError, handleApiError, parseJson, success } from '@/lib/api';
import { logger } from '@/lib/logger';
import { applyOrderStatusChange } from '@/lib/mail/orderMail';
import { releaseOrderHolds } from '@/lib/orderSettlement';
import { gatewayLabel } from '@/lib/paymentGateways';
import { reconcilePendingPayments } from '@/lib/paymentReconciliation';
import { adminOrderUpdateSchema } from '@/lib/schemas';

type Context = { params: Promise<{ id: string }> };
async function validId(context: Context) {
  const { id } = await context.params;
  if (!isValidObjectId(id)) throw new ApiError(400, 'Invalid order identifier.', 'VALIDATION_ERROR');
  return id;
}

export async function GET(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    await connectDB();
    const order = await Order.findById(await validId(context)).populate('items.productId').lean();
    if (!order) throw new ApiError(404, 'Order not found.', 'NOT_FOUND');
    return success(order);
  } catch (error) { return handleApiError(error, 'admin.orders.read_failed'); }
}

export async function PUT(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const { archived, orderStatus, notify, resendEmail, statusNote, tracking, ...fields } = await parseJson(request, adminOrderUpdateSchema);
    await connectDB();
    const id = await validId(context);
    // Status changes go through one place, so the email can't be forgotten and
    // the change itself stays atomic.
    if (orderStatus || resendEmail || tracking) {
      const current = await Order.findById(id).select('orderStatus').lean() as { orderStatus?: string } | null;
      if (!current) throw new ApiError(404, 'Order not found.', 'NOT_FOUND');
      await applyOrderStatusChange(id, {
        status: orderStatus ?? String(current.orderStatus),
        notify,
        resend: resendEmail,
        note: statusNote,
        tracking,
        actor: await currentAdminEmail(),
      });
    }
    const update: Record<string, unknown> = { $set: { ...fields, updatedAt: new Date() } };
    if (archived === true) Object.assign(update.$set as object, { archivedAt: new Date() });
    else if (archived === false) update.$unset = { archivedAt: 1 };
    const order = await Order.findByIdAndUpdate(
      id,
      update,
      { returnDocument: 'after', runValidators: true },
    ).populate('items.productId').lean();
    if (!order) throw new ApiError(404, 'Order not found.', 'NOT_FOUND');
    return success(order);
  } catch (error) { return handleApiError(error, 'admin.orders.update_failed'); }
}

/**
 * Deletes an order, but only once it is provably safe to.
 *
 * Two things make deleting an order dangerous, and both are checked rather
 * than assumed. A paid order is the only record tying a gateway transaction to
 * what was bought and shipped, so it is never destroyed. And an order that
 * merely *looks* unpaid is exactly what a missed webhook leaves behind — so
 * the gateway is asked directly before anything is removed, and a delete is
 * refused unless the gateway actually confirms no money arrived.
 */
export async function DELETE(request: NextRequest, context: Context) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    await connectDB();
    const order = await Order.findById(await validId(context));
    if (!order) throw new ApiError(404, 'Order not found.', 'NOT_FOUND');

    if (['paid', 'refunded'].includes(String(order.paymentStatus))) {
      throw new ApiError(409, 'A paid order is the record of a real transaction and cannot be deleted. Archive it instead to take it off this list.', 'ORDER_PAID');
    }

    // Settles the order if the money did in fact arrive, which turns this
    // delete into a recovery rather than a loss.
    const check = await reconcilePendingPayments({ orderNumber: order.orderNumber });
    if (check.settled.length) {
      throw new ApiError(409, `${gatewayLabel(order.paymentMethod)} confirmed this payment just now, so the order has been marked paid instead of deleted.`, 'ORDER_ACTUALLY_PAID');
    }
    const unresolved = check.outcomes.find((outcome) => outcome.status === 'error');
    if (unresolved) {
      throw new ApiError(502, `${gatewayLabel(order.paymentMethod)} could not confirm this order is unpaid (${unresolved.detail}), so nothing was deleted. Try again shortly.`, 'PAYMENT_CHECK_FAILED');
    }

    await releaseOrderHolds(order);
    // Re-checked at the point of removal: reconciliation above can settle the
    // order mid-flight, and a paid order must never be the one that is gone.
    const removed = await Order.deleteOne({ _id: order._id, paymentStatus: { $in: ['pending', 'failed'] } });
    if (!removed.deletedCount) throw new ApiError(409, 'This order changed while it was being checked and was not deleted.', 'ORDER_CHANGED');
    logger.info('admin.order_deleted', { orderNumber: order.orderNumber, paymentStatus: order.paymentStatus, paymentMethod: order.paymentMethod });
    return success({ deleted: true, orderNumber: order.orderNumber });
  } catch (error) { return handleApiError(error, 'admin.orders.delete_failed'); }
}
