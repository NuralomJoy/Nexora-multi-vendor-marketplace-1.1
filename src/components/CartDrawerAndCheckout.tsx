import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Award,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  ExternalLink,
  FileDown,
  ImagePlus,
  Loader2,
  Minus,
  Plus,
  Printer,
  ShieldCheck,
  ShoppingBag,
  Tag,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import type {
  AppView,
  CartItem,
  DeliveryZone,
  Order,
  OrderReceiptData,
  PaymentMethodConfig,
  Product,
  SiteSettings,
  User,
} from '../types.ts';
import { apiFetch, BD_DIVISIONS, formatBDT, getDistrictsForDivision, getEffectivePrice, isManualPaymentConfigured, uploadPaymentReceipt } from '../lib/api.ts';
import { type AppLanguage, getUiCopy, isValidBangladeshPhoneInput, localizeStatus } from '../lib/i18n.ts';
import { downloadOrderReceiptPdf } from '../lib/receiptPdf.ts';
import { ProductVisual } from './ProductVisual.tsx';

interface CartDrawerProps {
  open: boolean;
  items: CartItem[];
  lang?: AppLanguage;
  onClose: () => void;
  onUpdateQty: (cartItemId: number, qty: number) => void;
  onRemoveItem: (cartItemId: number) => void;
  onProceedToCheckout: () => void;
  onContinueShopping: () => void;
  onViewFullCart?: () => void;
}

const DEFAULT_FREE_SHIPPING_THRESHOLD = 3000;

export function CartDrawer({
  open,
  items,
  lang = 'bn',
  onClose,
  onUpdateQty,
  onRemoveItem,
  onProceedToCheckout,
  onContinueShopping,
  onViewFullCart,
}: CartDrawerProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const ui = getUiCopy(lang);
  const subtotal = items.reduce(
    (sum, item) => sum + getEffectivePrice(item.selling_price, item.discount_percent) * item.quantity,
    0
  );
  const freeRemaining = Math.max(0, DEFAULT_FREE_SHIPPING_THRESHOLD - subtotal);
  const progressPct = Math.min(100, Math.round((subtotal / DEFAULT_FREE_SHIPPING_THRESHOLD) * 100));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={ui.shoppingCart(items.length)}
      className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-[1px] animate-nx-fade-in"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-white dark:bg-slate-900 h-full flex flex-col shadow-2xl animate-nx-slide-in-right"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-[#E4E7EC] dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShoppingBag className="w-5 h-5 text-[#1746A2] dark:text-blue-400" />
            <h2 className="font-display font-bold text-base text-[#0B1F3A] dark:text-white">{ui.shoppingCart(items.length)}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close cart"
            className="min-w-[36px] min-h-[36px] rounded-lg flex items-center justify-center text-[#475467] hover:text-[#101828] dark:text-slate-300 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Free Delivery Progress Bar */}
        {items.length > 0 && (
          <div className="px-5 py-3 bg-[#F5F9FF] dark:bg-slate-800/70 border-b border-[#E4E7EC] dark:border-slate-800 space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-medium text-[#0B1F3A] dark:text-slate-100">
              <Truck className="w-4 h-4 text-[#1746A2] dark:text-blue-400 shrink-0" />
              <span>
                {freeRemaining === 0
                  ? ui.freeShippingUnlocked
                  : ui.freeShippingProgress(formatBDT(freeRemaining))}
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  freeRemaining === 0 ? 'bg-emerald-500' : 'bg-[#1746A2] dark:bg-blue-500'
                }`}
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {items.length === 0 ? (
            <div className="py-16 text-center space-y-3">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-[#EFF6FF] dark:bg-slate-800 text-[#1746A2] dark:text-blue-400 flex items-center justify-center">
                <ShoppingBag className="w-6 h-6" />
              </div>
              <p className="font-display font-bold text-base text-[#0B1F3A] dark:text-white">{ui.emptyCartTitle}</p>
              <p className="text-xs text-[#475467] dark:text-slate-300 max-w-xs mx-auto">
                {ui.emptyCartDesc}
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onContinueShopping();
                }}
                className="px-5 min-h-[40px] rounded-xl bg-[#1746A2] hover:bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
              >
                {ui.exploreProducts}
              </button>
            </div>
          ) : (
            items.map((item) => {
              const unit = getEffectivePrice(item.selling_price, item.discount_percent);
              return (
                <div key={item.id} className="flex gap-3.5 pb-4 border-b border-[#E4E7EC] dark:border-slate-800">
                  <div className="w-20 h-16 rounded-xl bg-[#F5F9FF] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700 overflow-hidden shrink-0">
                    <ProductVisual imageUrl={item.image_url} title={item.name} brand={item.brand} width={80} height={64} className="w-full h-full" iconSize="w-6 h-6" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-[#101828] dark:text-slate-100 truncate">{item.name}</p>
                    <p className="text-xs text-[#475467] dark:text-slate-400 truncate">
                      {item.variant_label} · {item.store_name}
                    </p>
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-[#1746A2] dark:text-blue-400 tabular-nums">{formatBDT(unit * item.quantity)}</span>
                      <div className="flex items-center gap-2">
                        <div className="inline-flex items-center border border-[#E4E7EC] dark:border-slate-700 rounded-lg bg-[#F8FAFC] dark:bg-slate-800">
                          <button
                            type="button"
                            onClick={() => onUpdateQty(item.id, item.quantity - 1)}
                            aria-label={`Decrease quantity for ${item.name}`}
                            className="min-w-[34px] min-h-[34px] flex items-center justify-center text-[#101828] dark:text-slate-200 hover:text-[#1746A2] cursor-pointer"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="px-2 text-xs font-semibold tabular-nums text-[#101828] dark:text-slate-100">{item.quantity}</span>
                          <button
                            type="button"
                            disabled={item.quantity >= item.stock_qty}
                            onClick={() => onUpdateQty(item.id, item.quantity + 1)}
                            aria-label={`Increase quantity for ${item.name}`}
                            className="min-w-[34px] min-h-[34px] flex items-center justify-center text-[#101828] dark:text-slate-200 hover:text-[#1746A2] disabled:opacity-40 cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => onRemoveItem(item.id)}
                          aria-label={`Remove ${item.name} from cart`}
                          className="min-w-[34px] min-h-[34px] flex items-center justify-center text-[#475467] dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {items.length > 0 && (
          <div className="p-5 border-t border-[#E4E7EC] dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-800/60 space-y-3">
            <div className="flex items-center justify-between text-sm">
              <span className="text-[#475467] dark:text-slate-300">{ui.subtotal}</span>
              <span className="font-display font-bold text-lg text-[#0B1F3A] dark:text-white tabular-nums">{formatBDT(subtotal)}</span>
            </div>
            <p className="text-[11px] text-[#475467] dark:text-slate-400">{ui.checkoutCalcNote}</p>
            {onViewFullCart && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onViewFullCart();
                }}
                className="w-full min-h-[40px] px-4 rounded-xl border border-[#DCE5F5] dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-[#0755E9] text-xs font-semibold text-[#0755E9] dark:text-blue-400 cursor-pointer"
              >
                {lang === 'bn' ? 'সম্পূর্ণ কার্ট দেখুন' : 'View Full Cart'}
              </button>
            )}
            <div className="grid grid-cols-2 gap-2.5 pt-0.5">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[42px] px-4 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-[#101828] dark:text-slate-100 hover:border-[#0755E9] cursor-pointer"
              >
                {ui.continueShopping}
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onProceedToCheckout();
                }}
                className="min-h-[42px] px-4 rounded-xl bg-[#0755E9] hover:bg-[#0645C4] text-white text-xs font-semibold cursor-pointer"
              >
                {ui.proceedToCheckout}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

interface CheckoutViewProps {
  user: User | null;
  cartItems: CartItem[];
  directProduct?: { product: Product; quantity: number; variantLabel: string };
  deliveryZones: DeliveryZone[];
  paymentMethods?: PaymentMethodConfig[];
  settings: SiteSettings;
  lang?: AppLanguage;
  onOrderComplete: (order: Order) => void;
  onNavigate: (view: AppView) => void;
  onBack?: () => void;
  onOpenAuthModal?: (mode: 'login') => void;
}

const FALLBACK_PAYMENT_METHODS: PaymentMethodConfig[] = [
  {
    id: 1,
    code: 'cod',
    display_name: 'Cash on Delivery (COD)',
    payment_type: 'cod',
    is_enabled: 1,
    sort_order: 1,
    merchant_account: '',
    account_type: 'Cash at Doorstep',
    instructions: 'Pay in cash when your parcel arrives at your doorstep.',
    verification_rules: '',
  },
];

export function CheckoutView({
  user,
  cartItems,
  directProduct,
  deliveryZones,
  paymentMethods = [],
  settings,
  lang = 'bn',
  onOrderComplete,
  onNavigate,
  onBack,
  onOpenAuthModal,
}: CheckoutViewProps) {
  const ui = getUiCopy(lang);
  const activePaymentMethods = useMemo(
    () =>
      (paymentMethods.length > 0 ? paymentMethods : FALLBACK_PAYMENT_METHODS)
        .filter((m) => m.is_enabled === 1)
        .sort((a, b) => a.sort_order - b.sort_order),
    [paymentMethods]
  );

  const availableDivisions =
    deliveryZones.length > 0 ? deliveryZones.map((z) => z.division) : BD_DIVISIONS;

  const [customerName, setCustomerName] = useState(user?.name || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [division, setDivision] = useState(
    user?.division && availableDivisions.includes(user.division) ? user.division : availableDivisions[0] || 'Dhaka'
  );
  const [district, setDistrict] = useState(user?.district || 'Dhaka');
  const [upazila, setUpazila] = useState('');
  const [fullAddress, setFullAddress] = useState('');
  const [deliveryInstructions, setDeliveryInstructions] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodConfig['code']>(
    activePaymentMethods[0]?.code || 'cod'
  );
  const [bkashSenderNumber, setBkashSenderNumber] = useState('');
  const [bkashTxId, setBkashTxId] = useState('');
  const [senderBankName, setSenderBankName] = useState('');
  const [paymentNote, setPaymentNote] = useState('');
  const [paymentReceiptUrl, setPaymentReceiptUrl] = useState('');
  const [receiptPreviewUrl, setReceiptPreviewUrl] = useState('');
  const [uploadingReceipt, setUploadingReceipt] = useState(false);
  const [receiptError, setReceiptError] = useState('');
  const [copiedAccount, setCopiedAccount] = useState(false);

  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<{ code: string; discount: number } | null>(null);
  const [couponError, setCouponError] = useState('');

  const [useLoyalty, setUseLoyalty] = useState(false);
  const [loyaltyPointsInput, setLoyaltyPointsInput] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [confirmedOrder, setConfirmedOrder] = useState<Order | null>(null);
  const [downloadingReceipt, setDownloadingReceipt] = useState(false);
  const [receiptDownloadError, setReceiptDownloadError] = useState('');

  const handleDownloadOrderReceipt = async (order: Order) => {
    setReceiptDownloadError('');
    setDownloadingReceipt(true);
    try {
      const res = await apiFetch<{ receipt: OrderReceiptData }>(
        `/orders/${order.id}/receipt?phone=${encodeURIComponent(order.phone)}`
      );
      await downloadOrderReceiptPdf(res.receipt);
    } catch (err) {
      setReceiptDownloadError(
        err instanceof Error ? err.message : lang === 'bn' ? 'রসিদ ডাউনলোড করা যায়নি।' : 'Could not download order receipt PDF.'
      );
    } finally {
      setDownloadingReceipt(false);
    }
  };

  useEffect(() => {
    if (activePaymentMethods.length > 0 && !activePaymentMethods.some((m) => m.code === paymentMethod)) {
      setPaymentMethod(activePaymentMethods[0].code);
    }
  }, [activePaymentMethods, paymentMethod]);

  const selectedMethodObj = activePaymentMethods.find((m) => m.code === paymentMethod) || activePaymentMethods[0];
  const isMfsSelected = Boolean(
    selectedMethodObj && ['bkash', 'nagad', 'rocket'].includes(selectedMethodObj.code)
  );
  const isBankSelected = Boolean(selectedMethodObj && selectedMethodObj.code === 'bank');
  const requiresManualRef = Boolean(
    selectedMethodObj &&
      selectedMethodObj.payment_type === 'manual' &&
      ['bkash', 'nagad', 'rocket', 'bank'].includes(selectedMethodObj.code)
  );
  const selectedMethodConfigured = isManualPaymentConfigured(selectedMethodObj, settings.bkash_merchant_number);

  const lineItems = directProduct
    ? [
        {
          id: 0,
          product_id: directProduct.product.id,
          variant_label: directProduct.variantLabel,
          quantity: directProduct.quantity,
          name: directProduct.product.name,
          brand: directProduct.product.brand,
          selling_price: directProduct.product.selling_price,
          discount_percent: directProduct.product.discount_percent,
          image_url: directProduct.product.image_url,
        },
      ]
    : cartItems;

  const subtotal = lineItems.reduce(
    (sum, item) => sum + getEffectivePrice(item.selling_price, item.discount_percent) * item.quantity,
    0
  );

  const zone = deliveryZones.find((z) => z.division === division) || deliveryZones[0];
  const baseDelivery = zone ? zone.standard_charge : 120;
  const zoneFreeThreshold = zone ? zone.free_threshold : 5000;
  const promoFreeMin = settings.free_shipping_promo_enabled ? Number(settings.free_shipping_promo_min || 0) : 0;
  const effectiveFreeThreshold =
    settings.free_shipping_promo_enabled && promoFreeMin > 0
      ? Math.min(zoneFreeThreshold, promoFreeMin)
      : zoneFreeThreshold;

  const deliveryCharge = subtotal >= effectiveFreeThreshold ? 0 : baseDelivery;
  const discountAmount = appliedCoupon ? Math.min(appliedCoupon.discount, subtotal) : 0;

  const pointValueBdt = Math.max(1, Number(settings.loyalty_point_value_bdt ?? 1));
  const maxRedeemPct = Math.min(100, Math.max(5, Number(settings.loyalty_max_redeem_percent ?? 25)));
  const availableLoyaltyPts = Math.max(0, Number(user?.loyalty_points || 0));
  const maxRedeemableBdt = Math.min(Math.max(0, subtotal - discountAmount), Math.floor((subtotal * maxRedeemPct) / 100));
  const maxRedeemablePts =
    user && settings.loyalty_enabled !== false
      ? Math.min(availableLoyaltyPts, Math.floor(maxRedeemableBdt / pointValueBdt))
      : 0;
  const requestedPts = loyaltyPointsInput.trim() === '' ? maxRedeemablePts : Math.floor(Number(loyaltyPointsInput) || 0);
  const appliedLoyaltyPts = useLoyalty && maxRedeemablePts > 0 ? Math.max(0, Math.min(maxRedeemablePts, requestedPts)) : 0;
  const loyaltyDiscount = appliedLoyaltyPts * pointValueBdt;

  const finalTotal = Math.max(0, subtotal + deliveryCharge - discountAmount - loyaltyDiscount);

  const minOrderAmount = Math.max(0, Number(settings.order_min_amount || 0));
  const maxOrderAmount = Math.max(0, Number(settings.order_max_amount || 0));
  const guestBlocked = settings.allow_guest_checkout === false && !user;
  const belowMinOrder = minOrderAmount > 0 && subtotal < minOrderAmount;
  const aboveMaxOrder = maxOrderAmount > 0 && subtotal > maxOrderAmount;

  const applyCoupon = async () => {
    setCouponError('');
    try {
      const res = await apiFetch<{ coupon: { code: string }; discount: number }>('/coupons/validate', {
        method: 'POST',
        body: JSON.stringify({ code: couponInput, subtotal }),
      });
      setAppliedCoupon({ code: res.coupon.code, discount: res.discount });
    } catch (err) {
      setAppliedCoupon(null);
      setCouponError(err instanceof Error ? err.message : lang === 'bn' ? 'অবৈধ কুপন কোড' : 'Invalid coupon');
    }
  };

  const handleReceiptSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setReceiptError('');
    setUploadingReceipt(true);
    try {
      const res = await uploadPaymentReceipt(file);
      setPaymentReceiptUrl(res.url);
      setReceiptPreviewUrl(res.previewUrl);
    } catch (err) {
      setReceiptError(err instanceof Error ? err.message : lang === 'bn' ? 'রসিদ আপলোড ব্যর্থ হয়েছে।' : 'Failed to upload receipt image.');
    } finally {
      setUploadingReceipt(false);
    }
  };

  const handleCopyAccount = async (val: string) => {
    if (!val) return;
    try {
      await navigator.clipboard.writeText(val);
      setCopiedAccount(true);
      setTimeout(() => setCopiedAccount(false), 2000);
    } catch {
      // clipboard fallback silently ignored
    }
  };

  const handleConfirmOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!isValidBangladeshPhoneInput(phone)) {
      setError(ui.bdPhoneInvalid);
      return;
    }
    if (requiresManualRef && !selectedMethodConfigured) {
      setError(
        lang === 'bn'
          ? `${selectedMethodObj?.display_name || 'এই পেমেন্ট মেথড'} এর প্রাপক অ্যাকাউন্ট এখনো অ্যাডমিন কনফিগার করেননি। অনুগ্রহ করে অন্য পেমেন্ট মেথড নির্বাচন করুন।`
          : `${selectedMethodObj?.display_name || 'Selected method'} receiving account has not been configured by the marketplace admin yet. Please choose another payment method.`
      );
      return;
    }
    if (requiresManualRef) {
      if (isMfsSelected && !isValidBangladeshPhoneInput(bkashSenderNumber)) {
        setError(
          lang === 'bn'
            ? `সঠিক ১১ ডিজিটের প্রেরক ${selectedMethodObj?.display_name || 'MFS'} মোবাইল নম্বর দিন।`
            : `Please enter a valid 11-digit sender ${selectedMethodObj?.display_name || 'MFS'} mobile number (e.g. 017XXXXXXXX).`
        );
        return;
      }
      if (isBankSelected && bkashSenderNumber.trim().length < 4) {
        setError(
          lang === 'bn'
            ? 'সঠিক প্রেরক ব্যাংক অ্যাকাউন্ট নম্বর বা হিসাবের নাম লিখুন।'
            : 'Please enter the sender bank account number or account title.'
        );
        return;
      }
      if (!bkashTxId.trim() || bkashTxId.trim().length < 4) {
        setError(
          lang === 'bn'
            ? 'কমপক্ষে ৪ অক্ষরের সঠিক ট্রানজেকশন আইডি / রেফারেন্স নম্বর লিখুন।'
            : 'Please enter a valid Transaction ID / Transfer Reference (at least 4 characters).'
        );
        return;
      }
    }
    setSubmitting(true);
    try {
      const payload: Record<string, unknown> = {
        customerName,
        phone,
        division,
        district,
        upazila,
        fullAddress,
        deliveryInstructions,
        paymentMethod,
        bkashTxId: requiresManualRef ? bkashTxId.trim().toUpperCase() : '',
        bkashSenderNumber: requiresManualRef ? bkashSenderNumber.trim() : '',
        senderBankName: requiresManualRef && isBankSelected ? senderBankName.trim() : '',
        paymentReceiptUrl: requiresManualRef ? paymentReceiptUrl : '',
        paymentNote: requiresManualRef ? paymentNote.trim() : '',
        couponCode: appliedCoupon?.code || '',
        loyaltyPointsToUse: appliedLoyaltyPts,
      };
      if (directProduct) {
        payload.directItems = [
          {
            productId: directProduct.product.id,
            variantLabel: directProduct.variantLabel,
            quantity: directProduct.quantity,
          },
        ];
      }

      const res = await apiFetch<{ order: Order }>('/orders', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      setConfirmedOrder(res.order);
      onOrderComplete(res.order);
    } catch (err) {
      setError(err instanceof Error ? err.message : lang === 'bn' ? 'অর্ডার সম্পন্ন করা যায়নি।' : 'Could not place order.');
    } finally {
      setSubmitting(false);
    }
  };

  if (confirmedOrder) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-12 pb-24">
        <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-6 md:p-8 space-y-6 animate-nx-fade-up">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div className="w-11 h-11 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wide text-[#1746A2] dark:text-blue-400">
                  {settings.site_name || 'NEXORA'} {lang === 'bn' ? 'অফিশিয়াল রসিদ' : 'Official Receipt'}
                </p>
                <h1 className="font-display font-bold text-2xl text-[#0B1F3A] dark:text-white">{ui.orderConfirmed}</h1>
                <p className="text-sm text-[#667085] dark:text-slate-400 mt-1">
                  {lang === 'bn' ? 'অর্ডার নম্বর' : 'Order'}{' '}
                  <span className="font-mono font-semibold text-[#1746A2] dark:text-blue-400">{confirmedOrder.order_number}</span>{' '}
                  {lang === 'bn' ? 'সফলভাবে গৃহীত হয়েছে।' : 'has been created and stock reserved.'}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={downloadingReceipt}
                onClick={() => handleDownloadOrderReceipt(confirmedOrder)}
                className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] rounded-lg bg-[#0755E9] hover:bg-[#0645C4] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
              >
                {downloadingReceipt ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileDown className="w-3.5 h-3.5" />}
                <span>{lang === 'bn' ? 'রসিদ ডাউনলোড (.PDF)' : 'Download Receipt (.PDF)'}</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 text-xs font-semibold text-[#101828] dark:text-slate-100 hover:border-[#1746A2] cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>{ui.printInvoice}</span>
              </button>
            </div>
          </div>

          {receiptDownloadError && (
            <p className="text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-xl px-3 py-2">
              {receiptDownloadError}
            </p>
          )}

          {settings.invoice_header_note && (
            <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700 text-xs text-[#667085] dark:text-slate-300">
              {settings.invoice_header_note}
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-4 rounded-xl bg-[#F5F9FF] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700 text-xs">
            <div>
              <p className="text-[#667085] dark:text-slate-400">{ui.paymentMethod}</p>
              <p className="font-semibold text-[#101828] dark:text-white mt-0.5 uppercase">{confirmedOrder.payment_method}</p>
            </div>
            <div>
              <p className="text-[#667085] dark:text-slate-400">{lang === 'bn' ? 'পেমেন্ট অবস্থা' : 'Payment Status'}</p>
              <p className="font-semibold text-amber-700 dark:text-amber-400 mt-0.5 capitalize">
                {confirmedOrder.payment_status === 'pending' && confirmedOrder.payment_method !== 'cod'
                  ? lang === 'bn'
                    ? 'যাচাইয়ের জন্য অপেক্ষমাণ'
                    : 'Pending Verification'
                  : localizeStatus(confirmedOrder.payment_status, lang)}
              </p>
            </div>
            <div>
              <p className="text-[#667085] dark:text-slate-400">{lang === 'bn' ? 'অর্ডার অবস্থা' : 'Order Status'}</p>
              <p className="font-semibold text-[#1746A2] dark:text-blue-400 mt-0.5 capitalize">
                {localizeStatus(confirmedOrder.order_status, lang)}
              </p>
            </div>
            <div>
              <p className="text-[#667085] dark:text-slate-400">{ui.finalTotal}</p>
              <p className="font-bold text-[#101828] dark:text-white mt-0.5 tabular-nums">{formatBDT(confirmedOrder.total_amount)}</p>
            </div>
          </div>

          {confirmedOrder.payment_method !== 'cod' && confirmedOrder.bkash_tx_id && (
            <div className="p-3.5 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 space-y-1">
              <p className="font-semibold">
                {lang === 'bn'
                  ? `ম্যানুয়াল ${confirmedOrder.payment_method.toUpperCase()} পেমেন্ট যাচাই অপেক্ষমাণ`
                  : `Manual ${confirmedOrder.payment_method.toUpperCase()} Payment Submitted — Pending Admin Verification`}
              </p>
              <p>
                {lang === 'bn' ? 'ট্রানজেকশন আইডি' : 'TrxID'}: <span className="font-mono font-bold">{confirmedOrder.bkash_tx_id}</span>
                {confirmedOrder.bkash_sender_number ? ` · ${lang === 'bn' ? 'প্রেরক' : 'Sender'}: ${confirmedOrder.bkash_sender_number}` : ''}
              </p>
              <p className="text-[11px] opacity-90">
                {lang === 'bn'
                  ? 'আমাদের ফাইন্যান্স টিম লেনদেনটি যাচাই করার পর আপনার অর্ডারটি কনফার্ম হবে।'
                  : 'Our team verifies submitted references before marking payment verified and dispatching your order.'}
              </p>
            </div>
          )}


          <div className="space-y-2 border-t border-[#E4E7EC] dark:border-slate-800 pt-4 text-xs">
            <p className="font-semibold text-[#101828] dark:text-white">
              {lang === 'bn' ? 'ডেলিভারি ঠিকানা' : 'Delivery Destination'}
            </p>
            <p className="text-[#667085] dark:text-slate-400">
              {confirmedOrder.customer_name} · {confirmedOrder.phone}
            </p>
            <p className="text-[#667085] dark:text-slate-400">
              {confirmedOrder.full_address}, {confirmedOrder.upazila}, {confirmedOrder.district}, {confirmedOrder.division}
            </p>
            {confirmedOrder.courier_name && (
              <p className="text-[#1746A2] dark:text-blue-400 font-medium">
                {lang === 'bn' ? 'নির্ধারিত কুরিয়ার' : 'Assigned Courier'}: {confirmedOrder.courier_name}
              </p>
            )}
          </div>

          {confirmedOrder.items && (
            <div className="border-t border-[#E4E7EC] dark:border-slate-800 pt-4 space-y-2">
              <p className="text-xs font-semibold text-[#101828] dark:text-white">
                {lang === 'bn' ? 'অর্ডারকৃত পণ্য' : 'Items Ordered'}
              </p>
              {confirmedOrder.items.map((it) => (
                <div key={it.id} className="flex items-center justify-between text-xs py-1">
                  <span className="text-[#101828] dark:text-slate-200">
                    {it.product_name} ({it.variant_label}) × {it.quantity}
                  </span>
                  <span className="font-semibold text-[#101828] dark:text-white tabular-nums">{formatBDT(it.line_total)}</span>
                </div>
              ))}
              {settings.invoice_show_tax && (
                <p className="text-[11px] text-[#667085] dark:text-slate-400 pt-1">
                  {lang === 'bn'
                    ? 'সকল মূল্যে প্রযোজ্য স্থানীয় ভ্যাট ও শুল্ক অন্তর্ভুক্ত।'
                    : 'All prices include applicable local marketplace VAT & duties.'}
                </p>
              )}
            </div>
          )}

          {settings.invoice_footer_note && (
            <p className="text-[11px] text-[#667085] dark:text-slate-400 border-t border-[#E4E7EC] dark:border-slate-800 pt-3">
              {settings.invoice_footer_note}
            </p>
          )}

          <div className="flex flex-wrap gap-3 pt-2">
            <button
              type="button"
              onClick={() => onNavigate({ name: 'account', tab: 'track' })}
              className="px-5 min-h-[42px] rounded-xl bg-[#1746A2] hover:bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
            >
              {ui.trackOrder}
            </button>
            <button
              type="button"
              onClick={() => onNavigate({ name: 'home' })}
              className="px-5 min-h-[42px] rounded-xl border border-[#E4E7EC] dark:border-slate-700 text-xs font-semibold text-[#101828] dark:text-slate-100 cursor-pointer"
            >
              {ui.backToMarketplace}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (lineItems.length === 0) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16">
        <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-8 text-center space-y-4">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-[#EFF6FF] dark:bg-slate-800 text-[#1746A2] dark:text-blue-400 flex items-center justify-center">
            <ShoppingBag className="w-6 h-6" />
          </div>
          <h2 className="font-display font-bold text-xl text-[#0B1F3A] dark:text-white">{ui.noItemsCheckout}</h2>
          <div className="flex flex-wrap items-center justify-center gap-3">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="inline-flex items-center gap-1.5 px-4 min-h-[40px] rounded-xl bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 text-xs font-semibold text-[#101828] dark:text-slate-100 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{ui.back}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate({ name: 'catalog' })}
              className="px-5 min-h-[40px] rounded-xl bg-[#1746A2] hover:bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
            >
              {ui.browseMarketplace}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-[1200px] mx-auto px-4 lg:px-6 py-8 pb-24">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div className="flex items-center gap-3">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-lg bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 text-xs font-semibold text-[#101828] dark:text-slate-100 hover:border-[#1746A2] cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{ui.back}</span>
            </button>
          )}
          <h1 className="font-display font-bold text-2xl text-[#0B1F3A] dark:text-white">{ui.secureCheckout}</h1>
        </div>
        <div className="hidden sm:flex items-center gap-2 text-xs text-[#667085] dark:text-slate-400">
          <span className="font-semibold text-[#1746A2] dark:text-blue-400">1. {ui.division.replace(' *', '')}</span>
          <span>·</span>
          <span className="font-semibold text-[#1746A2] dark:text-blue-400">2. {ui.paymentMethod}</span>
          <span>·</span>
          <span>3. {ui.orderSummary}</span>
        </div>
      </div>

      {guestBlocked && (
        <div className="mb-6 p-4 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200">
          <span>
            {lang === 'bn'
              ? `${settings.site_name || 'NEXORA'}-এ অর্ডার করার আগে সাইন ইন করা আবশ্যক।`
              : `Sign-in is currently required before placing an order on ${settings.site_name || 'NEXORA'}.`}
          </span>
          {onOpenAuthModal && (
            <button
              type="button"
              onClick={() => onOpenAuthModal('login')}
              className="px-3.5 min-h-[34px] rounded-lg bg-[#1746A2] text-white font-semibold cursor-pointer"
            >
              {ui.signIn}
            </button>
          )}
        </div>
      )}

      <form onSubmit={handleConfirmOrder} className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: Delivery & Payment Details */}
        <div className="lg:col-span-7 space-y-6">
          <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
            <h2 className="font-display font-bold text-base text-[#0B1F3A] dark:text-white flex items-center gap-2">
              <Truck className="w-4 h-4 text-[#1746A2] dark:text-blue-400" />
              <span>{ui.checkoutCustomerHeading}</span>
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="co-name" className="block text-xs font-medium text-[#101828] dark:text-slate-200 mb-1">{ui.fullName}</label>
                <input
                  id="co-name"
                  required
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="e.g. Tanvir Ahmed"
                  className="w-full px-3.5 min-h-[42px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-[#101828] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <div>
                <label htmlFor="co-phone" className="block text-xs font-medium text-[#101828] dark:text-slate-200 mb-1">{ui.bdPhone}</label>
                <input
                  id="co-phone"
                  required
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="017XXXXXXXX"
                  className="w-full px-3.5 min-h-[42px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-[#101828] dark:text-slate-100 tabular-nums focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label htmlFor="co-division" className="block text-xs font-medium text-[#101828] dark:text-slate-200 mb-1">{ui.division}</label>
                <select
                  id="co-division"
                  value={division}
                  onChange={(e) => {
                    const nextDiv = e.target.value;
                    if (!district.trim() || district === division) {
                      setDistrict(nextDiv);
                    }
                    setDivision(nextDiv);
                  }}
                  className="w-full px-3 min-h-[42px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 text-sm bg-white dark:bg-slate-800 text-[#101828] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                >
                  {availableDivisions.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="co-district" className="block text-xs font-medium text-[#101828] dark:text-slate-200 mb-1">{ui.district}</label>
                <input
                  id="co-district"
                  required
                  list="bd-districts-checkout"
                  value={district}
                  onChange={(e) => setDistrict(e.target.value)}
                  placeholder="e.g. Dhaka"
                  className="w-full px-3.5 min-h-[42px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-[#101828] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
                <datalist id="bd-districts-checkout">
                  {getDistrictsForDivision(division).map((dist) => (
                    <option key={dist} value={dist} />
                  ))}
                </datalist>
              </div>
              <div>
                <label htmlFor="co-upazila" className="block text-xs font-medium text-[#101828] dark:text-slate-200 mb-1">{ui.upazila}</label>
                <input
                  id="co-upazila"
                  required
                  value={upazila}
                  onChange={(e) => setUpazila(e.target.value)}
                  placeholder="e.g. Dhanmondi"
                  className="w-full px-3.5 min-h-[42px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-[#101828] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            </div>

            <div>
              <label htmlFor="co-address" className="block text-xs font-medium text-[#101828] dark:text-slate-200 mb-1">{ui.streetAddress}</label>
              <input
                id="co-address"
                required
                value={fullAddress}
                onChange={(e) => setFullAddress(e.target.value)}
                placeholder="House 14, Road 6, Sector 4..."
                className="w-full px-3.5 min-h-[42px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-[#101828] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              />
            </div>

            <div>
              <label htmlFor="co-notes" className="block text-xs font-medium text-[#101828] dark:text-slate-200 mb-1">{ui.deliveryNotes}</label>
              <input
                id="co-notes"
                value={deliveryInstructions}
                onChange={(e) => setDeliveryInstructions(e.target.value)}
                placeholder={lang === 'bn' ? 'আসার আগে কল করবেন...' : 'Call before arriving, leave with security...'}
                className="w-full px-3.5 min-h-[42px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-[#101828] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
              />
            </div>

            {zone && (
              <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700 text-xs text-[#475467] dark:text-slate-300 flex flex-wrap items-center justify-between gap-2">
                <span>
                  {lang === 'bn' ? 'কুরিয়ার' : 'Courier'}: <strong className="text-[#101828] dark:text-white">{zone.courier_name || 'Steadfast Courier'}</strong> ({zone.estimated_days})
                </span>
                <span>
                  {lang === 'bn' ? 'ফ্রি ডেলিভারি সীমা' : 'Free delivery threshold'}: <strong className="text-[#101828] dark:text-white tabular-nums">{formatBDT(effectiveFreeThreshold)}</strong>
                </span>
              </div>
            )}
          </div>

          <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
            <h2 className="font-display font-bold text-base text-[#0B1F3A] dark:text-white flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-[#1746A2] dark:text-blue-400" />
              <span>{ui.paymentMethod}</span>
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {activePaymentMethods.map((method) => {
                const isConfigured = isManualPaymentConfigured(method, settings.bkash_merchant_number);
                const modeLabel =
                  method.payment_type === 'cod' ? 'COD' : method.account_type || 'Personal';
                return (
                  <button
                    key={method.code}
                    type="button"
                    onClick={() => {
                      setPaymentMethod(method.code);
                      setCopiedAccount(false);
                    }}
                    className={`p-4 rounded-xl border text-left transition-colors cursor-pointer ${
                      paymentMethod === method.code
                        ? 'border-[#1746A2] dark:border-blue-500 bg-[#EFF6FF] dark:bg-slate-800 ring-1 ring-[#1746A2]/30'
                        : 'border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-[#1746A2]/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-display font-semibold text-sm text-[#0B1F3A] dark:text-white">{method.display_name}</p>
                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded border whitespace-nowrap shrink-0 ${
                          isConfigured
                            ? 'bg-white/80 dark:bg-slate-900 border-[#E4E7EC] dark:border-slate-700 text-[#1746A2] dark:text-blue-300'
                            : 'bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300'
                        }`}
                      >
                        {isConfigured
                          ? modeLabel
                          : lang === 'bn'
                            ? 'অপেক্ষমাণ সেটআপ'
                            : 'Setup Pending'}
                      </span>
                    </div>
                    <p className="text-xs text-[#667085] dark:text-slate-400 mt-1">
                      {method.instructions || (lang === 'bn' ? 'বাংলাদেশ চেকআউট পেমেন্ট অপশন' : 'Supported Bangladesh checkout payment option.')}
                    </p>
                  </button>
                );
              })}
            </div>

            {!requiresManualRef && selectedMethodObj && (
              <div className="p-3.5 rounded-xl bg-[#F8FAFC] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700 text-xs text-[#475467] dark:text-slate-300">
                {lang === 'bn'
                  ? `ডেলিভারির সময় কুরিয়ার প্রতিনিধির কাছে ${formatBDT(finalTotal)} নগদ পরিশোধ করুন।`
                  : `Pay ${formatBDT(finalTotal)} in cash directly to our delivery courier upon parcel arrival.`}
              </div>
            )}

            {requiresManualRef && selectedMethodObj && !selectedMethodConfigured && (
              <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 space-y-1.5">
                <p className="font-bold">
                  {lang === 'bn'
                    ? `${selectedMethodObj.display_name} এখনো কনফিগার করা হয়নি`
                    : `${selectedMethodObj.display_name} Receiving Account Not Configured`}
                </p>
                <p>
                  {lang === 'bn'
                    ? `অ্যাডমিন পেমেন্ট সেটিংসে প্রাপক ${selectedMethodObj.display_name} অ্যাকাউন্ট যুক্ত না করা পর্যন্ত ম্যানুয়াল পেমেন্ট জমা দেওয়া যাবে না। অনুগ্রহ করে কনফিগার করা অন্য মেথড অথবা ক্যাশ অন ডেলিভারি বেছে নিন।`
                    : `${selectedMethodObj.display_name} cannot accept manual submissions until an Admin configures a valid receiving account in Admin Settings. Please select another configured method or Cash on Delivery.`}
                </p>
              </div>
            )}

            {requiresManualRef && selectedMethodObj && selectedMethodConfigured && (
              <div className="p-4 rounded-xl bg-[#F5F9FF] dark:bg-slate-800 border border-[#1746A2]/25 dark:border-slate-700 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1.5 text-xs text-[#0B1F3A] dark:text-slate-200 w-full">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p>
                        {lang === 'bn' ? 'মোট প্রদেয় অর্থ' : 'Amount to Transfer'}:{' '}
                        <span className="font-display font-bold text-sm text-[#1746A2] dark:text-blue-400 tabular-nums">
                          {formatBDT(finalTotal)}
                        </span>
                      </p>
                      <span className="text-[11px] font-semibold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 px-2 py-0.5 rounded">
                        {lang === 'bn' ? 'ম্যানুয়াল ভেরিফিকেশন' : 'Manual Verification'}
                      </span>
                    </div>
                    {isBankSelected && (() => {
                      let parsedBank: Record<string, string> | null = null;
                      try {
                        if (selectedMethodObj.bank_details) parsedBank = JSON.parse(selectedMethodObj.bank_details) as Record<string, string>;
                      } catch {
                        parsedBank = null;
                      }
                      if (parsedBank && (parsedBank.bankName || parsedBank.accountNumber)) {
                        return (
                          <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
                            {parsedBank.bankName && <p><span className="text-[#667085] dark:text-slate-400">Bank:</span> <strong className="text-[#101828] dark:text-white">{parsedBank.bankName}</strong></p>}
                            {parsedBank.branchName && <p><span className="text-[#667085] dark:text-slate-400">Branch:</span> <strong className="text-[#101828] dark:text-white">{parsedBank.branchName}</strong></p>}
                            {parsedBank.accountTitle && <p><span className="text-[#667085] dark:text-slate-400">Account Title:</span> <strong className="text-[#101828] dark:text-white">{parsedBank.accountTitle}</strong></p>}
                            {parsedBank.accountNumber && (
                              <p className="flex items-center gap-1.5">
                                <span className="text-[#667085] dark:text-slate-400">A/C No:</span>
                                <strong className="font-mono text-[#1746A2] dark:text-blue-400">{parsedBank.accountNumber}</strong>
                                <button
                                  type="button"
                                  onClick={() => handleCopyAccount(parsedBank!.accountNumber)}
                                  className="text-[10px] underline text-[#1746A2] dark:text-blue-300 cursor-pointer"
                                >
                                  {copiedAccount ? (lang === 'bn' ? 'কপি হয়েছে' : 'Copied') : lang === 'bn' ? 'কপি' : 'Copy'}
                                </button>
                              </p>
                            )}
                            {parsedBank.routingNumber && <p><span className="text-[#667085] dark:text-slate-400">Routing No:</span> <strong className="font-mono text-[#101828] dark:text-white">{parsedBank.routingNumber}</strong></p>}
                          </div>
                        );
                      }
                      return (
                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          <span><strong>{selectedMethodObj.display_name}:</strong></span>
                          <span className="font-mono font-bold text-sm text-[#1746A2] dark:text-blue-400 bg-white dark:bg-slate-900 px-2.5 py-1 rounded border border-[#E4E7EC] dark:border-slate-700">
                            {selectedMethodObj.merchant_account}
                          </span>
                        </div>
                      );
                    })()}
                    {!isBankSelected && (
                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        <span>
                          <strong>{selectedMethodObj.display_name}</strong> ({selectedMethodObj.account_type || 'Personal'}):
                        </span>
                        <span className="font-mono font-bold text-sm text-[#1746A2] dark:text-blue-400 bg-white dark:bg-slate-900 px-2.5 py-1 rounded border border-[#E4E7EC] dark:border-slate-700">
                          {selectedMethodObj.merchant_account || (selectedMethodObj.code === 'bkash' ? settings.bkash_merchant_number : '')}
                        </span>
                        {(selectedMethodObj.merchant_account || (selectedMethodObj.code === 'bkash' ? settings.bkash_merchant_number : '')) && (
                          <button
                            type="button"
                            onClick={() =>
                              handleCopyAccount(
                                selectedMethodObj.merchant_account ||
                                  (selectedMethodObj.code === 'bkash' ? settings.bkash_merchant_number || '' : '')
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-semibold text-[#1746A2] dark:text-blue-300 hover:bg-[#EFF6FF] cursor-pointer"
                          >
                            {copiedAccount ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                            <span>{copiedAccount ? (lang === 'bn' ? 'কপি হয়েছে' : 'Copied') : lang === 'bn' ? 'কপি' : 'Copy'}</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <p className="text-[11px] text-[#475467] dark:text-slate-400 leading-relaxed">
                  {selectedMethodObj.verification_rules ||
                    (lang === 'bn'
                      ? 'পেমেন্ট যাচাই হওয়া পর্যন্ত অর্ডারটি অপেক্ষমাণ (Pending Verification) থাকবে। পার্সোনাল অ্যাকাউন্টগুলো অফিসিয়াল মার্চেন্ট গেটওয়ে নয়।'
                      : 'Orders stay in Pending Verification status until an Admin confirms your Transaction ID/reference. Personal accounts are not official merchant gateways.')}
                </p>

                {isBankSelected && (
                  <div>
                    <label htmlFor="co-sender-bank" className="block text-xs font-medium text-[#101828] dark:text-slate-200 mb-1">
                      {lang === 'bn' ? 'প্রেরকের ব্যাংকের নাম' : 'Sender Bank Name'}
                    </label>
                    <input
                      id="co-sender-bank"
                      value={senderBankName}
                      onChange={(e) => setSenderBankName(e.target.value)}
                      placeholder="e.g. Dutch-Bangla Bank, City Bank, Islami Bank"
                      className="w-full px-3 min-h-[40px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-[#101828] dark:text-slate-100"
                    />
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="co-sender" className="block text-xs font-medium text-[#101828] dark:text-slate-200 mb-1">
                      {isBankSelected
                        ? lang === 'bn'
                          ? 'প্রেরকের অ্যাকাউন্ট নম্বর / নাম *'
                          : 'Sender Account Number / Title *'
                        : lang === 'bn'
                          ? `প্রেরকের ${selectedMethodObj.display_name} নম্বর *`
                          : `Sender ${selectedMethodObj.display_name} Number *`}
                    </label>
                    <input
                      id="co-sender"
                      required
                      value={bkashSenderNumber}
                      onChange={(e) => setBkashSenderNumber(e.target.value)}
                      placeholder={isBankSelected ? 'e.g. 1101XXXXXXXX / Account Title' : '017XXXXXXXX'}
                      className="w-full px-3 min-h-[40px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-[#101828] dark:text-slate-100 tabular-nums"
                    />
                  </div>
                  <div>
                    <label htmlFor="co-trx" className="block text-xs font-medium text-[#101828] dark:text-slate-200 mb-1">
                      {isBankSelected
                        ? lang === 'bn'
                          ? 'রেফারেন্স / ডিপোজিট স্লিপ নম্বর *'
                          : 'Reference / Deposit Slip ID *'
                        : lang === 'bn'
                          ? 'ট্রানজেকশন আইডি (TrxID) *'
                          : 'Transaction ID (TrxID) *'}
                    </label>
                    <input
                      id="co-trx"
                      required
                      value={bkashTxId}
                      onChange={(e) => setBkashTxId(e.target.value.toUpperCase())}
                      placeholder={isBankSelected ? 'e.g. EFT-2026-09123' : 'e.g. BL74K92MXA'}
                      className="w-full px-3 min-h-[40px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-[#101828] dark:text-slate-100 font-mono uppercase"
                    />
                  </div>
                </div>

                <div className={`grid grid-cols-1 ${settings.payment_receipt_upload_enabled === true ? 'sm:grid-cols-2' : ''} gap-3 pt-1`}>
                  {settings.payment_receipt_upload_enabled === true ? (
                    <div>
                      <label htmlFor="co-receipt-upload" className="block text-xs font-medium text-[#101828] dark:text-slate-200 mb-1">
                        {lang === 'bn' ? 'পেমেন্ট স্ক্রিনশট / রসিদ (ঐচ্ছিক)' : 'Payment Screenshot / Receipt (Optional)'}
                      </label>
                      <div className="flex items-center gap-2">
                        <label
                          htmlFor="co-receipt-upload"
                          className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-lg border border-dashed border-[#1746A2]/50 bg-white dark:bg-slate-900 text-xs font-semibold text-[#1746A2] dark:text-blue-400 hover:bg-[#EFF6FF] cursor-pointer"
                        >
                          <ImagePlus className="w-3.5 h-3.5" />
                          <span>
                            {uploadingReceipt
                              ? lang === 'bn'
                                ? 'আপলোড হচ্ছে...'
                                : 'Uploading...'
                              : paymentReceiptUrl
                                ? lang === 'bn'
                                  ? 'স্ক্রিনশট পরিবর্তন'
                                  : 'Change Receipt'
                                : lang === 'bn'
                                  ? 'স্ক্রিনশট আপলোড'
                                  : 'Upload Screenshot'}
                          </span>
                        </label>
                        <input
                          id="co-receipt-upload"
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/avif"
                          onChange={handleReceiptSelect}
                          className="sr-only"
                        />
                        {paymentReceiptUrl && (
                          <button
                            type="button"
                            onClick={() => {
                              setPaymentReceiptUrl('');
                              setReceiptPreviewUrl('');
                            }}
                            className="text-[11px] font-semibold text-red-600 hover:underline cursor-pointer"
                          >
                            {lang === 'bn' ? 'মুছুন' : 'Remove'}
                          </button>
                        )}
                      </div>
                      {receiptError && <p className="text-[11px] text-red-600 mt-1">{receiptError}</p>}
                      {receiptPreviewUrl && (
                        <div className="mt-2 flex items-center gap-2 p-2 rounded-lg bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700">
                          <img
                            src={receiptPreviewUrl}
                            alt="Uploaded payment receipt preview"
                            className="w-12 h-12 rounded object-cover border border-[#E4E7EC]"
                          />
                          <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">
                            {lang === 'bn' ? 'রসিদ সংযুক্ত হয়েছে' : 'Receipt attached securely'}
                          </span>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="p-2.5 rounded-lg bg-white/80 dark:bg-slate-900/70 border border-[#E4E7EC] dark:border-slate-700 text-[11px] text-[#475467] dark:text-slate-300">
                      {lang === 'bn'
                        ? 'শুধু প্রেরক নম্বর ও ট্রানজেকশন আইডি (TrxID) দিন — স্ক্রিনশট আপলোড করার প্রয়োজন নেই।'
                        : 'Transaction ID only — no screenshot upload required. Our team manually verifies your reference before dispatch.'}
                    </div>
                  )}
                  <div>
                    <label htmlFor="co-pay-note" className="block text-xs font-medium text-[#101828] dark:text-slate-200 mb-1">
                      {lang === 'bn' ? 'পেমেন্ট নোট (ঐচ্ছিক)' : 'Payment Note (Optional)'}
                    </label>
                    <input
                      id="co-pay-note"
                      value={paymentNote}
                      onChange={(e) => setPaymentNote(e.target.value)}
                      placeholder={lang === 'bn' ? 'যেমন: সময় বা শাখার তথ্য' : 'e.g. Sent at 2:15 PM / agent ref'}
                      className="w-full px-3 min-h-[38px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-[#101828] dark:text-slate-100"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right: Order Summary */}
        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5 lg:sticky lg:top-32">
          <h2 className="font-display font-bold text-base text-[#0B1F3A] dark:text-white">{ui.orderSummary}</h2>

          <div className="space-y-3 max-h-60 overflow-y-auto pr-1">
            {lineItems.map((it, idx) => {
              const unit = getEffectivePrice(it.selling_price, it.discount_percent);
              return (
                <div key={idx} className="flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <p className="font-medium text-[#101828] dark:text-slate-100 truncate">{it.name}</p>
                    <p className="text-[#475467] dark:text-slate-400">
                      {it.variant_label} × {it.quantity}
                    </p>
                  </div>
                  <span className="font-semibold text-[#101828] dark:text-white tabular-nums shrink-0">{formatBDT(unit * it.quantity)}</span>
                </div>
              );
            })}
          </div>

          {/* Coupon Input */}
          <div className="pt-4 border-t border-[#E4E7EC] dark:border-slate-800">
            <label htmlFor="co-coupon" className="block text-xs font-medium text-[#101828] dark:text-slate-200 mb-1.5">{ui.couponLabel}</label>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Tag className="w-3.5 h-3.5 text-[#475467] dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="co-coupon"
                  value={couponInput}
                  onChange={(e) => setCouponInput(e.target.value)}
                  placeholder={ui.couponPlaceholder}
                  className="w-full pl-8 pr-3 min-h-[38px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-[#101828] dark:text-slate-100 uppercase"
                />
              </div>
              <button
                type="button"
                onClick={applyCoupon}
                className="px-4 min-h-[38px] rounded-lg bg-[#EFF6FF] dark:bg-slate-800 text-[#1746A2] dark:text-blue-400 text-xs font-semibold hover:bg-[#1746A2] hover:text-white transition-colors cursor-pointer"
              >
                {ui.apply}
              </button>
            </div>
            {couponError && <p className="text-[11px] text-red-600 dark:text-red-400 mt-1">{couponError}</p>}
            {appliedCoupon && (
              <p className="text-[11px] text-emerald-700 dark:text-emerald-400 mt-1">
                {lang === 'bn'
                  ? `কুপন ${appliedCoupon.code} প্রয়োগ হয়েছে (-${formatBDT(appliedCoupon.discount)})`
                  : `Coupon ${appliedCoupon.code} applied (-${formatBDT(appliedCoupon.discount)})`}
              </p>
            )}
          </div>

          {/* Loyalty Points Redemption */}
          {user && settings.loyalty_enabled !== false && availableLoyaltyPts > 0 && (
            <div className="pt-4 border-t border-[#E4E7EC] dark:border-slate-800 space-y-2">
              <label className="flex items-center justify-between gap-2 text-xs font-medium text-[#101828] dark:text-slate-200 cursor-pointer">
                <span className="inline-flex items-center gap-1.5">
                  <Award className="w-3.5 h-3.5 text-[#1746A2] dark:text-blue-400" />
                  <span>
                    {lang === 'bn'
                      ? `লয়্যালটি পয়েন্ট ব্যবহার করুন (${availableLoyaltyPts.toLocaleString()} উপলব্ধ)`
                      : `Redeem Loyalty Points (${availableLoyaltyPts.toLocaleString()} avail.)`}
                  </span>
                </span>
                <input
                  type="checkbox"
                  checked={useLoyalty}
                  disabled={maxRedeemablePts <= 0}
                  onChange={(e) => {
                    setUseLoyalty(e.target.checked);
                    if (e.target.checked && !loyaltyPointsInput) {
                      setLoyaltyPointsInput(String(maxRedeemablePts));
                    }
                  }}
                  className="rounded border-[#E4E7EC] text-[#1746A2]"
                />
              </label>
              {useLoyalty && maxRedeemablePts > 0 && (
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    max={maxRedeemablePts}
                    value={loyaltyPointsInput}
                    onChange={(e) => setLoyaltyPointsInput(e.target.value)}
                    className="w-28 px-2.5 min-h-[34px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs tabular-nums text-[#101828] dark:text-slate-100"
                  />
                  <span className="text-[11px] text-[#475467] dark:text-slate-400 tabular-nums">
                    {lang === 'bn'
                      ? `সর্বোচ্চ ${maxRedeemablePts} পয়েন্ট (-${formatBDT(loyaltyDiscount)})`
                      : `Max ${maxRedeemablePts} pts (-${formatBDT(loyaltyDiscount)})`}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Transparent Pricing Breakdown */}
          <div className="pt-4 border-t border-[#E4E7EC] dark:border-slate-800 space-y-2 text-xs">
            <div className="flex justify-between text-[#475467] dark:text-slate-300">
              <span>{ui.productSubtotal}</span>
              <span className="font-medium text-[#101828] dark:text-white tabular-nums">{formatBDT(subtotal)}</span>
            </div>
            <div className="flex justify-between text-[#475467] dark:text-slate-300">
              <span>{ui.deliveryCharge(division)}</span>
              <span className="font-medium text-[#101828] dark:text-white tabular-nums">
                {deliveryCharge === 0 ? ui.free : formatBDT(deliveryCharge)}
              </span>
            </div>
            {discountAmount > 0 && (
              <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                <span>{ui.couponDiscount}</span>
                <span className="font-medium tabular-nums">-{formatBDT(discountAmount)}</span>
              </div>
            )}
            {loyaltyDiscount > 0 && (
              <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                <span>{lang === 'bn' ? `লয়্যালটি ছাড় (${appliedLoyaltyPts} pts)` : `Loyalty Discount (${appliedLoyaltyPts} pts)`}</span>
                <span className="font-medium tabular-nums">-{formatBDT(loyaltyDiscount)}</span>
              </div>
            )}
            <div className="flex justify-between text-[#475467] dark:text-slate-300">
              <span>{ui.additionalFee}</span>
              <span className="font-medium text-[#101828] dark:text-white tabular-nums">৳0</span>
            </div>
            <div className="pt-3 border-t border-[#E4E7EC] dark:border-slate-800 flex justify-between items-baseline">
              <span className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white">{ui.finalTotal}</span>
              <span className="font-display font-extrabold text-xl text-[#1746A2] dark:text-blue-400 tabular-nums">
                {formatBDT(finalTotal)}
              </span>
            </div>
          </div>

          {belowMinOrder && (
            <p className="text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 rounded-lg p-3">
              {lang === 'bn'
                ? `সর্বনিম্ন অর্ডার মূল্য ${formatBDT(minOrderAmount)}।`
                : `Minimum order subtotal is ${formatBDT(minOrderAmount)}.`}
            </p>
          )}
          {aboveMaxOrder && (
            <p className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 rounded-lg p-3">
              {lang === 'bn'
                ? `একক অর্ডারে সর্বোচ্চ সীমা ${formatBDT(maxOrderAmount)}।`
                : `Maximum single order subtotal is ${formatBDT(maxOrderAmount)}.`}
            </p>
          )}
          {error && (
            <p className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 rounded-lg p-3">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting || guestBlocked || belowMinOrder || aboveMaxOrder || (requiresManualRef && !selectedMethodConfigured)}
            className="w-full min-h-[46px] rounded-xl bg-[#1746A2] hover:bg-[#2563EB] disabled:opacity-50 text-white text-sm font-semibold transition-colors cursor-pointer"
          >
            {submitting ? ui.confirmingOrder : ui.confirmOrder(formatBDT(finalTotal))}
          </button>

          <p className="text-[11px] text-[#667085] dark:text-slate-400 flex items-center justify-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-[#1746A2] dark:text-blue-400 shrink-0" />
            <span>{ui.serverVerifiedNote}</span>
          </p>
        </div>
      </form>
    </div>
  );
}
