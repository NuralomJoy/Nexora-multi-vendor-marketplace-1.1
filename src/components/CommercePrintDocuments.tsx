import React from 'react';
import { Printer, X } from 'lucide-react';

export interface InvoiceSnapshot {
  brand?: string;
  tagline?: string;
  invoiceNumber: string;
  orderNumber: string;
  orderDate: string;
  customerName: string;
  phone: string;
  address: string;
  paymentMethod: string;
  paymentStatus: string;
  orderStatus: string;
  courierName?: string;
  trackingNumber?: string;
  subtotal: number;
  discountAmount: number;
  deliveryCharge: number;
  totalAmount: number;
  codAmount: number;
  items: Array<{
    name: string;
    storeName?: string;
    variant: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }>;
}

export interface ParcelStickerData {
  orderId: number;
  orderNumber: string;
  courierName: string;
  trackingNumber: string;
  consignmentId?: string;
  senderName: string;
  senderAddress: string;
  receiverName: string;
  receiverPhone: string;
  receiverAddress: string;
  codAmount: number;
  paymentMethod: string;
  orderStatus: string;
  createdAt: string;
}

export function SimpleBarcodeSvg({ value, height = 42 }: { value: string; height?: number }) {
  const clean = String(value || 'NEXORA').toUpperCase();
  const bars: Array<{ x: number; w: number }> = [];
  let cursor = 4;
  for (let i = 0; i < clean.length; i++) {
    const code = clean.charCodeAt(i);
    for (let b = 0; b < 4; b++) {
      const bit = (code >> b) & 1;
      const w = bit ? 3 : 1.5;
      bars.push({ x: cursor, w });
      cursor += w + (bit ? 1.5 : 2.5);
    }
  }
  const width = Math.max(120, cursor + 4);
  return (
    <div className="inline-flex flex-col items-center">
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className="max-w-full"
        aria-label={`Barcode ${clean}`}
      >
        <rect x={0} y={0} width={width} height={height} fill="#FFFFFF" />
        {bars.map((bar, idx) => (
          <rect key={idx} x={bar.x} y={2} width={bar.w} height={height - 4} fill="#0B1F3A" />
        ))}
      </svg>
      <span className="font-mono text-[10px] tracking-[0.18em] text-[#0B1F3A] mt-0.5">{clean}</span>
    </div>
  );
}

function bdt(amount: number): string {
  return `৳${Math.round(Number(amount || 0)).toLocaleString('en-BD')}`;
}

export function PrintableInvoiceModal({
  invoice,
  onClose,
}: {
  invoice: InvoiceSnapshot;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-start justify-center overflow-y-auto p-3 sm:p-6 print:static print:bg-white print:p-0">
      <div className="bg-white text-[#101828] rounded-2xl shadow-2xl w-full max-w-3xl overflow-hidden print:shadow-none print:rounded-none print:max-w-none">
        <div className="flex items-center justify-between px-4 sm:px-6 py-3 bg-[#0B1F3A] text-white print:hidden">
          <div className="text-sm font-bold">A4 Invoice Preview — {invoice.invoiceNumber}</div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="px-3.5 py-2 rounded-lg bg-[#2563EB] hover:bg-blue-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print / Save PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg hover:bg-white/10 text-white cursor-pointer"
              aria-label="Close invoice"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-6 sm:p-10 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-200 pb-5">
            <div>
              <h1 className="text-2xl font-extrabold tracking-tight text-[#0B1F3A]">
                {invoice.brand || 'NEXORA Bangladesh'}
              </h1>
              <p className="text-xs text-slate-500 mt-0.5">
                {invoice.tagline || 'Shop Smart. Sell More. Grow Together.'}
              </p>
              <p className="text-xs text-slate-500 mt-2">Dhaka, Bangladesh · Multi-Vendor Marketplace</p>
            </div>
            <div className="sm:text-right space-y-1">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-400">Tax / Order Invoice</div>
              <div className="font-mono text-sm font-bold text-[#1746A2]">{invoice.invoiceNumber}</div>
              <div className="text-xs text-slate-600">Order: <span className="font-mono font-semibold">{invoice.orderNumber}</span></div>
              <div className="text-xs text-slate-500">Date: {invoice.orderDate}</div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div className="rounded-xl border border-slate-200 p-4 space-y-1">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Bill & Ship To</div>
              <div className="font-bold text-sm text-[#0B1F3A]">{invoice.customerName}</div>
              <div className="font-mono text-slate-700">{invoice.phone}</div>
              <div className="text-slate-600 leading-relaxed">{invoice.address}</div>
            </div>
            <div className="rounded-xl border border-slate-200 p-4 space-y-1.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Payment & Dispatch</div>
              <div className="flex justify-between">
                <span className="text-slate-500">Payment Method</span>
                <span className="font-semibold uppercase">{invoice.paymentMethod}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Payment Status</span>
                <span className="font-semibold capitalize">{invoice.paymentStatus.replace(/_/g, ' ')}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Courier</span>
                <span className="font-semibold">{invoice.courierName || 'Not Assigned'}</span>
              </div>
              {invoice.trackingNumber && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Tracking</span>
                  <span className="font-mono font-semibold">{invoice.trackingNumber}</span>
                </div>
              )}
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3">Product & Seller</th>
                  <th className="py-2.5 px-3">Variant</th>
                  <th className="py-2.5 px-3 text-right">Qty</th>
                  <th className="py-2.5 px-3 text-right">Unit Price</th>
                  <th className="py-2.5 px-3 text-right">Line Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {invoice.items.map((it, idx) => (
                  <tr key={idx}>
                    <td className="py-2.5 px-3">
                      <div className="font-semibold text-[#0B1F3A]">{it.name}</div>
                      {it.storeName && <div className="text-[11px] text-slate-500">Seller: {it.storeName}</div>}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600">{it.variant || 'Standard'}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums">{it.quantity}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums">{bdt(it.unitPrice)}</td>
                    <td className="py-2.5 px-3 text-right font-semibold tabular-nums">{bdt(it.lineTotal)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-6 pt-2">
            <div>
              <SimpleBarcodeSvg value={invoice.orderNumber} height={44} />
            </div>
            <div className="w-full sm:w-64 space-y-1.5 text-xs">
              <div className="flex justify-between text-slate-600">
                <span>Subtotal</span>
                <span className="tabular-nums font-medium">{bdt(invoice.subtotal)}</span>
              </div>
              {invoice.discountAmount > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <span>Discount</span>
                  <span className="tabular-nums font-medium">-{bdt(invoice.discountAmount)}</span>
                </div>
              )}
              <div className="flex justify-between text-slate-600">
                <span>Delivery Charge</span>
                <span className="tabular-nums font-medium">{bdt(invoice.deliveryCharge)}</span>
              </div>
              <div className="flex justify-between text-sm font-extrabold text-[#0B1F3A] border-t border-slate-200 pt-2">
                <span>Total Amount</span>
                <span className="tabular-nums">{bdt(invoice.totalAmount)}</span>
              </div>
              {invoice.codAmount > 0 && (
                <div className="flex justify-between text-xs font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 mt-2">
                  <span>COD Due on Delivery</span>
                  <span className="tabular-nums">{bdt(invoice.codAmount)}</span>
                </div>
              )}
            </div>
          </div>

          <p className="text-[11px] text-center text-slate-400 border-t border-slate-100 pt-4">
            Thank you for shopping with NEXORA Bangladesh. Keep this invoice for returns and warranty verification.
          </p>
        </div>
      </div>
    </div>
  );
}

export function PrintableStickerModal({
  sticker,
  onClose,
}: {
  sticker: ParcelStickerData;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 print:static print:bg-white print:p-0">
      <div className="bg-white text-[#101828] rounded-2xl shadow-2xl w-full max-w-md overflow-hidden print:shadow-none print:rounded-none">
        <div className="flex items-center justify-between px-4 py-3 bg-[#0B1F3A] text-white print:hidden">
          <div className="text-sm font-bold">Parcel Sticker (4×6 Thermal)</div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-blue-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Label
            </button>
            <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/10 text-white cursor-pointer" aria-label="Close sticker">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-5">
          <div className="border-2 border-[#0B1F3A] rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between border-b-2 border-[#0B1F3A] pb-2.5">
              <div>
                <div className="text-lg font-extrabold tracking-tight text-[#0B1F3A]">NEXORA</div>
                <div className="text-[10px] text-slate-500 uppercase tracking-wider">Parcel Dispatch Label</div>
              </div>
              <div className="text-right">
                <div className="text-xs font-bold text-[#1746A2] uppercase">{sticker.courierName}</div>
                <div className="font-mono text-[11px] font-semibold">{sticker.orderNumber}</div>
              </div>
            </div>

            <div className="text-xs border-b border-dashed border-slate-300 pb-2.5">
              <div className="text-[10px] font-bold uppercase text-slate-400">From (Sender)</div>
              <div className="font-semibold text-[#0B1F3A]">{sticker.senderName}</div>
              <div className="text-slate-600">{sticker.senderAddress}</div>
            </div>

            <div className="text-xs border-b-2 border-[#0B1F3A] pb-3 space-y-0.5">
              <div className="text-[10px] font-bold uppercase text-slate-400">Deliver To (Receiver)</div>
              <div className="text-base font-extrabold text-[#0B1F3A]">{sticker.receiverName}</div>
              <div className="font-mono text-sm font-bold text-[#1746A2]">{sticker.receiverPhone}</div>
              <div className="text-slate-700 leading-snug">{sticker.receiverAddress}</div>
            </div>

            <div className="flex items-center justify-between bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
              <div className="text-[11px] font-bold uppercase text-slate-500">
                {sticker.codAmount > 0 ? 'Cash On Delivery' : 'Prepaid / Verified'}
              </div>
              <div className="text-lg font-extrabold tabular-nums text-[#0B1F3A]">
                {sticker.codAmount > 0 ? bdt(sticker.codAmount) : '৳0 (PAID)'}
              </div>
            </div>

            <div className="pt-1 text-center">
              <SimpleBarcodeSvg value={sticker.trackingNumber || sticker.orderNumber} height={50} />
              {sticker.consignmentId && (
                <div className="text-[10px] font-mono text-slate-500 mt-1">
                  Consignment ID: {sticker.consignmentId}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
