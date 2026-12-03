'use client';

import { useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Archive, ArchiveRestore, ArrowLeft, Eye, Package, RefreshCw, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { formatMoney } from '@/lib/money';
import PageLoadingState from '@/components/PageLoadingState';
import { cloudinaryThumb } from '@/lib/cloudinaryUrl';
import StatusChangeDialog, { type StatusChangeResult } from '@/components/admin/mail/StatusChangeDialog';
import OrderEmailHistory from '@/components/admin/mail/OrderEmailHistory';

interface Order {
  _id: string;
  orderNumber: string;
  customer: {
    firstName: string;
    lastName: string;
    email: string;
    phone?: string;
    address?: string;
    city?: string;
    state?: string;
    country?: string;
    zipCode?: string;
    instagram?: string;
  };
  total: number;
  currency?: string;
  currencyDigits?: number;
  orderStatus: string;
  paymentStatus: string;
  paymentMethod?: string;
  archivedAt?: string;
  createdAt: string;
  items: any[];
  tracking?: { carrier?: string; number?: string; url?: string };
}

const ORDER_STATUS_LABELS: Record<string, string> = { pending: 'Pending', processing: 'Processing', shipped: 'Shipped', delivered: 'Delivered', cancelled: 'Cancelled' };

const METHOD_LABELS: Record<string, string> = { paystack: 'Paystack', flutterwave: 'Flutterwave', test: 'Test Checkout' };
// Money moved for these, so the order is a financial record, not a list entry.
const isPaid = (order: Order) => ['paid', 'refunded'].includes(order.paymentStatus);

export default function AdminOrdersPage() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all');
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [reconciling, setReconciling] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  // Holds the id of the order whose Delete button is armed, so a destructive
  // click always takes two.
  const [confirmingDelete, setConfirmingDelete] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [pendingStatus, setPendingStatus] = useState('');
  const [savingStatus, setSavingStatus] = useState(false);
  const money = (amount: number, order: Order) => `${formatMoney(amount, order.currency || 'USD', order.currencyDigits)} ${order.currency || 'USD'}`;

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.push('/admin/login');
    } else if (status === 'authenticated') {
      fetchOrders(showArchived);
    }
  }, [status, router, showArchived]);

  const fetchOrders = async (archived = showArchived) => {
    try {
      const res = await fetch(`/api/admin/orders${archived ? '?archived=1' : ''}`);
      const data = await res.json();

      if (data.success) {
        setOrders(data.data);
      }
    } catch (error) {
      console.error('Error fetching orders:', error);
    } finally {
      setLoading(false);
    }
  };

  // Paid orders are archived rather than deleted — the record of a real sale
  // is kept, it just leaves the working list.
  const setArchived = async (order: Order, archived: boolean) => {
    try {
      const res = await fetch(`/api/admin/orders/${order._id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ archived }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'Could not update this order.');
      toast.success(archived ? `${order.orderNumber} archived` : `${order.orderNumber} restored`);
      setSelectedOrder(null);
      await fetchOrders();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not update this order.');
    }
  };

  // The server re-checks with the gateway before removing anything, so this
  // refuses on an order that turns out to have been paid.
  const deleteOrder = async (order: Order) => {
    setDeleting(true);
    try {
      const res = await fetch(`/api/admin/orders/${order._id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'Could not delete this order.');
      toast.success(`${order.orderNumber} deleted`);
      setSelectedOrder(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not delete this order.');
    } finally {
      setDeleting(false);
      setConfirmingDelete('');
      await fetchOrders();
    }
  };

  // Asks the gateways what actually happened to every unpaid order and marks
  // the ones that were really paid. Recovers a payment the gateway confirmed
  // but whose webhook and redirect both failed to report back.
  const reconcilePayments = async () => {
    setReconciling(true);
    try {
      const res = await fetch('/api/admin/orders/reconcile', { method: 'POST' });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'Payment re-check failed.');
      const { checked, remaining, settled } = data.data as { checked: number; remaining: number; settled: string[] };
      const more = remaining ? ` ${remaining} more to check — run this again.` : '';
      if (settled.length) {
        toast.success(`${settled.length} payment${settled.length === 1 ? '' : 's'} recovered: ${settled.join(', ')}.${more}`);
        await fetchOrders();
      } else {
        toast.success(checked ? `Checked ${checked} unpaid order${checked === 1 ? '' : 's'} — none had been paid.${more}` : 'No unpaid orders to check.');
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Payment re-check failed.');
    } finally {
      setReconciling(false);
    }
  };

  const updateOrderStatus = async (orderId: string, status: string, choice: StatusChangeResult) => {
    setSavingStatus(true);
    try {
      const res = await fetch(`/api/admin/orders/${orderId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderStatus: status, ...choice }),
      });
      const updated = await res.json();
      if (!res.ok || !updated.success) throw new Error(updated.error || 'Failed to update order status');
      fetchOrders();
      if (selectedOrder && selectedOrder._id === orderId) setSelectedOrder(updated.data);
      setPendingStatus('');
      toast.success(choice.notify ? 'Order updated and customer email queued' : 'Order updated');
    } catch (error) {
      console.error('Error updating order:', error);
      toast.error(error instanceof Error ? error.message : 'Failed to update order status');
    } finally {
      setSavingStatus(false);
    }
  };

  const filteredOrders = orders.filter(order => {
    if (filter === 'all') return true;
    if (filter === 'pending') return order.orderStatus === 'pending';
    if (filter === 'processing') return order.orderStatus === 'processing';
    if (filter === 'shipped') return order.orderStatus === 'shipped';
    if (filter === 'delivered') return order.orderStatus === 'delivered';
    return true;
  });

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'pending':
        return 'bg-zibara-gold/15 text-zibara-gold';
      case 'processing':
        return 'bg-sky-900/30 text-sky-200';
      case 'shipped':
        return 'bg-fuchsia-900/30 text-fuchsia-200';
      case 'delivered':
        return 'bg-zibara-olive/30 text-[#c8cc8a]';
      case 'cancelled':
        return 'bg-zibara-crimson/25 text-red-300';
      default:
        return 'bg-zibara-cream/5 text-zibara-cream/90';
    }
  };

  const getPaymentStatusColor = (status: string) => {
    switch (status) {
      case 'paid':
        return 'bg-zibara-olive/30 text-[#c8cc8a]';
      case 'pending':
        return 'bg-zibara-gold/15 text-zibara-gold';
      case 'failed':
        return 'bg-zibara-crimson/25 text-red-300';
      default:
        return 'bg-zibara-cream/5 text-zibara-cream/90';
    }
  };

  if (status === 'loading' || loading) {
    return <PageLoadingState label="Loading admin orders" />;
  }

  if (!session) {
    return null;
  }

  return (
    <div className="min-h-screen bg-zibara-black text-zibara-cream scroll-mt-32 flex flex-col pt-24 md:pt-28">
      <div className="max-w-7xl mx-auto px-4 py-8 w-full flex-1 flex flex-col">
        {/* Header */}
        <div className="flex items-center gap-3 md:gap-4 mb-6 md:mb-8">
          <Link
            href="/admin"
            className="p-2 bg-zibara-deep hover:bg-zibara-cream/10 transition-colors shrink-0"
          >
            <ArrowLeft size={18} className="md:w-5 md:h-5 text-zibara-cream" />
          </Link>
          <div>
            <h1 className="text-xl sm:text-2xl md:text-3xl font-bold text-zibara-cream uppercase tracking-wider">
              Orders
            </h1>
            <p className="text-zibara-cream/75 text-xs md:text-sm mt-1">
              Manage customer orders
            </p>
          </div>
          <button
            onClick={reconcilePayments}
            disabled={reconciling}
            title="Ask Paystack and Flutterwave what happened to unpaid orders, and mark any that were really paid"
            className="ml-auto flex shrink-0 items-center gap-2 bg-zibara-crimson px-3 py-2 text-xs font-semibold text-zibara-cream transition-colors hover:bg-zibara-blood disabled:opacity-60 md:px-4 md:text-sm"
          >
            <RefreshCw size={15} className={reconciling ? 'animate-spin' : ''} />
 <span className="hidden sm:inline">{reconciling ? 'Checking payments…' : 'Re-check payments'}</span>
          </button>
        </div>

        {/* Filters */}
        <div className="mb-4 md:mb-6 flex gap-2 flex-wrap">
          <button
            onClick={() => setFilter('all')}
            className={`px-3 md:px-4 py-1.5 md:py-2  font-medium text-xs md:text-sm ${
              filter === 'all'
                ? 'bg-zibara-crimson text-zibara-cream'
                : 'bg-zibara-deep text-zibara-cream/75 hover:bg-zibara-cream/10'
            }`}
          >
            All ({orders.length})
          </button>
          <button
            onClick={() => setFilter('pending')}
            className={`px-3 md:px-4 py-1.5 md:py-2  font-medium text-xs md:text-sm ${
              filter === 'pending'
                ? 'bg-zibara-crimson text-zibara-cream'
                : 'bg-zibara-deep text-zibara-cream/75 hover:bg-zibara-cream/10'
            }`}
          >
            Pending ({orders.filter(o => o.orderStatus === 'pending').length})
          </button>
          <button
            onClick={() => setFilter('processing')}
            className={`px-3 md:px-4 py-1.5 md:py-2  font-medium text-xs md:text-sm ${
              filter === 'processing'
                ? 'bg-zibara-crimson text-zibara-cream'
                : 'bg-zibara-deep text-zibara-cream/75 hover:bg-zibara-cream/10'
            }`}
          >
            Processing ({orders.filter(o => o.orderStatus === 'processing').length})
          </button>
          <button
            onClick={() => setFilter('shipped')}
            className={`px-3 md:px-4 py-1.5 md:py-2  font-medium text-xs md:text-sm ${
              filter === 'shipped'
                ? 'bg-zibara-crimson text-zibara-cream'
                : 'bg-zibara-deep text-zibara-cream/75 hover:bg-zibara-cream/10'
            }`}
          >
            Shipped ({orders.filter(o => o.orderStatus === 'shipped').length})
          </button>
          <button
            onClick={() => setFilter('delivered')}
            className={`px-3 md:px-4 py-1.5 md:py-2  font-medium text-xs md:text-sm ${
              filter === 'delivered'
                ? 'bg-zibara-crimson text-zibara-cream'
                : 'bg-zibara-deep text-zibara-cream/75 hover:bg-zibara-cream/10'
            }`}
          >
            Delivered ({orders.filter(o => o.orderStatus === 'delivered').length})
          </button>
          <button
            onClick={() => { setShowArchived(!showArchived); setFilter('all'); setLoading(true); }}
            className={`ml-auto flex items-center gap-1.5 px-3 md:px-4 py-1.5 md:py-2  font-medium text-xs md:text-sm ${
              showArchived
                ? 'bg-zibara-crimson text-zibara-cream'
                : 'bg-zibara-deep text-zibara-cream/75 hover:bg-zibara-cream/10'
            }`}
          >
            <Archive size={14} />
            {showArchived ? 'Viewing archived' : 'Archived'}
          </button>
        </div>

        {/* Orders */}
        {filteredOrders.length === 0 ? (
          <div className="border border-zibara-cream/10 bg-zibara-deep p-8 md:p-12 text-center flex-1 flex flex-col items-center justify-center">
            <Package className="w-10 h-10 md:w-12 md:h-12 mx-auto text-zibara-cream/60 mb-3 md:mb-4" />
            <p className="text-base md:text-lg text-zibara-cream mb-3 md:mb-4">No orders found</p>
            <p className="text-xs md:text-sm text-zibara-cream/80">Orders will appear here once customers start purchasing</p>
          </div>
        ) : (
          <>
            {/* Mobile Card View */}
            <div className="md:hidden space-y-3">
              {filteredOrders.map((order) => (
                <div key={order._id} className="bg-zibara-deep shadow-md p-4">
                  <div className="flex justify-between items-start mb-3">
                    <div>
                      <p className="text-xs font-bold text-zibara-cream">{order.orderNumber}</p>
                      <p className="text-[10px] text-zibara-cream/65">{order.customer.firstName} {order.customer.lastName}</p>
                    </div>
                    <p className="text-sm font-bold text-zibara-cream">{money(order.total, order)}</p>
                  </div>
                  <div className="flex items-center gap-2 mb-3">
                    <span className={`px-2 py-0.5 text-[10px] font-semibold rounded-full ${getStatusColor(order.orderStatus)}`}>
                      {order.orderStatus.toUpperCase()}
                    </span>
                    <span className={`px-2 py-0.5 text-[10px] font-semibold rounded-full ${getPaymentStatusColor(order.paymentStatus)}`}>
                      {order.paymentStatus.toUpperCase()}
                    </span>
                    <span className="text-[10px] text-zibara-cream/55 ml-auto">
                      {new Date(order.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                  <button
                    aria-label={`View order ${order.orderNumber}`}
                    onClick={() => setSelectedOrder(order)}
                    className="w-full bg-zibara-crimson text-zibara-cream py-2 text-xs font-semibold hover:bg-zibara-blood transition-colors"
                  >
                    View Details
                  </button>
                </div>
              ))}
            </div>

            {/* Desktop Table View */}
            <div className="hidden md:block bg-zibara-deep shadow-md overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead className="bg-zibara-cream/5 border-b">
                    <tr>
                      <th className="px-6 py-3 text-left text-xs font-semibold text-zibara-cream/65 uppercase tracking-wider">
                        Order #
                      </th>
                      <th className="px-6 py-3 text-left text-xs font-semibold text-zibara-cream/65 uppercase tracking-wider">
                        Customer
                      </th>
                      <th className="px-6 py-3 text-left text-xs font-semibold text-zibara-cream/65 uppercase tracking-wider">
                        Total
                      </th>
                      <th className="px-6 py-3 text-left text-xs font-semibold text-zibara-cream/65 uppercase tracking-wider">
                        Status
                      </th>
                      <th className="px-6 py-3 text-left text-xs font-semibold text-zibara-cream/65 uppercase tracking-wider">
                        Payment
                      </th>
                      <th className="px-6 py-3 text-left text-xs font-semibold text-zibara-cream/65 uppercase tracking-wider">
                        Date
                      </th>
                      <th className="px-6 py-3 text-left text-xs font-semibold text-zibara-cream/65 uppercase tracking-wider">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zibara-cream/10">
                    {filteredOrders.map((order) => (
                      <tr key={order._id} className="hover:bg-zibara-cream/5">
                        <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-zibara-cream">
                          {order.orderNumber}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-zibara-cream">
                          {order.customer.firstName} {order.customer.lastName}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm font-semibold text-zibara-cream">
                          {money(order.total, order)}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap">
                          <span className={`px-2 py-1 text-xs font-semibold rounded-full ${getStatusColor(order.orderStatus)}`}>
                            {order.orderStatus.toUpperCase()}
                          </span>
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap">
                          <span className={`px-2 py-1 text-xs font-semibold rounded-full ${getPaymentStatusColor(order.paymentStatus)}`}>
                            {order.paymentStatus.toUpperCase()}
                          </span>
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-zibara-cream/65">
                          {new Date(order.createdAt).toLocaleDateString()}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm">
                          <button
                            aria-label={`View order ${order.orderNumber}`}
                            onClick={() => setSelectedOrder(order)}
                            className="text-zibara-cream hover:text-zibara-cream font-semibold"
                          >
                            View Details
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}

        {/* Order Details Modal */}
        {selectedOrder && (
          <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-2 md:p-4">
            <div className="bg-zibara-deep max-w-3xl w-full max-h-[95vh] overflow-y-auto">
              <div className="p-4 md:p-6 border-b">
                <div className="flex justify-between items-start">
                  <div>
                    <h2 className="text-lg md:text-2xl font-bold text-zibara-cream mb-1 md:mb-2">
                      Order Details
                    </h2>
                    <p className="text-xs md:text-sm text-zibara-cream/65">
                      {selectedOrder.orderNumber}
                    </p>
                  </div>
                  <button
                    onClick={() => setSelectedOrder(null)}
                    className="text-zibara-cream/40 hover:text-zibara-cream/65 text-xl md:text-2xl"
                  >
                    ✕
                  </button>
                </div>
              </div>
              
              <div className="p-4 md:p-6 space-y-4 md:space-y-6">
                {/* Customer Info */}
                <div>
                  <h3 className="font-semibold text-zibara-cream mb-1 md:mb-2 text-sm md:text-base">Customer Information</h3>
                  <div className="text-xs md:text-sm text-zibara-cream/65 space-y-0.5 md:space-y-1 break-words">
                    <p className="font-medium">{selectedOrder.customer.firstName} {selectedOrder.customer.lastName}</p>
                    <p>{selectedOrder.customer.email}</p>
                    {selectedOrder.customer.phone && <p>{selectedOrder.customer.phone}</p>}
                    {selectedOrder.customer.instagram && (
                      <p>
                        <a href={`https://www.instagram.com/${encodeURIComponent(selectedOrder.customer.instagram)}/`} target="_blank" rel="noopener noreferrer" className="text-zibara-cream underline">
                          @{selectedOrder.customer.instagram}
                        </a>
                      </p>
                    )}
                    {selectedOrder.customer.address && (
                      <>
                        <p className="pt-1">{selectedOrder.customer.address}</p>
                        <p>
                          {selectedOrder.customer.city}
                          {selectedOrder.customer.state && `, ${selectedOrder.customer.state}`}
                          {selectedOrder.customer.zipCode && ` ${selectedOrder.customer.zipCode}`}
                        </p>
                        {selectedOrder.customer.country && <p>{selectedOrder.customer.country}</p>}
                      </>
                    )}
                  </div>
                </div>

                {/* Order Status */}
                <div>
                  <h3 className="font-semibold text-zibara-cream mb-1 md:mb-2 text-sm md:text-base">Order Status</h3>
                  <select
                    aria-label="Order status"
                    value={pendingStatus || selectedOrder.orderStatus}
                    onChange={(e) => {
                      if (e.target.value !== selectedOrder.orderStatus) setPendingStatus(e.target.value);
                    }}
                    className="w-full md:w-[148px] px-3 py-2 border border-zibara-cream/10 focus:outline-none focus:ring-2 focus:ring-zibara-gold/50 focus:border-transparent text-sm bg-zibara-deep text-zibara-cream"
                  >
                    <option value="pending">Pending</option>
                    <option value="processing">Processing</option>
                    <option value="shipped">Shipped</option>
                    <option value="delivered">Delivered</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                  {selectedOrder.tracking?.number && (
                    <p className="mt-1 text-xs text-zibara-cream/65">Tracking: {selectedOrder.tracking.carrier ? `${selectedOrder.tracking.carrier} · ` : ''}{selectedOrder.tracking.number}</p>
                  )}
                </div>

                <OrderEmailHistory
                  apiBase={`/api/admin/orders/${selectedOrder._id}`}
                  refreshKey={selectedOrder.orderStatus}
                  canResend={['processing', 'shipped', 'delivered', 'cancelled'].includes(selectedOrder.orderStatus)}
                />

                {/* Items */}
                <div>
                  <h3 className="font-semibold text-zibara-cream mb-1 md:mb-2 text-sm md:text-base">Items</h3>
                  <div className="space-y-2">
                    {selectedOrder.items.map((item, index) => (
                      <div key={index} className="flex items-center gap-2 md:gap-4 p-2 md:p-3 bg-zibara-cream/5 ">
                        {item.image ? (
                          <img
                            src={cloudinaryThumb(item.image, 160)}
                            alt={item.name}
                            className="w-12 h-12 md:w-16 md:h-16 object-cover shrink-0"
                          />
                        ) : (
                          // No photo on the order line: a quiet tile keeps the row aligned.
                          <div aria-hidden="true" className="w-12 h-12 md:w-16 md:h-16 shrink-0 border border-zibara-cream/10 bg-zibara-espresso" />
                        )}
                        <div className="flex-1 min-w-0">
                          <p className="font-medium text-zibara-cream text-xs md:text-base truncate">{item.name}</p>
                          <p className="text-[10px] md:text-sm text-zibara-cream/65">
                            Size: {item.size}
                            {item.color ? ` • ${item.color}` : ''} • Qty: {item.quantity}
                          </p>
                        </div>
                        <p className="font-semibold text-zibara-cream text-xs md:text-base shrink-0">
                          {money(item.price * item.quantity, selectedOrder)}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Total */}
                <div className="border-t pt-3 md:pt-4">
                  <div className="flex justify-between text-base md:text-lg font-bold">
                    <span>Total</span>
                    <span>{money(selectedOrder.total, selectedOrder)}</span>
                  </div>
                </div>

                {/* Remove from the list. A paid order can only be archived —
                    it is the record of a real transaction. Everything else can
                    be deleted, once the gateway confirms no money arrived. */}
                <div className="border-t pt-3 md:pt-4">
                  <h3 className="font-semibold text-zibara-cream mb-2 text-sm md:text-base">Remove this order</h3>
                  {isPaid(selectedOrder) ? (
                    <p className="text-xs text-zibara-cream/65 mb-3">
                      This order was paid, so it is kept as the record of the transaction. Archiving takes it off the working list without deleting it.
                    </p>
                  ) : (
                    <p className="text-xs text-zibara-cream/65 mb-3">
                      Deleting checks with {selectedOrder.paymentMethod ? METHOD_LABELS[selectedOrder.paymentMethod] || selectedOrder.paymentMethod : 'the payment gateway'} first and refuses if the payment actually went through.
                    </p>
                  )}
                  <div className="flex flex-col sm:flex-row gap-2">
                    <button
                      onClick={() => setArchived(selectedOrder, !selectedOrder.archivedAt)}
                      className="flex items-center justify-center gap-2 border border-zibara-cream/20 bg-zibara-deep px-4 py-2.5 text-xs md:text-sm font-semibold text-zibara-cream transition-colors hover:bg-zibara-cream/5"
                    >
                      {selectedOrder.archivedAt ? <><ArchiveRestore size={15} /> Restore</> : <><Archive size={15} /> Archive</>}
                    </button>
                    {!isPaid(selectedOrder) && (
                      confirmingDelete === selectedOrder._id ? (
                        <div className="flex flex-1 flex-col gap-2 sm:flex-row">
                          <button
                            onClick={() => deleteOrder(selectedOrder)}
                            disabled={deleting}
                            className="flex flex-1 items-center justify-center gap-2 bg-zibara-blood px-4 py-2.5 text-xs md:text-sm font-semibold text-zibara-cream transition-colors hover:bg-zibara-blood disabled:opacity-60"
                          >
                            <Trash2 size={15} /> {deleting ? 'Checking payment…' : `Delete ${selectedOrder.orderNumber} permanently`}
                          </button>
                          <button
                            onClick={() => setConfirmingDelete('')}
                            disabled={deleting}
                            className=" border border-zibara-cream/20 bg-zibara-deep px-4 py-2.5 text-xs md:text-sm font-semibold text-zibara-cream/75 disabled:opacity-60"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          onClick={() => setConfirmingDelete(selectedOrder._id)}
                          className="flex items-center justify-center gap-2 border border-red-700/30 px-4 py-2.5 text-xs md:text-sm font-semibold text-red-300 transition-colors hover:bg-zibara-crimson/25"
                        >
                          <Trash2 size={15} /> Delete
                        </button>
                      )
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
      {selectedOrder && pendingStatus && (
        <StatusChangeDialog
          title={`Mark ${selectedOrder.orderNumber} as ${ORDER_STATUS_LABELS[pendingStatus] || pendingStatus}`}
          status={pendingStatus}
          statusLabel={ORDER_STATUS_LABELS[pendingStatus] || pendingStatus}
          apiBase={`/api/admin/orders/${selectedOrder._id}`}
          initialTracking={selectedOrder.tracking}
          showTracking={pendingStatus === 'shipped'}
          saving={savingStatus}
          onCancel={() => setPendingStatus('')}
          onConfirm={(choice) => updateOrderStatus(selectedOrder._id, pendingStatus, choice)}
        />
      )}
    </div>
  );
}
