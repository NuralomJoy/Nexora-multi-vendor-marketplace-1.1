import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Crown,
  Eye,
  ImagePlus,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import type { PremiumPaymentRequest, PremiumPlan, User } from '../types.ts';
import {
  apiFetch,
  fetchAuthorizedBlobUrl,
  formatBDT,
  getAuthToken,
  getGuestSessionId,
  normalizeBdPhoneInput,
} from '../lib/api.ts';
import { type AppLanguage, isValidBangladeshPhoneInput } from '../lib/i18n.ts';

interface MfsMethod {
  code: 'bkash' | 'nagad' | 'rocket';
  display_name: string;
  merchant_account: string;
  account_type: string;
  instructions: string;
}

interface PremiumMyResponse {
  membership: {
    status: string;
    planId: number | null;
    planName: string;
    expiresAt: string;
  };
  plans: PremiumPlan[];
  requests: PremiumPaymentRequest[];
  paymentMethods: MfsMethod[];
}

interface CustomerPremiumPanelProps {
  user: User | null;
  role: 'customer' | 'seller';
  lang?: AppLanguage;
  onRefreshUser?: () => void | Promise<void>;
  onOpenAuthModal?: (mode: 'login') => void;
}

export function CustomerPremiumPanel({
  user,
  role,
  lang = 'en',
  onRefreshUser,
  onOpenAuthModal,
}: CustomerPremiumPanelProps) {
  const isBn = lang === 'bn';
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [data, setData] = useState<PremiumMyResponse | null>(null);

  const [selectedPlanId, setSelectedPlanId] = useState<number | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<'bkash' | 'nagad' | 'rocket'>('bkash');
  const [senderNumber, setSenderNumber] = useState(user?.phone || '');
  const [trxId, setTrxId] = useState('');
  const [note, setNote] = useState('');
  const [screenshotUrl, setScreenshotUrl] = useState('');
  const [screenshotPreview, setScreenshotPreview] = useState('');
  const [uploadingScreenshot, setUploadingScreenshot] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [copiedCode, setCopiedCode] = useState('');
  const [previewModal, setPreviewModal] = useState<{ title: string; url: string; loading: boolean; error: string } | null>(null);

  const loadPremium = useCallback(async () => {
    setError('');
    if (!user) {
      try {
        const pub = await apiFetch<{ plans: PremiumPlan[]; paymentMethods: MfsMethod[] }>(
          `/premium/plans?role=${role}`
        );
        setData({
          membership: { status: 'none', planId: null, planName: '', expiresAt: '' },
          plans: pub.plans || [],
          requests: [],
          paymentMethods: pub.paymentMethods || [],
        });
        if (!selectedPlanId && pub.plans?.length) {
          setSelectedPlanId(pub.plans[0].id);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load premium plans.');
      } finally {
        setLoading(false);
      }
      return;
    }

    try {
      const res = await apiFetch<PremiumMyResponse>('/premium/my');
      setData(res);
      if (res.plans?.length && !res.plans.some((p) => p.id === selectedPlanId)) {
        setSelectedPlanId(res.plans[0].id);
      }
      if (res.paymentMethods?.length && !res.paymentMethods.some((m) => m.code === paymentMethod)) {
        setPaymentMethod(res.paymentMethods[0].code);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load premium membership details.');
    } finally {
      setLoading(false);
    }
  }, [user, role, selectedPlanId, paymentMethod]);

  useEffect(() => {
    loadPremium();
  }, [loadPremium]);

  const handleScreenshotUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    setUploadingScreenshot(true);
    try {
      const form = new FormData();
      form.append('screenshot', file);
      const headers: Record<string, string> = {
        'X-Requested-With': 'XMLHttpRequest',
        'x-guest-session': getGuestSessionId(),
      };
      const tok = getAuthToken();
      if (tok) headers['Authorization'] = `Bearer ${tok}`;
      const res = await fetch('/api/premium/upload-screenshot', {
        method: 'POST',
        headers,
        body: form,
        credentials: 'include',
      });
      const json = (await res.json().catch(() => ({}))) as { url?: string; previewUrl?: string; error?: string };
      if (!res.ok || !json.url) {
        throw new Error(json.error || `Upload failed (${res.status})`);
      }
      setScreenshotUrl(json.url);
      setScreenshotPreview(json.previewUrl || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not upload payment screenshot.');
    } finally {
      setUploadingScreenshot(false);
    }
  };

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    if (!user) {
      onOpenAuthModal?.('login');
      return;
    }
    if (!selectedPlanId) {
      setError(isBn ? 'অনুগ্রহ করে একটি প্রিমিয়াম প্ল্যান নির্বাচন করুন।' : 'Please select a premium plan.');
      return;
    }
    if (!isValidBangladeshPhoneInput(senderNumber)) {
      setError(
        isBn
          ? 'সঠিক ১১ ডিজিটের প্রেরক মোবাইল নম্বর দিন (যেমন: 017XXXXXXXX)।'
          : 'Please enter a valid 11-digit sender mobile number (e.g. 017XXXXXXXX).'
      );
      return;
    }
    const cleanTrx = trxId.trim().toUpperCase();
    if (cleanTrx.length < 4) {
      setError(
        isBn
          ? 'কমপক্ষে ৪ অক্ষরের সঠিক ট্রানজেকশন আইডি (TrxID) লিখুন।'
          : 'Please enter a valid Transaction ID (at least 4 characters).'
      );
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<{ request: PremiumPaymentRequest }>('/premium/requests', {
        method: 'POST',
        body: JSON.stringify({
          planId: selectedPlanId,
          paymentMethod,
          senderNumber: normalizeBdPhoneInput(senderNumber),
          trxId: cleanTrx,
          screenshotUrl,
          note: note.trim(),
        }),
      });
      setTrxId('');
      setNote('');
      setScreenshotUrl('');
      setScreenshotPreview('');
      setSuccessMsg(
        isBn
          ? `আপনার পেমেন্ট অনুরোধ (${res.request.request_code}) জমা হয়েছে। অ্যাডমিন যাচাই করে অনুমোদন দিলে প্রিমিয়াম মেম্বারশিপ সক্রিয় হবে।`
          : `Payment request ${res.request.request_code} submitted! Your premium membership will remain Pending until Admin verifies and approves your payment.`
      );
      await loadPremium();
      await onRefreshUser?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit premium payment request.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleViewProtectedImage = async (url: string, title: string) => {
    if (previewModal?.url) URL.revokeObjectURL(previewModal.url);
    setPreviewModal({ title, url: '', loading: true, error: '' });
    try {
      const { objectUrl } = await fetchAuthorizedBlobUrl(url);
      setPreviewModal({ title, url: objectUrl, loading: false, error: '' });
    } catch (err) {
      setPreviewModal({
        title,
        url: '',
        loading: false,
        error: err instanceof Error ? err.message : 'Could not load screenshot.',
      });
    }
  };

  const selectedPlan = data?.plans.find((p) => p.id === selectedPlanId) || data?.plans[0] || null;
  const activeMethodObj =
    data?.paymentMethods.find((m) => m.code === paymentMethod) || data?.paymentMethods[0] || null;
  const membership = data?.membership;
  const isActivePremium = membership?.status === 'active';
  const hasPendingReq = Boolean(data?.requests.some((r) => r.status === 'pending'));

  if (loading) {
    return (
      <div className="py-12 flex items-center justify-center gap-2 text-xs text-[#64748B] dark:text-slate-400">
        <Loader2 className="w-4 h-4 animate-spin text-[#0755E9]" />
        <span>{isBn ? 'প্রিমিয়াম মেম্বারশিপ তথ্য লোড হচ্ছে...' : 'Loading Premium Membership plans...'}</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Status Banner */}
      <div
        className={`rounded-2xl p-5 sm:p-6 border flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
          isActivePremium
            ? 'bg-gradient-to-r from-[#071B42] via-[#0A2F75] to-[#0755E9] text-white border-[#0755E9]'
            : 'bg-gradient-to-r from-[#071B42] to-[#113372] text-white border-[#1746A2]'
        }`}
      >
        <div className="flex items-start gap-4">
          <div className="w-12 h-12 rounded-2xl bg-amber-400/20 border border-amber-300/40 text-amber-300 flex items-center justify-center shrink-0">
            <Crown className="w-6 h-6" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-display font-bold text-lg sm:text-xl text-white">
                {role === 'seller'
                  ? isBn
                    ? 'NEXORA সেলার প্রিমিয়াম মেম্বারশিপ'
                    : 'NEXORA Seller Premium Membership'
                  : isBn
                    ? 'NEXORA প্রিমিয়াম মেম্বারশিপ'
                    : 'NEXORA Customer Premium Membership'}
              </h1>
              <span
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase ${
                  isActivePremium
                    ? 'bg-emerald-400/25 text-emerald-200 border border-emerald-300/40'
                    : hasPendingReq
                      ? 'bg-amber-400/25 text-amber-200 border border-amber-300/40'
                      : 'bg-white/15 text-blue-100 border border-white/20'
                }`}
              >
                {isActivePremium
                  ? isBn
                    ? 'সক্রিয় প্রিমিয়াম'
                    : 'Active Premium'
                  : hasPendingReq
                    ? isBn
                      ? 'যাচাই অপেক্ষমাণ'
                      : 'Approval Pending'
                    : isBn
                      ? 'ফ্রি মেম্বার'
                      : 'Standard Tier'}
              </span>
            </div>
            <p className="text-xs text-blue-100/90 mt-1">
              {isActivePremium
                ? `${membership?.planName || 'Premium'} · ${isBn ? 'মেয়াদ' : 'Valid until'} ${String(membership?.expiresAt || '').slice(0, 10)}`
                : isBn
                  ? 'bKash, Nagad বা Rocket-এ ম্যানুয়াল পেমেন্টের মাধ্যমে আপগ্রেড করুন। অ্যাডমিন যাচাইয়ের পরেই মেম্বারশিপ সক্রিয় হবে।'
                  : 'Upgrade via manual bKash, Nagad, or Rocket payment. Membership activates only after Admin verifies your transaction.'}
            </p>
          </div>
        </div>
        {isActivePremium && (
          <div className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/15 border border-white/20 text-xs font-bold text-amber-200 shrink-0">
            <Sparkles className="w-4 h-4" />
            <span>{membership?.planName}</span>
          </div>
        )}
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {successMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Plans Grid */}
      <div className="space-y-3">
        <h2 className="font-display font-bold text-base text-[#071B42] dark:text-white">
          {isBn ? '১. প্রিমিয়াম প্ল্যান নির্বাচন করুন' : '1. Choose a Membership Plan'}
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {(data?.plans || []).map((plan) => {
            const isSelected = selectedPlan?.id === plan.id;
            return (
              <button
                key={plan.id}
                type="button"
                onClick={() => setSelectedPlanId(plan.id)}
                className={`p-5 rounded-2xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-4 ${
                  isSelected
                    ? 'border-[#0755E9] bg-[#EFF6FF] dark:bg-slate-800 ring-2 ring-[#0755E9]/25'
                    : 'border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-[#0755E9]/50'
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="inline-block px-2 py-0.5 rounded-md bg-[#0755E9]/10 text-[#0755E9] dark:text-blue-300 text-[10px] font-bold uppercase tracking-wider">
                        {plan.badge_label || 'PREMIUM'}
                      </span>
                      <h3 className="font-display font-bold text-base text-[#071B42] dark:text-white mt-1.5">
                        {plan.name}
                      </h3>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-display font-extrabold text-xl text-[#0755E9] dark:text-blue-400 tabular-nums">
                        {formatBDT(plan.price_bdt)}
                      </p>
                      <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                        {plan.duration_days} {isBn ? 'দিন' : 'days'}
                      </p>
                    </div>
                  </div>
                  <ul className="space-y-1.5 text-xs text-[#334155] dark:text-slate-300">
                    {(plan.benefits || []).map((b, i) => (
                      <li key={i} className="flex items-start gap-2">
                        <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                        <span>{b}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div
                  className={`text-xs font-bold py-2 px-3 rounded-xl text-center ${
                    isSelected
                      ? 'bg-[#0755E9] text-white'
                      : 'bg-[#F1F5F9] dark:bg-slate-800 text-[#071B42] dark:text-slate-200'
                  }`}
                >
                  {isSelected
                    ? isBn
                      ? 'নির্বাচিত প্ল্যান'
                      : 'Selected Plan'
                    : isBn
                      ? 'এই প্ল্যান বেছে নিন'
                      : 'Select This Plan'}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Payment Form */}
      {selectedPlan && (
        <form
          onSubmit={handleSubmitRequest}
          className="rounded-2xl bg-[#F8FAFC] dark:bg-slate-800/60 border border-[#DCE5F5] dark:border-slate-700 p-5 sm:p-6 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display font-bold text-base text-[#071B42] dark:text-white">
                {isBn ? '২. মোবাইল ব্যাংকিং পেমেন্ট সম্পন্ন করুন' : '2. Send Payment & Submit Verification'}
              </h2>
              <p className="text-xs text-[#64748B] dark:text-slate-400 mt-0.5">
                {isBn
                  ? `নির্বাচিত: ${selectedPlan.name} (${formatBDT(selectedPlan.price_bdt)})`
                  : `Selected: ${selectedPlan.name} — Payable ${formatBDT(selectedPlan.price_bdt)} (${selectedPlan.duration_days} days)`}
              </p>
            </div>
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0755E9] dark:text-blue-400">
              <ShieldCheck className="w-4 h-4" />
              <span>{isBn ? 'অ্যাডমিন যাচাই সুরক্ষিত' : 'Verified by NEXORA Finance'}</span>
            </span>
          </div>

          {/* Method selector: bKash / Nagad / Rocket */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {(['bkash', 'nagad', 'rocket'] as const).map((code) => {
              const cfg = data?.paymentMethods.find((m) => m.code === code);
              const label = cfg?.display_name || (code === 'bkash' ? 'bKash' : code === 'nagad' ? 'Nagad' : 'Rocket');
              const selected = paymentMethod === code;
              return (
                <button
                  key={code}
                  type="button"
                  onClick={() => setPaymentMethod(code)}
                  className={`p-3.5 rounded-xl border text-left cursor-pointer transition-colors ${
                    selected
                      ? 'border-[#0755E9] bg-white dark:bg-slate-900 ring-1 ring-[#0755E9]/40'
                      : 'border-[#DCE5F5] dark:border-slate-700 bg-white/70 dark:bg-slate-900/50 hover:border-[#0755E9]/50'
                  }`}
                >
                  <p className="font-display font-bold text-sm text-[#071B42] dark:text-white">{label}</p>
                  <p className="text-[11px] font-mono text-[#0755E9] dark:text-blue-400 mt-1">
                    {cfg?.merchant_account || 'Configured in Checkout'}
                  </p>
                  <p className="text-[10px] text-[#64748B] dark:text-slate-400 mt-0.5">
                    {cfg?.account_type || 'Personal / Merchant'}
                  </p>
                </button>
              );
            })}
          </div>

          {activeMethodObj?.merchant_account && (
            <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-[#CFE0FF] dark:border-slate-700 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="space-y-1">
                <p className="font-semibold text-[#071B42] dark:text-white">
                  Send <span className="text-[#0755E9] dark:text-blue-400 font-extrabold">{formatBDT(selectedPlan.price_bdt)}</span> to{' '}
                  <span className="uppercase font-bold">{activeMethodObj.display_name}</span> ({activeMethodObj.account_type || 'Personal'}):
                </p>
                <p className="font-mono text-base font-extrabold text-[#0755E9] dark:text-blue-400">
                  {activeMethodObj.merchant_account}
                </p>
                {activeMethodObj.instructions && (
                  <p className="text-[11px] text-[#64748B] dark:text-slate-400">{activeMethodObj.instructions}</p>
                )}
              </div>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(activeMethodObj.merchant_account);
                    setCopiedCode(activeMethodObj.code);
                    setTimeout(() => setCopiedCode(''), 1800);
                  } catch {
                    // ignore
                  }
                }}
                className="px-3 min-h-[34px] rounded-lg border border-[#DCE5F5] dark:border-slate-700 text-xs font-semibold text-[#0755E9] dark:text-blue-400 inline-flex items-center gap-1.5 cursor-pointer"
              >
                {copiedCode === activeMethodObj.code ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedCode === activeMethodObj.code ? 'Copied' : 'Copy Number'}</span>
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="block font-semibold text-[#071B42] dark:text-slate-200 mb-1">
                {isBn ? `প্রেরকের ${paymentMethod.toUpperCase()} নম্বর *` : `Sender ${paymentMethod.toUpperCase()} Number *`}
              </label>
              <input
                required
                type="tel"
                value={senderNumber}
                onChange={(e) => setSenderNumber(e.target.value)}
                placeholder="017XXXXXXXX"
                className="w-full px-3.5 min-h-[40px] rounded-xl border border-[#DCE5F5] dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-[#071B42] dark:text-white tabular-nums"
              />
            </div>
            <div>
              <label className="block font-semibold text-[#071B42] dark:text-slate-200 mb-1">
                {isBn ? 'ট্রানজেকশন আইডি (TrxID) *' : 'Transaction ID (TrxID) *'}
              </label>
              <input
                required
                value={trxId}
                onChange={(e) => setTrxId(e.target.value.toUpperCase())}
                placeholder="e.g. NX98ABC123"
                className="w-full px-3.5 min-h-[40px] rounded-xl border border-[#DCE5F5] dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-[#071B42] dark:text-white font-mono uppercase"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-2 px-4 min-h-[40px] rounded-xl border border-dashed border-[#0755E9]/60 bg-white dark:bg-slate-900 font-semibold text-[#0755E9] dark:text-blue-400 cursor-pointer hover:bg-[#EFF6FF]">
                <ImagePlus className="w-4 h-4" />
                <span>
                  {uploadingScreenshot
                    ? isBn
                      ? 'আপলোড হচ্ছে...'
                      : 'Uploading...'
                    : screenshotUrl
                      ? isBn
                        ? 'স্ক্রিনশট সংযুক্ত হয়েছে'
                        : 'Screenshot Attached'
                      : isBn
                        ? 'পেমেন্ট স্ক্রিনশট আপলোড'
                        : 'Upload Payment Screenshot'}
                </span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/avif"
                  onChange={handleScreenshotUpload}
                  className="sr-only"
                />
              </label>
              {screenshotPreview && (
                <div className="relative">
                  <img
                    src={screenshotPreview}
                    alt="Payment proof"
                    className="w-10 h-10 rounded-lg object-cover border border-[#DCE5F5]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setScreenshotUrl('');
                      setScreenshotPreview('');
                    }}
                    className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-rose-600 text-white flex items-center justify-center text-[10px] cursor-pointer"
                    aria-label="Remove screenshot"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                </div>
              )}
            </div>
            <div>
              <input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={isBn ? 'অতিরিক্ত নোট (ঐচ্ছিক)' : 'Optional reference note for Admin'}
                className="w-full px-3.5 min-h-[40px] rounded-xl border border-[#DCE5F5] dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-[#071B42] dark:text-white"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <p className="text-[11px] text-[#64748B] dark:text-slate-400">
              {isBn
                ? 'পেমেন্ট জমা দেওয়ার পর স্ট্যাটাস "Pending" থাকবে এবং অ্যাডমিন অনুমোদনের সাথে সাথে মেম্বারশিপ সক্রিয় হবে।'
                : 'Your request will stay Pending after submission until Admin verifies and approves your TrxID.'}
            </p>
            <button
              type="submit"
              disabled={submitting || uploadingScreenshot}
              className="px-6 min-h-[42px] rounded-xl bg-[#0755E9] hover:bg-[#0645C4] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
            >
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Crown className="w-4 h-4" />}
              <span>
                {submitting
                  ? isBn
                    ? 'জমা হচ্ছে...'
                    : 'Submitting...'
                  : isBn
                    ? 'প্রিমিয়াম পেমেন্ট জমা দিন'
                    : 'Submit Payment for Approval'}
              </span>
            </button>
          </div>
        </form>
      )}

      {/* Request History */}
      {user && data && data.requests.length > 0 && (
        <div className="space-y-3">
          <h2 className="font-display font-bold text-base text-[#071B42] dark:text-white">
            {isBn ? 'প্রিমিয়াম পেমেন্ট অনুরোধের ইতিহাস' : 'Premium Payment Request History'}
          </h2>
          <div className="space-y-2.5">
            {data.requests.map((req) => {
              const badge =
                req.status === 'approved'
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                  : req.status === 'rejected'
                    ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                    : 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800';
              return (
                <div
                  key={req.id}
                  className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 text-xs space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold text-[#0755E9] dark:text-blue-400">{req.request_code}</span>
                      <span className="font-bold text-[#071B42] dark:text-white">{req.plan_name}</span>
                      <span className="text-[#64748B] dark:text-slate-400 tabular-nums">
                        {formatBDT(req.amount_bdt)} · {req.payment_method.toUpperCase()}
                      </span>
                    </div>
                    <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border font-bold capitalize ${badge}`}>
                      {req.status === 'approved' ? (
                        <CheckCircle2 className="w-3 h-3" />
                      ) : req.status === 'rejected' ? (
                        <XCircle className="w-3 h-3" />
                      ) : (
                        <Clock className="w-3 h-3" />
                      )}
                      <span>{req.status}</span>
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-[#64748B] dark:text-slate-400">
                    <span>
                      TrxID: <strong className="font-mono text-[#071B42] dark:text-slate-200">{req.trx_id}</strong>
                    </span>
                    <span>
                      Sender: <strong className="font-mono">{req.sender_number}</strong>
                    </span>
                    <span>Submitted: {String(req.created_at || '').slice(0, 10)}</span>
                    {req.expires_at && req.status === 'approved' && (
                      <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                        Valid until {req.expires_at.slice(0, 10)}
                      </span>
                    )}
                    {req.screenshot_url && (
                      <button
                        type="button"
                        onClick={() => handleViewProtectedImage(req.screenshot_url, `Screenshot — ${req.request_code}`)}
                        className="inline-flex items-center gap-1 text-[#0755E9] dark:text-blue-400 font-semibold hover:underline cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>View Screenshot</span>
                      </button>
                    )}
                  </div>
                  {req.status === 'rejected' && (
                    <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-bold">Rejection Reason:</p>
                        <p>{req.rejection_reason || 'Transaction could not be verified.'}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedPlanId(req.plan_id);
                          setPaymentMethod(req.payment_method);
                          setSenderNumber(req.sender_number);
                          setTrxId('');
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0755E9] text-white font-semibold cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Resubmit Request</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {previewModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          onClick={() => {
            if (previewModal.url) URL.revokeObjectURL(previewModal.url);
            setPreviewModal(null);
          }}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 rounded-2xl max-w-lg w-full overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-[#E4E7EC] dark:border-slate-800 flex items-center justify-between">
              <h3 className="font-display font-bold text-sm text-[#071B42] dark:text-white">{previewModal.title}</h3>
              <button
                type="button"
                onClick={() => {
                  if (previewModal.url) URL.revokeObjectURL(previewModal.url);
                  setPreviewModal(null);
                }}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 flex items-center justify-center min-h-[220px] bg-[#F7F9FD] dark:bg-slate-950">
              {previewModal.loading ? (
                <Loader2 className="w-5 h-5 animate-spin text-[#0755E9]" />
              ) : previewModal.error ? (
                <p className="text-xs text-rose-600">{previewModal.error}</p>
              ) : (
                <img src={previewModal.url} alt={previewModal.title} className="max-h-[70vh] w-auto rounded-lg" />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default CustomerPremiumPanel;
