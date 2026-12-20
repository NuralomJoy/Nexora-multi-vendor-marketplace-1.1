import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Headphones,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Package,
  Pause,
  Play,
  RotateCcw,
  Send,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  Square,
  Star,
  ThumbsDown,
  ThumbsUp,
  Truck,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  AiChatMessage,
  AiChatProductCard,
  AiOrderDraft,
  AiOrderRequestRecord,
  AppView,
  User,
} from '../types.ts';
import { apiFetch, BD_DIVISIONS, formatBDT, getAuthToken, getDistrictsForDivision, getGuestSessionId, normalizeBdPhoneInput } from '../lib/api.ts';
import type { AppLanguage } from '../lib/i18n.ts';

interface NexoraAiProProps {
  user: User | null;
  lang: AppLanguage;
  onAddProductToCart: (product: { id: number; name: string }) => Promise<void> | void;
  onOpenProduct: (slug: string) => void;
  onNavigate: (view: AppView) => void;
}

interface AgentAvailability {
  onlineCount: number;
  available: boolean;
  agents: Array<{ id: number; name: string }>;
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
  agentAvailability?: AgentAvailability;
}

type PaymentMethodKey = 'cod' | 'bkash' | 'nagad' | 'rocket' | 'bank';

const QUICK_PROMPTS: Record<'en' | 'bn', string[]> = {
  en: [
    'Best earbuds under 3000 BDT',
    'Compare top smartwatches',
    'How do manual payments work?',
    'Track my order parcel',
    'Buy a backpack via COD',
  ],
  bn: [
    '৩০০০ টাকার মধ্যে ভালো ইয়ারবাড দেখাও',
    'স্মার্টওয়াচ তুলনা করো',
    'পেমেন্ট মাধ্যম ও ভেরিফিকেশন নিয়ম',
    'আমার অর্ডার পার্সেল ট্র্যাক করো',
    'ক্যাশ অন ডেলিভারিতে অর্ডার করতে চাই',
  ],
};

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

function OrderDraftForm({
  draft,
  user,
  aiLang,
  conversationId,
  onSubmitted,
  onNavigate,
}: {
  draft: AiOrderDraft;
  user: User | null;
  aiLang: 'en' | 'bn';
  conversationId: number | null;
  onSubmitted: (rec: AiOrderRequestRecord) => void;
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
  const [trxId, setTrxId] = useState(draft.bkash_tx_id || '');
  const [confirmedBeforeSubmit, setConfirmedBeforeSubmit] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [submittedRecord, setSubmittedRecord] = useState<AiOrderRequestRecord | null>(null);

  const estimatedTotal = draft.unit_price * quantity + Number(draft.delivery_charge || 0);
  const isManualPay = paymentMethod !== 'cod';
  const isBank = paymentMethod === 'bank';

  if (submittedRecord) {
    return (
      <div className="mt-2.5 rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/30 p-3 space-y-2 text-xs">
        <div className="flex items-center gap-2 font-semibold text-emerald-800 dark:text-emerald-300">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>
            {aiLang === 'bn'
              ? `অর্ডার রিকোয়েস্ট #${submittedRecord.id} অ্যাডমিন অনুমোদনের জন্য জমা হয়েছে`
              : `Order Request #${submittedRecord.id} Submitted for Admin Approval`}
          </span>
        </div>
        <p className="text-[#475467] dark:text-slate-300 tabular-nums">
          {submittedRecord.product_name} × {submittedRecord.quantity} · {formatBDT(submittedRecord.total_amount)} (
          {submittedRecord.payment_method.toUpperCase()})
        </p>
        <div className="flex items-center justify-between gap-2 pt-1">
          <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
            Status: Pending Admin Approval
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const cleanPhone = normalizeBdPhoneInput(customerPhone);
    if (!customerName.trim()) {
      setError(aiLang === 'bn' ? 'আপনার নাম লিখুন।' : 'Customer name is required.');
      return;
    }
    if (!/^01[3-9]\d{8}$/.test(cleanPhone)) {
      setError(
        aiLang === 'bn'
          ? 'সঠিক ১১ সংখ্যার বাংলাদেশি মোবাইল নম্বর দিন (01XXXXXXXXX)।'
          : 'Enter a valid 11-digit BD phone number (01XXXXXXXXX).'
      );
      return;
    }
    if (!fullAddress.trim()) {
      setError(aiLang === 'bn' ? 'সম্পূর্ণ ডেলিভারি ঠিকানা দিন।' : 'Full delivery address is required.');
      return;
    }
    if (!confirmedBeforeSubmit) {
      setError(
        aiLang === 'bn'
          ? 'অনুগ্রহ করে নিশ্চিতকরণ চেকবক্সে টিক দিন।'
          : 'Please check the confirmation box to verify order details before submitting.'
      );
      return;
    }

    setSubmitting(true);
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
      setSubmittedRecord(res.orderRequest);
      onSubmitted(res.orderRequest);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit order request.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="mt-2.5 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800/70 p-3 space-y-2.5 text-xs"
    >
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
          <option value="bkash">bKash Personal (Manual Verification)</option>
          <option value="nagad">Nagad Personal (Manual Verification)</option>
          <option value="rocket">Rocket Personal (Manual Verification)</option>
          <option value="bank">Bank Transfer (Manual Verification)</option>
        </select>
      </div>

      {isManualPay && (
        <div className="grid grid-cols-2 gap-2 pt-0.5">
          <input
            type="text"
            value={senderRef}
            onChange={(e) => setSenderRef(e.target.value)}
            placeholder={isBank ? 'Sender Bank A/C or Title' : `${paymentMethod.toUpperCase()} Sender (01...)`}
            className="w-full px-2.5 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-slate-600 bg-white dark:bg-slate-900 text-[#101828] dark:text-slate-100 text-xs tabular-nums"
          />
          <input
            type="text"
            value={trxId}
            onChange={(e) => setTrxId(e.target.value)}
            placeholder={isBank ? 'Deposit Slip / Ref ID' : `${paymentMethod.toUpperCase()} TrxID`}
            className="w-full px-2.5 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-slate-600 bg-white dark:bg-slate-900 text-[#101828] dark:text-slate-100 text-xs uppercase font-mono"
          />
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
            ? 'আমি অর্ডার বিবরণ ও ঠিকানা যাচাই করেছি। এটি অ্যাডমিন অনুমোদনের পর চূড়ান্ত অর্ডারে রূপান্তরিত হবে।'
            : 'I confirm these order details are correct. This submits a draft for Admin approval before becoming an official order.'}
        </span>
      </label>

      {error && (
        <p className="text-[11px] text-rose-600 dark:text-rose-400 flex items-center gap-1">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>{error}</span>
        </p>
      )}

      <button
        type="submit"
        disabled={submitting}
        className="w-full py-2 px-3 rounded-lg bg-[#1746A2] hover:bg-[#123985] disabled:opacity-60 text-white font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
      >
        <ShoppingBag className="w-3.5 h-3.5" />
        <span>
          {submitting
            ? aiLang === 'bn'
              ? 'জমা হচ্ছে...'
              : 'Submitting...'
            : aiLang === 'bn'
              ? 'অ্যাডমিন অনুমোদনের জন্য জমা দিন'
              : 'Submit for Admin Approval'}
        </span>
      </button>
    </form>
  );
}

export const NexoraAiPro: React.FC<NexoraAiProProps> = ({
  user,
  lang,
  onAddProductToCart,
  onOpenProduct,
  onNavigate,
}) => {
  const [open, setOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [aiLang, setAiLang] = useState<'en' | 'bn'>(lang === 'bn' ? 'bn' : 'en');
  const [languageSelected, setLanguageSelected] = useState(false);
  const [aiPaused, setAiPaused] = useState(false);
  const [aiEnabled, setAiEnabled] = useState(true);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [geminiConfigured, setGeminiConfigured] = useState(false);
  const [agentAvailability, setAgentAvailability] = useState<AgentAvailability>({ onlineCount: 0, available: false, agents: [] });

  const [conversationId, setConversationId] = useState<number | null>(null);
  const [escalatedTicketId, setEscalatedTicketId] = useState<number | null>(null);
  const [ticketRating, setTicketRating] = useState<number>(0);
  const [ticketRated, setTicketRated] = useState(false);

  const [messages, setMessages] = useState<AiChatMessage[]>([]);
  const [loadingSession, setLoadingSession] = useState(false);
  const [sending, setSending] = useState(false);
  const [streamingMsgId, setStreamingMsgId] = useState<number | null>(null);
  const [input, setInput] = useState('');
  const [lastInputMode, setLastInputMode] = useState<'text' | 'voice'>('text');
  const [errorMsg, setErrorMsg] = useState('');
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [lastUserQuery, setLastUserQuery] = useState('');

  // Voice Input & Output state
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [autoRead, setAutoRead] = useState(false);
  const [speakingMsgId, setSpeakingMsgId] = useState<number | null>(null);
  const [ttsPaused, setTtsPaused] = useState(false);
  const [ttsLoadingId, setTtsLoadingId] = useState<number | null>(null);

  const [escalateOpen, setEscalateOpen] = useState(false);
  const [escName, setEscName] = useState('');
  const [escPhone, setEscPhone] = useState('');
  const [escEmail, setEscEmail] = useState('');
  const [escSummary, setEscSummary] = useState('');
  const [escSubmitting, setEscSubmitting] = useState(false);

  const sessionLoadedRef = useRef(false);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const abortCtrlRef = useRef<AbortController | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const activeAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeAudioUrlRef = useRef<string | null>(null);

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

  const loadSession = useCallback(async () => {
    setLoadingSession(true);
    try {
      const res = await apiFetch<AiSessionResponse>('/ai/session');
      setConversationId(res.conversationId);
      setEscalatedTicketId(res.escalatedTicketId);
      setAiPaused(Boolean(res.aiPaused));
      setAiEnabled(res.aiEnabled !== false);
      setVoiceEnabled(res.voiceEnabled !== false);
      setGeminiConfigured(Boolean(res.aiConfigured));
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
      // Allow fresh chat even if session restore fails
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
    if (open) {
      scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages, open, sending, escalateOpen]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (escalateOpen) setEscalateOpen(false);
        else if (fullscreen) setFullscreen(false);
        else setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, fullscreen, escalateOpen]);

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
      // keep local selection even if backend call fails transiently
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
          // Fall back to browser SpeechSynthesis below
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
    if (!trimmed || sending) return;

    // Barge-in: immediately interrupt active TTS when sending a new message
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
          conversationId: conversationId || undefined,
        }),
      });

      if (!resp.ok || !resp.body) {
        const errData = await resp.json().catch(() => ({}));
        throw new Error(String((errData as { error?: string }).error || 'Unable to reach NEXORA AI PRO.'));
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let finalMsg: AiChatMessage | null = null;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n\n');
        buffer = parts.pop() || '';
        for (const block of parts) {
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
                      comparison: (payload.comparison as AiChatProductCard[] | undefined) || m.comparison,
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

      if (finalMsg && autoRead && voiceEnabled && finalMsg.content) {
        playMessageAudio(finalMsg.id, finalMsg.content).catch(() => {});
      }
    } catch (err) {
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
        setErrorMsg(err instanceof Error ? err.message : 'Unable to reach NEXORA AI PRO.');
      }
    } finally {
      setSending(false);
      setStreamingMsgId(null);
      abortCtrlRef.current = null;
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setRecording(false);
  };

  const startVoiceRecording = async () => {
    // Barge-in: immediately interrupt TTS when user starts speaking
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
          : 'Microphone recording is not supported in this browser. You can type your message instead.'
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
            // Put transcript into editable input so customer verifies before sending / ordering
            setInput(res.transcript.trim());
            setLastInputMode('voice');
            if (res.language === 'bn' || res.language === 'en') setAiLang(res.language);
          } else {
            setErrorMsg(aiLang === 'bn' ? 'কোনো কথা শনাক্ত করা যায়নি। আবার চেষ্টা করুন।' : 'No clear speech detected. Please try again.');
          }
        } catch (err) {
          setErrorMsg(
            err instanceof Error
              ? err.message
              : aiLang === 'bn'
                ? 'ভয়েস ট্রান্সক্রিপশন সম্পন্ন করা যায়নি। টাইপ করে লিখুন।'
                : 'Unable to transcribe audio right now. Please type your message.'
          );
        } finally {
          setTranscribing(false);
        }
      };

      recorder.start();
      setRecording(true);
    } catch {
      setErrorMsg(
        aiLang === 'bn'
          ? 'মাইক্রোফোন অনুমতি পাওয়া যায়নি। ব্রাউজার সেটিংস থেকে অনুমতি দিন অথবা টাইপ করে কথা বলুন।'
          : 'Microphone access was denied. Enable mic permission in your browser settings or continue typing.'
      );
    }
  };

  const handleCopyMessage = async (msgId: number, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedId(msgId);
      setTimeout(() => setCopiedId(null), 1800);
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
      const res = await apiFetch<{ ok: boolean; ticketId: number; aiPaused?: boolean }>('/ai/escalate', {
        method: 'POST',
        body: JSON.stringify({
          conversationId: conversationId || undefined,
          customerName: escName.trim() || user?.name || 'NEXORA Customer',
          customerPhone: escPhone.trim(),
          customerEmail: escEmail.trim(),
          summary: escSummary.trim() || 'Requested human support from NEXORA AI PRO chat.',
        }),
      });
      setEscalatedTicketId(res.ticketId);
      setAiPaused(Boolean(res.aiPaused ?? true));
      setEscalateOpen(false);
      setEscSummary('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to escalate to human support.');
    } finally {
      setEscSubmitting(false);
    }
  };

  const renderProductCard = (card: AiChatProductCard) => (
    <div
      key={card.id}
      className="rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800/60 p-2.5 flex gap-2.5 items-start"
    >
      <img
        src={card.image_url}
        alt={card.name}
        onError={(e) => {
          (e.currentTarget as HTMLImageElement).src =
            'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="%23E2E8F0"/></svg>';
        }}
        className="w-14 h-14 rounded-lg object-cover bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 shrink-0"
      />
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-xs font-semibold text-[#101828] dark:text-slate-100 line-clamp-1">{card.name}</p>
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
            className="px-2 py-1 rounded border border-[#D0D5DD] dark:border-slate-600 bg-white dark:bg-slate-900 text-[11px] font-semibold text-[#101828] dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1 cursor-pointer"
          >
            <ExternalLink className="w-3 h-3" />
            <span>{aiLang === 'bn' ? 'দেখুন' : 'View'}</span>
          </button>
          <button
            type="button"
            disabled={card.stock_qty <= 0}
            onClick={() => onAddProductToCart({ id: card.id, name: card.name })}
            className="px-2 py-1 rounded bg-[#1746A2] hover:bg-[#123985] disabled:opacity-50 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
          >
            <ShoppingCart className="w-3 h-3" />
            <span>{card.stock_qty > 0 ? (aiLang === 'bn' ? 'কার্টে যোগ' : 'Add to Cart') : 'Out of Stock'}</span>
          </button>
        </div>
      </div>
    </div>
  );

  const containerClasses = fullscreen
    ? 'fixed inset-3 sm:inset-6 z-50 flex flex-col rounded-2xl border border-[#D0D5DD] dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden animate-nx-scale-in'
    : 'fixed bottom-16 md:bottom-5 right-3 sm:right-5 z-50 w-[calc(100vw-24px)] sm:w-[430px] h-[590px] max-h-[calc(100vh-96px)] flex flex-col rounded-2xl border border-[#D0D5DD] dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden animate-nx-fade-up';

  return (
    <>
      {!open && (
        <div className="fixed bottom-16 md:bottom-5 right-4 z-40">
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-label="Open NEXORA AI PRO Assistant"
            className="px-4 py-2.5 rounded-xl bg-[#1746A2] hover:bg-[#123985] text-white border border-blue-400/30 shadow-xl flex items-center gap-2 text-xs font-bold tracking-tight cursor-pointer transition-transform active:scale-95"
          >
            <Sparkles className="w-4 h-4 text-amber-300 shrink-0" />
            <span>NEXORA AI PRO</span>
          </button>
        </div>
      )}

      {open && (
        <section aria-label="NEXORA AI PRO Assistant" className={containerClasses}>
          {/* Header */}
          <header className="px-4 py-3 bg-[#0B1F3A] text-white flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-[#1746A2] flex items-center justify-center shrink-0">
                <Bot className="w-4 h-4 text-white" />
              </div>
              <div className="min-w-0">
                <h2 className="font-display font-bold text-sm leading-tight truncate">NEXORA AI PRO</h2>
                <p className="text-[11px] text-blue-200 truncate">
                  {aiLang === 'bn'
                    ? 'টেক্সট ও ভয়েস · কুরিয়ার ট্র্যাকিং ও সাপোর্ট'
                    : 'Text & Voice · Bilingual Marketplace Support'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setAutoRead((v) => !v)}
                aria-label={autoRead ? 'Disable auto voice reply' : 'Enable auto voice reply'}
                title={autoRead ? 'Auto-read ON' : 'Auto-read OFF'}
                className={`p-1.5 rounded-lg cursor-pointer ${
                  autoRead ? 'bg-[#F97316] text-white' : 'hover:bg-white/10 text-slate-200'
                }`}
              >
                {autoRead ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              </button>

              <div className="inline-flex rounded-lg border border-white/20 overflow-hidden text-[11px] font-semibold">
                <button
                  type="button"
                  onClick={() => selectLanguage('en')}
                  className={`px-2 py-1 cursor-pointer ${
                    aiLang === 'en' ? 'bg-white text-[#0B1F3A]' : 'text-slate-200 hover:bg-white/10'
                  }`}
                >
                  EN
                </button>
                <button
                  type="button"
                  onClick={() => selectLanguage('bn')}
                  className={`px-2 py-1 cursor-pointer ${
                    aiLang === 'bn' ? 'bg-white text-[#0B1F3A]' : 'text-slate-200 hover:bg-white/10'
                  }`}
                >
                  বাংলা
                </button>
              </div>

              <button
                type="button"
                onClick={() => setFullscreen((f) => !f)}
                aria-label={fullscreen ? 'Exit fullscreen' : 'Fullscreen console'}
                className="p-1.5 rounded-lg hover:bg-white/10 text-slate-200 cursor-pointer"
              >
                {fullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  stopTtsPlayback();
                  setFullscreen(false);
                  setOpen(false);
                }}
                aria-label="Close NEXORA AI PRO"
                className="p-1.5 rounded-lg hover:bg-white/10 text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </header>

          {/* Sub-toolbar: Human escalation & ticket status */}
          <div className="px-4 py-2 bg-[#F8FAFC] dark:bg-slate-800/80 border-b border-[#E4E7EC] dark:border-slate-700 flex items-center justify-between gap-2 text-[11px] shrink-0">
            {escalatedTicketId ? (
              <button
                type="button"
                onClick={() => onNavigate({ name: 'account', tab: 'support' })}
                className="text-emerald-700 dark:text-emerald-400 font-semibold flex items-center gap-1 hover:underline cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Ticket #{escalatedTicketId}{aiPaused ? ' · AI Paused' : ''}</span>
              </button>
            ) : (
              <span className="text-[#667085] dark:text-slate-400 truncate">
                {agentAvailability.available
                  ? aiLang === 'bn'
                    ? `${agentAvailability.onlineCount} জন সাপোর্ট এজেন্ট উপলব্ধ`
                    : `${agentAvailability.onlineCount} support agent${agentAvailability.onlineCount > 1 ? 's' : ''} active`
                  : aiLang === 'bn'
                    ? 'টিকেট তৈরি করলে টিম যোগাযোগ করবে'
                    : 'Create a ticket for human follow-up'}
              </span>
            )}
            <button
              type="button"
              onClick={() => setEscalateOpen((v) => !v)}
              className="inline-flex items-center gap-1 font-semibold text-[#1746A2] dark:text-blue-400 hover:underline shrink-0 cursor-pointer"
            >
              <Headphones className="w-3.5 h-3.5" />
              <span>{aiLang === 'bn' ? 'মানব সহায়তা' : 'Human Support'}</span>
            </button>
          </div>

          {/* AI Paused Banner */}
          {aiPaused && (
            <div className="px-4 py-2 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800 text-[11px] text-amber-900 dark:text-amber-200 flex items-center justify-between gap-2 shrink-0">
              <span>
                {aiLang === 'bn'
                  ? 'এই কথোপকথনটি মানব সাপোর্টে হস্তান্তর করা হয়েছে (AI বিরতিতে আছে)।'
                  : 'Handed over to human support — AI replies are paused for this thread.'}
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
              {ticketRated && <span className="font-semibold text-emerald-700 dark:text-emerald-300 shrink-0">Rated ★{ticketRating}</span>}
            </div>
          )}

          {/* Escalation panel */}
          {escalateOpen && (
            <form
              onSubmit={handleEscalateSubmit}
              className="p-3 bg-blue-50/70 dark:bg-slate-800 border-b border-[#E4E7EC] dark:border-slate-700 space-y-2 text-xs shrink-0"
            >
              <div className="flex items-center justify-between">
                <p className="font-semibold text-[#0B1F3A] dark:text-white">
                  {aiLang === 'bn' ? 'সাপোর্ট এজেন্টের সাথে কথা বলুন' : 'Escalate to NEXORA Support Team'}
                </p>
                <button
                  type="button"
                  onClick={() => setEscalateOpen(false)}
                  className="text-[#667085] hover:text-[#101828] dark:hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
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
                  className="px-2.5 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-slate-600 bg-white dark:bg-slate-900 text-xs"
                />
                <input
                  type="email"
                  value={escEmail}
                  onChange={(e) => setEscEmail(e.target.value)}
                  placeholder="Email (optional)"
                  className="px-2.5 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-slate-600 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={escSummary}
                  onChange={(e) => setEscSummary(e.target.value)}
                  placeholder={aiLang === 'bn' ? 'আপনার সমস্যা সংক্ষেপে লিখুন...' : 'Describe how our team can help...'}
                  className="flex-1 px-2.5 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-slate-600 bg-white dark:bg-slate-900 text-xs"
                />
                <button
                  type="submit"
                  disabled={escSubmitting}
                  className="px-3 py-1.5 rounded-lg bg-[#1746A2] text-white font-semibold text-xs shrink-0 cursor-pointer disabled:opacity-60"
                >
                  {escSubmitting ? 'Sending...' : 'Create Ticket'}
                </button>
              </div>
            </form>
          )}

          {/* First-open Language Gate OR Chat Message Thread */}
          {!languageSelected && !loadingSession ? (
            <div className="flex-1 flex flex-col items-center justify-center p-6 text-center bg-[#F6F8FB] dark:bg-slate-950/60 space-y-5">
              <div className="w-12 h-12 rounded-2xl bg-[#1746A2]/10 dark:bg-blue-950/60 text-[#1746A2] dark:text-blue-400 flex items-center justify-center">
                <Sparkles className="w-6 h-6" />
              </div>
              <div className="space-y-2 max-w-xs">
                <h3 className="font-display font-bold text-base text-[#0B1F3A] dark:text-white">
                  Welcome to NEXORA!
                </h3>
                <p className="text-xs text-[#475467] dark:text-slate-300 leading-relaxed">
                  Please select your preferred language / আপনার পছন্দের ভাষা নির্বাচন করুন।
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
                Banglish supported · Text &amp; Voice ready · You can switch anytime above.
              </p>
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto p-3.5 space-y-3 bg-[#F6F8FB] dark:bg-slate-950/60">
              {loadingSession ? (
                <div className="space-y-3 py-4">
                  <div className="h-14 w-3/4 rounded-xl bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 animate-pulse" />
                  <div className="h-10 w-1/2 ml-auto rounded-xl bg-blue-100/60 dark:bg-slate-800 animate-pulse" />
                </div>
              ) : messages.length === 0 ? (
                <div className="rounded-xl border border-[#E4E7EC] dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-2">
                  <p className="text-xs font-bold text-[#101828] dark:text-white">
                    {aiLang === 'bn' ? 'স্বাগতম! আমি NEXORA AI PRO' : 'Welcome to NEXORA AI PRO'}
                  </p>
                  <p className="text-xs text-[#475467] dark:text-slate-300 leading-relaxed">
                    {aiLang === 'bn'
                      ? 'লিখে বা মাইক্রোফোনে কথা বলে পণ্য খুঁজুন, তুলনা করুন, কুরিয়ার পার্সেল ট্র্যাক করুন, অথবা ৫টি পেমেন্ট মাধ্যমের তথ্য জানুন।'
                      : 'Ask by text or voice to find products, compare options, track delivery parcels, check our 5 payment methods, or draft an order.'}
                  </p>
                </div>
              ) : null}

              {!aiEnabled && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 dark:bg-amber-950/40 dark:border-amber-800 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
                  NEXORA AI PRO is currently paused by Admin. Please use Human Support above.
                </div>
              )}

              {/* Quick prompt starters */}
              <div className="flex flex-wrap gap-1.5">
                {QUICK_PROMPTS[aiLang].map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    disabled={sending || !aiEnabled}
                    onClick={() => sendMessage(prompt, 'text')}
                    className="px-2.5 py-1 rounded-lg border border-[#D0D5DD] dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-[#1746A2] text-[11px] font-medium text-[#344054] dark:text-slate-300 cursor-pointer transition-colors disabled:opacity-50"
                  >
                    {prompt}
                  </button>
                ))}
              </div>

              {messages.map((msg) => {
                const isCustomer = msg.sender_role === 'customer';
                const isThisSpeaking = speakingMsgId === msg.id;
                const isThisStreaming = streamingMsgId === msg.id;
                return (
                  <div key={msg.id} className={`flex flex-col ${isCustomer ? 'items-end' : 'items-start'}`}>
                    <div
                      className={`max-w-[92%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed ${
                        isCustomer
                          ? 'bg-[#1746A2] text-white'
                          : 'bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 text-[#101828] dark:text-slate-100'
                      }`}
                    >
                      {msg.content ? (
                        <p className="whitespace-pre-wrap">{msg.content}</p>
                      ) : isThisStreaming ? (
                        <span className="inline-block w-2 h-3.5 bg-[#1746A2] animate-pulse rounded-sm" />
                      ) : null}

                      {/* Live Product Cards */}
                      {Array.isArray(msg.cards) && msg.cards.length > 0 && (
                        <div className={`mt-2.5 grid gap-2 ${fullscreen ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
                          {msg.cards.map(renderProductCard)}
                        </div>
                      )}

                      {/* Product Comparison Table */}
                      {Array.isArray(msg.comparison) && msg.comparison.length >= 2 && (
                        <div className="mt-2.5 overflow-x-auto rounded-lg border border-[#E4E7EC] dark:border-slate-700">
                          <table className="w-full text-[11px] text-left">
                            <thead className="bg-[#F8FAFC] dark:bg-slate-800 text-[#475467] dark:text-slate-300">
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

                      {/* Manual Courier & Shipment Tracking */}
                      {msg.order_tracking && (
                        <div className="mt-2.5 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800/70 p-2.5 space-y-1.5 text-[11px]">
                          <div className="flex items-center justify-between gap-2 font-semibold text-[#101828] dark:text-white">
                            <span className="inline-flex items-center gap-1 tabular-nums">
                              <Package className="w-3.5 h-3.5 text-[#1746A2] dark:text-blue-400" />
                              {msg.order_tracking.order_number}
                            </span>
                            <span className="tabular-nums font-bold text-[#1746A2] dark:text-blue-400">
                              {formatBDT(msg.order_tracking.total_amount)}
                            </span>
                          </div>
                          <div className="grid grid-cols-2 gap-1.5 text-[#475467] dark:text-slate-300">
                            <div>Order: {msg.order_tracking.order_status}</div>
                            <div>
                              Pay: {msg.order_tracking.payment_method.toUpperCase()} ({msg.order_tracking.payment_status})
                            </div>
                            {msg.order_tracking.courier_name && (
                              <div>Courier: {msg.order_tracking.courier_name}</div>
                            )}
                            {msg.order_tracking.tracking_number && (
                              <div className="tabular-nums font-mono">Track: {msg.order_tracking.tracking_number}</div>
                            )}
                          </div>
                          {(msg.order_tracking.shipment_status || msg.order_tracking.estimated_days) && (
                            <div className="flex items-center justify-between pt-1 border-t border-[#E4E7EC] dark:border-slate-700">
                              <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold capitalize">
                                <Truck className="w-3.5 h-3.5" />
                                {msg.order_tracking.shipment_status
                                  ? `Shipment: ${msg.order_tracking.shipment_status.replace(/_/g, ' ')}`
                                  : `ETA: ${msg.order_tracking.estimated_days}`}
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
                        </div>
                      )}

                      {/* Conversational AI Order Draft -> 5 Payment Methods + Confirmation Gate */}
                      {msg.order_draft && (
                        <OrderDraftForm
                          draft={msg.order_draft}
                          user={user}
                          aiLang={aiLang}
                          conversationId={conversationId}
                          onSubmitted={() => {}}
                          onNavigate={onNavigate}
                        />
                      )}
                    </div>

                    {/* Message utility bar: Copy, Listen (TTS), Pause/Stop, Thumbs */}
                    {!isCustomer && msg.content && !isThisStreaming && (
                      <div className="flex items-center gap-1.5 mt-1 px-1 text-[#98A2B3]">
                        <button
                          type="button"
                          aria-label="Copy response"
                          title="Copy"
                          onClick={() => handleCopyMessage(msg.id, msg.content)}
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
                        {msg.id > 0 && (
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

          {/* Composer with Voice Mic + Streaming Stop */}
          {languageSelected && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendMessage();
              }}
              className="p-3 bg-white dark:bg-slate-900 border-t border-[#E4E7EC] dark:border-slate-800 flex items-center gap-2 shrink-0"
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
                      : 'border-[#D0D5DD] dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800 text-[#475467] dark:text-slate-200 hover:border-[#1746A2]'
                  }`}
                >
                  {recording ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                </button>
              )}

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
                        ? 'লিখুন বা কথা বলুন...'
                        : 'Ask about products, payments, tracking...'
                }
                className="flex-1 px-3 py-2 rounded-xl border border-[#D0D5DD] dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800 text-sm sm:text-xs text-[#101828] dark:text-slate-100 placeholder:text-[#98A2B3] disabled:opacity-60"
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
