import React, { useEffect, useState } from 'react';
import { CheckCircle2, Copy, Eye, MapPin, Package, Receipt, Truck, User as UserIcon, X } from 'lucide-react';
import { apiFetch, formatBDT } from '../lib/api.ts';
import { type AppLanguage, localizeStatus } from '../lib/i18n.ts';
import type { Order } from '../types.ts';

interface AdminOrderDetailModalProps {
  order: Order | null;
  lang: AppLanguage;
  canManageOrders: boolean;
  onClose: () => void;
  onReload: (silent?: boolean) => Promise<void>;
  onNotify: (msg: string) => void;
  onViewReceipt?: (title: string, url: string) => void;
}

export function AdminOrderDetailModal({
  order,
  lang,
  canManageOrders,
  onClose,
  onReload,
  onNotify,
  onViewReceipt,
}: AdminOrderDetailModalProps) {
  const isBn = lang === 'bn';
  const [orderStatus, setOrderStatus] = useState(order?.order_status || 'pending');
  const [paymentStatus, setPaymentStatus] = useState(order?.payment_status || 'pending');
  const [courierName, setCourierName] = useState(order?.courier_name || '');
  const [trackingNumber, setTrackingNumber] = useState(order?.tracking_number || '');
  const [shipmentStatus, setShipmentStatus] = useState(order?.shipment_status || 'pending');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (order) {
      setOrderStatus(order.order_status);
      setPaymentStatus(order.payment_status);
      setCourierName(order.courier_name || '');
      setTrackingNumber(order.tracking_number || '');
      setShipmentStatus(order.shipment_status || 'pending');
    }
  }, [order]);

  useEffect(() => {
    if (!order) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [order, onClose]);

  if (!order) return null;

  const handleSaveStatusAndCourier = async () => {
    setSaving(true);
    try {
      const promises: Promise<unknown>[] = [];
      if (orderStatus !== order.order_status || paymentStatus !== order.payment_status) {
        promises.push(
          apiFetch(`/admin/orders/${order.id}`, {
            method: 'PATCH',
            body: JSON.stringify({ orderStatus, paymentStatus }),
          })
        );
      }
      if (
        courierName !== (order.courier_name || '') ||
        trackingNumber !== (order.tracking_number || '') ||
        shipmentStatus !== (order.shipment_status || 'pending')
      ) {
        promises.push(
          apiFetch(`/admin/courier/orders/${order.id}`, {
            method: 'PUT',
            body: JSON.stringify({
              courierName: courierName.trim(),
              trackingNumber: trackingNumber.trim(),
              deliveryCharge: Number(order.delivery_charge || 0),
              shipmentStatus,
            }),
          })
        );
      }
      if (promises.length === 0) {
        onNotify(isBn ? 'কোনো পরিবর্তন নেই।' : 'No changes to save.');
        setSaving(false);
        return;
      }
      await Promise.all(promises);
      onNotify(`${order.order_number} ${isBn ? 'আপডেট হয়েছে।' : 'updated.'}`);
      await onReload(true);
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update order.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#020817]/80 backdrop-blur-md animate-nx-fade-up"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-order-detail-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-2xl bg-[#0B1739] border border-white/15 shadow-[0_24px_80px_rgba(0,0,0,0.65)] text-slate-100">
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 px-6 py-4 bg-[#0B1739]/95 backdrop-blur-xl border-b border-white/10">
          <div>
            <div className="flex items-center gap-2.5">
              <h2 id="admin-order-detail-title" className="font-display font-bold text-lg text-white">
                {order.order_number}
              </h2>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase bg-[#0066FF]/20 text-[#38BDF8] border border-[#0066FF]/30">
                {localizeStatus(order.order_status, lang)}
              </span>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase bg-white/10 text-slate-200 border border-white/10">
                {order.payment_method.toUpperCase()} · {localizeStatus(order.payment_status, lang)}
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
              {isBn ? 'অর্ডার তারিখ:' : 'Placed:'} {order.created_at}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close order details"
            className="w-9 h-9 rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 flex items-center justify-center text-slate-300 hover:text-white cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5 text-xs">
          {/* Customer & Shipping */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl bg-white/[0.04] border border-white/10 space-y-2">
              <p className="font-semibold text-white flex items-center gap-1.5">
                <UserIcon className="w-3.5 h-3.5 text-[#38BDF8]" />
                <span>{isBn ? 'কাস্টমার তথ্য' : 'Customer Information'}</span>
              </p>
              <p className="font-bold text-sm text-white">{order.customer_name}</p>
              <div className="flex items-center gap-2 text-slate-300">
                <span className="font-mono">{order.phone}</span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(order.phone);
                    onNotify('Phone copied.');
                  }}
                  className="text-[#38BDF8] hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <Copy className="w-3 h-3" />
                  <span>Copy</span>
                </button>
              </div>
              <p className="text-slate-400 flex items-start gap-1.5 pt-1">
                <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                <span>
                  {order.full_address}, {order.upazila}, {order.district}, {order.division}
                </span>
              </p>
              {order.delivery_instructions && (
                <p className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-lg px-2.5 py-1.5">
                  Note: {order.delivery_instructions}
                </p>
              )}
            </div>

            <div className="p-4 rounded-xl bg-white/[0.04] border border-white/10 space-y-2">
              <p className="font-semibold text-white flex items-center gap-1.5">
                <Receipt className="w-3.5 h-3.5 text-[#A855F7]" />
                <span>{isBn ? 'পেমেন্ট ও ভেরিফিকেশন' : 'Payment & Totals'}</span>
              </p>
              <div className="grid grid-cols-2 gap-y-1.5 text-slate-300 tabular-nums">
                <span>Subtotal:</span>
                <span className="text-right font-semibold text-white">{formatBDT(order.subtotal)}</span>
                <span>Delivery Charge:</span>
                <span className="text-right font-semibold text-white">{formatBDT(order.delivery_charge)}</span>
                {(order.discount_amount > 0 || (order.loyalty_discount || 0) > 0) && (
                  <>
                    <span>Discounts {order.coupon_code ? `(${order.coupon_code})` : ''}:</span>
                    <span className="text-right font-semibold text-emerald-400">
                      -{formatBDT((order.discount_amount || 0) + (order.loyalty_discount || 0))}
                    </span>
                  </>
                )}
                <span className="pt-1.5 border-t border-white/10 font-bold text-white">Total BDT:</span>
                <span className="pt-1.5 border-t border-white/10 text-right font-display font-bold text-sm text-[#38BDF8]">
                  {formatBDT(order.total_amount)}
                </span>
              </div>
              {order.bkash_tx_id && (
                <p className="text-[11px] text-slate-300 font-mono pt-1">
                  TrxID: <strong className="text-white">{order.bkash_tx_id}</strong>
                  {order.bkash_sender_number ? ` · From: ${order.bkash_sender_number}` : ''}
                </p>
              )}
              {order.payment_receipt_url && onViewReceipt && (
                <button
                  type="button"
                  onClick={() => onViewReceipt(`Receipt — ${order.order_number}`, order.payment_receipt_url || '')}
                  className="mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0066FF]/20 hover:bg-[#0066FF]/30 border border-[#0066FF]/40 text-[#38BDF8] font-semibold cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>View Payment Receipt</span>
                </button>
              )}
            </div>
          </div>

          {/* Line Items */}
          <div className="rounded-xl bg-white/[0.04] border border-white/10 overflow-hidden">
            <div className="px-4 py-3 border-b border-white/10 font-semibold text-white flex items-center gap-2">
              <Package className="w-4 h-4 text-[#38BDF8]" />
              <span>{isBn ? 'অর্ডারকৃত পণ্যসমূহ' : `Ordered Items (${order.items?.length || 0})`}</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-white/[0.03] text-slate-400 border-b border-white/10">
                  <tr>
                    <th className="p-3">Product</th>
                    <th className="p-3">Variant</th>
                    <th className="p-3 text-right">Qty × Price</th>
                    <th className="p-3 text-right">Commission</th>
                    <th className="p-3 text-right">Line Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {(order.items || []).length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-4 text-center text-slate-400">
                        Line-item details unavailable.
                      </td>
                    </tr>
                  ) : (
                    (order.items || []).map((item) => (
                      <tr key={item.id}>
                        <td className="p-3 font-medium text-white">{item.product_name}</td>
                        <td className="p-3 text-slate-300">{item.variant_label}</td>
                        <td className="p-3 text-right tabular-nums text-slate-300">
                          {item.quantity} × {formatBDT(item.unit_price)}
                        </td>
                        <td className="p-3 text-right tabular-nums text-[#38BDF8]">{formatBDT(item.commission_amount)}</td>
                        <td className="p-3 text-right tabular-nums font-bold text-white">{formatBDT(item.line_total)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Admin Status & Manual Courier Editor */}
          {canManageOrders && (
            <div className="p-4 rounded-xl bg-white/[0.04] border border-white/10 space-y-3">
              <p className="font-semibold text-white flex items-center gap-1.5">
                <Truck className="w-4 h-4 text-emerald-400" />
                <span>{isBn ? 'অর্ডার স্ট্যাটাস ও কুরিয়ার নিয়ন্ত্রণ' : 'Update Order Status & Manual Courier'}</span>
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Order Status</label>
                  <select
                    value={orderStatus}
                    onChange={(e) => setOrderStatus(e.target.value as Order['order_status'])}
                    className="w-full px-3 py-2 rounded-xl bg-[#050D25] border border-white/15 text-slate-100"
                  >
                    {['pending', 'confirmed', 'processing', 'shipped', 'out_for_delivery', 'delivered', 'cancelled', 'returned'].map((st) => (
                      <option key={st} value={st}>
                        {localizeStatus(st, lang)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Payment Status</label>
                  <select
                    value={paymentStatus}
                    onChange={(e) => setPaymentStatus(e.target.value as Order['payment_status'])}
                    className="w-full px-3 py-2 rounded-xl bg-[#050D25] border border-white/15 text-slate-100"
                  >
                    {['pending', 'under_review', 'verified', 'rejected', 'failed', 'refund_pending', 'refunded'].map((st) => (
                      <option key={st} value={st}>
                        {localizeStatus(st, lang)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Courier Company</label>
                  <input
                    value={courierName}
                    onChange={(e) => setCourierName(e.target.value)}
                    placeholder="e.g. Steadfast / Pathao / RedX"
                    className="w-full px-3 py-2 rounded-xl bg-[#050D25] border border-white/15 text-slate-100 placeholder:text-slate-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Tracking Number</label>
                  <input
                    value={trackingNumber}
                    onChange={(e) => setTrackingNumber(e.target.value)}
                    placeholder="Tracking ID"
                    className="w-full px-3 py-2 rounded-xl bg-[#050D25] border border-white/15 text-slate-100 font-mono placeholder:text-slate-500"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-slate-400">Shipment Stage:</span>
                  <select
                    value={shipmentStatus}
                    onChange={(e) => setShipmentStatus(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg bg-[#050D25] border border-white/15 text-slate-100"
                  >
                    <option value="pending">Pending</option>
                    <option value="packed">Packed</option>
                    <option value="picked_up">Picked Up</option>
                    <option value="in_transit">In Transit</option>
                    <option value="out_for_delivery">Out for Delivery</option>
                    <option value="delivered">Delivered</option>
                    <option value="returned">Returned</option>
                    <option value="cancelled">Cancelled</option>
                    <option value="failed">Failed</option>
                  </select>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 font-semibold cursor-pointer"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleSaveStatusAndCourier}
                    className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-gradient-to-r from-[#0066FF] to-[#2563EB] hover:brightness-110 text-white font-semibold shadow-[0_8px_24px_rgba(0,102,255,0.35)] cursor-pointer disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>{saving ? 'Saving...' : 'Save Order Updates'}</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
