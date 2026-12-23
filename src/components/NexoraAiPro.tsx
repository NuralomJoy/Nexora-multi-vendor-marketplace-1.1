import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bot,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  ExternalLink,
  Gift,
  Headphones,
  History,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Minus,
  Package,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Send,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  Square,
  Star,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Truck,
  UserCheck,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  AiChatMessage,
  AiChatProductCard,
  AiConversationSummary,
  AiOrderDraft,
  AiOrderRequestRecord,
  AiPaymentGuideItem,
  AppView,
  PaymentMethodConfig,
  SiteSettings,
  User,
} from '../types.ts';
import {
  apiFetch,
  BD_DIVISIONS,
  formatBDT,
  getAuthToken,
  getDistrictsForDivision,
  getGuestSessionId,
  normalizeBdPhoneInput,
} from '../lib/api.ts';
import type { AppLanguage } from '../lib/i18n.ts';
import { realtimeClient } from '../lib/realtime.ts';

interface NexoraAiProProps {
  user: User | null;
  lang: AppLanguage;
  defaultOpen?: boolean;
  recentlyViewedIds?: number[];
  paymentMethods?: PaymentMethodConfig[];
  settings?: SiteSettings;
  onAddProductToCart: (product: { id: number; name: string }) => Promise<void> | void;
  onOpenProduct: (slug: string) => void;
  onNavigate: (view: AppView) => void;
}

interface AgentAvailability {
  onlineCount: number;
  available: boolean;
  agents: Array<{ id: number; name: string; specialty?: string }>;
}

interface AiSessionResponse {
  conversationId: number | null;
  language: 'en' | 'bn';
  languageSelected?: boolean;
  aiPaused?: boolean;
  escalatedTicketId: number | null;
  messages: AiChatMessage[];
  aiConfigured: boolean;
  aiEnabled?: boolean;
  textEnabled?: boolean;
  voiceEnabled?: boolean;
  voiceAutoReadDefault?: boolean;
  reasoningMode?: string;
  responseTone?: string;
  welcomeMessageEn?: string;
  welcomeMessageBn?: string;
  personalizationConsent?: boolean;
  agentAvailability?: AgentAvailability;
}

interface PersonalizedResponse {
  consent: boolean;
  recentlyViewed: AiChatProductCard[];
  recommended: AiChatProductCard[];
  promotions: Array<{ id: number; title: string; subtitle: string; badge_text: string; discount_label: string }>;
  coupons: Array<{
    id: number;
    code: string;
    discount_type: string;
    discount_value: number;
    min_order_amount: number;
    max_discount?: number;
  }>;
}

type PaymentMethodKey = 'cod' | 'bkash' | 'nagad' | 'rocket' | 'bank';

const QUICK_PROMPTS: Record<'en' | 'bn', string[]> = {
  en: [
    'Best earbuds under 3000 BDT',
    'Compare top smartwatches',
    'How do manual payments work?',
    'Track my order parcel',
    'Bhalo backpack suggest koro',
  ],
  bn: [
    '৩০০০ টাকার মধ্যে ভালো ইয়ারবাড দেখাও',
    'স্মার্টওয়াচ তুলনা করো',
    'পেমেন্ট মাধ্যম ও ভেরিফিকেশন নিয়ম',
    'আমার অর্ডার পার্সেল ট্র্যাক করো',
    'ক্যাশ অন ডেলিভারিতে অর্ডার করতে চাই',
  ],
};

const ESCALATION_CATEGORIES = [
  'Order Issue',
  'Payment Verification',
  'Delivery Delay',
  'Return / Refund',
  'Seller / Product Complaint',
  'Account & Security',
  'General Inquiry',
];

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = String(reader.result || '');
      const idx = res.indexOf(',');
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = () => reject(new Error('Failed to read recorded audio.'));
    reader.readAsDataURL(blob);
  });
}

function PaymentGuideCard({
  items,
  aiLang,
  onCopy,
}: {
  items: AiPaymentGuideItem[];
  aiLang: 'en' | 'bn';
  onCopy: (text: string) => void;
}) {
  const [copiedCode, setCopiedCode] = useState('');
  if (!items || items.length === 0) return null;

  return (
    <div className="mt-2.5 rounded-xl border border-[#D0D5DD] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800/75 p-3 space-y-2 text-[11px]">
      <div className="flex items-center gap-1.5 font-bold text-[#0B1F3A] dark:text-white">
        <CreditCard className="w-3.5 h-3.5 text-[#1746A2] dark:text-blue-400" />
        <span>{aiLang === 'bn' ? 'সক্রিয় পেমেন্ট মাধ্যম ও নির্দেশনা' : 'Live Payment Methods & Instructions'}</span>
      </div>
      <div className="space-y-1.5">
        {items.map((pm) => {
          const isBank = pm.code === 'bank';
          let parsedBank: { bankName?: string; branchName?: string; accountTitle?: string; accountNumber?: string; routingNumber?: string } | null = null;
          if (isBank && pm.bank_details) {
            try {
              parsedBank = JSON.parse(pm.bank_details);
            } catch {
              parsedBank = null;
            }
          }
          const displayAccount = parsedBank?.accountNumber || pm.merchant_account || '';
          const copyVal = parsedBank?.accountNumber || pm.merchant_account || parsedBank?.routingNumber || '';
          return (
            <div
              key={pm.code}
              className="rounded-lg bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 p-2 space-y-1"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#101828] dark:text-slate-100">{pm.display_name}</span>
                <span className="text-[10px] font-semibold uppercase text-[#1746A2] dark:text-blue-400">
                  {pm.code === 'cod' ? 'COD' : 'Manual Verify'}
                </span>
              </div>
              {displayAccount && (
                <div className="flex items-center justify-between gap-2 font-mono text-[11px] text-[#344054] dark:text-slate-200 tabular-nums">
                  <span>
                    {pm.account_type ? `${pm.account_type}: ` : ''}
                    {displayAccount}
                  </span>
                  {copyVal && (
                    <button
                      type="button"
                      onClick={() => {
                        onCopy(copyVal);
                        setCopiedCode(pm.code);
                        setTimeout(() => setCopiedCode(''), 1500);
                      }}
                      className="text-[10px] font-sans font-semibold text-[#1746A2] dark:text-blue-400 hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                    >
                      {copiedCode === pm.code ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedCode === pm.code ? 'Copied' : 'Copy'}</span>
                    </button>
                  )}
                </div>
              )}
              {isBank && parsedBank && (
                <p className="text-[10px] text-[#475467] dark:text-slate-300">
                  {[parsedBank.bankName, parsedBank.accountTitle, parsedBank.branchName].filter(Boolean).join(' · ')}
                  {parsedBank.routingNumber ? ` · Routing: ${parsedBank.routingNumber}` : ''}
                </p>
              )}
              {pm.instructions && (
                <p className="text-[10px] text-[#667085] dark:text-slate-400 leading-snug">{pm.instructions}</p>
              )}
            </div>
          );
        })}
      </div>
      <p className="text-[10px] text-amber-800 dark:text-amber-300 flex items-start gap-1 pt-0.5">
        <ShieldCheck className="w-3.5 h-3.5 shrink-0 mt-0.5" />
        <span>
          {aiLang === 'bn'
            ? 'TrxID জমা দিলেই পেমেন্ট স্বয়ংক্রিয়ভাবে ভেরিফাই হয় না — আমাদের টিম ম্যানুয়ালি যাচাই করে নিশ্চিত করবে।'
            : 'Submitting a TrxID does not auto-verify payment. Our admin team manually verifies every transfer.'}
        </span>
      </p>
    </div>
  );
}

function OrderTrackingCard({
  tracking,
  user,
  aiLang,
  onNavigate,
  onActionDone,
}: {
  tracking: NonNullable<AiChatMessage['order_tracking']>;
  user: User | null;
  aiLang: 'en' | 'bn';
  onNavigate: (view: AppView) => void;
  onActionDone: (summary: string) => void;
}) {
  const [activeAction, setActiveAction] = useState<'none' | 'cancel' | 'return' | 'resubmit'>('none');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [returnReason, setReturnReason] = useState('');
  const [resubmitMethod, setResubmitMethod] = useState<PaymentMethodKey>('bkash');
  const [resubmitSender, setResubmitSender] = useState('');
  const [resubmitTrx, setResubmitTrx] = useState('');
  const [resubmitPhone, setResubmitPhone] = useState(user?.phone || '');
  const [resubmitBank, setResubmitBank] = useState('');

  const canCancel = Boolean(tracking.order_id && tracking.can_cancel && user);
  const canReturn = Boolean(tracking.order_id && tracking.can_return && user);
  const canResubmit = Boolean(tracking.order_id && tracking.can_resubmit_payment);

  const handleCancel = async () => {
    if (!tracking.order_id) return;
    setBusy(true);
    setMsg(null);
    try {
      await apiFetch(`/orders/${tracking.order_id}/cancel`, { method: 'POST' });
      const text =
        aiLang === 'bn'
          ? `অর্ডার ${tracking.order_number} সফলভাবে বাতিল করা হয়েছে।`
          : `Order ${tracking.order_number} has been cancelled.`;
      setMsg({ type: 'ok', text });
      setActiveAction('none');
      onActionDone(text);
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof Error ? err.message : 'Unable to cancel order.' });
    } finally {
      setBusy(false);
    }
  };

  const handleReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tracking.order_id || !returnReason.trim()) return;
    setBusy(true);
    setMsg(null);
    try {
      await apiFetch(`/orders/${tracking.order_id}/return`, {
        method: 'POST',
        body: JSON.stringify({ reason: returnReason.trim() }),
      });
      const text =
        aiLang === 'bn'
          ? `অর্ডার ${tracking.order_number}-এর রিটার্ন রিকোয়েস্ট জমা হয়েছে।`
          : `Return request submitted for order ${tracking.order_number}.`;
      setMsg({ type: 'ok', text });
      setReturnReason('');
      setActiveAction('none');
      onActionDone(text);
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof Error ? err.message : 'Unable to request return.' });
    } finally {
      setBusy(false);
    }
  };

  const handleResubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tracking.order_id) return;
    if (resubmitMethod !== 'cod' && !resubmitTrx.trim()) {
      setMsg({ type: 'err', text: aiLang === 'bn' ? 'TrxID লিখুন।' : 'Please enter your Transaction ID (TrxID).' });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      await apiFetch(`/orders/${tracking.order_id}/payment-resubmit`, {
        method: 'POST',
        body: JSON.stringify({
          paymentMethod: resubmitMethod,
          bkashSenderNumber: resubmitMethod === 'bank' ? resubmitSender.trim() : normalizeBdPhoneInput(resubmitSender),
          bkashTxId: resubmitTrx.trim().toUpperCase(),
          senderBankName: resubmitMethod === 'bank' ? resubmitBank.trim() : '',
          phone: normalizeBdPhoneInput(resubmitPhone),
          paymentNote: 'Resubmitted via NEXORA AI Support Assistant',
        }),
      });
      const text =
        aiLang === 'bn'
          ? `অর্ডার ${tracking.order_number}-এর পেমেন্ট তথ্য পুনরায় জমা হয়েছে (ম্যানুয়াল ভেরিফিকেশন পেন্ডিং)।`
          : `Payment details resubmitted for ${tracking.order_number}. Pending manual admin verification.`;
      setMsg({ type: 'ok', text });
      setActiveAction('none');
      onActionDone(text);
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof Error ? err.message : 'Unable to resubmit payment details.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-2.5 rounded-xl border border-[#D0D5DD] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800/75 p-3 space-y-2 text-[11px]">
      <div className="flex items-center justify-between gap-2 font-semibold text-[#101828] dark:text-white">
        <span className="inline-flex items-center gap-1.5 tabular-nums font-mono">
          <Package className="w-3.5 h-3.5 text-[#1746A2] dark:text-blue-400" />
          {tracking.order_number}
        </span>
        <span className="tabular-nums font-bold text-[#1746A2] dark:text-blue-400">
          {formatBDT(tracking.total_amount)}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-1.5 text-[#475467] dark:text-slate-300">
        <div>
          Order: <span className="font-semibold capitalize text-[#101828] dark:text-white">{tracking.order_status.replace(/_/g, ' ')}</span>
        </div>
        <div>
          Pay:{' '}
          <span className="font-semibold uppercase text-[#101828] dark:text-white">{tracking.payment_method}</span> (
          {tracking.payment_status})
        </div>
        {tracking.courier_name && <div>Courier: {tracking.courier_name}</div>}
        {tracking.tracking_number && <div className="tabular-nums font-mono">Track: {tracking.tracking_number}</div>}
      </div>

      {tracking.payment_rejection_reason && (
        <p className="text-[10px] rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 px-2 py-1">
          {aiLang === 'bn' ? 'পেমেন্ট বাতিলের কারণ: ' : 'Rejection note: '}
          {tracking.payment_rejection_reason}
        </p>
      )}

      {(tracking.shipment_status || tracking.estimated_days) && (
        <div className="flex items-center justify-between pt-1.5 border-t border-[#E4E7EC] dark:border-slate-700">
          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold capitalize">
            <Truck className="w-3.5 h-3.5" />
            {tracking.shipment_status
              ? `Shipment: ${tracking.shipment_status.replace(/_/g, ' ')}`
              : `ETA: ${tracking.estimated_days}`}
          </span>
          <button
            type="button"
            onClick={() => onNavigate({ name: 'account', tab: 'track' })}
            className="font-semibold text-[#1746A2] dark:text-blue-400 hover:underline cursor-pointer"
          >
            Full Tracker
          </button>
        </div>
      )}

      {/* Self-service actions */}
      {(canCancel || canReturn || canResubmit) && (
        <div className="flex flex-wrap gap-1.5 pt-1 border-t border-[#E4E7EC] dark:border-slate-700">
          {canCancel && (
            <button
              type="button"
              onClick={() => setActiveAction(activeAction === 'cancel' ? 'none' : 'cancel')}
              className="px-2 py-1 rounded-lg border border-rose-300 dark:border-rose-700 text-rose-700 dark:text-rose-300 font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
            >
              {aiLang === 'bn' ? 'অর্ডার বাতিল' : 'Cancel Order'}
            </button>
          )}
          {canReturn && (
            <button
              type="button"
              onClick={() => setActiveAction(activeAction === 'return' ? 'none' : 'return')}
              className="px-2 py-1 rounded-lg border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300 font-semibold hover:bg-amber-50 dark:hover:bg-amber-950/40 cursor-pointer"
            >
              {aiLang === 'bn' ? 'রিটার্ন রিকোয়েস্ট' : 'Request Return'}
            </button>
          )}
          {canResubmit && (
            <button
              type="button"
              onClick={() => setActiveAction(activeAction === 'resubmit' ? 'none' : 'resubmit')}
              className="px-2 py-1 rounded-lg bg-[#1746A2] hover:bg-[#123985] text-white font-semibold cursor-pointer"
            >
              {aiLang === 'bn' ? 'TrxID পুনরায় জমা দিন' : 'Resubmit TrxID'}
            </button>
          )}
        </div>
      )}

      {activeAction === 'cancel' && (
        <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/30 p-2 space-y-1.5">
          <p className="text-[11px] font-medium text-rose-800 dark:text-rose-200">
            {aiLang === 'bn'
              ? `আপনি কি নিশ্চিতভাবে ${tracking.order_number} বাতিল করতে চান?`
              : `Confirm cancelling order ${tracking.order_number}? Stock will be restored immediately.`}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={handleCancel}
              className="px-2.5 py-1 rounded bg-rose-600 text-white font-semibold cursor-pointer disabled:opacity-50"
            >
              {busy ? 'Cancelling...' : aiLang === 'bn' ? 'হ্যাঁ, বাতিল করুন' : 'Confirm Cancel'}
            </button>
            <button
              type="button"
              onClick={() => setActiveAction('none')}
              className="px-2.5 py-1 rounded border border-[#D0D5DD] dark:border-slate-600 bg-white dark:bg-slate-900 cursor-pointer"
            >
              Back
            </button>
          </div>
        </div>
      )}

      {activeAction === 'return' && (
        <form onSubmit={handleReturn} className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50/60 dark:bg-amber-950/30 p-2 space-y-1.5">
          <textarea
            rows={2}
            required
            value={returnReason}
            onChange={(e) => setReturnReason(e.target.value)}
            placeholder={aiLang === 'bn' ? 'রিটার্নের কারণ লিখুন...' : 'Explain the return reason (damaged, wrong item, etc.)...'}
            className="w-full px-2 py-1.5 rounded border border-[#D0D5DD] dark:border-slate-600 bg-white dark:bg-slate-900 text-[11px]"
          />
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={busy}
              className="px-2.5 py-1 rounded bg-[#F97316] text-white font-semibold cursor-pointer disabled:opacity-50"
            >
              {busy ? 'Submitting...' : aiLang === 'bn' ? 'জমা দিন' : 'Submit Return'}
            </button>
            <button
              type="button"
              onClick={() => setActiveAction('none')}
              className="px-2.5 py-1 rounded border border-[#D0D5DD] dark:border-slate-600 bg-white dark:bg-slate-900 cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {activeAction === 'resubmit' && (
        <form onSubmit={handleResubmit} className="rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/60 dark:bg-slate-900 p-2 space-y-1.5">
          <div className="grid grid-cols-2 gap-1.5">
            <select
              value={resubmitMethod}
              onChange={(e) => setResubmitMethod(e.target.value as PaymentMethodKey)}
              className="px-2 py-1 rounded border border-[#D0D5DD] dark:border-slate-600 bg-white dark:bg-slate-800 text-[11px]"
            >
              <option value="bkash">bKash</option>
              <option value="nagad">Nagad</option>
              <option value="rocket">Rocket</option>
              <option value="bank">Bank Transfer</option>
            </select>
            <input
              type="tel"
              value={resubmitPhone}
              onChange={(e) => setResubmitPhone(e.target.value)}
              placeholder="Order phone (01...)"
              className="px-2 py-1 rounded border border-[#D0D5DD] dark:border-slate-600 bg-white dark:bg-slate-800 text-[11px] tabular-nums"
            />
          </div>
          {resubmitMethod === 'bank' && (
            <input
              type="text"
              value={resubmitBank}
              onChange={(e) => setResubmitBank(e.target.value)}
              placeholder="Sender Bank Name"
              className="w-full px-2 py-1 rounded border border-[#D0D5DD] dark:border-slate-600 bg-white dark:bg-slate-800 text-[11px]"
            />
          )}
          <div className="grid grid-cols-2 gap-1.5">
            <input
              type="text"
              value={resubmitSender}
              onChange={(e) => setResubmitSender(e.target.value)}
              placeholder={resubmitMethod === 'bank' ? 'Sender A/C' : 'Sender (01...)'}
              className="px-2 py-1 rounded border border-[#D0D5DD] dark:border-slate-600 bg-white dark:bg-slate-800 text-[11px]"
            />
            <input
              type="text"
              required
              value={resubmitTrx}
              onChange={(e) => setResubmitTrx(e.target.value)}
              placeholder="TrxID / Ref"
              className="px-2 py-1 rounded border border-[#D0D5DD] dark:border-slate-600 bg-white dark:bg-slate-800 text-[11px] font-mono uppercase"
            />
          </div>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={busy}
              className="px-2.5 py-1 rounded bg-[#1746A2] text-white font-semibold cursor-pointer disabled:opacity-50"
            >
              {busy ? 'Sending...' : aiLang === 'bn' ? 'পাঠান' : 'Submit for Verification'}
            </button>
            <button
              type="button"
              onClick={() => setActiveAction('none')}
              className="px-2.5 py-1 rounded border border-[#D0D5DD] dark:border-slate-600 bg-white dark:bg-slate-900 cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {msg && (
        <p
          className={`text-[10px] font-semibold flex items-center gap-1 ${
            msg.type === 'ok' ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
          }`}
        >
          {msg.type === 'ok' ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
          <span>{msg.text}</span>
        </p>
      )}
    </div>
  );
}

function OrderDraftForm({
  draft,
  user,
  aiLang,
  conversationId,
  paymentMethods,
  onSubmitted,
  onNavigate,
}: {
  draft: AiOrderDraft;
  user: User | null;
  aiLang: 'en' | 'bn';
  conversationId: number | null;
  paymentMethods: PaymentMethodConfig[];
  onSubmitted: (summary: string) => void;
  onNavigate: (view: AppView) => void;
}) {
  const [customerName, setCustomerName] = useState(draft.customer_name || user?.name || '');
  const [customerPhone, setCustomerPhone] = useState(draft.customer_phone || user?.phone || '');
  const [division, setDivision] = useState(draft.division || user?.division || 'Dhaka');
  const [district, setDistrict] = useState(draft.district || user?.district || 'Dhaka');
  const [upazila, setUpazila] = useState(draft.upazila || 'Dhaka Metro');
  const [fullAddress, setFullAddress] = useState(draft.full_address || '');
  const [quantity, setQuantity] = useState(Math.max(1, Number(draft.quantity || 1)));
  const [variantLabel, setVariantLabel] = useState(draft.variant_label || 'Standard');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodKey>(
    (['cod', 'bkash', 'nagad', 'rocket', 'bank'].includes(draft.payment_method) ? draft.payment_method : 'cod') as PaymentMethodKey
  );
  const [senderRef, setSenderRef] = useState(draft.bkash_sender_number || '');
  const [senderBankName, setSenderBankName] = useState('');
  const [trxId, setTrxId] = useState(draft.bkash_tx_id || '');
  const [confirmedBeforeSubmit, setConfirmedBeforeSubmit] = useState(false);
  const [submitting, setSubmitting] = useState<'none' | 'direct' | 'draft'>('none');
  const [error, setError] = useState('');
  const [submittedInfo, setSubmittedInfo] = useState<{
    mode: 'direct' | 'draft';
    ref: string;
    total: number;
    method: string;
  } | null>(null);

  const estimatedTotal = draft.unit_price * quantity + Number(draft.delivery_charge || 0);
  const isManualPay = paymentMethod !== 'cod';
  const isBank = paymentMethod === 'bank';

  const selectedPmConfig = useMemo(
    () => paymentMethods.find((m) => m.code === paymentMethod),
    [paymentMethods, paymentMethod]
  );

  if (submittedInfo) {
    return (
      <div className="mt-2.5 rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/75 dark:bg-emerald-950/30 p-3 space-y-2 text-xs">
        <div className="flex items-center gap-2 font-semibold text-emerald-800 dark:text-emerald-300">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>
            {submittedInfo.mode === 'direct'
              ? aiLang === 'bn'
                ? `অর্ডার ${submittedInfo.ref} সফলভাবে তৈরি হয়েছে!`
                : `Order ${submittedInfo.ref} Confirmed!`
              : aiLang === 'bn'
                ? `অর্ডার রিকোয়েস্ট #${submittedInfo.ref} অ্যাডমিন অনুমোদনের জন্য জমা হয়েছে`
                : `Order Request #${submittedInfo.ref} Queued for Admin Approval`}
          </span>
        </div>
        <p className="text-[#475467] dark:text-slate-300 tabular-nums">
          {draft.product_name} × {quantity} · {formatBDT(submittedInfo.total)} ({submittedInfo.method.toUpperCase()})
        </p>
        {submittedInfo.method !== 'cod' && (
          <p className="text-[11px] text-amber-800 dark:text-amber-300">
            {aiLang === 'bn'
              ? 'আপনার ম্যানুয়াল পেমেন্ট অ্যাডমিন টিম যাচাই করবে।'
              : 'Manual payment is pending Admin verification — never auto-verified from TrxID alone.'}
          </p>
        )}
        <div className="flex items-center justify-between gap-2 pt-1">
          <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
            {submittedInfo.mode === 'direct' ? 'Status: Placed' : 'Status: Pending Admin Approval'}
          </span>
          <button
            type="button"
            onClick={() => onNavigate({ name: 'account', tab: 'orders' })}
            className="text-[11px] font-semibold text-[#1746A2] dark:text-blue-400 hover:underline cursor-pointer"
          >
            {aiLang === 'bn' ? 'অর্ডার দেখুন' : 'View My Orders'}
          </button>
        </div>
      </div>
    );
  }

  const validateForm = (requireTrxForDirect: boolean) => {
    const cleanPhone = normalizeBdPhoneInput(customerPhone);
    if (!customerName.trim()) {
      setError(aiLang === 'bn' ? 'আপনার নাম লিখুন।' : 'Customer name is required.');
      return null;
    }
    if (!/^01[3-9]\d{8}$/.test(cleanPhone)) {
      setError(
        aiLang === 'bn'
          ? 'সঠিক ১১ সংখ্যার বাংলাদেশি মোবাইল নম্বর দিন (01XXXXXXXXX)।'
          : 'Enter a valid 11-digit BD phone number (01XXXXXXXXX).'
      );
      return null;
    }
    if (!fullAddress.trim()) {
      setError(aiLang === 'bn' ? 'সম্পূর্ণ ডেলিভারি ঠিকানা দিন।' : 'Full delivery address is required.');
      return null;
    }
    if (!confirmedBeforeSubmit) {
      setError(
        aiLang === 'bn'
          ? 'অর্ডার জমা দেওয়ার আগে নিশ্চিতকরণ চেকবক্সে টিক দিন।'
          : 'Please tick the confirmation box after reviewing your details.'
      );
      return null;
    }
    if (requireTrxForDirect && isManualPay && !trxId.trim()) {
      setError(
        aiLang === 'bn'
          ? 'সরাসরি অর্ডারের জন্য TrxID/রেফারেন্স নম্বর দিন অথবা অ্যাডমিন ড্রাফট হিসেবে জমা দিন।'
          : 'Enter your TrxID/Reference ID for direct order, or submit as Admin Draft.'
      );
      return null;
    }
    return cleanPhone;
  };

  const handleDirectOrder = async () => {
    setError('');
    const cleanPhone = validateForm(true);
    if (!cleanPhone) return;
    setSubmitting('direct');
    try {
      const res = await apiFetch<{ order?: { order_number?: string; total_amount?: number }; orderNumber?: string }>('/orders', {
        method: 'POST',
        body: JSON.stringify({
          customerName: customerName.trim(),
          phone: cleanPhone,
          division,
          district: district.trim() || division,
          upazila: upazila.trim() || 'Metro',
          fullAddress: fullAddress.trim(),
          deliveryInstructions: 'Placed via NEXORA AI Assistant',
          paymentMethod,
          bkashTxId: isManualPay ? trxId.trim().toUpperCase() : '',
          bkashSenderNumber: isManualPay ? (isBank ? senderRef.trim() : normalizeBdPhoneInput(senderRef)) : '',
          senderBankName: isBank ? senderBankName.trim() : '',
          directItems: [{ productId: draft.product_id, variantLabel, quantity }],
        }),
      });
      const orderNum = res.order?.order_number || res.orderNumber || 'Created';
      const total = Number(res.order?.total_amount || estimatedTotal);
      setSubmittedInfo({ mode: 'direct', ref: orderNum, total, method: paymentMethod });
      onSubmitted(
        aiLang === 'bn'
          ? `অর্ডার ${orderNum} (${formatBDT(total)}) সফলভাবে প্লেস হয়েছে।`
          : `Order ${orderNum} (${formatBDT(total)}) placed successfully.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to place direct order.');
    } finally {
      setSubmitting('none');
    }
  };

  const handleDraftSubmit = async () => {
    setError('');
    const cleanPhone = validateForm(false);
    if (!cleanPhone) return;
    setSubmitting('draft');
    try {
      const res = await apiFetch<{ ok: boolean; orderRequest: AiOrderRequestRecord }>('/ai/order-requests', {
        method: 'POST',
        body: JSON.stringify({
          conversationId,
          productId: draft.product_id,
          variantLabel,
          quantity,
          customerName: customerName.trim(),
          customerPhone: cleanPhone,
          division,
          district: district.trim() || division,
          upazila: upazila.trim() || 'Metro',
          fullAddress: fullAddress.trim(),
          paymentMethod,
          bkashTxId: isManualPay ? trxId.trim().toUpperCase() : '',
          bkashSenderNumber: isManualPay ? (isBank ? senderRef.trim() : normalizeBdPhoneInput(senderRef)) : '',
        }),
      });
      setSubmittedInfo({
        mode: 'draft',
        ref: String(res.orderRequest.id),
        total: Number(res.orderRequest.total_amount || estimatedTotal),
        method: paymentMethod,
      });
      onSubmitted(`Order draft #${res.orderRequest.id} submitted for Admin approval.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit order request.');
    } finally {
      setSubmitting('none');
    }
  };

  return (
    <div className="mt-2.5 rounded-xl border border-[#D0D5DD] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800/75 p-3 space-y-2.5 text-xs">
      <div className="flex items-start justify-between gap-2 pb-2 border-b border-[#E4E7EC] dark:border-slate-700">
        <div className="min-w-0">
          <p className="font-semibold text-[#101828] dark:text-slate-100 truncate">{draft.product_name}</p>
          <p className="text-[11px] text-[#667085] dark:text-slate-400 tabular-nums">
            {formatBDT(draft.unit_price)} × {quantity} + {formatBDT(draft.delivery_charge)}{' '}
            {aiLang === 'bn' ? 'ডেলিভারি' : 'delivery'}
          </p>
        </div>
        <span className="font-bold text-[#1746A2] dark:text-blue-400 tabular-nums shrink-0">
          {formatBDT(estimatedTotal)}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="block text-[10px] font-semibold text-[#475467] dark:text-slate-400 mb-0.5">
            {aiLang === 'bn' ? 'নাম' : 'Full Name'}
          </label>
          <input
            type="text"
            value={customerName}
            onChange={(e) => setCustomerName(e.target.value)}
            placeholder="Rahim Uddin"
            className="w-full px-2.5 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-slate-600 bg-white dark:bg-slate-900 text-[#101828] dark:text-slate-100 text-xs"
          />
        </div>
        <div>
          <label className="block text-[10px] font-semibold text-[#475467] dark:text-slate-400 mb-0.5">
            {aiLang === 'bn' ? 'মোবাইল (BD)' : 'Mobile (01...)'}
          </label>
          <input
            type="tel"
            value={customerPhone}
            onChange={(e) => setCustomerPhone(e.target.value)}
            placeholder="017XXXXXXXX"
            className="w-full px-2.5 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-slate-600 bg-white dark:bg-slate-900 text-[#101828] dark:text-slate-100 text-xs tabular-nums"
          />
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <div>
          <label className="block text-[10px] font-semibold text-[#475467] dark:text-slate-400 mb-0.5">
            {aiLang === 'bn' ? 'বিভাগ' : 'Division'}
          </label>
          <select
            value={division}
            onChange={(e) => {
              setDivision(e.target.value);
              setDistrict(e.target.value);
            }}
            className="w-full px-2 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-slate-600 bg-white dark:bg-slate-900 text-[#101828] dark:text-slate-100 text-xs"
          >
            {BD_DIVISIONS.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[10px] font-semibold text-[#475467] dark:text-slate-400 mb-0.5">
            {aiLang === 'bn' ? 'জেলা' : 'District'}
          </label>
          <input
            type="text"
            list="bd-districts-ai"
            value={district}
            onChange={(e) => setDistrict(e.target.value)}
            className="w-full px-2 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-slate-600 bg-white dark:bg-slate-900 text-[#101828] dark:text-slate-100 text-xs"
          />
          <datalist id="bd-districts-ai">
            {getDistrictsForDivision(division).map((dist) => (
              <option key={dist} value={dist} />
            ))}
          </datalist>
        </div>
        <div>
          <label className="block text-[10px] font-semibold text-[#475467] dark:text-slate-400 mb-0.5">
            {aiLang === 'bn' ? 'পরিমাণ' : 'Qty'}
          </label>
          <input
            type="number"
            min={1}
            max={20}
            value={quantity}
            onChange={(e) => setQuantity(Math.max(1, Math.min(20, Number(e.target.value) || 1)))}
            className="w-full px-2 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-slate-600 bg-white dark:bg-slate-900 text-[#101828] dark:text-slate-100 text-xs tabular-nums"
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="block text-[10px] font-semibold text-[#475467] dark:text-slate-400 mb-0.5">
            {aiLang === 'bn' ? 'থানা/এলাকা' : 'Upazila / Area'}
          </label>
          <input
            type="text"
            value={upazila}
            onChange={(e) => setUpazila(e.target.value)}
            placeholder="Dhanmondi"
            className="w-full px-2.5 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-slate-600 bg-white dark:bg-slate-900 text-[#101828] dark:text-slate-100 text-xs"
          />
        </div>
        <div>
          <label className="block text-[10px] font-semibold text-[#475467] dark:text-slate-400 mb-0.5">
            {aiLang === 'bn' ? 'ভ্যারিয়েন্ট' : 'Variant'}
          </label>
          <input
            type="text"
            value={variantLabel}
            onChange={(e) => setVariantLabel(e.target.value)}
            className="w-full px-2.5 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-slate-600 bg-white dark:bg-slate-900 text-[#101828] dark:text-slate-100 text-xs"
          />
        </div>
      </div>

      <div>
        <label className="block text-[10px] font-semibold text-[#475467] dark:text-slate-400 mb-0.5">
          {aiLang === 'bn' ? 'সম্পূর্ণ ঠিকানা' : 'Street Address'}
        </label>
        <input
          type="text"
          value={fullAddress}
          onChange={(e) => setFullAddress(e.target.value)}
          placeholder="House 14, Road 6, Dhanmondi"
          className="w-full px-2.5 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-slate-600 bg-white dark:bg-slate-900 text-[#101828] dark:text-slate-100 text-xs"
        />
      </div>

      <div>
        <label className="block text-[10px] font-semibold text-[#475467] dark:text-slate-400 mb-0.5">
          {aiLang === 'bn' ? 'পেমেন্ট মাধ্যম (ম্যানুয়াল / COD)' : 'Payment Method (Manual / COD)'}
        </label>
        <select
          value={paymentMethod}
          onChange={(e) => setPaymentMethod(e.target.value as PaymentMethodKey)}
          className="w-full px-2.5 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-slate-600 bg-white dark:bg-slate-900 text-[#101828] dark:text-slate-100 text-xs"
        >
          <option value="cod">Cash on Delivery (COD)</option>
          <option value="bkash">bKash (Manual Verification)</option>
          <option value="nagad">Nagad (Manual Verification)</option>
          <option value="rocket">Rocket (Manual Verification)</option>
          <option value="bank">Bank Transfer (Manual Verification)</option>
        </select>
      </div>

      {isManualPay && (
        <div className="rounded-lg bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 p-2 space-y-1.5">
          {selectedPmConfig && (
            <p className="text-[10px] text-[#475467] dark:text-slate-300 leading-snug">
              <strong className="text-[#1746A2] dark:text-blue-400">{selectedPmConfig.display_name}</strong>
              {selectedPmConfig.merchant_account ? ` · ${selectedPmConfig.merchant_account}` : ''}
              {selectedPmConfig.account_type ? ` (${selectedPmConfig.account_type})` : ''}
              {selectedPmConfig.instructions ? ` — ${selectedPmConfig.instructions}` : ''}
            </p>
          )}
          {isBank && (
            <input
              type="text"
              value={senderBankName}
              onChange={(e) => setSenderBankName(e.target.value)}
              placeholder="Sender Bank Name"
              className="w-full px-2.5 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-slate-600 bg-white dark:bg-slate-800 text-xs"
            />
          )}
          <div className="grid grid-cols-2 gap-2">
            <input
              type="text"
              value={senderRef}
              onChange={(e) => setSenderRef(e.target.value)}
              placeholder={isBank ? 'Sender A/C or Title' : `${paymentMethod.toUpperCase()} Sender (01...)`}
              className="w-full px-2.5 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-slate-600 bg-white dark:bg-slate-800 text-[#101828] dark:text-slate-100 text-xs tabular-nums"
            />
            <input
              type="text"
              value={trxId}
              onChange={(e) => setTrxId(e.target.value)}
              placeholder={isBank ? 'Deposit Ref ID' : `${paymentMethod.toUpperCase()} TrxID`}
              className="w-full px-2.5 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-slate-600 bg-white dark:bg-slate-800 text-[#101828] dark:text-slate-100 text-xs uppercase font-mono"
            />
          </div>
          <p className="text-[10px] text-amber-700 dark:text-amber-300">
            {aiLang === 'bn'
              ? 'TrxID জমা দেওয়ার পর অ্যাডমিন টিম ম্যানুয়ালি যাচাই করে পেমেন্ট নিশ্চিত করবে।'
              : 'Admin verifies every TrxID manually — never auto-verified.'}
          </p>
        </div>
      )}

      <label className="flex items-start gap-2 text-[11px] text-[#475467] dark:text-slate-300 cursor-pointer pt-0.5">
        <input
          type="checkbox"
          checked={confirmedBeforeSubmit}
          onChange={(e) => setConfirmedBeforeSubmit(e.target.checked)}
          className="mt-0.5 rounded border-[#D0D5DD] accent-[#1746A2]"
        />
        <span>
          {aiLang === 'bn'
            ? 'আমি পণ্য, পরিমাণ, ঠিকানা ও মোট মূল্য যাচাই করে অর্ডার নিশ্চিত করছি।'
            : 'I confirm product, quantity, delivery address, and total price before submitting.'}
        </span>
      </label>

      {error && (
        <p className="text-[11px] text-rose-600 dark:text-rose-400 flex items-center gap-1">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>{error}</span>
        </p>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <button
          type="button"
          disabled={submitting !== 'none'}
          onClick={handleDirectOrder}
          className="py-2 px-3 rounded-lg bg-[#1746A2] hover:bg-[#123985] disabled:opacity-60 text-white font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <ShoppingBag className="w-3.5 h-3.5" />
          <span>
            {submitting === 'direct'
              ? aiLang === 'bn'
                ? 'অর্ডার হচ্ছে...'
                : 'Placing...'
              : aiLang === 'bn'
                ? 'নিশ্চিত ও অর্ডার করুন'
                : 'Confirm & Place Order'}
          </span>
        </button>
        <button
          type="button"
          disabled={submitting !== 'none'}
          onClick={handleDraftSubmit}
          className="py-2 px-3 rounded-lg border border-[#1746A2] text-[#1746A2] dark:text-blue-300 dark:border-blue-500/60 hover:bg-blue-50 dark:hover:bg-blue-950/40 disabled:opacity-60 font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <span>
            {submitting === 'draft'
              ? aiLang === 'bn'
                ? 'জমা হচ্ছে...'
                : 'Saving...'
              : aiLang === 'bn'
                ? 'অ্যাডমিন ড্রাফট পাঠান'
                : 'Submit Admin Draft'}
          </span>
        </button>
      </div>
    </div>
  );
}

export const NexoraAiPro: React.FC<NexoraAiProProps> = ({
  user,
  lang,
  defaultOpen = false,
  recentlyViewedIds = [],
  paymentMethods = [],
  settings,
  onAddProductToCart,
  onOpenProduct,
  onNavigate,
}) => {
  const [open, setOpen] = useState(Boolean(defaultOpen));
  const [minimized, setMinimized] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);

  const [aiLang, setAiLang] = useState<'en' | 'bn'>(lang === 'bn' ? 'bn' : 'en');
  const [languageSelected, setLanguageSelected] = useState(false);
  const [aiPaused, setAiPaused] = useState(false);
  const [aiEnabled, setAiEnabled] = useState(true);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [geminiConfigured, setGeminiConfigured] = useState(false);
  const [welcomeMessageEn, setWelcomeMessageEn] = useState('');
  const [welcomeMessageBn, setWelcomeMessageBn] = useState('');
  const [agentAvailability, setAgentAvailability] = useState<AgentAvailability>({ onlineCount: 0, available: false, agents: [] });

  const [conversationId, setConversationId] = useState<number | null>(null);
  const [escalatedTicketId, setEscalatedTicketId] = useState<number | null>(null);
  const [ticketRating, setTicketRating] = useState<number>(0);
  const [ticketRated, setTicketRated] = useState(false);
  const [handoverNotice, setHandoverNotice] = useState('');

  const [messages, setMessages] = useState<AiChatMessage[]>([]);
  const [loadingSession, setLoadingSession] = useState(false);
  const [sending, setSending] = useState(false);
  const [streamingMsgId, setStreamingMsgId] = useState<number | null>(null);
  const [input, setInput] = useState('');
  const [lastInputMode, setLastInputMode] = useState<'text' | 'voice'>('text');
  const [errorMsg, setErrorMsg] = useState('');
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [lastUserQuery, setLastUserQuery] = useState('');

  // Drawers: History & Personalization
  const [historyOpen, setHistoryOpen] = useState(false);
  const [conversations, setConversations] = useState<AiConversationSummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const [forYouOpen, setForYouOpen] = useState(false);
  const [personalized, setPersonalized] = useState<PersonalizedResponse | null>(null);
  const [personalizationConsent, setPersonalizationConsent] = useState(true);
  const [forYouLoading, setForYouLoading] = useState(false);
  const [copiedCoupon, setCopiedCoupon] = useState('');

  // Voice Input & Output state
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [autoRead, setAutoRead] = useState(false);
  const [speakingMsgId, setSpeakingMsgId] = useState<number | null>(null);
  const [ttsPaused, setTtsPaused] = useState(false);
  const [ttsLoadingId, setTtsLoadingId] = useState<number | null>(null);

  // Human Escalation Form
  const [escalateOpen, setEscalateOpen] = useState(false);
  const [escName, setEscName] = useState('');
  const [escPhone, setEscPhone] = useState('');
  const [escEmail, setEscEmail] = useState('');
  const [escCategory, setEscCategory] = useState('Order Issue');
  const [escPriority, setEscPriority] = useState<'normal' | 'high' | 'urgent'>('normal');
  const [escSummary, setEscSummary] = useState('');
  const [escSubmitting, setEscSubmitting] = useState(false);

  const sessionLoadedRef = useRef(false);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const abortCtrlRef = useRef<AbortController | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const activeAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeAudioUrlRef = useRef<string | null>(null);
  const convIdRef = useRef<number | null>(null);
  const requestSeqRef = useRef(0);
  const openRef = useRef(false);
  const minimizedRef = useRef(false);
  const sendingLockRef = useRef(false);

  useEffect(() => {
    convIdRef.current = conversationId;
  }, [conversationId]);
  useEffect(() => {
    openRef.current = open;
    minimizedRef.current = minimized;
    if (open && !minimized) setUnreadCount(0);
  }, [open, minimized]);

  useEffect(() => {
    if (user) {
      setEscName((prev) => prev || user.name || '');
      setEscPhone((prev) => prev || user.phone || '');
      setEscEmail((prev) => prev || user.email || '');
    }
  }, [user]);

  const stopTtsPlayback = useCallback(() => {
    if (activeAudioRef.current) {
      activeAudioRef.current.pause();
      activeAudioRef.current = null;
    }
    if (activeAudioUrlRef.current) {
      URL.revokeObjectURL(activeAudioUrlRef.current);
      activeAudioUrlRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingMsgId(null);
    setTtsPaused(false);
  }, []);

  useEffect(() => {
    return () => {
      abortCtrlRef.current?.abort();
      stopTtsPlayback();
    };
  }, [stopTtsPlayback]);

  // Real-time subscription for live human agent replies
  useEffect(() => {
    const unsubscribe = realtimeClient.subscribe((evt) => {
      if (evt.type !== 'ai:message' || !evt.payload) return;
      const incomingConvId = Number(evt.payload.conversationId || 0);
      const msg = evt.payload.message as AiChatMessage | undefined;
      if (!msg || !incomingConvId || incomingConvId !== convIdRef.current) return;
      if (typeof evt.payload.aiPaused === 'boolean') {
        setAiPaused(evt.payload.aiPaused);
      }
      setMessages((prev) => {
        if (prev.some((m) => m.id === msg.id)) return prev;
        return [...prev, msg];
      });
      if (msg.sender_role === 'admin' && (!openRef.current || minimizedRef.current)) {
        setUnreadCount((c) => c + 1);
      }
    });
    return unsubscribe;
  }, []);

  // Gentle polling fallback when human support handover is active (aiPaused)
  useEffect(() => {
    if (!aiPaused || !conversationId || !open) return;
    const timer = setInterval(async () => {
      const lastRealId = messages.reduce((mx, m) => (m.id > 0 && m.id > mx ? m.id : mx), 0);
      try {
        const res = await apiFetch<{ aiPaused?: boolean; messages: AiChatMessage[] }>(
          `/ai/conversations/${conversationId}/messages?afterId=${lastRealId}`
        );
        if (typeof res.aiPaused === 'boolean') setAiPaused(res.aiPaused);
        if (res.messages && res.messages.length > 0) {
          setMessages((prev) => {
            const seen = new Set(prev.map((p) => p.id));
            const next = res.messages.filter((m) => !seen.has(m.id));
            return next.length > 0 ? [...prev, ...next] : prev;
          });
        }
      } catch {
        // silent polling fallback
      }
    }, 8000);
    return () => clearInterval(timer);
  }, [aiPaused, conversationId, open, messages]);

  const loadSession = useCallback(async (targetConvId?: number) => {
    abortCtrlRef.current?.abort();
    requestSeqRef.current += 1;
    const reqSeq = requestSeqRef.current;
    setSending(false);
    setStreamingMsgId(null);
    setLoadingSession(true);
    try {
      const qs = targetConvId ? `?conversationId=${targetConvId}` : '';
      const res = await apiFetch<AiSessionResponse>(`/ai/session${qs}`);
      if (requestSeqRef.current !== reqSeq) return;
      setConversationId(res.conversationId);
      setEscalatedTicketId(res.escalatedTicketId);
      setAiPaused(Boolean(res.aiPaused));
      setAiEnabled(res.aiEnabled !== false);
      setVoiceEnabled(res.voiceEnabled !== false);
      setGeminiConfigured(Boolean(res.aiConfigured));
      if (res.welcomeMessageEn !== undefined) setWelcomeMessageEn(res.welcomeMessageEn);
      if (res.welcomeMessageBn !== undefined) setWelcomeMessageBn(res.welcomeMessageBn);
      if (res.personalizationConsent !== undefined) setPersonalizationConsent(res.personalizationConsent);
      if (res.voiceAutoReadDefault) setAutoRead(true);
      if (res.agentAvailability) setAgentAvailability(res.agentAvailability);
      setMessages(Array.isArray(res.messages) ? res.messages : []);
      if (res.languageSelected || (res.messages && res.messages.length > 0)) {
        setLanguageSelected(true);
        if (res.language === 'en' || res.language === 'bn') setAiLang(res.language);
      } else {
        setLanguageSelected(false);
      }
      sessionLoadedRef.current = true;
    } catch {
      setLanguageSelected(false);
    } finally {
      setLoadingSession(false);
    }
  }, []);

  useEffect(() => {
    if (open && !sessionLoadedRef.current) {
      loadSession().catch(() => {});
    }
  }, [open, loadSession]);

  useEffect(() => {
    if (open && !minimized) {
      scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages, open, minimized, sending, escalateOpen]);

  useEffect(() => {
    if (!open || minimized) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (escalateOpen) setEscalateOpen(false);
        else if (historyOpen) setHistoryOpen(false);
        else if (forYouOpen) setForYouOpen(false);
        else if (fullscreen) setFullscreen(false);
        else setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, minimized, fullscreen, escalateOpen, historyOpen, forYouOpen]);

  const loadConversations = useCallback(async () => {
    if (!user) return;
    setHistoryLoading(true);
    try {
      const res = await apiFetch<{ conversations: AiConversationSummary[] }>('/ai/conversations');
      setConversations(res.conversations || []);
    } catch {
      setConversations([]);
    } finally {
      setHistoryLoading(false);
    }
  }, [user]);

  const handleNewChat = async () => {
    abortCtrlRef.current?.abort();
    requestSeqRef.current += 1;
    setSending(false);
    setStreamingMsgId(null);
    setErrorMsg('');
    setHandoverNotice('');
    try {
      const res = await apiFetch<{ conversationId: number }>('/ai/conversations/new', {
        method: 'POST',
        body: JSON.stringify({ language: aiLang }),
      });
      setConversationId(res.conversationId);
      setMessages([]);
      setEscalatedTicketId(null);
      setAiPaused(false);
      setTicketRated(false);
      setTicketRating(0);
      setLanguageSelected(true);
      setHistoryOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to start a new chat.');
    }
  };

  const loadPersonalized = useCallback(async () => {
    setForYouLoading(true);
    try {
      const viewedParam = recentlyViewedIds.slice(0, 8).join(',');
      const res = await apiFetch<PersonalizedResponse>(
        `/ai/personalized${viewedParam ? `?viewedIds=${encodeURIComponent(viewedParam)}` : ''}`
      );
      setPersonalized(res);
      setPersonalizationConsent(res.consent);
    } catch {
      setPersonalized(null);
    } finally {
      setForYouLoading(false);
    }
  }, [recentlyViewedIds]);

  const handleToggleConsent = async () => {
    const next = !personalizationConsent;
    setPersonalizationConsent(next);
    try {
      await apiFetch('/ai/preferences', {
        method: 'PUT',
        body: JSON.stringify({ personalizationConsent: next }),
      });
      await loadPersonalized();
    } catch {
      setPersonalizationConsent(!next);
    }
  };

  const handleClearPersonalHistory = async () => {
    try {
      await apiFetch('/ai/preferences', {
        method: 'PUT',
        body: JSON.stringify({ personalizationConsent, clearHistory: true }),
      });
      await loadPersonalized();
    } catch {
      setErrorMsg('Unable to clear browsing personalization history.');
    }
  };

  const selectLanguage = async (chosen: 'en' | 'bn') => {
    setAiLang(chosen);
    setLanguageSelected(true);
    try {
      const res = await apiFetch<{ conversationId: number }>('/ai/language', {
        method: 'POST',
        body: JSON.stringify({ language: chosen, conversationId: conversationId || undefined }),
      });
      if (res.conversationId) setConversationId(res.conversationId);
    } catch {
      // keep local selection
    }
  };

  const playMessageAudio = useCallback(
    async (msgId: number, text: string) => {
      if (speakingMsgId === msgId) {
        if (activeAudioRef.current) {
          if (ttsPaused) {
            await activeAudioRef.current.play().catch(() => {});
            setTtsPaused(false);
          } else {
            activeAudioRef.current.pause();
            setTtsPaused(true);
          }
          return;
        }
        if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
          if (ttsPaused) {
            window.speechSynthesis.resume();
            setTtsPaused(false);
          } else {
            window.speechSynthesis.pause();
            setTtsPaused(true);
          }
          return;
        }
      }

      stopTtsPlayback();
      setTtsLoadingId(msgId);
      setErrorMsg('');

      if (geminiConfigured && voiceEnabled) {
        try {
          const ttsHeaders: Record<string, string> = {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
            'x-guest-session': getGuestSessionId(),
          };
          const token = getAuthToken();
          if (token) ttsHeaders['Authorization'] = `Bearer ${token}`;
          const resp = await fetch('/api/ai/tts', {
            method: 'POST',
            headers: ttsHeaders,
            credentials: 'include',
            body: JSON.stringify({ text, language: aiLang, conversationId: conversationId || undefined }),
          });
          if (resp.ok) {
            const blob = await resp.blob();
            const url = URL.createObjectURL(blob);
            activeAudioUrlRef.current = url;
            const audio = new Audio(url);
            activeAudioRef.current = audio;
            setSpeakingMsgId(msgId);
            setTtsPaused(false);
            audio.onended = () => stopTtsPlayback();
            audio.onerror = () => stopTtsPlayback();
            await audio.play();
            setTtsLoadingId(null);
            return;
          }
        } catch {
          // Fall back to browser SpeechSynthesis
        }
      }

      setTtsLoadingId(null);
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        const utter = new SpeechSynthesisUtterance(text.slice(0, 800));
        utter.lang = aiLang === 'bn' ? 'bn-BD' : 'en-US';
        utter.onend = () => stopTtsPlayback();
        utter.onerror = () => stopTtsPlayback();
        setSpeakingMsgId(msgId);
        setTtsPaused(false);
        window.speechSynthesis.speak(utter);
      } else {
        setErrorMsg(aiLang === 'bn' ? 'এই ব্রাউজারে ভয়েস প্লেব্যাক সমর্থিত নয়।' : 'Audio playback is not supported in this browser.');
      }
    },
    [aiLang, conversationId, geminiConfigured, speakingMsgId, stopTtsPlayback, ttsPaused, voiceEnabled]
  );

  const sendMessage = async (textOverride?: string, modeOverride?: 'text' | 'voice') => {
    const trimmed = (textOverride ?? input).trim();
    if (!trimmed || sending || sendingLockRef.current) return;
    sendingLockRef.current = true;

    stopTtsPlayback();
    setErrorMsg('');
    setLastUserQuery(trimmed);
    const inputMode = modeOverride || lastInputMode || 'text';
    setLastInputMode('text');
    if (!textOverride) setInput('');

    const optimisticCustomer: AiChatMessage = {
      id: -Date.now(),
      conversation_id: conversationId || 0,
      sender_role: 'customer',
      content: trimmed,
      created_at: new Date().toISOString(),
    };
    const tempAiId = -(Date.now() + 1);
    const placeholderAi: AiChatMessage = {
      id: tempAiId,
      conversation_id: conversationId || 0,
      sender_role: 'ai',
      content: '',
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticCustomer, placeholderAi]);
    setSending(true);
    setStreamingMsgId(tempAiId);

    const ctrl = new AbortController();
    abortCtrlRef.current = ctrl;
    requestSeqRef.current += 1;
    const mySeq = requestSeqRef.current;
    const myConvId = conversationId;
    let stallTimer: ReturnType<typeof setTimeout> | null = null;
    const resetStallTimer = () => {
      if (stallTimer) clearTimeout(stallTimer);
      stallTimer = setTimeout(() => {
        ctrl.abort();
      }, 20_000);
    };
    resetStallTimer();

    try {
      const streamHeaders: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        'x-guest-session': getGuestSessionId(),
      };
      const token = getAuthToken();
      if (token) streamHeaders['Authorization'] = `Bearer ${token}`;
      const resp = await fetch('/api/ai/chat/stream', {
        method: 'POST',
        headers: streamHeaders,
        credentials: 'include',
        signal: ctrl.signal,
        body: JSON.stringify({
          message: trimmed,
          language: aiLang,
          inputMode,
          conversationId: myConvId || undefined,
          recentlyViewedIds: recentlyViewedIds.slice(0, 8),
        }),
      });
      resetStallTimer();

      if (!resp.ok || !resp.body) {
        const errData = await resp.json().catch(() => ({}));
        throw new Error(String((errData as { error?: string }).error || 'Unable to reach NEXORA AI Assistant.'));
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let finalMsg: AiChatMessage | null = null;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        resetStallTimer();
        if (requestSeqRef.current !== mySeq) return;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n\n');
        buffer = parts.pop() || '';
        for (const block of parts) {
          if (requestSeqRef.current !== mySeq) return;
          const lines = block.split('\n');
          let evtName = 'message';
          let dataLine = '';
          for (const line of lines) {
            if (line.startsWith('event:')) evtName = line.slice(6).trim();
            else if (line.startsWith('data:')) dataLine += line.slice(5).trim();
          }
          if (!dataLine) continue;
          const payload = JSON.parse(dataLine) as Record<string, unknown>;
          if (payload.conversationId) {
            setConversationId(Number(payload.conversationId));
          }
          if (typeof payload.aiPaused === 'boolean') {
            setAiPaused(payload.aiPaused);
          }
          if (evtName === 'meta') {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempAiId
                  ? {
                      ...m,
                      intent: payload.intent ? String(payload.intent) : m.intent,
                      cards: (payload.cards as AiChatProductCard[] | undefined) || m.cards,
                      alternatives: (payload.alternatives as AiChatProductCard[] | undefined) || m.alternatives,
                      comparison: (payload.comparison as AiChatProductCard[] | undefined) || m.comparison,
                      payment_guide: (payload.payment_guide as AiPaymentGuideItem[] | undefined) || m.payment_guide,
                      quickReplies: (payload.quickReplies as string[] | undefined) || m.quickReplies,
                      suggestEscalation: Boolean(payload.suggestEscalation),
                      escalationReason: payload.escalationReason ? String(payload.escalationReason) : m.escalationReason,
                      langStyle: (payload.langStyle as 'en' | 'bn' | 'banglish' | undefined) || m.langStyle,
                      order_tracking: (payload.order_tracking as AiChatMessage['order_tracking']) || m.order_tracking,
                      order_draft: (payload.order_draft as AiOrderDraft | undefined) || m.order_draft,
                    }
                  : m
              )
            );
          } else if (evtName === 'delta' && payload.text) {
            const chunk = String(payload.text);
            setMessages((prev) => prev.map((m) => (m.id === tempAiId ? { ...m, content: m.content + chunk } : m)));
          } else if (evtName === 'done' && payload.message) {
            finalMsg = payload.message as AiChatMessage;
            setMessages((prev) => prev.map((m) => (m.id === tempAiId ? finalMsg! : m)));
          } else if (evtName === 'error') {
            throw new Error(String(payload.error || 'Streaming error.'));
          }
        }
      }

      if (finalMsg && requestSeqRef.current === mySeq && autoRead && voiceEnabled && finalMsg.content) {
        playMessageAudio(finalMsg.id, finalMsg.content).catch(() => {});
      }
    } catch (err) {
      if (requestSeqRef.current !== mySeq) return;
      if ((err as { name?: string })?.name === 'AbortError') {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === tempAiId
              ? { ...m, content: m.content || (aiLang === 'bn' ? '[উত্তর থামানো হয়েছে]' : '[Response stopped]') }
              : m
          )
        );
      } else {
        setMessages((prev) => prev.filter((m) => m.id !== tempAiId));
        setErrorMsg(err instanceof Error ? err.message : 'Unable to reach NEXORA AI Assistant.');
      }
    } finally {
      if (stallTimer) clearTimeout(stallTimer);
      sendingLockRef.current = false;
      if (requestSeqRef.current === mySeq) {
        setSending(false);
        setStreamingMsgId(null);
        abortCtrlRef.current = null;
      }
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setRecording(false);
  };

  const startVoiceRecording = async () => {
    stopTtsPlayback();
    setErrorMsg('');
    if (recording) {
      stopRecording();
      return;
    }
    if (!voiceEnabled) {
      setErrorMsg(aiLang === 'bn' ? 'অ্যাডমিন কর্তৃক ভয়েস ইনপুট সাময়িকভাবে বন্ধ আছে।' : 'Voice input is currently disabled by Admin.');
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setErrorMsg(
        aiLang === 'bn'
          ? 'আপনার ব্রাউজারে মাইক্রোফোন রেকর্ডিং সমর্থিত নয়। অনুগ্রহ করে টাইপ করুন।'
          : 'Microphone recording is not supported in this browser. Please type instead.'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : 'audio/webm';
      const recorder = new MediaRecorder(stream, { mimeType });
      mediaRecorderRef.current = recorder;
      audioChunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunksRef.current, { type: mimeType });
        if (blob.size < 200) return;
        setTranscribing(true);
        try {
          const base64 = await blobToBase64(blob);
          const res = await apiFetch<{ transcript: string; language?: 'en' | 'bn' }>('/ai/transcribe', {
            method: 'POST',
            body: JSON.stringify({
              audioBase64: base64,
              mimeType: mimeType.split(';')[0],
              language: aiLang,
              conversationId: conversationId || undefined,
            }),
          });
          if (res.transcript?.trim()) {
            setInput(res.transcript.trim());
            setLastInputMode('voice');
            if (res.language === 'bn' || res.language === 'en') setAiLang(res.language);
          } else {
            setErrorMsg(aiLang === 'bn' ? 'কোনো কথা শনাক্ত করা যায়নি। আবার চেষ্টা করুন।' : 'No clear speech detected.');
          }
        } catch (err) {
          setErrorMsg(err instanceof Error ? err.message : 'Unable to transcribe audio right now.');
        } finally {
          setTranscribing(false);
        }
      };

      recorder.start();
      setRecording(true);
    } catch {
      setErrorMsg(
        aiLang === 'bn'
          ? 'মাইক্রোফোন অনুমতি পাওয়া যায়নি। ব্রাউজার সেটিংস থেকে অনুমতি দিন অথবা টাইপ করুন।'
          : 'Microphone access denied. Enable permission in browser settings or type instead.'
      );
    }
  };

  const handleImageSearch = async (file: File | undefined) => {
    if (!file || sending || !aiEnabled) return;
    if (file.size > 5 * 1024 * 1024) {
      setErrorMsg(aiLang === 'bn' ? 'ছবিটি সর্বোচ্চ ৫ এমবি হতে হবে।' : 'Image must be under 5 MB.');
      return;
    }
    setErrorMsg('');
    setSending(true);
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const res = await apiFetch<{
          analysis: {
            summary: string;
            clarifyingQuestion: string;
            matchedProducts: AiChatProductCard[];
          };
        }>('/ai/image-search', {
          method: 'POST',
          body: JSON.stringify({
            imageBase64: String(reader.result || ''),
            mimeType: file.type || 'image/jpeg',
            note: input.trim(),
            language: aiLang,
          }),
        });
        const a = res.analysis;
        const userMsg: AiChatMessage = {
          id: -Date.now(),
          conversation_id: conversationId || 0,
          sender_role: 'customer',
          content: input.trim()
            ? `[Photo Search] ${input.trim()}`
            : aiLang === 'bn'
              ? '[ছবি আপলোড করা হয়েছে]'
              : '[Product photo uploaded]',
          created_at: new Date().toISOString(),
        };
        const aiMsg: AiChatMessage = {
          id: -Date.now() - 1,
          conversation_id: conversationId || 0,
          sender_role: 'ai',
          content: `${a.summary}\n${
            a.matchedProducts?.length
              ? aiLang === 'bn'
                ? 'ডাটাবেসে কাছাকাছি মিলে যাওয়া কিছু পণ্য নিচে দেখানো হলো (নিশ্চিত মিল দাবি করা হচ্ছে না):'
                : 'Here are similar available products from our live catalog (not guaranteed exact match):'
              : aiLang === 'bn'
                ? 'এই ছবির সাথে সরাসরি মেলা কোনো ইন-স্টক পণ্য পাওয়া যায়নি।'
                : 'No in-stock catalog products matched this photo yet.'
          }\n${a.clarifyingQuestion}`,
          cards: a.matchedProducts || [],
          intent: 'image_search',
          model_used: 'gemini-vision',
          created_at: new Date().toISOString(),
        };
        setMessages((prev) => [...prev, userMsg, aiMsg]);
        setInput('');
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Photo search failed.');
      } finally {
        setSending(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleCopyText = async (text: string, msgId?: number) => {
    try {
      await navigator.clipboard.writeText(text);
      if (msgId !== undefined) {
        setCopiedId(msgId);
        setTimeout(() => setCopiedId(null), 1800);
      }
    } catch {
      // ignore clipboard errors
    }
  };

  const handleFeedback = async (messageId: number, feedback: 'up' | 'down') => {
    if (messageId <= 0) return;
    setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, feedback } : m)));
    try {
      await apiFetch(`/ai/messages/${messageId}/feedback`, {
        method: 'POST',
        body: JSON.stringify({ feedback }),
      });
    } catch {
      // ignore non-blocking feedback error
    }
  };

  const handleTicketRating = async (rating: number) => {
    if (!escalatedTicketId) return;
    setTicketRating(rating);
    try {
      await apiFetch(`/ai/tickets/${escalatedTicketId}/feedback`, {
        method: 'POST',
        body: JSON.stringify({ rating }),
      });
      setTicketRated(true);
    } catch {
      // non-blocking
    }
  };

  const handleEscalateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!escPhone.trim() && !escEmail.trim()) {
      setErrorMsg(
        aiLang === 'bn'
          ? 'যোগাযোগের জন্য মোবাইল নম্বর অথবা ইমেইল লিখুন।'
          : 'Provide a Bangladesh mobile number or email for support follow-up.'
      );
      return;
    }
    setEscSubmitting(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        ticketId: number;
        aiPaused?: boolean;
        agentJoined?: boolean;
        assignedAgent?: string | null;
      }>('/ai/escalate', {
        method: 'POST',
        body: JSON.stringify({
          conversationId: conversationId || undefined,
          customerName: escName.trim() || user?.name || 'NEXORA Customer',
          customerPhone: escPhone.trim(),
          customerEmail: escEmail.trim(),
          category: escCategory,
          priority: escPriority,
          summary: escSummary.trim() || 'Requested human support from NEXORA AI Assistant.',
        }),
      });
      setEscalatedTicketId(res.ticketId);
      setAiPaused(Boolean(res.aiPaused ?? true));
      setEscalateOpen(false);
      setEscSummary('');
      const honestNotice =
        aiLang === 'bn'
          ? `টিকেট #${res.ticketId} তৈরি হয়েছে এবং চ্যাট ট্রান্সক্রিপ্ট পাঠানো হয়েছে। এখনো কোনো মানব এজেন্ট চ্যাটে যুক্ত হননি — টিম যুক্ত হলে এই চ্যাটেই উত্তর পাবেন।`
          : `Ticket #${res.ticketId} queued with your chat transcript. No human agent has joined live yet — replies will appear right here once an agent picks it up.`;
      setHandoverNotice(honestNotice);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to escalate to human support.');
    } finally {
      setEscSubmitting(false);
    }
  };

  const renderProductCard = (card: AiChatProductCard, badgeLabel?: string) => (
    <div
      key={`${badgeLabel || 'card'}-${card.id}`}
      className="rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800/70 p-2.5 flex gap-2.5 items-start"
    >
      <img
        src={card.image_url}
        alt={card.name}
        onError={(e) => {
          (e.currentTarget as HTMLImageElement).src =
            'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="%23E2E8F0"/></svg>';
        }}
        className="w-14 h-14 rounded-lg object-cover bg-[#F7F8FA] dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 shrink-0"
      />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex items-start justify-between gap-1.5">
          <p className="text-xs font-semibold text-[#101828] dark:text-slate-100 line-clamp-1">{card.name}</p>
          {badgeLabel && (
            <span className="text-[9px] font-bold uppercase tracking-wide text-[#F97316] shrink-0">{badgeLabel}</span>
          )}
        </div>
        <p className="text-[11px] text-[#667085] dark:text-slate-400 truncate">
          {card.brand}
          {card.store_name ? ` · ${card.store_name}` : ''}
        </p>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-bold text-[#1746A2] dark:text-blue-400 tabular-nums">
            {formatBDT(card.effective_price)}
          </span>
          {card.discount_percent > 0 && (
            <span className="text-[11px] line-through text-[#98A2B3] tabular-nums">
              {formatBDT(card.selling_price)}
            </span>
          )}
          <span className="inline-flex items-center gap-0.5 text-[11px] text-amber-600 dark:text-amber-400 tabular-nums">
            <Star className="w-3 h-3 fill-current" />
            {Number(card.rating_avg || 0).toFixed(1)}
          </span>
          {card.free_delivery === 1 && (
            <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">Free Delivery</span>
          )}
        </div>
        <div className="flex items-center gap-2 pt-0.5">
          <button
            type="button"
            onClick={() => {
              onOpenProduct(card.slug);
              if (fullscreen) setFullscreen(false);
            }}
            className="px-2 py-1 rounded-lg border border-[#D0D5DD] dark:border-slate-600 bg-white dark:bg-slate-900 text-[11px] font-semibold text-[#101828] dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1 cursor-pointer"
          >
            <ExternalLink className="w-3 h-3" />
            <span>{aiLang === 'bn' ? 'দেখুন' : 'View'}</span>
          </button>
          <button
            type="button"
            disabled={card.stock_qty <= 0}
            onClick={() => onAddProductToCart({ id: card.id, name: card.name })}
            className="px-2 py-1 rounded-lg bg-[#1746A2] hover:bg-[#123985] disabled:opacity-50 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
          >
            <ShoppingCart className="w-3 h-3" />
            <span>{card.stock_qty > 0 ? (aiLang === 'bn' ? 'কার্টে যোগ' : 'Add to Cart') : 'Out of Stock'}</span>
          </button>
        </div>
      </div>
    </div>
  );

  const effectiveWelcome =
    aiLang === 'bn'
      ? welcomeMessageBn || settings?.ai_welcome_message_bn || 'আসসালামু আলাইকুম! আমি NEXORA AI সহায়তাকারী। বাংলা, English বা Banglish-এ পণ্য খুঁজুন, তুলনা করুন, অর্ডার ট্র্যাক করুন অথবা ম্যানুয়াল পেমেন্টের নিয়ম জানুন।'
      : welcomeMessageEn || settings?.ai_welcome_message_en || 'Welcome to NEXORA! Ask me in English, বাংলা, or Banglish to discover live products, compare prices, check manual payments, or track your orders.';

  const containerClasses = fullscreen
    ? 'fixed inset-2 sm:inset-5 z-50 flex flex-col rounded-2xl border border-[#D0D5DD] dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden animate-nx-scale-in'
    : 'fixed bottom-16 md:bottom-5 right-2.5 sm:right-5 z-50 w-[calc(100vw-20px)] sm:w-[440px] h-[610px] max-h-[calc(100vh-88px)] flex flex-col rounded-2xl border border-[#D0D5DD] dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden animate-nx-fade-up';

  return (
    <>
      {/* Closed Floating Launcher */}
      {!open && (
        <div className="fixed bottom-16 md:bottom-5 right-4 z-40">
          <button
            type="button"
            onClick={() => {
              setOpen(true);
              setMinimized(false);
            }}
            aria-label="Open NEXORA AI Support Assistant"
            className="relative px-4 py-2.5 rounded-xl bg-[#1746A2] hover:bg-[#123985] text-white border border-blue-400/30 shadow-xl flex items-center gap-2 text-xs font-bold tracking-tight cursor-pointer transition-transform active:scale-95"
          >
            <Sparkles className="w-4 h-4 text-[#F97316] shrink-0" />
            <span>{aiLang === 'bn' ? 'NEXORA সাপোর্ট' : 'NEXORA AI'}</span>
            {unreadCount > 0 && (
              <span className="ml-1 px-1.5 py-0.5 rounded-full bg-[#F97316] text-white text-[10px] font-bold tabular-nums">
                {unreadCount}
              </span>
            )}
          </button>
        </div>
      )}

      {/* Minimized Dock Bar */}
      {open && minimized && (
        <div className="fixed bottom-16 md:bottom-5 right-4 z-50">
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[#0B1F3A] text-white shadow-2xl border border-white/15">
            <button
              type="button"
              onClick={() => setMinimized(false)}
              className="flex items-center gap-2 text-xs font-semibold cursor-pointer"
            >
              <Bot className="w-4 h-4 text-[#2563EB]" />
              <span>NEXORA AI{aiPaused ? ' · Agent Active' : ''}</span>
              {unreadCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-[#F97316] text-white text-[10px] font-bold tabular-nums">
                  {unreadCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close minimized chat"
              className="p-1 rounded hover:bg-white/10 text-slate-300 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Expanded Chat Window */}
      {open && !minimized && (
        <section aria-label="NEXORA AI Customer Support & Shopping Assistant" className={containerClasses}>
          {/* Header */}
          <header className="px-3.5 py-3 bg-[#0B1F3A] text-white flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-[#1746A2] flex items-center justify-center shrink-0">
                <Bot className="w-4 h-4 text-white" />
              </div>
              <div className="min-w-0">
                <h2 className="font-display font-bold text-sm leading-tight truncate">NEXORA AI</h2>
                <p className="text-[11px] text-blue-200 truncate">
                  {aiLang === 'bn' ? 'বাংলা · English · Banglish সহায়তা' : 'EN · বাংলা · Banglish Support'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                onClick={() => setAutoRead((v) => !v)}
                aria-label={autoRead ? 'Disable auto voice reply' : 'Enable auto voice reply'}
                title={autoRead ? 'Auto-read ON' : 'Auto-read OFF'}
                className={`p-1.5 rounded-lg cursor-pointer ${
                  autoRead ? 'bg-[#F97316] text-white' : 'hover:bg-white/10 text-slate-200'
                }`}
              >
                {autoRead ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
              </button>

              <div className="inline-flex rounded-lg border border-white/20 overflow-hidden text-[10px] font-semibold mx-0.5">
                <button
                  type="button"
                  onClick={() => selectLanguage('en')}
                  className={`px-1.5 py-1 cursor-pointer ${
                    aiLang === 'en' ? 'bg-white text-[#0B1F3A]' : 'text-slate-200 hover:bg-white/10'
                  }`}
                >
                  EN
                </button>
                <button
                  type="button"
                  onClick={() => selectLanguage('bn')}
                  className={`px-1.5 py-1 cursor-pointer ${
                    aiLang === 'bn' ? 'bg-white text-[#0B1F3A]' : 'text-slate-200 hover:bg-white/10'
                  }`}
                >
                  বাং
                </button>
              </div>

              <button
                type="button"
                onClick={() => setMinimized(true)}
                aria-label="Minimize chat"
                title="Minimize"
                className="p-1.5 rounded-lg hover:bg-white/10 text-slate-200 cursor-pointer"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setFullscreen((f) => !f)}
                aria-label={fullscreen ? 'Exit fullscreen' : 'Fullscreen console'}
                title={fullscreen ? 'Restore' : 'Expand'}
                className="p-1.5 rounded-lg hover:bg-white/10 text-slate-200 cursor-pointer"
              >
                {fullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  stopTtsPlayback();
                  setFullscreen(false);
                  setOpen(false);
                }}
                aria-label="Close NEXORA AI"
                className="p-1.5 rounded-lg hover:bg-white/10 text-slate-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </header>

          {/* Compact Action Toolbar */}
          <div className="px-3 py-1.5 bg-[#F7F8FA] dark:bg-slate-800/80 border-b border-[#E4E7EC] dark:border-slate-700 flex items-center justify-between gap-2 text-[11px] shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              {user && (
                <button
                  type="button"
                  onClick={() => {
                    const next = !historyOpen;
                    setHistoryOpen(next);
                    setForYouOpen(false);
                    setEscalateOpen(false);
                    if (next) loadConversations();
                  }}
                  className={`inline-flex items-center gap-1 font-semibold cursor-pointer ${
                    historyOpen ? 'text-[#1746A2] dark:text-blue-400' : 'text-[#475467] dark:text-slate-300 hover:text-[#1746A2]'
                  }`}
                >
                  <History className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{aiLang === 'bn' ? 'ইতিহাস' : 'History'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const next = !forYouOpen;
                  setForYouOpen(next);
                  setHistoryOpen(false);
                  setEscalateOpen(false);
                  if (next) loadPersonalized();
                }}
                className={`inline-flex items-center gap-1 font-semibold cursor-pointer ${
                  forYouOpen ? 'text-[#F97316]' : 'text-[#475467] dark:text-slate-300 hover:text-[#F97316]'
                }`}
              >
                <Gift className="w-3.5 h-3.5" />
                <span>{aiLang === 'bn' ? 'অফার' : 'For You'}</span>
              </button>
              <button
                type="button"
                onClick={handleNewChat}
                className="inline-flex items-center gap-0.5 font-semibold text-[#475467] dark:text-slate-300 hover:text-[#1746A2] cursor-pointer"
                title={aiLang === 'bn' ? 'নতুন চ্যাট শুরু করুন' : 'Start new chat'}
              >
                <Plus className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{aiLang === 'bn' ? 'নতুন' : 'New'}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                setEscalateOpen((v) => !v);
                setHistoryOpen(false);
                setForYouOpen(false);
              }}
              className="inline-flex items-center gap-1 font-semibold text-[#1746A2] dark:text-blue-400 hover:underline shrink-0 cursor-pointer"
            >
              <Headphones className="w-3.5 h-3.5" />
              <span>
                {agentAvailability.available
                  ? aiLang === 'bn'
                    ? `এজেন্ট (${agentAvailability.onlineCount})`
                    : `Support (${agentAvailability.onlineCount} online)`
                  : aiLang === 'bn'
                    ? 'মানব সহায়তা'
                    : 'Human Support'}
              </span>
            </button>
          </div>

          {/* AI Paused / Handover Banner */}
          {(aiPaused || handoverNotice) && (
            <div className="px-3.5 py-2 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800 text-[11px] text-amber-900 dark:text-amber-200 space-y-1 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium inline-flex items-center gap-1.5">
                  <UserCheck className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {handoverNotice ||
                      (aiLang === 'bn'
                        ? 'এই চ্যাটটি মানব সাপোর্টে হস্তান্তর করা হয়েছে (AI বিরতিতে)।'
                        : 'Handed over to human support — AI replies are paused.')}
                  </span>
                </span>
                {escalatedTicketId && !ticketRated && (
                  <div className="flex items-center gap-0.5 shrink-0">
                    {[1, 2, 3, 4, 5].map((star) => (
                      <button
                        key={star}
                        type="button"
                        onClick={() => handleTicketRating(star)}
                        aria-label={`Rate support ${star} stars`}
                        className="cursor-pointer"
                      >
                        <Star
                          className={`w-3.5 h-3.5 ${
                            star <= ticketRating ? 'text-amber-500 fill-current' : 'text-amber-300'
                          }`}
                        />
                      </button>
                    ))}
                  </div>
                )}
                {ticketRated && <span className="font-semibold text-emerald-700 dark:text-emerald-300 shrink-0">★{ticketRating}</span>}
              </div>
              {escalatedTicketId && (
                <button
                  type="button"
                  onClick={() => onNavigate({ name: 'account', tab: 'support' })}
                  className="text-[10px] font-semibold text-[#1746A2] dark:text-blue-300 hover:underline cursor-pointer"
                >
                  {aiLang === 'bn' ? `টিকেট #${escalatedTicketId} দেখুন` : `View Ticket #${escalatedTicketId}`}
                </button>
              )}
            </div>
          )}

          {/* Authenticated History Drawer */}
          {historyOpen && user && (
            <div className="p-3 bg-white dark:bg-slate-900 border-b border-[#E4E7EC] dark:border-slate-700 space-y-2 max-h-56 overflow-y-auto shrink-0 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-[#0B1F3A] dark:text-white">
                  {aiLang === 'bn' ? 'আপনার পূর্ববর্তী চ্যাটসমূহ' : 'Your Conversation History'}
                </span>
                <button type="button" onClick={() => setHistoryOpen(false)} className="text-[#667085] cursor-pointer">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              {historyLoading ? (
                <p className="text-[11px] text-[#667085]">Loading history...</p>
              ) : conversations.length === 0 ? (
                <p className="text-[11px] text-[#667085]">No previous conversations yet.</p>
              ) : (
                <div className="space-y-1.5">
                  {conversations.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        setHistoryOpen(false);
                        loadSession(c.id);
                      }}
                      className={`w-full text-left p-2 rounded-lg border transition cursor-pointer ${
                        c.id === conversationId
                          ? 'border-[#1746A2] bg-blue-50/70 dark:bg-blue-950/40'
                          : 'border-[#E4E7EC] dark:border-slate-700 hover:bg-[#F7F8FA] dark:hover:bg-slate-800'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#101828] dark:text-slate-100 truncate">
                          {c.title || `Chat #${c.id}`}
                        </span>
                        <span className="text-[10px] text-[#667085] tabular-nums shrink-0">
                          {c.message_count} msgs
                        </span>
                      </div>
                      <p className="text-[10px] text-[#667085] dark:text-slate-400 mt-0.5 uppercase">
                        {c.detected_lang_style || c.language}
                        {c.escalated_ticket_id ? ` · Ticket #${c.escalated_ticket_id}` : ''}
                        {c.ai_paused ? ' · Human Active' : ''}
                      </p>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Personalized Picks, Promos & Privacy Drawer */}
          {forYouOpen && (
            <div className="p-3 bg-white dark:bg-slate-900 border-b border-[#E4E7EC] dark:border-slate-700 space-y-2.5 max-h-64 overflow-y-auto shrink-0 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-[#0B1F3A] dark:text-white flex items-center gap-1.5">
                  <Gift className="w-3.5 h-3.5 text-[#F97316]" />
                  <span>{aiLang === 'bn' ? 'আপনার জন্য সাজেশন ও অফার' : 'Personalized Picks & Promos'}</span>
                </span>
                <button type="button" onClick={() => setForYouOpen(false)} className="text-[#667085] cursor-pointer">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-lg bg-[#F7F8FA] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700 text-[11px]">
                <label className="flex items-center gap-1.5 cursor-pointer text-[#344054] dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={personalizationConsent}
                    onChange={handleToggleConsent}
                    className="rounded accent-[#1746A2]"
                  />
                  <span>{aiLang === 'bn' ? 'ব্যক্তিগত সাজেশন চালু' : 'Personalized recommendations'}</span>
                </label>
                <button
                  type="button"
                  onClick={handleClearPersonalHistory}
                  className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 hover:underline font-semibold cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>{aiLang === 'bn' ? 'ইতিহাস মুছুন' : 'Clear History'}</span>
                </button>
              </div>

              {forYouLoading ? (
                <p className="text-[11px] text-[#667085]">Loading live offers...</p>
              ) : personalized ? (
                <div className="space-y-2.5">
                  {personalized.coupons.length > 0 && (
                    <div className="space-y-1">
                      <p className="text-[10px] font-bold uppercase text-[#667085]">Active Coupons</p>
                      <div className="flex flex-wrap gap-1.5">
                        {personalized.coupons.map((cp) => (
                          <button
                            key={cp.id}
                            type="button"
                            onClick={() => {
                              handleCopyText(cp.code);
                              setCopiedCoupon(cp.code);
                              setTimeout(() => setCopiedCoupon(''), 1500);
                            }}
                            className="px-2 py-1 rounded-lg border border-dashed border-[#F97316] bg-orange-50/70 dark:bg-orange-950/30 text-[10px] font-mono font-bold text-[#F97316] cursor-pointer"
                          >
                            {cp.code} ·{' '}
                            {cp.discount_type === 'percent' ? `${cp.discount_value}% OFF` : `${formatBDT(cp.discount_value)} OFF`}
                            {copiedCoupon === cp.code ? ' ✓' : ''}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {personalized.promotions.length > 0 && (
                    <div className="space-y-1">
                      <p className="text-[10px] font-bold uppercase text-[#667085]">Live Campaigns</p>
                      {personalized.promotions.map((camp) => (
                        <div key={camp.id} className="text-[11px] text-[#344054] dark:text-slate-200">
                          <span className="font-semibold text-[#1746A2] dark:text-blue-400">{camp.title}</span>
                          {camp.discount_label ? ` — ${camp.discount_label}` : ''}
                        </div>
                      ))}
                    </div>
                  )}

                  {personalized.consent && personalized.recommended.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="text-[10px] font-bold uppercase text-[#667085]">
                        {aiLang === 'bn' ? 'আপনার জন্য নির্বাচিত' : 'Recommended for You'}
                      </p>
                      <div className="space-y-1.5">
                        {personalized.recommended.slice(0, 3).map((p) => renderProductCard(p))}
                      </div>
                    </div>
                  )}
                  {!personalized.consent && (
                    <p className="text-[11px] text-[#667085]">
                      {aiLang === 'bn'
                        ? 'আপনি ব্যক্তিগতকরণ বন্ধ রেখেছেন — ব্রাউজিং ইতিহাস ব্যবহার করা হচ্ছে না।'
                        : 'Personalization is turned off. Browsing history is not used.'}
                    </p>
                  )}
                </div>
              ) : null}
            </div>
          )}

          {/* Escalation / Human Handover Panel */}
          {escalateOpen && (
            <form
              onSubmit={handleEscalateSubmit}
              className="p-3 bg-blue-50/70 dark:bg-slate-800 border-b border-[#E4E7EC] dark:border-slate-700 space-y-2 text-xs shrink-0"
            >
              <div className="flex items-center justify-between">
                <p className="font-semibold text-[#0B1F3A] dark:text-white">
                  {aiLang === 'bn' ? 'মানব সাপোর্ট টিমে ট্রান্সফার করুন' : 'Connect to NEXORA Support Team'}
                </p>
                <button
                  type="button"
                  onClick={() => setEscalateOpen(false)}
                  className="text-[#667085] hover:text-[#101828] dark:hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <p className="text-[10px] text-[#475467] dark:text-slate-300">
                {agentAvailability.available
                  ? `${agentAvailability.onlineCount} support agent${agentAvailability.onlineCount > 1 ? 's are' : ' is'} marked online. Your full chat transcript will be attached.`
                  : 'No live agents are online right now. Submit a ticket and your chat transcript will be queued for follow-up.'}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                <input
                  type="text"
                  value={escName}
                  onChange={(e) => setEscName(e.target.value)}
                  placeholder="Your name"
                  className="px-2.5 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-slate-600 bg-white dark:bg-slate-900 text-xs"
                />
                <input
                  type="tel"
                  value={escPhone}
                  onChange={(e) => setEscPhone(e.target.value)}
                  placeholder="Phone (01...)"
                  className="px-2.5 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-slate-600 bg-white dark:bg-slate-900 text-xs tabular-nums"
                />
                <input
                  type="email"
                  value={escEmail}
                  onChange={(e) => setEscEmail(e.target.value)}
                  placeholder="Email (optional)"
                  className="px-2.5 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-slate-600 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <select
                  value={escCategory}
                  onChange={(e) => setEscCategory(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-slate-600 bg-white dark:bg-slate-900 text-xs"
                >
                  {ESCALATION_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
                <select
                  value={escPriority}
                  onChange={(e) => setEscPriority(e.target.value as 'normal' | 'high' | 'urgent')}
                  className="px-2.5 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-slate-600 bg-white dark:bg-slate-900 text-xs"
                >
                  <option value="normal">Priority: Normal</option>
                  <option value="high">Priority: High</option>
                  <option value="urgent">Priority: Urgent</option>
                </select>
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={escSummary}
                  onChange={(e) => setEscSummary(e.target.value)}
                  placeholder={aiLang === 'bn' ? 'সমস্যা সংক্ষেপে লিখুন...' : 'Briefly describe your issue...'}
                  className="flex-1 px-2.5 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-slate-600 bg-white dark:bg-slate-900 text-xs"
                />
                <button
                  type="submit"
                  disabled={escSubmitting}
                  className="px-3 py-1.5 rounded-lg bg-[#1746A2] hover:bg-[#123985] text-white font-semibold text-xs shrink-0 cursor-pointer disabled:opacity-60"
                >
                  {escSubmitting ? 'Sending...' : 'Create Ticket'}
                </button>
              </div>
            </form>
          )}

          {/* First-open Language Gate OR Chat Message Thread */}
          {!languageSelected && !loadingSession ? (
            <div className="flex-1 flex flex-col items-center justify-center p-6 text-center bg-[#F7F8FA] dark:bg-slate-950/60 space-y-5">
              <div className="w-12 h-12 rounded-2xl bg-[#1746A2]/10 dark:bg-blue-950/60 text-[#1746A2] dark:text-blue-400 flex items-center justify-center">
                <Sparkles className="w-6 h-6" />
              </div>
              <div className="space-y-2 max-w-xs">
                <h3 className="font-display font-bold text-base text-[#0B1F3A] dark:text-white">
                  Welcome to NEXORA!
                </h3>
                <p className="text-xs text-[#475467] dark:text-slate-300 leading-relaxed">
                  Please choose your preferred language / আপনার পছন্দের ভাষা নির্বাচন করুন।
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3 w-full max-w-xs">
                <button
                  type="button"
                  onClick={() => selectLanguage('bn')}
                  className="py-3 px-4 rounded-xl border-2 border-[#1746A2] bg-[#1746A2] hover:bg-[#123985] text-white font-bold text-sm cursor-pointer transition-colors"
                >
                  বাংলা
                </button>
                <button
                  type="button"
                  onClick={() => selectLanguage('en')}
                  className="py-3 px-4 rounded-xl border-2 border-[#1746A2] bg-white dark:bg-slate-900 hover:bg-[#EFF6FF] dark:hover:bg-slate-800 text-[#1746A2] dark:text-blue-400 font-bold text-sm cursor-pointer transition-colors"
                >
                  English
                </button>
              </div>
              <p className="text-[11px] text-[#667085] dark:text-slate-400">
                Banglish auto-detected · Text &amp; Voice ready · Switch anytime.
              </p>
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto p-3.5 space-y-3 bg-[#F7F8FA] dark:bg-slate-950/60">
              {loadingSession ? (
                <div className="space-y-3 py-4">
                  <div className="h-14 w-3/4 rounded-xl bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 animate-pulse" />
                  <div className="h-10 w-1/2 ml-auto rounded-xl bg-blue-100/60 dark:bg-slate-800 animate-pulse" />
                </div>
              ) : messages.length === 0 ? (
                <div className="rounded-xl border border-[#E4E7EC] dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-2">
                  <p className="text-xs font-bold text-[#101828] dark:text-white">
                    {aiLang === 'bn' ? 'স্বাগতম! আমি NEXORA AI' : 'Hello! I’m NEXORA AI'}
                  </p>
                  <p className="text-xs text-[#475467] dark:text-slate-300 leading-relaxed">{effectiveWelcome}</p>
                </div>
              ) : null}

              {!aiEnabled && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 dark:bg-amber-950/40 dark:border-amber-800 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
                  NEXORA AI is currently paused by Admin. Please use Human Support above.
                </div>
              )}

              {/* Starter Quick Prompts */}
              {messages.length === 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_PROMPTS[aiLang].map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      disabled={sending || !aiEnabled}
                      onClick={() => sendMessage(prompt, 'text')}
                      className="px-2.5 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-[#1746A2] text-[11px] font-medium text-[#344054] dark:text-slate-300 cursor-pointer transition-colors disabled:opacity-50"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              )}

              {messages.map((msg, idx) => {
                const isCustomer = msg.sender_role === 'customer';
                const isAdminAgent = msg.sender_role === 'admin';
                const isThisSpeaking = speakingMsgId === msg.id;
                const isThisStreaming = streamingMsgId === msg.id;
                const isLastMessage = idx === messages.length - 1;
                return (
                  <div key={msg.id} className={`flex flex-col ${isCustomer ? 'items-end' : 'items-start'}`}>
                    {isAdminAgent && (
                      <span className="text-[10px] font-semibold text-[#1746A2] dark:text-blue-400 mb-0.5 px-1 inline-flex items-center gap-1">
                        <UserCheck className="w-3 h-3" />
                        <span>{msg.model_used?.startsWith('agent:') ? msg.model_used.slice(6) : 'NEXORA Support Agent'}</span>
                      </span>
                    )}

                    <div
                      className={`max-w-[92%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed ${
                        isCustomer
                          ? 'bg-[#1746A2] text-white'
                          : isAdminAgent
                            ? 'bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-[#101828] dark:text-emerald-50'
                            : 'bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 text-[#101828] dark:text-slate-100'
                      }`}
                    >
                      {msg.content ? (
                        <p className="whitespace-pre-wrap">{msg.content}</p>
                      ) : isThisStreaming ? (
                        <span className="inline-flex items-center gap-1 py-1" aria-label="Assistant is typing">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#1746A2] animate-bounce [animation-delay:-0.25s]" />
                          <span className="w-1.5 h-1.5 rounded-full bg-[#2563EB] animate-bounce [animation-delay:-0.12s]" />
                          <span className="w-1.5 h-1.5 rounded-full bg-[#F97316] animate-bounce" />
                        </span>
                      ) : null}

                      {/* Live Product Cards */}
                      {Array.isArray(msg.cards) && msg.cards.length > 0 && (
                        <div className={`mt-2.5 grid gap-2 ${fullscreen ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
                          {msg.cards.map((c) => renderProductCard(c))}
                        </div>
                      )}

                      {/* In-stock Alternative Recommendations */}
                      {Array.isArray(msg.alternatives) && msg.alternatives.length > 0 && (
                        <div className="mt-2.5 space-y-1.5">
                          <p className="text-[10px] font-bold uppercase text-[#F97316]">
                            {aiLang === 'bn' ? 'বিকল্প ইন-স্টক পণ্য' : 'In-Stock Alternatives'}
                          </p>
                          <div className={`grid gap-2 ${fullscreen ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
                            {msg.alternatives.map((c) => renderProductCard(c, 'Alt'))}
                          </div>
                        </div>
                      )}

                      {/* Product Comparison Table */}
                      {Array.isArray(msg.comparison) && msg.comparison.length >= 2 && (
                        <div className="mt-2.5 overflow-x-auto rounded-lg border border-[#E4E7EC] dark:border-slate-700">
                          <table className="w-full text-[11px] text-left">
                            <thead className="bg-[#F7F8FA] dark:bg-slate-800 text-[#475467] dark:text-slate-300">
                              <tr>
                                <th className="px-2.5 py-1.5 font-semibold">Product</th>
                                <th className="px-2.5 py-1.5 font-semibold">Price</th>
                                <th className="px-2.5 py-1.5 font-semibold">Rating</th>
                                <th className="px-2.5 py-1.5 font-semibold">Action</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#E4E7EC] dark:divide-slate-700">
                              {msg.comparison.map((item) => (
                                <tr key={item.id}>
                                  <td className="px-2.5 py-2 font-medium">
                                    <button
                                      type="button"
                                      onClick={() => onOpenProduct(item.slug)}
                                      className="text-left hover:underline text-[#1746A2] dark:text-blue-400 cursor-pointer"
                                    >
                                      {item.name}
                                    </button>
                                    <div className="text-[10px] text-[#667085] dark:text-slate-400">{item.brand}</div>
                                  </td>
                                  <td className="px-2.5 py-2 font-bold tabular-nums">{formatBDT(item.effective_price)}</td>
                                  <td className="px-2.5 py-2 tabular-nums">{Number(item.rating_avg || 0).toFixed(1)}</td>
                                  <td className="px-2.5 py-2">
                                    <button
                                      type="button"
                                      disabled={item.stock_qty <= 0}
                                      onClick={() => onAddProductToCart({ id: item.id, name: item.name })}
                                      className="px-2 py-1 rounded bg-[#1746A2] text-white text-[10px] font-semibold cursor-pointer disabled:opacity-50"
                                    >
                                      Add
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}

                      {/* Live Manual Payment Guide Card */}
                      {Array.isArray(msg.payment_guide) && msg.payment_guide.length > 0 && (
                        <PaymentGuideCard
                          items={msg.payment_guide}
                          aiLang={aiLang}
                          onCopy={(text) => handleCopyText(text)}
                        />
                      )}

                      {/* Order Tracking & Self-Service Actions */}
                      {msg.order_tracking && (
                        <OrderTrackingCard
                          tracking={msg.order_tracking}
                          user={user}
                          aiLang={aiLang}
                          onNavigate={onNavigate}
                          onActionDone={(text) => {
                            setMessages((prev) => [
                              ...prev,
                              {
                                id: -Date.now(),
                                conversation_id: conversationId || 0,
                                sender_role: 'ai',
                                content: text,
                                created_at: new Date().toISOString(),
                              },
                            ]);
                          }}
                        />
                      )}

                      {/* Smart Order Assistant (Direct Checkout OR Admin Draft) */}
                      {msg.order_draft && (
                        <OrderDraftForm
                          draft={msg.order_draft}
                          user={user}
                          aiLang={aiLang}
                          conversationId={conversationId}
                          paymentMethods={paymentMethods}
                          onSubmitted={(summary) => {
                            setMessages((prev) => [
                              ...prev,
                              {
                                id: -Date.now(),
                                conversation_id: conversationId || 0,
                                sender_role: 'ai',
                                content: summary,
                                created_at: new Date().toISOString(),
                              },
                            ]);
                          }}
                          onNavigate={onNavigate}
                        />
                      )}

                      {/* Suggested Human Escalation Action */}
                      {msg.suggestEscalation && !isCustomer && !aiPaused && (
                        <div className="mt-2 pt-2 border-t border-[#E4E7EC] dark:border-slate-700 flex items-center justify-between gap-2">
                          <span className="text-[10px] text-[#667085] dark:text-slate-400">
                            {msg.escalationReason || (aiLang === 'bn' ? 'মানব সহায়তা প্রয়োজন?' : 'Need a human specialist?')}
                          </span>
                          <button
                            type="button"
                            onClick={() => setEscalateOpen(true)}
                            className="px-2 py-1 rounded-lg bg-[#F97316] hover:bg-orange-600 text-white text-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
                          >
                            <Headphones className="w-3 h-3" />
                            <span>{aiLang === 'bn' ? 'এজেন্টের সাথে কথা বলুন' : 'Talk to Agent'}</span>
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Dynamic Quick Replies below latest AI message */}
                    {isLastMessage && !isCustomer && !isThisStreaming && Array.isArray(msg.quickReplies) && msg.quickReplies.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mt-1.5">
                        {msg.quickReplies.slice(0, 4).map((qr) => (
                          <button
                            key={qr}
                            type="button"
                            disabled={sending || !aiEnabled}
                            onClick={() => sendMessage(qr, 'text')}
                            className="px-2.5 py-1 rounded-lg border border-[#1746A2]/30 bg-white dark:bg-slate-900 hover:border-[#1746A2] text-[11px] font-medium text-[#1746A2] dark:text-blue-300 cursor-pointer transition disabled:opacity-50"
                          >
                            {qr}
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Message utility bar */}
                    {!isCustomer && msg.content && !isThisStreaming && (
                      <div className="flex items-center gap-1.5 mt-1 px-1 text-[#98A2B3]">
                        <button
                          type="button"
                          aria-label="Copy response"
                          title="Copy"
                          onClick={() => handleCopyText(msg.content, msg.id)}
                          className="p-1 rounded hover:text-[#1746A2] dark:hover:text-blue-400 cursor-pointer"
                        >
                          {copiedId === msg.id ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                        </button>
                        {voiceEnabled && (
                          <>
                            <button
                              type="button"
                              disabled={ttsLoadingId === msg.id}
                              aria-label={isThisSpeaking && !ttsPaused ? 'Pause audio' : 'Play response audio'}
                              title={isThisSpeaking && !ttsPaused ? 'Pause' : 'Listen'}
                              onClick={() => playMessageAudio(msg.id, msg.content)}
                              className={`p-1 rounded hover:text-[#1746A2] dark:hover:text-blue-400 cursor-pointer disabled:opacity-50 ${
                                isThisSpeaking ? 'text-[#1746A2] dark:text-blue-400' : ''
                              }`}
                            >
                              {isThisSpeaking && !ttsPaused ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                            </button>
                            {isThisSpeaking && (
                              <button
                                type="button"
                                aria-label="Stop audio"
                                title="Stop audio"
                                onClick={stopTtsPlayback}
                                className="p-1 rounded hover:text-rose-600 cursor-pointer text-rose-500"
                              >
                                <Square className="w-3 h-3 fill-current" />
                              </button>
                            )}
                          </>
                        )}
                        {msg.id > 0 && !isAdminAgent && (
                          <>
                            <button
                              type="button"
                              aria-label="Helpful response"
                              onClick={() => handleFeedback(msg.id, 'up')}
                              className={`p-1 rounded hover:text-emerald-600 cursor-pointer ${
                                msg.feedback === 'up' ? 'text-emerald-600' : ''
                              }`}
                            >
                              <ThumbsUp className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              aria-label="Unhelpful response"
                              onClick={() => handleFeedback(msg.id, 'down')}
                              className={`p-1 rounded hover:text-rose-600 cursor-pointer ${
                                msg.feedback === 'down' ? 'text-rose-600' : ''
                              }`}
                            >
                              <ThumbsDown className="w-3 h-3" />
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              {errorMsg && (
                <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span className="truncate">{errorMsg}</span>
                  </div>
                  {lastUserQuery && !sending && (
                    <button
                      type="button"
                      onClick={() => sendMessage(lastUserQuery, 'text')}
                      className="inline-flex items-center gap-1 font-semibold underline shrink-0 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Retry</span>
                    </button>
                  )}
                </div>
              )}
              <div ref={scrollEndRef} />
            </div>
          )}

          {/* Composer */}
          {languageSelected && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendMessage();
              }}
              className="p-2.5 sm:p-3 bg-white dark:bg-slate-900 border-t border-[#E4E7EC] dark:border-slate-800 flex items-center gap-2 shrink-0"
            >
              {voiceEnabled && (
                <button
                  type="button"
                  disabled={sending || transcribing || !aiEnabled}
                  onClick={startVoiceRecording}
                  aria-label={recording ? 'Stop recording' : 'Voice message'}
                  title={recording ? 'Stop recording' : 'Speak (EN / বাংলা / Banglish)'}
                  className={`p-2 rounded-xl border text-xs font-semibold cursor-pointer shrink-0 transition-colors disabled:opacity-50 ${
                    recording
                      ? 'bg-rose-600 border-rose-600 text-white animate-pulse'
                      : 'border-[#D0D5DD] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800 text-[#475467] dark:text-slate-200 hover:border-[#1746A2]'
                  }`}
                >
                  {recording ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                </button>
              )}

              <label
                aria-label="Search by product image"
                title={aiLang === 'bn' ? 'ছবি দিয়ে পণ্য খুঁজুন' : 'Upload product photo to search'}
                className={`p-2 rounded-xl border text-xs font-semibold cursor-pointer shrink-0 transition-colors border-[#D0D5DD] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800 text-[#475467] dark:text-slate-200 hover:border-[#1746A2] ${sending || !aiEnabled ? 'opacity-50 pointer-events-none' : ''}`}
              >
                <Camera className="w-4 h-4" />
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    handleImageSearch(f);
                  }}
                />
              </label>

              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                disabled={!aiEnabled}
                placeholder={
                  transcribing
                    ? aiLang === 'bn'
                      ? 'কথা রূপান্তর হচ্ছে...'
                      : 'Transcribing voice...'
                    : recording
                      ? aiLang === 'bn'
                        ? 'শুনছি... থামাতে মাইকে ট্যাপ করুন'
                        : 'Listening... tap mic to stop'
                      : aiLang === 'bn'
                        ? 'বাংলা, English বা Banglish-এ লিখুন...'
                        : 'Ask in English, বাংলা, or Banglish...'
                }
                className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-[#D0D5DD] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800 text-sm sm:text-xs text-[#101828] dark:text-slate-100 placeholder:text-[#98A2B3] disabled:opacity-60"
              />

              {sending ? (
                <button
                  type="button"
                  onClick={() => abortCtrlRef.current?.abort()}
                  aria-label="Stop generating"
                  className="px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <Square className="w-3 h-3 fill-current" />
                  <span className="hidden sm:inline">Stop</span>
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!input.trim() || !aiEnabled}
                  aria-label="Send message"
                  className="px-3.5 py-2 rounded-xl bg-[#1746A2] hover:bg-[#123985] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{aiLang === 'bn' ? 'পাঠান' : 'Send'}</span>
                </button>
              )}
            </form>
          )}
        </section>
      )}
    </>
  );
};
