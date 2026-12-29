import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Award,
  Bell,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Crown,
  Eye,
  FileDown,
  Heart,
  HelpCircle,
  ImagePlus,
  Loader2,
  LogOut,
  Mail,
  MapPin,
  MessageSquare,
  Package,
  Paperclip,
  Pencil,
  Phone,
  RefreshCw,
  Search,
  Send,
  Shield,
  ShoppingCart,
  Star,
  Tag,
  Trash2,
  Truck,
  User as UserIcon,
  X,
} from 'lucide-react';
import type {
  AppView,
  Coupon,
  CustomerNotification,
  FaqItem,
  LoyaltyTransaction,
  Order,
  OrderReceiptData,
  PaymentMethodConfig,
  Product,
  ReferralRecord,
  Review,
  SiteSettings,
  SupportTicket,
  SupportTicketMessage,
  User,
} from '../types.ts';
import {
  apiFetch,
  BD_DIVISIONS,
  fetchAuthorizedBlobUrl,
  formatBDT,
  getAuthToken,
  getDistrictsForDivision,
  getGuestSessionId,
  isManualPaymentConfigured,
  removeProfileAvatar,
  uploadPaymentReceipt,
  uploadProfileAvatar,
} from '../lib/api.ts';
import { type AppLanguage, getUiCopy, isValidBangladeshPhoneInput, localizeStatus } from '../lib/i18n.ts';
import { downloadOrderReceiptPdf } from '../lib/receiptPdf.ts';
import { realtimeClient } from '../lib/realtime.ts';
import { ProductCard } from './ProductCard.tsx';
import { ProductVisual } from './ProductVisual.tsx';

const CustomerPremiumPanel = React.lazy(() => import('./CustomerPremiumPanel.tsx'));

type AccountTab =
  | 'profile'
  | 'orders'
  | 'track'
  | 'wishlist'
  | 'reviews'
  | 'coupons'
  | 'addresses'
  | 'loyalty'
  | 'premium'
  | 'support';

type AuthoredReview = Review & { product_image_url?: string };

interface CustomerAccountViewProps {
  user: User | null;
  initialTab?: AccountTab;
  wishlistProducts: Product[];
  wishlistIds: Set<number>;
  compareIds: Set<number>;
  faqs?: FaqItem[];
  paymentMethods?: PaymentMethodConfig[];
  settings?: SiteSettings;
  lang?: AppLanguage;
  onNavigate: (view: AppView) => void;
  onBack?: () => void;
  onLogout: () => void;
  onUserUpdated: (user: User) => void;
  onOpenAuthModal: (mode: 'login' | 'register-customer') => void;
  onQuickView: (p: Product) => void;
  onAddToCart: (p: Product) => void;
  onToggleWishlist: (id: number) => void;
  onToggleCompare: (p: Product) => void;
  onUnreadCountChange?: (count: number) => void;
}

export function CustomerAccountView({
  user,
  initialTab = 'profile',
  wishlistProducts,
  wishlistIds,
  compareIds,
  faqs = [],
  paymentMethods = [],
  settings,
  lang = 'en',
  onNavigate,
  onBack,
  onLogout,
  onUserUpdated,
  onOpenAuthModal,
  onQuickView,
  onAddToCart,
  onToggleWishlist,
  onToggleCompare,
  onUnreadCountChange,
}: CustomerAccountViewProps) {
  const ui = getUiCopy(lang);
  const isBn = lang === 'bn';
  const [tab, setTab] = useState<AccountTab>(initialTab);
  const [orders, setOrders] = useState<Order[]>([]);
  const [notifications, setNotifications] = useState<CustomerNotification[]>([]);
  const [addresses, setAddresses] = useState<
    Array<{
      id: number;
      label: string;
      full_name: string;
      phone: string;
      division: string;
      district: string;
      upazila: string;
      full_address: string;
    }>
  >([]);
  const [myTickets, setMyTickets] = useState<SupportTicket[]>([]);
  const [myReviews, setMyReviews] = useState<AuthoredReview[]>([]);
  const [activeCoupons, setActiveCoupons] = useState<
    Array<Pick<Coupon, 'id' | 'code' | 'discount_type' | 'discount_value' | 'min_order_amount' | 'max_discount' | 'expires_at'>>
  >([]);
  const [copiedCoupon, setCopiedCoupon] = useState('');
  const [loyaltyData, setLoyaltyData] = useState<{
    loyaltyPoints: number;
    referralCode: string;
    pointValueBdt: number;
    transactions: LoyaltyTransaction[];
    referrals: ReferralRecord[];
  } | null>(null);
  const [copiedReferral, setCopiedReferral] = useState(false);

  const [editingProfile, setEditingProfile] = useState(false);
  const [pName, setPName] = useState(user?.name || '');
  const [pEmail, setPEmail] = useState(user?.email || '');
  const [pPhone, setPPhone] = useState(user?.phone || '');
  const [pGender, setPGender] = useState(user?.gender || '');
  const [pDob, setPDob] = useState(user?.date_of_birth || '');
  const [pAddress, setPAddress] = useState(user?.address || '');
  const [pDivision, setPDivision] = useState(user?.division || 'Dhaka');
  const [pDistrict, setPDistrict] = useState(user?.district || 'Dhaka');
  const [profileSaved, setProfileSaved] = useState(false);
  const [avatarPreviewUrl, setAvatarPreviewUrl] = useState('');
  const [avatarUploading, setAvatarUploading] = useState(false);
  const [avatarProgress, setAvatarProgress] = useState(0);
  const [avatarError, setAvatarError] = useState('');
  const [avatarImgErr, setAvatarImgErr] = useState(false);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);

  const [detailOrder, setDetailOrder] = useState<Order | null>(null);

  const [trackNum, setTrackNum] = useState('');
  const [trackPhone, setTrackPhone] = useState('');
  const [trackedOrder, setTrackedOrder] = useState<Order | null>(null);
  const [trackError, setTrackError] = useState('');

  const [returnOrderId, setReturnOrderId] = useState<number | null>(null);
  const [returnReason, setReturnReason] = useState('');
  const [returnMsg, setReturnMsg] = useState('');

  // Payment Resubmission & Authenticated Receipt Preview (bKash Personal)
  const [resubmitOrderId, setResubmitOrderId] = useState<number | null>(null);
  const [resubmitMethod, setResubmitMethod] = useState<'bkash' | 'nagad' | 'rocket' | 'bank'>('bkash');
  const [resubmitSender, setResubmitSender] = useState('');
  const [resubmitTrxId, setResubmitTrxId] = useState('');
  const [resubmitNote, setResubmitNote] = useState('');
  const [resubmitReceiptUrl, setResubmitReceiptUrl] = useState('');
  const [resubmitReceiptPreview, setResubmitReceiptPreview] = useState('');
  const [resubmitUploading, setResubmitUploading] = useState(false);
  const [resubmitSubmitting, setResubmitSubmitting] = useState(false);

  const [receiptModal, setReceiptModal] = useState<{ title: string; objectUrl: string; loading: boolean; error: string } | null>(null);
  const [downloadingReceiptOrderId, setDownloadingReceiptOrderId] = useState<number | null>(null);

  const supportCats = Array.from(
    new Set([
      'Payment',
      'Order',
      'Delivery',
      'Account',
      'Seller',
      'Technical Issue',
      'Others',
      ...(settings?.support_categories || []),
    ])
  );
  const [ticketName, setTicketName] = useState(user?.name || '');
  const [ticketEmail, setTicketEmail] = useState(user?.email || '');
  const [ticketPhone, setTicketPhone] = useState(user?.phone || '');
  const [ticketCat, setTicketCat] = useState(supportCats[0] || 'Payment');
  const [ticketPriority, setTicketPriority] = useState<'low' | 'medium' | 'high' | 'urgent'>('medium');
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketMsg, setTicketMsg] = useState('');
  const [ticketAttachmentUrl, setTicketAttachmentUrl] = useState('');
  const [ticketAttachmentPreview, setTicketAttachmentPreview] = useState('');
  const [uploadingTicketAttach, setUploadingTicketAttach] = useState(false);
  const [ticketFeedback, setTicketFeedback] = useState('');
  const [sendingTicket, setSendingTicket] = useState(false);

  const [activeThreadTicket, setActiveThreadTicket] = useState<SupportTicket | null>(null);
  const [threadMessages, setThreadMessages] = useState<SupportTicketMessage[]>([]);
  const [loadingThread, setLoadingThread] = useState(false);
  const [threadReplyMsg, setThreadReplyMsg] = useState('');
  const [threadReplyAttachUrl, setThreadReplyAttachUrl] = useState('');
  const [threadReplyAttachPreview, setThreadReplyAttachPreview] = useState('');
  const [uploadingReplyAttach, setUploadingReplyAttach] = useState(false);
  const [sendingThreadReply, setSendingThreadReply] = useState(false);

  const [addrLabel, setAddrLabel] = useState('Home');
  const [addrPhone, setAddrPhone] = useState(user?.phone || '');
  const [addrDivision, setAddrDivision] = useState(user?.division || 'Dhaka');
  const [addrDistrict, setAddrDistrict] = useState(user?.district || 'Dhaka');
  const [addrFull, setAddrFull] = useState('');
  const [addrUpazila, setAddrUpazila] = useState('');
  const [accountErr, setAccountErr] = useState('');

  const userRef = useRef<User | null>(user);
  userRef.current = user;
  const trackedRef = useRef<{ order: Order | null; phone: string }>({ order: null, phone: '' });
  trackedRef.current = { order: trackedOrder, phone: trackPhone };

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const loadMyOrders = async () => {
    if (!userRef.current) return;
    try {
      const res = await apiFetch<{ orders: Order[]; notifications: CustomerNotification[] }>('/orders/my');
      setOrders(res.orders);
      setNotifications(res.notifications);
      const unread = res.notifications.filter((n) => n.is_read === 0).length;
      onUnreadCountChange?.(unread);
    } catch {
      // ignore transient errors
    }
  };

  const loadMyTickets = async () => {
    if (!userRef.current) return;
    try {
      const res = await apiFetch<{ tickets: SupportTicket[] }>('/support/tickets/my');
      setMyTickets(res.tickets);
    } catch {
      // ignore transient errors
    }
  };

  const loadMyReviews = async () => {
    if (!userRef.current) return;
    try {
      const res = await apiFetch<{ items: AuthoredReview[] }>('/reviews/my');
      setMyReviews(res.items || []);
    } catch {
      // ignore transient errors
    }
  };

  const loadActiveCoupons = async () => {
    try {
      const res = await apiFetch<{
        items: Array<Pick<Coupon, 'id' | 'code' | 'discount_type' | 'discount_value' | 'min_order_amount' | 'max_discount' | 'expires_at'>>;
      }>('/coupons/active');
      setActiveCoupons(res.items || []);
    } catch {
      // ignore transient errors
    }
  };

  const loadLoyalty = async () => {
    if (!userRef.current) return;
    try {
      const res = await apiFetch<{
        loyaltyPoints: number;
        referralCode: string;
        pointValueBdt: number;
        transactions: LoyaltyTransaction[];
        referrals: ReferralRecord[];
      }>('/loyalty');
      setLoyaltyData(res);
    } catch {
      // ignore transient errors
    }
  };

  const handleMarkNotificationsRead = async () => {
    if (!userRef.current) return;
    try {
      const res = await apiFetch<{ ok: boolean; unreadCount: number }>('/notifications/read', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setNotifications((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
      onUnreadCountChange?.(res.unreadCount ?? 0);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    setAvatarImgErr(false);
  }, [user?.avatar_url]);

  useEffect(() => {
    return () => {
      if (avatarPreviewUrl) {
        URL.revokeObjectURL(avatarPreviewUrl);
      }
    };
  }, [avatarPreviewUrl]);

  useEffect(() => {
    loadActiveCoupons();
    if (!user) {
      setMyTickets([]);
      setMyReviews([]);
      setLoyaltyData(null);
      return;
    }
    setPName(user.name || '');
    setPEmail(user.email || '');
    setPPhone(user.phone || '');
    setPGender(user.gender || '');
    setPDob(user.date_of_birth || '');
    setPAddress(user.address || '');
    setPDivision(user.division || 'Dhaka');
    setPDistrict(user.district || user.division || 'Dhaka');
    setAddrPhone(user.phone || '');
    setAddrDivision(user.division || 'Dhaka');
    setAddrDistrict(user.district || user.division || 'Dhaka');
    setTicketName(user.name);
    setTicketEmail(user.email);
    setTicketPhone(user.phone || '');

    loadMyOrders();
    loadMyTickets();
    loadMyReviews();
    loadLoyalty();

    apiFetch<{ items: typeof addresses }>('/addresses')
      .then((res) => setAddresses(res.items))
      .catch(() => {});
  }, [user]);

  useEffect(() => {
    const unsubscribe = realtimeClient.subscribe((msg) => {
      if (msg.type === 'order:changed') {
        const payload = msg.payload || {};
        if (userRef.current) {
          loadMyOrders();
        }
        const activeTracked = trackedRef.current.order;
        if (
          activeTracked &&
          (Number(payload.orderId) === activeTracked.id ||
            String(payload.orderNumber || '').toUpperCase() === activeTracked.order_number.toUpperCase())
        ) {
          setTrackedOrder((prev) =>
            prev
              ? {
                  ...prev,
                  order_status: (payload.orderStatus as Order['order_status']) || prev.order_status,
                  payment_status: (payload.paymentStatus as Order['payment_status']) || prev.payment_status,
                }
              : prev
          );
          apiFetch<{ order: Order }>(
            `/orders/track/${encodeURIComponent(activeTracked.order_number)}?phone=${encodeURIComponent(trackedRef.current.phone)}`
          )
            .then((res) => setTrackedOrder(res.order))
            .catch(() => {});
        }
      } else if (msg.type === 'reconnected') {
        if (userRef.current) {
          loadMyOrders();
          loadMyTickets();
          loadMyReviews();
        }
        const activeTracked = trackedRef.current.order;
        if (activeTracked) {
          apiFetch<{ order: Order }>(
            `/orders/track/${encodeURIComponent(activeTracked.order_number)}?phone=${encodeURIComponent(trackedRef.current.phone)}`
          )
            .then((res) => setTrackedOrder(res.order))
            .catch(() => {});
        }
      }
    });

    return () => {
      unsubscribe();
    };
  }, []);

  const handleAvatarFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setAvatarError('');
    setAccountErr('');
    const fileNameLower = file.name.toLowerCase();
    const mimeOk = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(file.type.toLowerCase());
    const extOk = /\.(jpg|jpeg|png|webp)$/i.test(fileNameLower);
    if (!mimeOk && !extOk) {
      setAvatarError(isBn ? 'শুধুমাত্র JPG, JPEG, PNG বা WEBP ছবি অনুমোদিত।' : 'Please choose a JPG, JPEG, PNG, or WEBP image.');
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setAvatarError(isBn ? 'প্রোফাইল ছবির আকার ৪ MB বা তার কম হতে হবে।' : 'Profile picture must be 4 MB or smaller.');
      return;
    }

    const preview = URL.createObjectURL(file);
    setAvatarPreviewUrl(preview);
    setAvatarUploading(true);
    setAvatarProgress(8);
    try {
      const res = await uploadProfileAvatar(file, (pct) => setAvatarProgress(pct));
      setAvatarImgErr(false);
      onUserUpdated(res.user);
      setOrders((prev) => prev.map((ord) => ({ ...ord, customer_avatar_url: res.avatarUrl })));
      setProfileSaved(true);
      setTimeout(() => setProfileSaved(false), 3000);
    } catch (err) {
      setAvatarError(
        err instanceof Error
          ? err.message
          : isBn
          ? 'প্রোফাইল ছবি আপলোড করা যায়নি।'
          : 'Unable to upload profile picture.'
      );
    } finally {
      setAvatarUploading(false);
      setAvatarProgress(0);
      setAvatarPreviewUrl('');
      URL.revokeObjectURL(preview);
    }
  };

  const handleRemoveAvatar = async () => {
    setAvatarError('');
    setAccountErr('');
    setAvatarUploading(true);
    setAvatarProgress(35);
    try {
      const res = await removeProfileAvatar();
      onUserUpdated(res.user);
      setOrders((prev) => prev.map((ord) => ({ ...ord, customer_avatar_url: '' })));
      setProfileSaved(true);
      setTimeout(() => setProfileSaved(false), 3000);
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : isBn ? 'ছবি মুছে ফেলা যায়নি।' : 'Unable to remove profile picture.');
    } finally {
      setAvatarUploading(false);
      setAvatarProgress(0);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setAccountErr('');
    try {
      const res = await apiFetch<{ user: User }>('/auth/profile', {
        method: 'PUT',
        body: JSON.stringify({
          full_name: pName.trim(),
          name: pName.trim(),
          email: pEmail.trim(),
          phone: pPhone.trim(),
          gender: pGender,
          date_of_birth: pDob,
          address: pAddress.trim(),
          division: pDivision,
          district: pDistrict || pDivision,
        }),
      });
      onUserUpdated(res.user);
      setProfileSaved(true);
      setEditingProfile(false);
      setTimeout(() => setProfileSaved(false), 3000);
    } catch (err) {
      setAccountErr(err instanceof Error ? err.message : isBn ? 'প্রোফাইল সংরক্ষণ করা যায়নি।' : 'Unable to save profile.');
    }
  };

  const handleTrackOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setTrackError('');
    setTrackedOrder(null);
    try {
      const res = await apiFetch<{ order: Order }>(
        `/orders/track/${encodeURIComponent(trackNum)}?phone=${encodeURIComponent(trackPhone)}`
      );
      setTrackedOrder(res.order);
      realtimeClient.watchOrder(res.order.order_number, trackPhone);
    } catch (err) {
      setTrackError(err instanceof Error ? err.message : isBn ? 'অর্ডার পাওয়া যায়নি' : 'Order not found');
    }
  };

  const handleCancelOrder = async (orderId: number) => {
    setAccountErr('');
    setReturnMsg('');
    try {
      await apiFetch(`/orders/${orderId}/cancel`, { method: 'POST' });
      setReturnMsg(isBn ? 'অর্ডার বাতিল করা হয়েছে এবং পণ্যের স্টক পুনরুদ্ধার হয়েছে।' : 'Order cancelled and item stock restored.');
      await loadMyOrders();
    } catch (err) {
      setAccountErr(err instanceof Error ? err.message : isBn ? 'অর্ডার বাতিল করা যায়নি।' : 'Unable to cancel order.');
    }
  };

  const handleReturnSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!returnOrderId) return;
    setAccountErr('');
    try {
      await apiFetch(`/orders/${returnOrderId}/return`, {
        method: 'POST',
        body: JSON.stringify({ reason: returnReason }),
      });
      setReturnReason('');
      setReturnOrderId(null);
      setReturnMsg(isBn ? 'রিটার্ন অনুরোধ অ্যাডমিন পর্যালোচনার জন্য পাঠানো হয়েছে।' : 'Return request submitted for Admin review.');
      await loadMyOrders();
    } catch (err) {
      setAccountErr(err instanceof Error ? err.message : isBn ? 'রিটার্ন অনুরোধ পাঠানো যায়নি।' : 'Unable to submit return request.');
    }
  };

  const closeReceiptModal = () => {
    if (receiptModal?.objectUrl) {
      URL.revokeObjectURL(receiptModal.objectUrl);
    }
    setReceiptModal(null);
  };

  const handleOpenReceipt = async (receiptUrl: string, title: string) => {
    if (receiptModal?.objectUrl) {
      URL.revokeObjectURL(receiptModal.objectUrl);
    }
    setReceiptModal({ title, objectUrl: '', loading: true, error: '' });
    try {
      const { objectUrl } = await fetchAuthorizedBlobUrl(receiptUrl);
      setReceiptModal({ title, objectUrl, loading: false, error: '' });
    } catch (err) {
      setReceiptModal({
        title,
        objectUrl: '',
        loading: false,
        error: err instanceof Error ? err.message : 'Unable to load payment receipt.',
      });
    }
  };

  const openResubmitForm = (ord: Order) => {
    setResubmitOrderId(ord.id);
    const ordMethod = ['bkash', 'nagad', 'rocket', 'bank'].includes(ord.payment_method)
      ? (ord.payment_method as 'bkash' | 'nagad' | 'rocket' | 'bank')
      : 'bkash';
    setResubmitMethod(ordMethod);
    setResubmitSender(ord.bkash_sender_number || '');
    setResubmitTrxId('');
    setResubmitNote('');
    setResubmitReceiptUrl('');
    setResubmitReceiptPreview('');
    setAccountErr('');
    setReturnMsg('');
  };

  const handleResubmitReceiptUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setAccountErr('');
    setResubmitUploading(true);
    try {
      const uploaded = await uploadPaymentReceipt(file);
      setResubmitReceiptUrl(uploaded.url);
      setResubmitReceiptPreview(uploaded.previewUrl);
    } catch (err) {
      setAccountErr(err instanceof Error ? err.message : 'Failed to upload receipt image.');
    } finally {
      setResubmitUploading(false);
    }
  };

  const activeResubmitMethodCfg = paymentMethods.find((m) => m.code === resubmitMethod);
  const resubmitMethodConfigured =
    paymentMethods.length === 0 ? true : isManualPaymentConfigured(activeResubmitMethodCfg, settings?.bkash_merchant_number);

  const handleResubmitSubmit = async (e: React.FormEvent, ord: Order) => {
    e.preventDefault();
    setAccountErr('');
    const isMfsResubmit = ['bkash', 'nagad', 'rocket'].includes(resubmitMethod);
    if (!resubmitMethodConfigured) {
      setAccountErr(
        isBn
          ? `নির্বাচিত ${resubmitMethod.toUpperCase()} পেমেন্ট মেথডের প্রাপক অ্যাকাউন্ট এখনো সেট করা হয়নি।`
          : `Receiving account for ${resubmitMethod.toUpperCase()} is not configured yet.`
      );
      return;
    }
    if (isMfsResubmit && !isValidBangladeshPhoneInput(resubmitSender)) {
      setAccountErr(
        isBn
          ? `সঠিক ১১ ডিজিটের প্রেরক ${resubmitMethod.toUpperCase()} মোবাইল নম্বর দিন।`
          : `Please enter a valid 11-digit sender ${resubmitMethod.toUpperCase()} mobile number (e.g. 017XXXXXXXX).`
      );
      return;
    }
    if (!isMfsResubmit && resubmitSender.trim().length < 4) {
      setAccountErr(
        isBn
          ? 'সঠিক ব্যাংক অ্যাকাউন্ট নম্বর বা হিসাবের নাম লিখুন।'
          : 'Please enter a valid bank account number or account title.'
      );
      return;
    }
    if (resubmitTrxId.trim().length < 4) {
      setAccountErr(
        isBn
          ? 'কমপক্ষে ৪ অক্ষরের ট্রানজেকশন আইডি / রেফারেন্স লিখুন।'
          : 'Transaction ID / Reference must be at least 4 characters.'
      );
      return;
    }
    setResubmitSubmitting(true);
    try {
      await apiFetch(`/orders/${ord.id}/payment-resubmit`, {
        method: 'POST',
        body: JSON.stringify({
          paymentMethod: resubmitMethod,
          bkashSenderNumber: resubmitSender.trim(),
          bkashTxId: resubmitTrxId.trim().toUpperCase(),
          paymentReceiptUrl: resubmitReceiptUrl,
          paymentNote: resubmitNote.trim(),
        }),
      });
      setResubmitOrderId(null);
      setReturnMsg(
        isBn
          ? `অর্ডার ${ord.order_number}-এর সংশোধিত ${resubmitMethod.toUpperCase()} পেমেন্ট তথ্য যাচাইয়ের জন্য পাঠানো হয়েছে।`
          : `Updated ${resubmitMethod.toUpperCase()} payment details for order ${ord.order_number} submitted for Admin verification.`
      );
      await loadMyOrders();
    } catch (err) {
      setAccountErr(err instanceof Error ? err.message : 'Unable to resubmit payment.');
    } finally {
      setResubmitSubmitting(false);
    }
  };

  const handleDownloadOrderPdf = async (ord: Order) => {
    setAccountErr('');
    setDownloadingReceiptOrderId(ord.id);
    try {
      const res = await apiFetch<{ receipt: OrderReceiptData }>(
        `/orders/${ord.id}/receipt${ord.phone ? `?phone=${encodeURIComponent(ord.phone)}` : ''}`
      );
      await downloadOrderReceiptPdf(res.receipt);
    } catch (err) {
      setAccountErr(err instanceof Error ? err.message : isBn ? 'রসিদ ডাউনলোড করা যায়নি।' : 'Unable to download PDF receipt.');
    } finally {
      setDownloadingReceiptOrderId(null);
    }
  };

  const handleUploadTicketAttachment = async (
    file: File,
    target: 'new' | 'reply'
  ) => {
    setAccountErr('');
    if (target === 'new') setUploadingTicketAttach(true);
    else setUploadingReplyAttach(true);
    try {
      const form = new FormData();
      form.append('attachment', file);
      const headers: Record<string, string> = {
        'X-Requested-With': 'XMLHttpRequest',
        'x-guest-session': getGuestSessionId(),
      };
      const tok = getAuthToken();
      if (tok) headers['Authorization'] = `Bearer ${tok}`;
      const res = await fetch('/api/support/upload-attachment', {
        method: 'POST',
        headers,
        body: form,
        credentials: 'include',
      });
      const json = (await res.json().catch(() => ({}))) as { url?: string; previewUrl?: string; error?: string };
      if (!res.ok || !json.url) {
        throw new Error(json.error || `Attachment upload failed (${res.status})`);
      }
      if (target === 'new') {
        setTicketAttachmentUrl(json.url);
        setTicketAttachmentPreview(json.previewUrl || '');
      } else {
        setThreadReplyAttachUrl(json.url);
        setThreadReplyAttachPreview(json.previewUrl || '');
      }
    } catch (err) {
      setAccountErr(err instanceof Error ? err.message : 'Unable to upload screenshot attachment.');
    } finally {
      if (target === 'new') setUploadingTicketAttach(false);
      else setUploadingReplyAttach(false);
    }
  };

  const handleOpenTicketThread = async (ticket: SupportTicket) => {
    setActiveThreadTicket(ticket);
    setLoadingThread(true);
    setThreadReplyMsg('');
    setThreadReplyAttachUrl('');
    setThreadReplyAttachPreview('');
    try {
      const res = await apiFetch<{ ticket: SupportTicket; messages: SupportTicketMessage[] }>(
        `/support/tickets/${ticket.id}/messages`
      );
      setActiveThreadTicket(res.ticket);
      setThreadMessages(res.messages || []);
    } catch (err) {
      setAccountErr(err instanceof Error ? err.message : 'Could not load ticket conversation.');
    } finally {
      setLoadingThread(false);
    }
  };

  const handleSendTicketReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeThreadTicket || !threadReplyMsg.trim()) return;
    setAccountErr('');
    setSendingThreadReply(true);
    try {
      const res = await apiFetch<{ ticket: SupportTicket; messages: SupportTicketMessage[] }>(
        `/support/tickets/${activeThreadTicket.id}/reply`,
        {
          method: 'POST',
          body: JSON.stringify({
            message: threadReplyMsg.trim(),
            attachmentUrl: threadReplyAttachUrl,
          }),
        }
      );
      setActiveThreadTicket(res.ticket);
      setThreadMessages(res.messages || []);
      setThreadReplyMsg('');
      setThreadReplyAttachUrl('');
      setThreadReplyAttachPreview('');
      await loadMyTickets();
    } catch (err) {
      setAccountErr(err instanceof Error ? err.message : 'Unable to send reply.');
    } finally {
      setSendingThreadReply(false);
    }
  };

  const handleSubmitTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    setAccountErr('');
    setTicketFeedback('');
    setSendingTicket(true);
    try {
      const res = await apiFetch<{ ticket?: SupportTicket }>('/support/tickets', {
        method: 'POST',
        body: JSON.stringify({
          customerName: ticketName,
          customerEmail: ticketEmail,
          customerPhone: ticketPhone,
          category: ticketCat,
          priority: ticketPriority,
          subject: ticketSubject,
          message: ticketMsg,
          attachmentUrl: ticketAttachmentUrl,
        }),
      });
      setTicketSubject('');
      setTicketMsg('');
      setTicketAttachmentUrl('');
      setTicketAttachmentPreview('');
      setTicketFeedback(
        isBn
          ? `আপনার সাপোর্ট টিকেট (${res.ticket?.ticket_code || 'Created'}) জমা হয়েছে। আমাদের টিম শীঘ্রই উত্তর দেবে।`
          : `Support ticket ${res.ticket?.ticket_code ? `(${res.ticket.ticket_code}) ` : ''}submitted. Our team will reply shortly.`
      );
      await loadMyTickets();
    } catch (err) {
      setAccountErr(err instanceof Error ? err.message : isBn ? 'সাপোর্ট টিকেট পাঠানো যায়নি।' : 'Unable to submit support ticket.');
    } finally {
      setSendingTicket(false);
    }
  };

  const handleAddAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setAccountErr('');
    const selectedDivision = addrDivision || pDivision || 'Dhaka';
    const selectedDistrict = addrDistrict.trim() || selectedDivision;
    try {
      const res = await apiFetch<{ items: typeof addresses }>('/addresses', {
        method: 'POST',
        body: JSON.stringify({
          label: addrLabel.trim() || 'Home',
          fullName: user.name,
          phone: addrPhone.trim() || user.phone.trim(),
          division: selectedDivision,
          district: selectedDistrict,
          upazila: addrUpazila.trim(),
          fullAddress: addrFull.trim(),
        }),
      });
      setAddresses(res.items);
      setAddrFull('');
      setAddrUpazila('');
    } catch (err) {
      setAccountErr(
        err instanceof Error
          ? err.message
          : isBn
          ? 'ঠিকানা সংরক্ষণ করা যায়নি (ফোন ও ঠিকানা প্রয়োজন)।'
          : 'Unable to save address (phone & address required).'
      );
    }
  };

  const displayFaqs =
    faqs.length > 0
      ? faqs
      : [
          {
            id: 1,
            category: 'Orders',
            question: isBn ? 'NEXORA-তে মূল্য স্বচ্ছতা কীভাবে কাজ করে?' : 'How does NEXORA price transparency work?',
            answer:
              isBn
                ? 'প্রতিটি পণ্যে কোনো গোপন চার্জ ছাড়া সরাসরি BDT (৳) বিক্রয়মূল্য প্রদর্শিত হয়।'
                : 'Every product displays its full selling price upfront in BDT (৳) with no hidden checkout fees.',
            sort_order: 1,
            is_active: 1,
          },
          {
            id: 2,
            category: 'Payments',
            question: isBn ? 'মোবাইল ব্যাংকিং পেমেন্ট কীভাবে যাচাই করা হয়?' : 'How are mobile banking payments verified?',
            answer:
              isBn
                ? 'চেকআউটে প্রেরকের নম্বর ও TrxID প্রদান করলে অ্যাডমিন যাচাই করে ডেলিভারি নিশ্চিত করেন।'
                : 'Enter your sender number and Transaction ID (TrxID) at checkout. Admin verifies your payment before dispatch.',
            sort_order: 2,
            is_active: 1,
          },
        ];

  const handleOpenWishlistProduct = useCallback((slug: string) => onNavigate({ name: 'product', slug }), [onNavigate]);

  const navTabs: Array<{ id: AccountTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'profile', label: isBn ? 'আমার প্রোফাইল' : 'My Profile', icon: UserIcon },
    { id: 'orders', label: isBn ? `আমার অর্ডার (${orders.length})` : `My Orders (${orders.length})`, icon: Package },
    { id: 'wishlist', label: isBn ? `উইশলিস্ট (${wishlistProducts.length})` : `My Wishlist (${wishlistProducts.length})`, icon: Heart },
    { id: 'coupons', label: isBn ? `আমার কুপন (${activeCoupons.length})` : `My Coupons (${activeCoupons.length})`, icon: Tag },
    { id: 'reviews', label: isBn ? `আমার রিভিউ (${myReviews.length})` : `My Reviews (${myReviews.length})`, icon: Star },
    { id: 'addresses', label: ui.savedAddresses, icon: MapPin },
    { id: 'track', label: ui.trackOrderTab, icon: Search },
    { id: 'loyalty', label: isBn ? 'লয়্যালটি ও রেফারেল' : 'Loyalty & Referral', icon: Award },
    { id: 'premium', label: isBn ? 'প্রিমিয়াম মেম্বারশিপ' : 'Premium Membership', icon: Crown },
    { id: 'support', label: ui.supportFaq, icon: HelpCircle },
  ];

  const inputCls =
    'w-full px-3.5 min-h-[42px] rounded-xl border border-[#DCE5F5] dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-[#17233C] dark:text-slate-100 focus:outline-none focus:border-[#0755E9]';

  const getStatusPillClass = (status: Order['order_status']) => {
    switch (status) {
      case 'delivered':
        return 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800';
      case 'shipped':
      case 'out_for_delivery':
        return 'bg-[#EAF2FF] dark:bg-blue-950/50 text-[#0755E9] dark:text-blue-300 border-[#CFE0FF] dark:border-blue-800';
      case 'confirmed':
      case 'processing':
        return 'bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800';
      case 'cancelled':
      case 'returned':
        return 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800';
      default:
        return 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800';
    }
  };

  const userInitial = (user?.name || 'N').trim().charAt(0).toUpperCase();

  return (
    <div className="max-w-[1280px] mx-auto px-4 lg:px-6 py-7 pb-24">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-xl bg-white dark:bg-slate-900 border border-[#DCE5F5] dark:border-slate-700 text-xs font-semibold text-[#17233C] dark:text-slate-100 hover:border-[#0755E9] cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{ui.back}</span>
            </button>
          )}
          <span className="text-xs font-medium text-[#64748B] dark:text-slate-400">
            {isBn ? 'হোম / আমার অ্যাকাউন্ট' : 'Home / My Account'}
          </span>
        </div>
      </div>

      {/* Mobile Scrollable Tab Strip */}
      <div className="lg:hidden mb-4 flex items-center gap-2 overflow-x-auto pb-1">
        {navTabs.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`px-3.5 min-h-[38px] rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer border transition-colors ${
              tab === item.id
                ? 'bg-[#0755E9] text-white border-[#0755E9]'
                : 'bg-white dark:bg-slate-900 border-[#E4E7EC] dark:border-slate-700 text-[#17233C] dark:text-slate-200'
            }`}
          >
            <item.icon className="w-3.5 h-3.5" />
            <span>{item.label}</span>
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Desktop Sidebar matching Reference */}
        <aside
          aria-label="Account sections"
          className="hidden lg:block lg:col-span-3 bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 shadow-2xs"
        >
          {user && (
            <div className="text-center pb-4 mb-3 border-b border-[#E4E7EC] dark:border-slate-800">
              <div className="w-20 h-20 mx-auto rounded-full bg-gradient-to-br from-[#EAF2FF] to-[#CFE0FF] dark:from-slate-800 dark:to-slate-700 border-2 border-[#0755E9]/25 flex items-center justify-center text-[#0755E9] dark:text-blue-300 font-display font-extrabold text-2xl relative shadow-2xs">
                <span className="w-full h-full rounded-full overflow-hidden flex items-center justify-center">
                  {(avatarPreviewUrl || user.avatar_url) && !avatarImgErr ? (
                    <img
                      src={avatarPreviewUrl || user.avatar_url}
                      alt={user.name}
                      referrerPolicy="no-referrer"
                      onError={() => setAvatarImgErr(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    userInitial
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setTab('profile');
                    setEditingProfile(true);
                  }}
                  aria-label="Change profile picture"
                  title={isBn ? 'প্রোফাইল ছবি পরিবর্তন করুন' : 'Change profile picture'}
                  className="absolute -bottom-0.5 -right-0.5 w-6 h-6 rounded-full bg-white dark:bg-slate-900 border border-[#DCE5F5] dark:border-slate-700 flex items-center justify-center text-[#0755E9] hover:bg-[#EAF2FF] shadow-2xs cursor-pointer"
                >
                  <Camera className="w-3 h-3" />
                </button>
              </div>
              <p className="font-display font-bold text-base text-[#071B42] dark:text-white truncate mt-3">{user.name}</p>
              <p className="text-xs text-[#0755E9] dark:text-blue-400 truncate mt-0.5">{user.email}</p>
              {user.role !== 'customer' && (
                <span className="inline-block mt-2 px-2.5 py-0.5 rounded-full bg-[#EAF2FF] dark:bg-slate-800 text-[10px] font-bold text-[#0755E9] dark:text-blue-300 uppercase">
                  {user.role}
                </span>
              )}
              {user.premium_status === 'active' && (
                <span className="inline-flex items-center gap-1 mt-2 ml-1 px-2.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-700 text-[10px] font-bold text-amber-800 dark:text-amber-300">
                  <Crown className="w-3 h-3" />
                  <span>{user.premium_plan_name || 'Premium'}</span>
                </span>
              )}
            </div>
          )}

          <div className="space-y-1">
            {navTabs.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`w-full px-3.5 min-h-[42px] rounded-xl text-xs font-semibold flex items-center gap-2.5 transition-colors cursor-pointer ${
                  tab === item.id
                    ? 'bg-[#0755E9] text-white shadow-2xs'
                    : 'text-[#17233C] dark:text-slate-200 hover:bg-[#EAF2FF]/70 dark:hover:bg-slate-800'
                }`}
              >
                <item.icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            ))}

            {user?.role === 'seller' && (
              <button
                type="button"
                onClick={() => onNavigate({ name: 'seller' })}
                className="w-full px-3.5 min-h-[42px] rounded-xl text-xs font-semibold flex items-center gap-2.5 text-[#0755E9] dark:text-blue-300 bg-[#EAF2FF] dark:bg-slate-800 cursor-pointer mt-2"
              >
                <Shield className="w-4 h-4 shrink-0" />
                <span>{ui.sellerCenter}</span>
              </button>
            )}

            {user?.role === 'admin' && (
              <button
                type="button"
                onClick={() => onNavigate({ name: 'admin' })}
                className="w-full px-3.5 min-h-[42px] rounded-xl text-xs font-semibold flex items-center gap-2.5 text-white bg-[#071B42] dark:bg-slate-700 cursor-pointer mt-2"
              >
                <Shield className="w-4 h-4 shrink-0" />
                <span>{ui.adminPanel}</span>
              </button>
            )}

            {user ? (
              <button
                type="button"
                onClick={onLogout}
                className="w-full px-3.5 min-h-[42px] rounded-xl text-xs font-semibold flex items-center gap-2.5 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer mt-2 border-t border-[#E4E7EC] dark:border-slate-800 pt-2"
              >
                <LogOut className="w-4 h-4 shrink-0" />
                <span>{ui.signOut}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onOpenAuthModal('login')}
                className="w-full px-3.5 min-h-[42px] rounded-xl text-xs font-semibold bg-[#0755E9] hover:bg-[#0645C4] text-white cursor-pointer mt-2"
              >
                {ui.signInRegister}
              </button>
            )}
          </div>
        </aside>

        {/* Main Workspace */}
        <div className="lg:col-span-9 space-y-6">
          <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 sm:p-6 md:p-7 shadow-2xs">
            {accountErr && (
              <p className="mb-4 text-xs bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 rounded-xl p-3">
                {accountErr}
              </p>
            )}

            {tab === 'profile' && (
              <div>
                {!user ? (
                  <div className="py-12 text-center space-y-3">
                    <div className="w-16 h-16 mx-auto rounded-full bg-[#EAF2FF] dark:bg-slate-800 text-[#0755E9] flex items-center justify-center">
                      <UserIcon className="w-8 h-8" />
                    </div>
                    <h1 className="font-display font-bold text-xl text-[#071B42] dark:text-white">
                      {isBn
                        ? `আপনার ${settings?.site_name || 'NEXORA'} অ্যাকাউন্টে সাইন ইন করুন`
                        : `Sign in to manage your ${settings?.site_name || 'NEXORA'} account`}
                    </h1>
                    <p className="text-sm text-[#64748B] dark:text-slate-400 max-w-md mx-auto">
                      {isBn
                        ? 'অর্ডার ট্র্যাক করুন, ডেলিভারি ঠিকানা সংরক্ষণ করুন এবং আপনার উইশলিস্ট পরিচালনা করুন।'
                        : 'Track orders, save delivery addresses across Bangladesh, and manage your wishlist.'}
                    </p>
                    <button
                      type="button"
                      onClick={() => onOpenAuthModal('login')}
                      className="px-6 min-h-[42px] rounded-full bg-[#0755E9] hover:bg-[#0645C4] text-white text-sm font-semibold cursor-pointer"
                    >
                      {ui.signInRegister}
                    </button>
                  </div>
                ) : (
                  <div className="space-y-6">
                    {/* My Account Header + Edit Profile Toggle */}
                    <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#E4E7EC] dark:border-slate-800">
                      <div>
                        <h1 className="font-display font-extrabold text-2xl sm:text-3xl text-[#071B42] dark:text-white tracking-tight">
                          {isBn ? 'আমার অ্যাকাউন্ট' : 'My Account'}
                        </h1>
                        <p className="text-xs sm:text-sm text-[#64748B] dark:text-slate-400 mt-0.5">
                          {isBn ? 'আপনার অ্যাকাউন্টের তথ্য, অর্ডার ও পছন্দসমূহ পরিচালনা করুন।' : 'Manage your account details.'}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {user.role === 'seller' && (
                          <button
                            type="button"
                            onClick={() => onNavigate({ name: 'seller' })}
                            className="lg:hidden px-3 min-h-[36px] rounded-xl bg-[#EAF2FF] dark:bg-slate-800 text-[#0755E9] dark:text-blue-400 text-xs font-semibold cursor-pointer"
                          >
                            {ui.sellerCenter}
                          </button>
                        )}
                        {user.role === 'admin' && (
                          <button
                            type="button"
                            onClick={() => onNavigate({ name: 'admin' })}
                            className="lg:hidden px-3 min-h-[36px] rounded-xl bg-[#071B42] text-white text-xs font-semibold cursor-pointer"
                          >
                            {ui.adminPanel}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setEditingProfile((prev) => !prev)}
                          className="inline-flex items-center gap-1.5 px-4 min-h-[38px] rounded-xl border border-[#DCE5F5] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-[#0755E9] dark:text-blue-400 hover:bg-[#EAF2FF] transition-colors cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          <span>{editingProfile ? (isBn ? 'বাতিল করুন' : 'Cancel Edit') : isBn ? 'প্রোফাইল এডিট' : 'Edit Profile'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={onLogout}
                          className="lg:hidden px-3 min-h-[38px] rounded-xl border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 text-xs font-semibold cursor-pointer"
                        >
                          {ui.signOut}
                        </button>
                      </div>
                    </div>

                    {profileSaved && (
                      <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs font-semibold flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        <span>{ui.profileSaved}</span>
                      </div>
                    )}

                    {/* Profile Overview Card or Edit Form */}
                    {editingProfile ? (
                      <form
                        onSubmit={handleSaveProfile}
                        className="p-5 sm:p-6 rounded-2xl bg-[#F7F9FD] dark:bg-slate-800/70 border border-[#DCE5F5] dark:border-slate-700 space-y-5 max-w-3xl"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h2 className="font-display font-bold text-base text-[#071B42] dark:text-white">
                            {ui.profileSettings}
                          </h2>
                          <span className="text-[11px] font-medium text-[#64748B] dark:text-slate-400">
                            {isBn ? 'তথ্য সরাসরি সেভ হয়' : 'Synced securely across your NEXORA account'}
                          </span>
                        </div>

                        {/* Profile Picture Uploader (Android Gallery & Camera + Live Preview + Progress) */}
                        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-[#DCE5F5] dark:border-slate-700 flex flex-col sm:flex-row sm:items-center gap-4">
                          <div className="relative w-20 h-20 rounded-full bg-[#EAF2FF] dark:bg-slate-800 border-2 border-[#0755E9]/25 flex items-center justify-center text-[#0755E9] dark:text-blue-300 font-display font-extrabold text-2xl shrink-0 overflow-hidden mx-auto sm:mx-0">
                            {(avatarPreviewUrl || user.avatar_url) && !avatarImgErr ? (
                              <img
                                src={avatarPreviewUrl || user.avatar_url}
                                alt={user.name}
                                referrerPolicy="no-referrer"
                                onError={() => setAvatarImgErr(true)}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              userInitial
                            )}
                            {avatarUploading && (
                              <div className="absolute inset-0 bg-[#061B59]/55 flex items-center justify-center text-white">
                                <Loader2 className="w-5 h-5 animate-spin" />
                              </div>
                            )}
                          </div>

                          <div className="flex-1 min-w-0 space-y-2.5 text-center sm:text-left">
                            <div>
                              <p className="text-xs font-bold text-[#071B42] dark:text-white">
                                {isBn ? 'প্রোফাইল ছবি' : 'Profile Picture'}
                              </p>
                              <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                                {isBn
                                  ? 'JPG, PNG বা WEBP (সর্বোচ্চ ৪ MB) — গ্যালারি বা ক্যামেরা থেকে আপলোড করুন।'
                                  : 'JPG, JPEG, PNG or WEBP up to 4 MB. Works on mobile gallery & camera.'}
                              </p>
                            </div>

                            {/* Hidden native pickers for Android Gallery & Front Camera */}
                            <input
                              ref={galleryInputRef}
                              type="file"
                              accept="image/jpeg,image/png,image/webp"
                              onChange={handleAvatarFileSelected}
                              className="sr-only"
                            />
                            <input
                              ref={cameraInputRef}
                              type="file"
                              accept="image/*"
                              capture="user"
                              onChange={handleAvatarFileSelected}
                              className="sr-only"
                            />

                            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
                              <button
                                type="button"
                                disabled={avatarUploading}
                                onClick={() => galleryInputRef.current?.click()}
                                className="inline-flex items-center gap-1.5 px-3.5 min-h-[36px] rounded-xl bg-[#0755E9] hover:bg-[#0645C4] disabled:opacity-55 text-white text-xs font-semibold cursor-pointer"
                              >
                                <ImagePlus className="w-3.5 h-3.5" />
                                <span>
                                  {user.avatar_url
                                    ? isBn ? 'ছবি পরিবর্তন করুন' : 'Change Photo'
                                    : isBn ? 'গ্যালারি থেকে বাছাই করুন' : 'Choose from Gallery'}
                                </span>
                              </button>

                              <button
                                type="button"
                                disabled={avatarUploading}
                                onClick={() => cameraInputRef.current?.click()}
                                className="inline-flex items-center gap-1.5 px-3.5 min-h-[36px] rounded-xl border border-[#DCE5F5] dark:border-slate-700 bg-[#F7F9FD] dark:bg-slate-800 hover:border-[#0755E9] disabled:opacity-55 text-[#0755E9] dark:text-blue-400 text-xs font-semibold cursor-pointer"
                              >
                                <Camera className="w-3.5 h-3.5" />
                                <span>{isBn ? 'ক্যামেরা দিয়ে তুলুন' : 'Take Photo'}</span>
                              </button>

                              {user.avatar_url && (
                                <button
                                  type="button"
                                  disabled={avatarUploading}
                                  onClick={handleRemoveAvatar}
                                  className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-xl border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-55 text-xs font-semibold cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>{isBn ? 'মুছে ফেলুন' : 'Remove'}</span>
                                </button>
                              )}
                            </div>

                            {avatarUploading && (
                              <div className="space-y-1">
                                <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                                  <div
                                    className="h-full bg-[#0755E9] transition-all duration-150"
                                    style={{ width: `${Math.max(8, avatarProgress)}%` }}
                                  />
                                </div>
                                <p className="text-[11px] font-semibold text-[#0755E9] dark:text-blue-400 tabular-nums">
                                  {isBn ? `আপলোড হচ্ছে... ${avatarProgress}%` : `Uploading... ${avatarProgress}%`}
                                </p>
                              </div>
                            )}

                            {avatarError && (
                              <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">{avatarError}</p>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div>
                            <label className="block text-xs font-semibold text-[#17233C] dark:text-slate-200 mb-1">
                              {ui.fullName.replace(' *', '')} *
                            </label>
                            <input
                              required
                              minLength={2}
                              value={pName}
                              onChange={(e) => setPName(e.target.value)}
                              className={inputCls}
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-[#17233C] dark:text-slate-200 mb-1">
                              {isBn ? 'ইমেইল ঠিকানা *' : 'Email Address *'}
                            </label>
                            <input
                              type="email"
                              required
                              value={pEmail}
                              onChange={(e) => setPEmail(e.target.value)}
                              className={inputCls}
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-[#17233C] dark:text-slate-200 mb-1">
                              {ui.bdPhone.replace(' *', '')}
                            </label>
                            <input
                              type="tel"
                              value={pPhone}
                              onChange={(e) => setPPhone(e.target.value)}
                              placeholder="017XXXXXXXX"
                              className={`${inputCls} tabular-nums`}
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-[#17233C] dark:text-slate-200 mb-1">
                              {isBn ? 'লিঙ্গ (Gender)' : 'Gender'}
                            </label>
                            <select value={pGender} onChange={(e) => setPGender(e.target.value)} className={inputCls}>
                              <option value="">{isBn ? 'নির্বাচন করুন' : 'Select gender'}</option>
                              <option value="male">{isBn ? 'পুরুষ' : 'Male'}</option>
                              <option value="female">{isBn ? 'নারী' : 'Female'}</option>
                              <option value="other">{isBn ? 'অন্যান্য' : 'Other'}</option>
                              <option value="prefer_not_to_say">{isBn ? 'প্রকাশ করতে ইচ্ছুক নই' : 'Prefer not to say'}</option>
                            </select>
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-[#17233C] dark:text-slate-200 mb-1">
                              {isBn ? 'জন্ম তারিখ' : 'Date of Birth'}
                            </label>
                            <input
                              type="date"
                              max={new Date().toISOString().slice(0, 10)}
                              value={pDob}
                              onChange={(e) => setPDob(e.target.value)}
                              className={`${inputCls} tabular-nums`}
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-[#17233C] dark:text-slate-200 mb-1">
                              {ui.division.replace(' *', '')}
                            </label>
                            <select
                              value={pDivision}
                              onChange={(e) => {
                                const nextDiv = e.target.value;
                                setPDivision(nextDiv);
                                const districts = getDistrictsForDivision(nextDiv);
                                if (!districts.includes(pDistrict)) {
                                  setPDistrict(districts[0] || nextDiv);
                                }
                              }}
                              className={inputCls}
                            >
                              {BD_DIVISIONS.map((d) => (
                                <option key={d} value={d}>
                                  {d}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-[#17233C] dark:text-slate-200 mb-1">
                              {isBn ? 'জেলা' : 'District'}
                            </label>
                            <select value={pDistrict} onChange={(e) => setPDistrict(e.target.value)} className={inputCls}>
                              {getDistrictsForDivision(pDivision).map((dist) => (
                                <option key={dist} value={dist}>
                                  {dist}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="sm:col-span-2">
                            <label className="block text-xs font-semibold text-[#17233C] dark:text-slate-200 mb-1">
                              {isBn ? 'ঠিকানা' : 'Address'}
                            </label>
                            <input
                              value={pAddress}
                              onChange={(e) => setPAddress(e.target.value)}
                              placeholder={isBn ? 'বাসা নং, রোড, এলাকা...' : 'House, Road, Area...'}
                              className={inputCls}
                            />
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <button
                            type="submit"
                            className="px-5 min-h-[40px] rounded-xl bg-[#0755E9] hover:bg-[#0645C4] text-white text-xs font-semibold cursor-pointer"
                          >
                            {ui.saveProfileChanges}
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingProfile(false)}
                            className="px-4 min-h-[40px] rounded-xl border border-[#DCE5F5] dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-[#64748B] cursor-pointer"
                          >
                            {isBn ? 'বাতিল' : 'Cancel'}
                          </button>
                        </div>
                      </form>
                    ) : (
                      <div className="rounded-2xl bg-[#F7F9FD] dark:bg-slate-800/60 border border-[#E4E7EC] dark:border-slate-700 p-5 flex flex-col sm:flex-row items-start sm:items-center gap-5">
                        <div className="relative w-24 h-24 rounded-full bg-[#EAF2FF] dark:bg-slate-800 border-2 border-[#DCE5F5] dark:border-slate-700 flex items-center justify-center text-[#0755E9] dark:text-blue-300 font-display font-extrabold text-3xl shrink-0">
                          <span className="w-full h-full rounded-full overflow-hidden flex items-center justify-center">
                            {user.avatar_url && !avatarImgErr ? (
                              <img
                                src={user.avatar_url}
                                alt={user.name}
                                referrerPolicy="no-referrer"
                                onError={() => setAvatarImgErr(true)}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              userInitial
                            )}
                          </span>
                          <button
                            type="button"
                            onClick={() => setEditingProfile(true)}
                            aria-label="Edit profile picture"
                            className="absolute bottom-0 right-0 w-7 h-7 rounded-full bg-[#0755E9] text-white border-2 border-white dark:border-slate-900 flex items-center justify-center shadow-xs hover:bg-[#0645C4] cursor-pointer"
                          >
                            <Camera className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-3 flex-1 min-w-0">
                          <div>
                            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B] dark:text-slate-400">
                              {isBn ? 'নাম' : 'Name'}
                            </p>
                            <p className="font-display font-bold text-sm text-[#17233C] dark:text-white truncate">{user.name}</p>
                          </div>
                          <div>
                            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B] dark:text-slate-400">
                              {isBn ? 'ইমেইল' : 'Email'}
                            </p>
                            <p className="font-semibold text-sm text-[#0755E9] dark:text-blue-400 truncate">{user.email}</p>
                          </div>
                          <div>
                            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B] dark:text-slate-400">
                              {isBn ? 'মোবাইল নম্বর' : 'Phone'}
                            </p>
                            <p className="font-semibold text-sm text-[#17233C] dark:text-slate-100 tabular-nums">
                              {user.phone || (isBn ? 'যোগ করা হয়নি' : 'Not provided')}
                            </p>
                          </div>
                          <div>
                            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B] dark:text-slate-400">
                              {isBn ? 'লিঙ্গ' : 'Gender'}
                            </p>
                            <p className="font-semibold text-sm text-[#17233C] dark:text-slate-100 capitalize">
                              {user.gender ? user.gender.replace(/_/g, ' ') : isBn ? 'উল্লেখ নেই' : 'Not set'}
                            </p>
                          </div>
                          <div>
                            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B] dark:text-slate-400">
                              {isBn ? 'জন্ম তারিখ' : 'Date of Birth'}
                            </p>
                            <p className="font-semibold text-sm text-[#17233C] dark:text-slate-100 tabular-nums">
                              {user.date_of_birth || (isBn ? 'উল্লেখ নেই' : 'Not set')}
                            </p>
                          </div>
                          <div>
                            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B] dark:text-slate-400">
                              {isBn ? 'লোকেশন' : 'Location'}
                            </p>
                            <p className="font-semibold text-sm text-[#17233C] dark:text-slate-100">
                              {user.district || user.division || 'Dhaka'}, Bangladesh
                            </p>
                          </div>
                          {user.address && (
                            <div className="sm:col-span-2 lg:col-span-3">
                              <p className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B] dark:text-slate-400">
                                {isBn ? 'ঠিকানা' : 'Address'}
                              </p>
                              <p className="font-semibold text-sm text-[#17233C] dark:text-slate-100">{user.address}</p>
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Quick Stats */}
                    <div className="space-y-3">
                      <h2 className="font-display font-bold text-base text-[#071B42] dark:text-white">
                        {isBn ? 'এক নজরে পরিসংখ্যান' : 'Quick Stats'}
                      </h2>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                        <button
                          type="button"
                          onClick={() => setTab('orders')}
                          className="p-4 rounded-2xl bg-[#F7F9FD] dark:bg-slate-800/70 border border-[#E4E7EC] dark:border-slate-700 hover:border-[#0755E9] text-left flex items-center gap-3.5 transition-colors cursor-pointer"
                        >
                          <div className="w-11 h-11 rounded-xl bg-[#EAF2FF] dark:bg-slate-800 text-[#0755E9] dark:text-blue-400 flex items-center justify-center shrink-0">
                            <ShoppingCart className="w-5 h-5" />
                          </div>
                          <div>
                            <p className="text-xs text-[#64748B] dark:text-slate-400">
                              {isBn ? 'মোট অর্ডার' : 'Total Orders'}
                            </p>
                            <p className="font-display font-extrabold text-2xl text-[#071B42] dark:text-white tabular-nums">
                              {orders.length}
                            </p>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => setTab('wishlist')}
                          className="p-4 rounded-2xl bg-[#F7F9FD] dark:bg-slate-800/70 border border-[#E4E7EC] dark:border-slate-700 hover:border-[#0755E9] text-left flex items-center gap-3.5 transition-colors cursor-pointer"
                        >
                          <div className="w-11 h-11 rounded-xl bg-rose-50 dark:bg-slate-800 text-rose-500 flex items-center justify-center shrink-0">
                            <Heart className="w-5 h-5 fill-rose-500" />
                          </div>
                          <div>
                            <p className="text-xs text-[#64748B] dark:text-slate-400">
                              {isBn ? 'উইশলিস্ট পণ্য' : 'Wishlist Items'}
                            </p>
                            <p className="font-display font-extrabold text-2xl text-[#071B42] dark:text-white tabular-nums">
                              {wishlistProducts.length}
                            </p>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => setTab('reviews')}
                          className="p-4 rounded-2xl bg-[#F7F9FD] dark:bg-slate-800/70 border border-[#E4E7EC] dark:border-slate-700 hover:border-[#0755E9] text-left flex items-center gap-3.5 transition-colors cursor-pointer"
                        >
                          <div className="w-11 h-11 rounded-xl bg-amber-50 dark:bg-slate-800 text-amber-500 flex items-center justify-center shrink-0">
                            <Star className="w-5 h-5 fill-amber-400" />
                          </div>
                          <div>
                            <p className="text-xs text-[#64748B] dark:text-slate-400">
                              {isBn ? 'রিভিউ' : 'Reviews'}
                            </p>
                            <p className="font-display font-extrabold text-2xl text-[#071B42] dark:text-white tabular-nums">
                              {myReviews.length}
                            </p>
                          </div>
                        </button>
                      </div>
                    </div>

                    {/* Recent Orders Table */}
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <h2 className="font-display font-bold text-base text-[#071B42] dark:text-white">
                          {isBn ? 'সাম্প্রতিক অর্ডারসমূহ' : 'Recent Orders'}
                        </h2>
                        {orders.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setTab('orders')}
                            className="text-xs font-semibold text-[#0755E9] dark:text-blue-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
                          >
                            <span>{ui.viewAll}</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      {orders.length === 0 ? (
                        <div className="p-6 rounded-2xl bg-[#F7F9FD] dark:bg-slate-800/60 border border-[#E4E7EC] dark:border-slate-700 text-center space-y-2">
                          <p className="text-xs text-[#64748B] dark:text-slate-400">{ui.noOrdersYet}</p>
                          <button
                            type="button"
                            onClick={() => onNavigate({ name: 'catalog' })}
                            className="px-4 min-h-[36px] rounded-full bg-[#0755E9] text-white text-xs font-semibold cursor-pointer"
                          >
                            {ui.startShopping}
                          </button>
                        </div>
                      ) : (
                        <div className="overflow-x-auto border border-[#E4E7EC] dark:border-slate-800 rounded-2xl">
                          <table className="w-full text-xs text-left">
                            <thead className="bg-[#F7F9FD] dark:bg-slate-800 text-[#64748B] dark:text-slate-400 border-b border-[#E4E7EC] dark:border-slate-700">
                              <tr>
                                <th className="py-3 px-4 font-semibold">{isBn ? 'অর্ডার #' : 'Order #'}</th>
                                <th className="py-3 px-4 font-semibold">{isBn ? 'পণ্য' : 'Product'}</th>
                                <th className="py-3 px-4 font-semibold">{isBn ? 'তারিখ' : 'Date'}</th>
                                <th className="py-3 px-4 font-semibold">{isBn ? 'মোট' : 'Total'}</th>
                                <th className="py-3 px-4 font-semibold">{isBn ? 'অবস্থা' : 'Status'}</th>
                                <th className="py-3 px-4 text-right font-semibold">{isBn ? 'অ্যাকশন' : 'Action'}</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#E4E7EC] dark:divide-slate-800">
                              {orders.slice(0, 5).map((ord) => {
                                const firstItem = ord.items?.[0]?.product_name || 'Marketplace Order';
                                const extraCount = (ord.items?.length || 1) - 1;
                                return (
                                  <tr key={ord.id} className="hover:bg-[#F7F9FD]/70 dark:hover:bg-slate-800/40">
                                    <td className="py-3 px-4 font-mono font-bold text-[#0755E9] dark:text-blue-400 whitespace-nowrap">
                                      {ord.order_number}
                                    </td>
                                    <td className="py-3 px-4 text-[#17233C] dark:text-slate-200 max-w-[220px] truncate">
                                      {firstItem}
                                      {extraCount > 0 ? ` +${extraCount}` : ''}
                                    </td>
                                    <td className="py-3 px-4 text-[#64748B] dark:text-slate-400 tabular-nums whitespace-nowrap">
                                      {ord.created_at.slice(0, 10)}
                                    </td>
                                    <td className="py-3 px-4 font-bold text-[#17233C] dark:text-white tabular-nums whitespace-nowrap">
                                      {formatBDT(ord.total_amount)}
                                    </td>
                                    <td className="py-3 px-4 whitespace-nowrap">
                                      <span
                                        className={`px-2.5 py-0.5 rounded-full border text-[11px] font-semibold capitalize ${getStatusPillClass(ord.order_status)}`}
                                      >
                                        {localizeStatus(ord.order_status, lang)}
                                      </span>
                                    </td>
                                    <td className="py-3 px-4 text-right whitespace-nowrap">
                                      <button
                                        type="button"
                                        onClick={() => setDetailOrder(ord)}
                                        className="text-xs font-semibold text-[#0755E9] dark:text-blue-400 hover:underline cursor-pointer"
                                      >
                                        {isBn ? 'বিস্তারিত দেখুন' : 'View Details'}
                                      </button>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>

                    {/* Notifications */}
                    <div className="pt-4 border-t border-[#E4E7EC] dark:border-slate-800">
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                        <h3 className="font-display font-bold text-sm text-[#071B42] dark:text-white flex items-center gap-2">
                          <Bell className="w-4 h-4 text-[#0755E9] dark:text-blue-400" />
                          <span>{ui.notifications}</span>
                        </h3>
                        {notifications.some((n) => n.is_read === 0) && (
                          <button
                            type="button"
                            onClick={handleMarkNotificationsRead}
                            className="text-xs font-semibold text-[#0755E9] dark:text-blue-400 hover:underline cursor-pointer"
                          >
                            {isBn ? 'সবগুলো পঠিত হিসেবে চিহ্নিত করুন' : 'Mark all read'}
                          </button>
                        )}
                      </div>
                      {notifications.length === 0 ? (
                        <p className="text-xs text-[#64748B] dark:text-slate-400">{ui.noNotifications}</p>
                      ) : (
                        <div className="space-y-2">
                          {notifications.slice(0, 5).map((n) => (
                            <div
                              key={n.id}
                              className={`p-3 rounded-xl border text-xs ${
                                n.is_read === 0
                                  ? 'bg-[#EAF2FF] dark:bg-slate-800 border-[#0755E9]/30 dark:border-blue-800'
                                  : 'bg-[#F7F9FD] dark:bg-slate-800 border-[#E4E7EC] dark:border-slate-700'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <p className="font-semibold text-[#17233C] dark:text-white">{n.title}</p>
                                <span className="text-[11px] text-[#64748B] dark:text-slate-400 tabular-nums">
                                  {n.created_at.slice(0, 10)}
                                </span>
                              </div>
                              <p className="text-[#64748B] dark:text-slate-400 mt-0.5">{n.message}</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Dark Navy Upgrade / Rewards Promo Banner matching Reference */}
                    <div className="rounded-2xl bg-gradient-to-r from-[#071B42] to-[#0A317A] text-white p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm">
                      <div className="flex items-center gap-4">
                        <div className="w-12 h-12 rounded-2xl bg-amber-400/15 border border-amber-300/30 flex items-center justify-center text-amber-300 shrink-0">
                          <Crown className="w-6 h-6" />
                        </div>
                        <div>
                          <h3 className="font-display font-bold text-base sm:text-lg text-white">
                            {isBn ? 'আপনার শপিং অভিজ্ঞতা আপগ্রেড করুন' : 'Upgrade Your Shopping Experience'}
                          </h3>
                          <p className="text-xs text-blue-100/90 mt-0.5">
                            {isBn
                              ? 'বিশেষ কুপন অফার এবং প্রতিটি অর্ডারে লয়্যালটি রিওয়ার্ড অর্জন করুন।'
                              : 'Get exclusive coupon offers and earn loyalty rewards on every order.'}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setTab('premium')}
                        className="px-5 min-h-[40px] rounded-xl bg-[#0755E9] hover:bg-[#1D6BFF] text-white text-xs font-semibold whitespace-nowrap cursor-pointer shrink-0 shadow-xs"
                      >
                        {user.premium_status === 'active'
                          ? isBn
                            ? 'প্রিমিয়াম স্ট্যাটাস'
                            : 'Manage Premium'
                          : isBn
                            ? 'প্রিমিয়াম মেম্বারশিপ'
                            : 'Upgrade to Premium'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {tab === 'orders' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h1 className="font-display font-bold text-xl text-[#071B42] dark:text-white">
                    {ui.myOrders} ({orders.length})
                  </h1>
                  {settings?.order_return_window_days && (
                    <span className="text-xs text-[#64748B] dark:text-slate-400 tabular-nums">
                      {isBn
                        ? `রিটার্ন সময়সীমা: ${settings.order_return_window_days} দিন`
                        : `Return Window: ${settings.order_return_window_days} days`}
                    </span>
                  )}
                </div>
                {returnMsg && (
                  <p className="text-xs bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 rounded-xl p-3">
                    {returnMsg}
                  </p>
                )}
                {!user ? (
                  <div className="py-10 text-center space-y-3">
                    <p className="text-sm text-[#64748B] dark:text-slate-400">
                      {isBn ? 'আপনার অর্ডার ইতিহাস দেখতে সাইন ইন করুন।' : 'Please sign in to view your order history.'}
                    </p>
                    <button
                      type="button"
                      onClick={() => onOpenAuthModal('login')}
                      className="px-5 min-h-[40px] rounded-xl bg-[#0755E9] text-white text-xs font-semibold cursor-pointer"
                    >
                      {ui.signIn}
                    </button>
                  </div>
                ) : orders.length === 0 ? (
                  <div className="py-10 text-center space-y-3">
                    <div className="w-12 h-12 mx-auto rounded-2xl bg-[#EAF2FF] dark:bg-slate-800 text-[#0755E9] dark:text-blue-400 flex items-center justify-center">
                      <Package className="w-6 h-6" />
                    </div>
                    <p className="text-sm text-[#64748B] dark:text-slate-400">{ui.noOrdersYet}</p>
                    <button
                      type="button"
                      onClick={() => onNavigate({ name: 'catalog' })}
                      className="px-5 min-h-[40px] rounded-xl bg-[#0755E9] text-white text-xs font-semibold cursor-pointer"
                    >
                      {ui.startShopping}
                    </button>
                  </div>
                ) : (
                  orders.map((ord) => {
                    const isPayRejected = ord.payment_status === 'rejected' || ord.payment_status === 'failed';
                    const payBadgeCls =
                      ord.payment_status === 'verified'
                        ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                        : ord.payment_status === 'under_review'
                          ? 'bg-[#EAF2FF] dark:bg-blue-950/50 text-[#0755E9] dark:text-blue-300 border-[#CFE0FF] dark:border-blue-800'
                          : isPayRejected
                            ? 'bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800'
                            : ord.payment_status === 'refund_pending'
                              ? 'bg-orange-50 dark:bg-orange-950/50 text-orange-700 dark:text-orange-300 border-orange-200 dark:border-orange-800'
                              : ord.payment_status === 'refunded'
                                ? 'bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-800'
                                : 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800';
                    return (
                      <div key={ord.id} className="border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-4 space-y-3 bg-white dark:bg-slate-900">
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#E4E7EC] dark:border-slate-800">
                          <div className="flex items-center gap-2.5 min-w-0">
                            {(ord.customer_avatar_url || user?.avatar_url) && !avatarImgErr ? (
                              <img
                                src={ord.customer_avatar_url || user?.avatar_url}
                                alt={ord.customer_name}
                                referrerPolicy="no-referrer"
                                className="w-7 h-7 rounded-full object-cover border border-[#DCE5F5] dark:border-slate-700 shrink-0"
                              />
                            ) : (
                              <span className="w-7 h-7 rounded-full bg-[#EAF2FF] dark:bg-slate-800 text-[#0755E9] dark:text-blue-400 font-bold text-[11px] flex items-center justify-center shrink-0">
                                {(ord.customer_name || user?.name || 'U').trim().charAt(0).toUpperCase()}
                              </span>
                            )}
                            <div className="min-w-0">
                              <span className="font-mono font-bold text-sm text-[#0755E9] dark:text-blue-400">{ord.order_number}</span>
                              <span className="text-xs text-[#64748B] dark:text-slate-400 ml-2">{ord.created_at.slice(0, 10)}</span>
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className={`px-2.5 py-0.5 rounded-full border font-semibold capitalize ${getStatusPillClass(ord.order_status)}`}>
                              {localizeStatus(ord.order_status, lang)}
                            </span>
                            <span className={`px-2.5 py-0.5 rounded-full border font-semibold capitalize ${payBadgeCls}`}>
                              {localizeStatus(ord.payment_status, lang)} · {ord.payment_method.toUpperCase()}
                            </span>
                            <span className="font-bold text-[#17233C] dark:text-white tabular-nums">{formatBDT(ord.total_amount)}</span>
                          </div>
                        </div>

                        {ord.bkash_tx_id && (
                          <div className="text-xs text-[#64748B] dark:text-slate-300 flex flex-wrap items-center gap-3">
                            <span>
                              {isBn ? 'ট্রানজেকশন আইডি' : 'TrxID'}:{' '}
                              <strong className="font-mono text-[#0755E9] dark:text-blue-400">{ord.bkash_tx_id}</strong>
                            </span>
                            {ord.bkash_sender_number && (
                              <span>
                                {isBn ? 'প্রেরক' : 'Sender'}: <strong className="font-mono">{ord.bkash_sender_number}</strong>
                              </span>
                            )}
                            {ord.payment_receipt_url && (
                              <button
                                type="button"
                                onClick={() => handleOpenReceipt(ord.payment_receipt_url!, `Receipt — ${ord.order_number}`)}
                                className="inline-flex items-center gap-1 text-[#0755E9] dark:text-blue-400 font-semibold hover:underline cursor-pointer"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>{isBn ? 'রসিদ দেখুন' : 'View Receipt'}</span>
                              </button>
                            )}
                          </div>
                        )}

                        {isPayRejected && (
                          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-800 dark:text-red-200 space-y-1.5">
                            <p className="font-semibold flex items-center gap-1.5">
                              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                              <span>{isBn ? 'পেমেন্ট যাচাই প্রত্যাখ্যাত হয়েছে' : 'Payment Verification Rejected'}</span>
                            </p>
                            {ord.payment_rejection_reason && <p>{ord.payment_rejection_reason}</p>}
                            {ord.order_status !== 'cancelled' && ord.order_status !== 'returned' && resubmitOrderId !== ord.id && (
                              <button
                                type="button"
                                onClick={() => openResubmitForm(ord)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0755E9] text-white font-semibold cursor-pointer mt-1"
                              >
                                <RefreshCw className="w-3.5 h-3.5" />
                                <span>{isBn ? 'পুনরায় পেমেন্ট ও TrxID জমা দিন' : 'Resubmit Payment & TrxID'}</span>
                              </button>
                            )}
                          </div>
                        )}

                        {resubmitOrderId === ord.id && (
                          <form
                            onSubmit={(e) => handleResubmitSubmit(e, ord)}
                            className="p-4 rounded-xl bg-[#EAF2FF]/60 dark:bg-slate-800 border border-[#0755E9]/30 space-y-3 text-xs"
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-display font-bold text-[#071B42] dark:text-white flex items-center gap-1.5">
                                <CreditCard className="w-4 h-4 text-[#0755E9] dark:text-blue-400" />
                                <span>
                                  {isBn
                                    ? 'সংশোধিত পেমেন্ট তথ্য জমা দিন'
                                    : `Resubmit Payment Details (${formatBDT(ord.total_amount)})`}
                                </span>
                              </span>
                              <button
                                type="button"
                                onClick={() => setResubmitOrderId(null)}
                                className="text-[#64748B] hover:text-red-600 cursor-pointer"
                              >
                                <X className="w-4 h-4" />
                              </button>
                            </div>
                            {paymentMethods.length > 0 && !resubmitMethodConfigured && (
                              <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200">
                                {isBn
                                  ? 'এই পেমেন্ট মেথডের প্রাপক অ্যাকাউন্ট এখনো অ্যাডমিন সেট করেননি। অনুগ্রহ করে অন্য কনফিগার করা মেথড বেছে নিন।'
                                  : 'Receiving account details for this method are not configured yet. Please select another configured method.'}
                              </div>
                            )}
                            {activeResubmitMethodCfg && resubmitMethodConfigured && (
                              <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 text-[11px] text-[#64748B] dark:text-slate-300">
                                {activeResubmitMethodCfg.display_name} ({activeResubmitMethodCfg.account_type || 'Personal'}):{' '}
                                <strong className="font-mono text-[#0755E9] dark:text-blue-400">
                                  {activeResubmitMethodCfg.merchant_account || settings?.bkash_merchant_number}
                                </strong>
                              </div>
                            )}
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                              <div>
                                <label className="block font-semibold mb-1">{isBn ? 'মেথড' : 'Method'}</label>
                                <select
                                  value={resubmitMethod}
                                  onChange={(e) => setResubmitMethod(e.target.value as 'bkash' | 'nagad' | 'rocket' | 'bank')}
                                  className="w-full px-2.5 min-h-[36px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-900"
                                >
                                  <option value="bkash">bKash Personal</option>
                                  <option value="nagad">Nagad Personal</option>
                                  <option value="rocket">Rocket Personal</option>
                                  <option value="bank">Bank Transfer</option>
                                </select>
                              </div>
                              <div>
                                <label className="block font-semibold mb-1">
                                  {resubmitMethod === 'bank'
                                    ? isBn
                                      ? 'প্রেরক ব্যাংক A/C *'
                                      : 'Sender Account / Title *'
                                    : isBn
                                      ? `প্রেরক ${resubmitMethod.toUpperCase()} নম্বর *`
                                      : `Sender ${resubmitMethod.toUpperCase()} Number *`}
                                </label>
                                <input
                                  required
                                  value={resubmitSender}
                                  onChange={(e) => setResubmitSender(e.target.value)}
                                  placeholder={resubmitMethod === 'bank' ? 'A/C No or Name' : '017XXXXXXXX'}
                                  className="w-full px-2.5 min-h-[36px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-900 tabular-nums"
                                />
                              </div>
                              <div>
                                <label className="block font-semibold mb-1">{resubmitMethod === 'bank' ? 'Reference / Slip ID *' : 'TrxID *'}</label>
                                <input
                                  required
                                  value={resubmitTrxId}
                                  onChange={(e) => setResubmitTrxId(e.target.value.toUpperCase())}
                                  placeholder={resubmitMethod === 'bank' ? 'e.g. EFT-99812' : 'e.g. BL98XYZ123'}
                                  className="w-full px-2.5 min-h-[36px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-900 font-mono uppercase"
                                />
                              </div>
                            </div>
                            <div className={`grid grid-cols-1 ${settings?.payment_receipt_upload_enabled === true ? 'sm:grid-cols-2' : ''} gap-2.5 items-center`}>
                              {settings?.payment_receipt_upload_enabled === true ? (
                                <div className="flex items-center gap-2">
                                  <label className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg border border-dashed border-[#0755E9]/50 bg-white dark:bg-slate-900 font-semibold text-[#0755E9] dark:text-blue-400 cursor-pointer">
                                    <ImagePlus className="w-3.5 h-3.5" />
                                    <span>{resubmitUploading ? 'Uploading...' : resubmitReceiptUrl ? 'Receipt Attached' : 'Upload New Receipt'}</span>
                                    <input
                                      type="file"
                                      accept="image/png,image/jpeg,image/webp,image/avif"
                                      onChange={handleResubmitReceiptUpload}
                                      className="sr-only"
                                    />
                                  </label>
                                  {resubmitReceiptPreview && (
                                    <img src={resubmitReceiptPreview} alt="Resubmit receipt preview" className="w-9 h-9 rounded object-cover border border-[#E4E7EC]" />
                                  )}
                                </div>
                              ) : (
                                <p className="text-[11px] text-[#64748B] dark:text-slate-300">
                                  {isBn
                                    ? 'শুধু ট্রানজেকশন আইডি (TrxID) ও প্রেরক নম্বর দিন — স্ক্রিনশট প্রয়োজন নেই।'
                                    : 'Transaction ID only — no screenshot upload required.'}
                                </p>
                              )}
                              <input
                                value={resubmitNote}
                                onChange={(e) => setResubmitNote(e.target.value)}
                                placeholder={isBn ? 'সংক্ষিপ্ত নোট (ঐচ্ছিক)' : 'Optional note for verification team'}
                                className="w-full px-2.5 min-h-[36px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-900"
                              />
                            </div>
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setResubmitOrderId(null)}
                                className="px-3 min-h-[34px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 font-semibold cursor-pointer"
                              >
                                {isBn ? 'বাতিল' : 'Cancel'}
                              </button>
                              <button
                                type="submit"
                                disabled={resubmitSubmitting || resubmitUploading || !resubmitMethodConfigured}
                                className="px-4 min-h-[34px] rounded-lg bg-[#0755E9] text-white font-semibold disabled:opacity-50 cursor-pointer"
                              >
                                {resubmitSubmitting ? 'Submitting...' : isBn ? 'জমা দিন' : 'Submit Verification'}
                              </button>
                            </div>
                          </form>
                        )}

                        {(ord.courier_name || ord.tracking_number || ord.shipment_status || ord.steadfast_tracking_code) && (
                          <div className="p-2.5 rounded-xl bg-[#F7F9FD] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700 text-xs flex flex-wrap items-center gap-4 text-[#64748B] dark:text-slate-300">
                            {ord.courier_name && (
                              <span className="inline-flex items-center gap-1.5">
                                <Truck className="w-3.5 h-3.5 text-[#0755E9] dark:text-blue-400" />
                                <span>{isBn ? 'কুরিয়ার' : 'Courier'}:</span>
                                <strong className="text-[#17233C] dark:text-white">{ord.courier_name}</strong>
                              </span>
                            )}
                            {(ord.tracking_number || ord.steadfast_tracking_code) && (
                              <span>
                                {isBn ? 'ট্র্যাকিং নং' : 'Tracking #'}:{' '}
                                <strong className="font-mono text-[#0755E9] dark:text-blue-400">
                                  {ord.tracking_number || ord.steadfast_tracking_code}
                                </strong>
                              </span>
                            )}
                            {(ord.shipment_status || ord.steadfast_status) && (
                              <span>
                                {isBn ? 'শিপমেন্ট অবস্থা' : 'Shipment Status'}:{' '}
                                <strong className="text-[#0755E9] dark:text-blue-400">
                                  {localizeStatus(ord.shipment_status || ord.steadfast_status || '', lang)}
                                </strong>
                              </span>
                            )}
                          </div>
                        )}
                        <div className="space-y-1.5">
                          {ord.items?.map((it) => (
                            <div key={it.id} className="flex justify-between text-xs text-[#17233C] dark:text-slate-200">
                              <span>
                                {it.product_name} ({it.variant_label}) × {it.quantity}
                              </span>
                              <span className="tabular-nums font-medium">{formatBDT(it.line_total)}</span>
                            </div>
                          ))}
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                          <div className="flex flex-wrap items-center gap-3">
                            {(ord.order_status === 'pending' || ord.order_status === 'confirmed') &&
                              settings?.order_allow_customer_cancel !== false && (
                                <button
                                  type="button"
                                  onClick={() => handleCancelOrder(ord.id)}
                                  className="text-xs font-semibold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                                >
                                  {ui.cancelOrder}
                                </button>
                              )}
                            {ord.order_status === 'delivered' && (
                              <div className="flex-1">
                                {returnOrderId === ord.id ? (
                                  <form onSubmit={handleReturnSubmit} className="flex flex-wrap items-center gap-2">
                                    <input
                                      required
                                      value={returnReason}
                                      onChange={(e) => setReturnReason(e.target.value)}
                                      placeholder={isBn ? 'রিটার্ন করার কারণ লিখুন...' : 'Reason for return request...'}
                                      className="flex-1 min-w-[180px] px-3 min-h-[36px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-[#17233C] dark:text-slate-100"
                                    />
                                    <button type="submit" className="px-3 min-h-[36px] rounded-lg bg-[#0755E9] text-white text-xs font-semibold cursor-pointer">
                                      {isBn ? 'জমা দিন' : 'Submit'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setReturnOrderId(null);
                                        setReturnReason('');
                                      }}
                                      className="px-3 min-h-[36px] rounded-lg border border-[#E4E7EC] dark:border-slate-700 text-xs font-medium text-[#17233C] dark:text-slate-200 cursor-pointer"
                                    >
                                      {isBn ? 'বাতিল' : 'Cancel'}
                                    </button>
                                  </form>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setReturnOrderId(ord.id)}
                                    className="text-xs font-semibold text-[#0755E9] dark:text-blue-400 hover:underline cursor-pointer"
                                  >
                                    {ui.requestReturn}
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                          <div className="flex items-center gap-3">
                            <button
                              type="button"
                              disabled={downloadingReceiptOrderId === ord.id}
                              onClick={() => handleDownloadOrderPdf(ord)}
                              className="inline-flex items-center gap-1.5 px-3 min-h-[32px] rounded-lg bg-[#EAF2FF] dark:bg-slate-800 text-[#0755E9] dark:text-blue-300 border border-[#CFE0FF] dark:border-slate-700 text-xs font-semibold hover:bg-[#0755E9] hover:text-white transition-colors cursor-pointer disabled:opacity-50"
                            >
                              {downloadingReceiptOrderId === ord.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <FileDown className="w-3.5 h-3.5" />
                              )}
                              <span>{isBn ? 'পিডিএফ রসিদ' : 'Download PDF'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setDetailOrder(ord)}
                              className="text-xs font-semibold text-[#0755E9] dark:text-blue-400 hover:underline cursor-pointer"
                            >
                              {isBn ? 'সম্পূর্ণ বিবরণ দেখুন' : 'View Details'}
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
                {settings?.order_return_policy && (
                  <p className="text-xs text-[#64748B] dark:text-slate-400 pt-2">{settings.order_return_policy}</p>
                )}
              </div>
            )}

            {tab === 'coupons' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h1 className="font-display font-bold text-xl text-[#071B42] dark:text-white flex items-center gap-2">
                      <Tag className="w-5 h-5 text-[#0755E9]" />
                      <span>{isBn ? 'সক্রিয় ডিসকাউন্ট কুপনসমূহ' : 'My Coupons & Active Offers'}</span>
                    </h1>
                    <p className="text-xs text-[#64748B] dark:text-slate-400 mt-0.5">
                      {isBn
                        ? 'চেকআউট বা শপিং কার্ট পৃষ্ঠায় যেকোনো কুপন কোড কপি করে ব্যবহার করুন।'
                        : 'Copy any active code below and apply it in your Cart or at Checkout.'}
                    </p>
                  </div>
                </div>

                {activeCoupons.length === 0 ? (
                  <div className="py-10 text-center space-y-2 rounded-2xl bg-[#F7F9FD] dark:bg-slate-800/60 border border-[#E4E7EC] dark:border-slate-700">
                    <Tag className="w-8 h-8 text-[#0755E9] mx-auto" />
                    <p className="text-sm text-[#64748B] dark:text-slate-400">
                      {isBn ? 'এই মুহূর্তে কোনো সক্রিয় পাবলিক কুপন নেই।' : 'No active public coupons available right now.'}
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {activeCoupons.map((c) => {
                      const isCopied = copiedCoupon === c.code;
                      return (
                        <div
                          key={c.id}
                          className="p-4 rounded-2xl bg-[#F7F9FD] dark:bg-slate-800/70 border border-[#DCE5F5] dark:border-slate-700 flex items-center justify-between gap-3"
                        >
                          <div className="space-y-1 min-w-0">
                            <span className="inline-block font-mono font-extrabold text-sm px-2.5 py-1 rounded-lg bg-[#EAF2FF] dark:bg-slate-900 text-[#0755E9] dark:text-blue-400 border border-[#CFE0FF] dark:border-slate-700">
                              {c.code}
                            </span>
                            <p className="font-display font-bold text-sm text-[#071B42] dark:text-white">
                              {c.discount_type === 'percent' ? `${c.discount_value}% OFF` : `${formatBDT(c.discount_value)} OFF`}
                              {c.max_discount > 0 ? ` (up to ${formatBDT(c.max_discount)})` : ''}
                            </p>
                            <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                              {c.min_order_amount > 0 ? `Min spend: ${formatBDT(c.min_order_amount)}` : 'No minimum spend'}
                              {c.expires_at ? ` · Valid until ${c.expires_at.slice(0, 10)}` : ''}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await navigator.clipboard.writeText(c.code);
                                setCopiedCoupon(c.code);
                                setTimeout(() => setCopiedCoupon(''), 1800);
                              } catch {
                                // ignore clipboard failure
                              }
                            }}
                            className="px-3.5 min-h-[36px] rounded-xl bg-[#0755E9] hover:bg-[#0645C4] text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                          >
                            {isCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                            <span>{isCopied ? (isBn ? 'কপি হয়েছে' : 'Copied') : isBn ? 'কপি' : 'Copy'}</span>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {tab === 'reviews' && (
              <div className="space-y-4">
                <h1 className="font-display font-bold text-xl text-[#071B42] dark:text-white flex items-center gap-2">
                  <Star className="w-5 h-5 text-amber-500 fill-amber-400" />
                  <span>{isBn ? `আমার পণ্যের রিভিউ (${myReviews.length})` : `My Product Reviews (${myReviews.length})`}</span>
                </h1>
                {!user ? (
                  <div className="py-10 text-center space-y-3">
                    <p className="text-sm text-[#64748B] dark:text-slate-400">
                      {isBn ? 'আপনার লেখা রিভিউ দেখতে সাইন ইন করুন।' : 'Please sign in to view your submitted reviews.'}
                    </p>
                    <button
                      type="button"
                      onClick={() => onOpenAuthModal('login')}
                      className="px-5 min-h-[40px] rounded-xl bg-[#0755E9] text-white text-xs font-semibold cursor-pointer"
                    >
                      {ui.signIn}
                    </button>
                  </div>
                ) : myReviews.length === 0 ? (
                  <div className="py-10 text-center space-y-3 rounded-2xl bg-[#F7F9FD] dark:bg-slate-800/60 border border-[#E4E7EC] dark:border-slate-700">
                    <Star className="w-8 h-8 text-amber-400 mx-auto" />
                    <p className="text-sm text-[#64748B] dark:text-slate-400">
                      {isBn ? 'আপনি এখনো কোনো পণ্যে রিভিউ দেননি।' : 'You have not written any product reviews yet.'}
                    </p>
                    <button
                      type="button"
                      onClick={() => onNavigate({ name: 'catalog' })}
                      className="px-5 min-h-[38px] rounded-full bg-[#0755E9] text-white text-xs font-semibold cursor-pointer"
                    >
                      {ui.exploreProducts}
                    </button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {myReviews.map((rev) => (
                      <div
                        key={rev.id}
                        className="p-4 rounded-2xl border border-[#E4E7EC] dark:border-slate-800 bg-[#F7F9FD] dark:bg-slate-800/60 flex flex-col sm:flex-row sm:items-start justify-between gap-4"
                      >
                        <div className="flex items-start gap-3.5 min-w-0">
                          <button
                            type="button"
                            onClick={() => rev.product_slug && onNavigate({ name: 'product', slug: rev.product_slug })}
                            className="w-16 h-16 rounded-xl bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 overflow-hidden shrink-0 cursor-pointer"
                          >
                            <ProductVisual
                              imageUrl={rev.product_image_url}
                              title={rev.product_name || 'Reviewed product'}
                              fit="contain"
                              className="w-full h-full p-1.5"
                            />
                          </button>
                          <div className="space-y-1 min-w-0">
                            <button
                              type="button"
                              onClick={() => rev.product_slug && onNavigate({ name: 'product', slug: rev.product_slug })}
                              className="font-display font-bold text-sm text-[#071B42] dark:text-white hover:text-[#0755E9] text-left truncate block cursor-pointer"
                            >
                              {rev.product_name || `Product #${rev.product_id}`}
                            </button>
                            <div className="flex items-center gap-1 text-amber-400">
                              {Array.from({ length: 5 }).map((_, i) => (
                                <Star
                                  key={i}
                                  className={`w-3.5 h-3.5 ${i < rev.rating ? 'fill-amber-400 text-amber-400' : 'text-slate-300 dark:text-slate-600'}`}
                                />
                              ))}
                              <span className="text-xs font-semibold text-[#17233C] dark:text-slate-200 ml-1 tabular-nums">
                                {rev.rating}/5
                              </span>
                            </div>
                            <p className="text-xs text-[#64748B] dark:text-slate-300 leading-relaxed">{rev.comment}</p>
                          </div>
                        </div>
                        <div className="flex sm:flex-col items-end justify-between gap-1 shrink-0 text-[11px]">
                          <span className="px-2.5 py-0.5 rounded-full border border-[#DCE5F5] dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold capitalize text-[#0755E9] dark:text-blue-400">
                            {rev.status}
                          </span>
                          <span className="text-[#64748B] dark:text-slate-400 tabular-nums">{rev.created_at.slice(0, 10)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tab === 'track' && (
              <div className="max-w-xl space-y-5">
                <h1 className="font-display font-bold text-xl text-[#071B42] dark:text-white">{ui.trackOrderTab}</h1>
                <form onSubmit={handleTrackOrder} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      required
                      aria-label="Order Number"
                      value={trackNum}
                      onChange={(e) => setTrackNum(e.target.value)}
                      placeholder={isBn ? 'অর্ডার নম্বর (যেমন NXR-2026...)' : 'Order Number (e.g. NXR-2026...)'}
                      className={`${inputCls} font-mono`}
                    />
                    <input
                      aria-label="Customer Phone"
                      value={trackPhone}
                      onChange={(e) => setTrackPhone(e.target.value)}
                      placeholder={isBn ? 'মোবাইল নম্বর (অতিথি হলে)' : 'Customer Phone (if guest)'}
                      className={inputCls}
                    />
                  </div>
                  <button
                    type="submit"
                    className="px-5 min-h-[42px] rounded-xl bg-[#0755E9] hover:bg-[#0645C4] text-white text-xs font-semibold cursor-pointer"
                  >
                    {ui.checkOrderStatus}
                  </button>
                </form>
                {trackError && <p className="text-xs text-red-600 dark:text-red-400">{trackError}</p>}
                {trackedOrder && (
                  <div className="p-5 rounded-2xl bg-[#F7F9FD] dark:bg-slate-800 border border-[#DCE5F5] dark:border-slate-700 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {(trackedOrder.customer_avatar_url || user?.avatar_url) && !avatarImgErr ? (
                          <img
                            src={trackedOrder.customer_avatar_url || user?.avatar_url}
                            alt={trackedOrder.customer_name}
                            referrerPolicy="no-referrer"
                            className="w-7 h-7 rounded-full object-cover border border-[#DCE5F5] dark:border-slate-700 shrink-0"
                          />
                        ) : (
                          <span className="w-7 h-7 rounded-full bg-[#EAF2FF] dark:bg-slate-800 text-[#0755E9] dark:text-blue-400 font-bold text-[11px] flex items-center justify-center shrink-0">
                            {(trackedOrder.customer_name || user?.name || 'U').trim().charAt(0).toUpperCase()}
                          </span>
                        )}
                        <span className="font-mono font-bold text-base text-[#0755E9] dark:text-blue-400">{trackedOrder.order_number}</span>
                      </div>
                      <span className="font-bold text-sm text-[#17233C] dark:text-white tabular-nums">{formatBDT(trackedOrder.total_amount)}</span>
                    </div>
                    {(trackedOrder.courier_name || trackedOrder.tracking_number || trackedOrder.shipment_status || trackedOrder.steadfast_tracking_code) && (
                      <div className="text-xs text-[#64748B] dark:text-slate-300 flex flex-wrap gap-4">
                        {trackedOrder.courier_name && (
                          <span>
                            {isBn ? 'কুরিয়ার' : 'Courier'}: <strong className="text-[#17233C] dark:text-white">{trackedOrder.courier_name}</strong>
                          </span>
                        )}
                        {(trackedOrder.tracking_number || trackedOrder.steadfast_tracking_code) && (
                          <span>
                            {isBn ? 'ট্র্যাকিং নং' : 'Tracking #'}:{' '}
                            <strong className="font-mono text-[#0755E9] dark:text-blue-400">
                              {trackedOrder.tracking_number || trackedOrder.steadfast_tracking_code}
                            </strong>
                          </span>
                        )}
                        {(trackedOrder.shipment_status || trackedOrder.steadfast_status) && (
                          <span>
                            {isBn ? 'শিপমেন্ট অবস্থা' : 'Shipment Status'}:{' '}
                            <strong className="text-[#0755E9] dark:text-blue-400">
                              {localizeStatus(trackedOrder.shipment_status || trackedOrder.steadfast_status || '', lang)}
                            </strong>
                          </span>
                        )}
                      </div>
                    )}
                    {trackedOrder.payment_rejection_reason && (
                      <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300">
                        <strong>{isBn ? 'পেমেন্ট প্রত্যাখ্যানের কারণ' : 'Payment Rejection Notice'}:</strong> {trackedOrder.payment_rejection_reason}
                      </div>
                    )}
                    {trackedOrder.order_status === 'cancelled' || trackedOrder.order_status === 'returned' ? (
                      <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-xs font-semibold text-red-700 dark:text-red-300 capitalize">
                        {localizeStatus(trackedOrder.order_status, lang)} · {localizeStatus(trackedOrder.payment_status, lang)}
                      </div>
                    ) : (
                      <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 pt-2">
                        {['pending', 'confirmed', 'processing', 'shipped', 'out_for_delivery', 'delivered'].map((stage, idx, stages) => {
                          const active = stages.indexOf(trackedOrder.order_status) >= idx;
                          return (
                            <div key={stage} className="text-center">
                              <div className={`h-1.5 rounded-full mb-1.5 ${active ? 'bg-[#0755E9] dark:bg-blue-500' : 'bg-[#E4E7EC] dark:bg-slate-700'}`} />
                              <span
                                className={`text-[11px] leading-tight block ${
                                  active ? 'font-semibold text-[#071B42] dark:text-white' : 'text-[#64748B] dark:text-slate-400'
                                }`}
                              >
                                {localizeStatus(stage, lang)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {tab === 'wishlist' && (
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                  <h1 className="font-display font-bold text-xl text-[#071B42] dark:text-white">
                    {ui.wishlist} ({wishlistProducts.length})
                  </h1>
                  <button
                    type="button"
                    onClick={() => onNavigate({ name: 'wishlist' })}
                    className="text-xs font-semibold text-[#0755E9] dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    {isBn ? 'উইশলিস্ট পেজে দেখুন →' : 'Open Full Wishlist Page →'}
                  </button>
                </div>
                {wishlistProducts.length === 0 ? (
                  <div className="py-10 text-center space-y-3">
                    <div className="w-12 h-12 mx-auto rounded-2xl bg-[#EAF2FF] dark:bg-slate-800 text-[#0755E9] dark:text-blue-400 flex items-center justify-center">
                      <Heart className="w-6 h-6" />
                    </div>
                    <p className="text-sm text-[#64748B] dark:text-slate-400">
                      {isBn
                        ? 'আপনার উইশলিস্ট খালি। যেকোনো পণ্যে হৃদয় আইকনে ট্যাপ করে এখানে সংরক্ষণ করুন।'
                        : 'Your wishlist is empty. Tap the heart icon on any product to save it here.'}
                    </p>
                    <button
                      type="button"
                      onClick={() => onNavigate({ name: 'catalog' })}
                      className="px-5 min-h-[40px] rounded-xl bg-[#0755E9] text-white text-xs font-semibold cursor-pointer"
                    >
                      {ui.exploreProducts}
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
                    {wishlistProducts.map((p) => (
                      <ProductCard
                        key={p.id}
                        product={p}
                        lang={lang}
                        isWished={wishlistIds.has(p.id)}
                        isCompared={compareIds.has(p.id)}
                        onOpenProduct={handleOpenWishlistProduct}
                        onQuickView={onQuickView}
                        onAddToCart={onAddToCart}
                        onToggleWishlist={onToggleWishlist}
                        onToggleCompare={onToggleCompare}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}

            {tab === 'addresses' && (
              <div className="space-y-6">
                <h1 className="font-display font-bold text-xl text-[#071B42] dark:text-white">{ui.savedAddresses}</h1>
                {user && (
                  <form
                    onSubmit={handleAddAddress}
                    className="grid grid-cols-1 sm:grid-cols-6 gap-3 bg-[#F7F9FD] dark:bg-slate-800 p-4 rounded-2xl border border-[#E4E7EC] dark:border-slate-700"
                  >
                    <input
                      aria-label="Address Label"
                      value={addrLabel}
                      onChange={(e) => setAddrLabel(e.target.value)}
                      placeholder={isBn ? 'লেবেল (বাসা/অফিস)' : 'Label (Home/Office)'}
                      className="px-3 min-h-[42px] rounded-xl border border-[#DCE5F5] dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-[#17233C] dark:text-slate-100 sm:col-span-2"
                    />
                    <input
                      required
                      type="tel"
                      aria-label="Recipient Phone Number"
                      value={addrPhone}
                      onChange={(e) => setAddrPhone(e.target.value)}
                      placeholder="01XXXXXXXXX"
                      className="px-3 min-h-[42px] rounded-xl border border-[#DCE5F5] dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-[#17233C] dark:text-slate-100 tabular-nums sm:col-span-2"
                    />
                    <select
                      aria-label="Division"
                      value={addrDivision}
                      onChange={(e) => {
                        const nextDiv = e.target.value;
                        setAddrDivision(nextDiv);
                        if (!addrDistrict.trim() || addrDistrict === addrDivision) {
                          setAddrDistrict(nextDiv);
                        }
                      }}
                      className="px-3 min-h-[42px] rounded-xl border border-[#DCE5F5] dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-[#17233C] dark:text-slate-100 sm:col-span-2"
                    >
                      {BD_DIVISIONS.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                    <input
                      required
                      list="bd-districts-account"
                      aria-label="District"
                      value={addrDistrict}
                      onChange={(e) => setAddrDistrict(e.target.value)}
                      placeholder={ui.district.replace(' *', '')}
                      className="px-3 min-h-[42px] rounded-xl border border-[#DCE5F5] dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-[#17233C] dark:text-slate-100 sm:col-span-2"
                    />
                    <datalist id="bd-districts-account">
                      {getDistrictsForDivision(addrDivision).map((dist) => (
                        <option key={dist} value={dist} />
                      ))}
                    </datalist>
                    <input
                      required
                      aria-label="Upazila or Thana"
                      value={addrUpazila}
                      onChange={(e) => setAddrUpazila(e.target.value)}
                      placeholder={ui.upazila.replace(' *', '')}
                      className="px-3 min-h-[42px] rounded-xl border border-[#DCE5F5] dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-[#17233C] dark:text-slate-100 sm:col-span-2"
                    />
                    <input
                      required
                      aria-label="Full Street Address"
                      value={addrFull}
                      onChange={(e) => setAddrFull(e.target.value)}
                      placeholder={ui.streetAddress.replace(' *', '')}
                      className="px-3 min-h-[42px] rounded-xl border border-[#DCE5F5] dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-[#17233C] dark:text-slate-100 sm:col-span-4"
                    />
                    <button
                      type="submit"
                      className="px-4 min-h-[42px] rounded-xl bg-[#0755E9] hover:bg-[#0645C4] text-white text-xs sm:text-sm font-semibold cursor-pointer sm:col-span-2"
                    >
                      {ui.saveAddress}
                    </button>
                  </form>
                )}
                {addresses.length === 0 ? (
                  <p className="text-xs text-[#64748B] dark:text-slate-400">
                    {isBn ? 'এখনো কোনো ঠিকানা সংরক্ষিত হয়নি।' : 'No saved delivery addresses yet.'}
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {addresses.map((a) => (
                      <div key={a.id} className="p-4 rounded-2xl border border-[#E4E7EC] dark:border-slate-700 flex items-start justify-between gap-2">
                        <div className="text-xs space-y-1">
                          <span className="font-bold text-[#0755E9] dark:text-blue-400">{a.label}</span>
                          <p className="font-semibold text-[#17233C] dark:text-white">{a.full_address}</p>
                          <p className="text-[#64748B] dark:text-slate-300">
                            {a.upazila}, {a.district}, {a.division} · {a.phone}
                          </p>
                        </div>
                        <button
                          type="button"
                          aria-label={`Delete ${a.label} address`}
                          onClick={async () => {
                            try {
                              await apiFetch(`/addresses/${a.id}`, { method: 'DELETE' });
                              setAddresses((prev) => prev.filter((x) => x.id !== a.id));
                            } catch (err) {
                              setAccountErr(err instanceof Error ? err.message : isBn ? 'ঠিকানা মুছে ফেলা যায়নি।' : 'Unable to delete address.');
                            }
                          }}
                          className="p-1.5 text-[#64748B] dark:text-slate-400 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tab === 'loyalty' && (
              <div className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h1 className="font-display font-bold text-xl text-[#071B42] dark:text-white flex items-center gap-2">
                    <Award className="w-5 h-5 text-[#0755E9] dark:text-blue-400" />
                    <span>{isBn ? 'লয়্যালটি পয়েন্ট ও রেফারেল প্রোগ্রাম' : 'Loyalty Points & Referral Program'}</span>
                  </h1>
                </div>
                {!user ? (
                  <div className="py-10 text-center space-y-3">
                    <p className="text-sm text-[#64748B] dark:text-slate-400">
                      {isBn
                        ? 'আপনার লয়্যালটি পয়েন্ট এবং রেফারেল কোড দেখতে সাইন ইন করুন।'
                        : 'Sign in to view your loyalty points balance and referral rewards.'}
                    </p>
                    <button
                      type="button"
                      onClick={() => onOpenAuthModal('login')}
                      className="px-5 min-h-[40px] rounded-xl bg-[#0755E9] text-white text-xs font-semibold cursor-pointer"
                    >
                      {ui.signIn}
                    </button>
                  </div>
                ) : (
                  <div className="space-y-6">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div className="p-4 rounded-2xl bg-[#EAF2FF] dark:bg-slate-800 border border-[#CFE0FF] dark:border-slate-700">
                        <p className="text-xs text-[#64748B] dark:text-slate-400">{isBn ? 'বর্তমান পয়েন্ট' : 'Points Balance'}</p>
                        <p className="font-display font-extrabold text-2xl text-[#0755E9] dark:text-blue-400 mt-1 tabular-nums">
                          {(loyaltyData?.loyaltyPoints ?? user.loyalty_points ?? 0).toLocaleString()}
                        </p>
                      </div>
                      <div className="p-4 rounded-2xl bg-[#F7F9FD] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700">
                        <p className="text-xs text-[#64748B] dark:text-slate-400">{isBn ? 'রিডিম মূল্য' : 'Cash Redeem Value'}</p>
                        <p className="font-display font-extrabold text-2xl text-[#071B42] dark:text-white mt-1 tabular-nums">
                          {formatBDT((loyaltyData?.loyaltyPoints ?? user.loyalty_points ?? 0) * (loyaltyData?.pointValueBdt ?? 1))}
                        </p>
                      </div>
                      <div className="p-4 rounded-2xl bg-[#F7F9FD] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700">
                        <p className="text-xs text-[#64748B] dark:text-slate-400">{isBn ? 'সফল রেফারেল' : 'Successful Referrals'}</p>
                        <p className="font-display font-extrabold text-2xl text-emerald-700 dark:text-emerald-400 mt-1 tabular-nums">
                          {loyaltyData?.referrals?.length ?? 0}
                        </p>
                      </div>
                    </div>

                    {(loyaltyData?.referralCode || user.referral_code) && (
                      <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 space-y-2 text-xs">
                        <p className="font-semibold text-[#071B42] dark:text-white">
                          {isBn ? 'আপনার ব্যক্তিগত রেফারেল লিংক ও কোড' : 'Your Personal Referral Code & Share Link'}
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-bold text-sm px-3 py-1.5 rounded-xl bg-[#EAF2FF] dark:bg-slate-800 text-[#0755E9] dark:text-blue-400 border border-[#CFE0FF] dark:border-slate-700">
                            {loyaltyData?.referralCode || user.referral_code}
                          </span>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                const code = loyaltyData?.referralCode || user.referral_code || '';
                                const shareUrl = `${window.location.origin}/?ref=${encodeURIComponent(code)}`;
                                await navigator.clipboard.writeText(shareUrl);
                                setCopiedReferral(true);
                                setTimeout(() => setCopiedReferral(false), 2000);
                              } catch {
                                // ignore
                              }
                            }}
                            className="inline-flex items-center gap-1.5 px-3 min-h-[34px] rounded-xl border border-[#DCE5F5] dark:border-slate-700 font-semibold text-[#0755E9] dark:text-blue-400 hover:bg-[#EAF2FF] cursor-pointer"
                          >
                            {copiedReferral ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                            <span>{copiedReferral ? (isBn ? 'লিংক কপি হয়েছে' : 'Referral Link Copied') : isBn ? 'লিংক কপি করুন' : 'Copy Referral Link'}</span>
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="space-y-2">
                      <h2 className="font-display font-bold text-sm text-[#071B42] dark:text-white">
                        {isBn ? 'পয়েন্ট ইতিহাস' : 'Points Transaction History'}
                      </h2>
                      {!loyaltyData || loyaltyData.transactions.length === 0 ? (
                        <p className="text-xs text-[#64748B] dark:text-slate-400">
                          {isBn ? 'অর্ডার ডেলিভারি ও রেফারেল বোনাস এখানে প্রদর্শিত হবে।' : 'Earned points from completed orders and referrals will appear here.'}
                        </p>
                      ) : (
                        <div className="overflow-x-auto border border-[#E4E7EC] dark:border-slate-800 rounded-2xl">
                          <table className="w-full text-xs text-left">
                            <thead className="bg-[#F7F9FD] dark:bg-slate-800 text-[#64748B] dark:text-slate-400 border-b border-[#E4E7EC] dark:border-slate-700">
                              <tr>
                                <th className="p-3">{isBn ? 'তারিখ' : 'Date'}</th>
                                <th className="p-3">{isBn ? 'কারণ' : 'Reason'}</th>
                                <th className="p-3 text-right">{isBn ? 'পয়েন্ট' : 'Points'}</th>
                                <th className="p-3 text-right">{isBn ? 'ব্যালেন্স' : 'Balance'}</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#E4E7EC] dark:divide-slate-800">
                              {loyaltyData.transactions.map((tx) => (
                                <tr key={tx.id}>
                                  <td className="p-3 text-[#64748B] dark:text-slate-400 tabular-nums">{tx.created_at.slice(0, 10)}</td>
                                  <td className="p-3 text-[#17233C] dark:text-slate-200">{tx.reason}</td>
                                  <td
                                    className={`p-3 text-right font-bold tabular-nums ${
                                      tx.points_delta >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
                                    }`}
                                  >
                                    {tx.points_delta >= 0 ? `+${tx.points_delta}` : tx.points_delta}
                                  </td>
                                  <td className="p-3 text-right font-semibold tabular-nums">{tx.balance_after}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {tab === 'premium' && (
              <Suspense
                fallback={
                  <div className="py-12 flex items-center justify-center gap-2 text-xs text-[#64748B]">
                    <Loader2 className="w-4 h-4 animate-spin text-[#0755E9]" />
                    <span>Loading Premium Membership...</span>
                  </div>
                }
              >
                <CustomerPremiumPanel
                  user={user}
                  role="customer"
                  lang={lang}
                  onOpenAuthModal={onOpenAuthModal}
                  onRefreshUser={async () => {
                    try {
                      const me = await apiFetch<{ user: User }>('/auth/me');
                      if (me?.user) onUserUpdated(me.user);
                    } catch {
                      // ignore
                    }
                  }}
                />
              </Suspense>
            )}

            {tab === 'support' && (
              <div className="space-y-8">
                <div>
                  <h1 className="font-display font-bold text-xl text-[#071B42] dark:text-white">{ui.supportFaq}</h1>
                  {settings?.contact_page_intro && (
                    <p className="text-xs text-[#64748B] dark:text-slate-400 mt-1 leading-relaxed">{settings.contact_page_intro}</p>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 mt-4">
                    {settings?.support_phone && (
                      <div className="p-3.5 rounded-2xl bg-[#F7F9FD] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700 text-xs flex items-center gap-2.5">
                        <Phone className="w-4 h-4 text-[#0755E9] dark:text-blue-400 shrink-0" />
                        <div>
                          <p className="text-[#64748B] dark:text-slate-400">{isBn ? 'হটলাইন' : 'Hotline'}</p>
                          <p className="font-semibold text-[#17233C] dark:text-white">{settings.support_phone}</p>
                        </div>
                      </div>
                    )}
                    {settings?.support_email && (
                      <div className="p-3.5 rounded-2xl bg-[#F7F9FD] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700 text-xs flex items-center gap-2.5">
                        <Mail className="w-4 h-4 text-[#0755E9] dark:text-blue-400 shrink-0" />
                        <div className="min-w-0">
                          <p className="text-[#64748B] dark:text-slate-400">{isBn ? 'ইমেইল' : 'Support Email'}</p>
                          <p className="font-semibold text-[#17233C] dark:text-white truncate">{settings.support_email}</p>
                        </div>
                      </div>
                    )}
                    {settings?.business_hours && (
                      <div className="p-3.5 rounded-2xl bg-[#F7F9FD] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700 text-xs flex items-center gap-2.5">
                        <Clock className="w-4 h-4 text-[#0755E9] dark:text-blue-400 shrink-0" />
                        <div>
                          <p className="text-[#64748B] dark:text-slate-400">{isBn ? 'সময়সূচি' : 'Support Hours'}</p>
                          <p className="font-semibold text-[#17233C] dark:text-white">{settings.business_hours}</p>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {settings?.live_support_enabled !== false && (
                  <div className="p-5 rounded-2xl bg-[#EAF2FF]/70 dark:bg-slate-800 border border-[#CFE0FF] dark:border-slate-700 space-y-4">
                    <h2 className="font-display font-bold text-base text-[#071B42] dark:text-white flex items-center gap-2">
                      <MessageSquare className="w-4 h-4 text-[#0755E9] dark:text-blue-400" />
                      <span>{ui.openSupportTicket}</span>
                    </h2>
                    {ticketFeedback && (
                      <p className="text-xs bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 rounded-lg p-3">
                        {ticketFeedback}
                      </p>
                    )}
                    <form onSubmit={handleSubmitTicket} className="space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <input
                          required
                          value={ticketName}
                          onChange={(e) => setTicketName(e.target.value)}
                          placeholder={ui.fullName}
                          className="px-3 min-h-[40px] rounded-xl border border-[#DCE5F5] dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-[#17233C] dark:text-slate-100"
                        />
                        <input
                          type="email"
                          value={ticketEmail}
                          onChange={(e) => setTicketEmail(e.target.value)}
                          placeholder={isBn ? 'ইমেইল ঠিকানা' : 'Email Address'}
                          className="px-3 min-h-[40px] rounded-xl border border-[#DCE5F5] dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-[#17233C] dark:text-slate-100"
                        />
                        <input
                          value={ticketPhone}
                          onChange={(e) => setTicketPhone(e.target.value)}
                          placeholder="01XXXXXXXXX"
                          className="px-3 min-h-[40px] rounded-xl border border-[#DCE5F5] dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-[#17233C] dark:text-slate-100"
                        />
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                        <select
                          aria-label="Support ticket category"
                          value={ticketCat}
                          onChange={(e) => setTicketCat(e.target.value)}
                          className="px-3 min-h-[40px] rounded-xl border border-[#DCE5F5] dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-[#17233C] dark:text-slate-100"
                        >
                          {supportCats.map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                        </select>
                        <select
                          aria-label="Support ticket priority"
                          value={ticketPriority}
                          onChange={(e) => setTicketPriority(e.target.value as 'low' | 'medium' | 'high' | 'urgent')}
                          className="px-3 min-h-[40px] rounded-xl border border-[#DCE5F5] dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-[#17233C] dark:text-slate-100"
                        >
                          <option value="low">{isBn ? 'অগ্রাধিকার: কম' : 'Priority: Low'}</option>
                          <option value="medium">{isBn ? 'অগ্রাধিকার: মাঝারি' : 'Priority: Medium'}</option>
                          <option value="high">{isBn ? 'অগ্রাধিকার: বেশি' : 'Priority: High'}</option>
                          <option value="urgent">{isBn ? 'অগ্রাধিকার: জরুরি' : 'Priority: Urgent'}</option>
                        </select>
                        <input
                          required
                          aria-label="Ticket subject"
                          value={ticketSubject}
                          onChange={(e) => setTicketSubject(e.target.value)}
                          placeholder={isBn ? 'বিষয় / অর্ডার নম্বর *' : 'Subject / Order Reference *'}
                          className="sm:col-span-2 px-3 min-h-[40px] rounded-xl border border-[#DCE5F5] dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-[#17233C] dark:text-slate-100"
                        />
                      </div>
                      <textarea
                        required
                        rows={3}
                        value={ticketMsg}
                        onChange={(e) => setTicketMsg(e.target.value)}
                        placeholder={isBn ? 'আপনার প্রশ্ন বা সমস্যা বিস্তারিত লিখুন...' : 'Describe your question or issue clearly...'}
                        className="w-full px-3 py-2 rounded-xl border border-[#DCE5F5] dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-[#17233C] dark:text-slate-100"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <label className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-xl border border-dashed border-[#0755E9]/50 bg-white dark:bg-slate-900 text-xs font-semibold text-[#0755E9] dark:text-blue-400 cursor-pointer">
                            <Paperclip className="w-3.5 h-3.5" />
                            <span>
                              {uploadingTicketAttach
                                ? isBn
                                  ? 'আপলোড হচ্ছে...'
                                  : 'Uploading...'
                                : ticketAttachmentUrl
                                  ? isBn
                                    ? 'স্ক্রিনশট যুক্ত হয়েছে'
                                    : 'Screenshot Attached'
                                  : isBn
                                    ? 'স্ক্রিনশট যুক্ত করুন (ঐচ্ছিক)'
                                    : 'Attach Screenshot (Optional)'}
                            </span>
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp,image/avif"
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                e.target.value = '';
                                if (f) handleUploadTicketAttachment(f, 'new');
                              }}
                              className="sr-only"
                            />
                          </label>
                          {ticketAttachmentPreview && (
                            <div className="relative">
                              <img src={ticketAttachmentPreview} alt="Ticket attachment preview" className="w-9 h-9 rounded-lg object-cover border border-[#DCE5F5]" />
                              <button
                                type="button"
                                onClick={() => {
                                  setTicketAttachmentUrl('');
                                  setTicketAttachmentPreview('');
                                }}
                                className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-rose-600 text-white flex items-center justify-center cursor-pointer"
                                aria-label="Remove attachment"
                              >
                                <X className="w-2.5 h-2.5" />
                              </button>
                            </div>
                          )}
                        </div>
                        <button
                          type="submit"
                          disabled={sendingTicket || uploadingTicketAttach}
                          className="inline-flex items-center gap-1.5 px-4 min-h-[40px] rounded-xl bg-[#0755E9] hover:bg-[#0645C4] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>{sendingTicket ? (isBn ? 'জমা হচ্ছে...' : 'Submitting...') : ui.submitTicket}</span>
                        </button>
                      </div>
                    </form>
                  </div>
                )}

                {user && myTickets.length > 0 && (
                  <div className="space-y-3">
                    <h2 className="font-display font-bold text-base text-[#071B42] dark:text-white">
                      {isBn ? `আমার সাপোর্ট টিকেট (${myTickets.length})` : `My Support Tickets (${myTickets.length})`}
                    </h2>
                    <div className="space-y-2.5">
                      {myTickets.map((t) => (
                        <div key={t.id} className="p-4 rounded-2xl border border-[#E4E7EC] dark:border-slate-700 text-xs space-y-2.5 bg-white dark:bg-slate-900">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono font-bold text-[#0755E9] dark:text-blue-400">
                                {t.ticket_code || `#${t.id}`}
                              </span>
                              <span className="font-semibold text-[#17233C] dark:text-white">{t.subject}</span>
                              <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-semibold text-[#475467] dark:text-slate-300">
                                {t.category}
                              </span>
                              {t.priority && (
                                <span
                                  className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                                    t.priority === 'urgent'
                                      ? 'bg-rose-100 text-rose-700'
                                      : t.priority === 'high'
                                        ? 'bg-amber-100 text-amber-800'
                                        : 'bg-slate-100 text-slate-600'
                                  }`}
                                >
                                  {t.priority}
                                </span>
                              )}
                            </div>
                            <span
                              className={`px-2.5 py-0.5 rounded-full border capitalize font-semibold text-[11px] ${
                                t.status === 'waiting_customer'
                                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                                  : t.status === 'resolved' || t.status === 'closed'
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-[#EAF2FF] text-[#0755E9] border-[#CFE0FF]'
                              }`}
                            >
                              {t.status.replace(/_/g, ' ')}
                            </span>
                          </div>
                          <p className="text-[#64748B] dark:text-slate-400">{t.message}</p>
                          {t.admin_reply && (
                            <div className="p-3 rounded-xl bg-[#EAF2FF] dark:bg-slate-800 border border-[#CFE0FF] dark:border-slate-700 text-[#071B42] dark:text-slate-100">
                              <p className="font-semibold text-[11px] text-[#0755E9] dark:text-blue-400 mb-0.5">
                                {isBn ? `সাপোর্ট উত্তর (${t.replied_by || 'টিম'})` : `Support Reply (${t.replied_by || 'Support Team'})`}:
                              </p>
                              <p>{t.admin_reply}</p>
                            </div>
                          )}
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <span className="text-[11px] text-[#94A3B8] tabular-nums">
                              Updated: {String(t.updated_at || t.created_at || '').slice(0, 16).replace('T', ' ')}
                            </span>
                            <div className="flex items-center gap-2">
                              {t.attachment_url && (
                                <button
                                  type="button"
                                  onClick={() => handleOpenReceipt(t.attachment_url!, `Attachment — ${t.ticket_code || `#${t.id}`}`)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#DCE5F5] dark:border-slate-700 text-[#0755E9] dark:text-blue-400 font-semibold cursor-pointer"
                                >
                                  <Eye className="w-3 h-3" />
                                  <span>Attachment</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleOpenTicketThread(t)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0755E9] text-white font-semibold cursor-pointer"
                              >
                                <MessageSquare className="w-3.5 h-3.5" />
                                <span>{isBn ? 'কথোপকথন ও উত্তর' : 'View Thread & Reply'}</span>
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="space-y-3">
                  <h2 className="font-display font-bold text-base text-[#071B42] dark:text-white">{ui.faqTitle}</h2>
                  {displayFaqs.map((faq) => (
                    <div key={faq.id} className="p-4 rounded-2xl bg-[#F7F9FD] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700">
                      <p className="font-display font-semibold text-sm text-[#071B42] dark:text-white flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 text-[#0755E9] dark:text-blue-400 shrink-0" />
                        <span>{faq.question}</span>
                      </p>
                      <p className="text-xs text-[#64748B] dark:text-slate-400 mt-1.5 leading-relaxed">{faq.answer}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Order Detail Modal */}
      {detailOrder && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Order ${detailOrder.order_number} details`}
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          onClick={() => setDetailOrder(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 rounded-2xl max-w-xl w-full overflow-hidden shadow-2xl max-h-[88vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-[#E4E7EC] dark:border-slate-800 flex items-center justify-between">
              <div>
                <p className="text-[11px] font-semibold text-[#64748B] dark:text-slate-400">
                  {isBn ? 'অর্ডার বিবরণ' : 'Order Details'}
                </p>
                <h2 className="font-mono font-bold text-base text-[#0755E9] dark:text-blue-400">{detailOrder.order_number}</h2>
              </div>
              <button
                type="button"
                onClick={() => setDetailOrder(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[#64748B] dark:text-slate-400 tabular-nums">{detailOrder.created_at.slice(0, 16).replace('T', ' ')}</span>
                <div className="flex items-center gap-2">
                  <span className={`px-2.5 py-0.5 rounded-full border font-semibold capitalize ${getStatusPillClass(detailOrder.order_status)}`}>
                    {localizeStatus(detailOrder.order_status, lang)}
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full border border-[#DCE5F5] dark:border-slate-700 bg-[#F7F9FD] dark:bg-slate-800 font-semibold capitalize">
                    {localizeStatus(detailOrder.payment_status, lang)} · {detailOrder.payment_method.toUpperCase()}
                  </span>
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-[#F7F9FD] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700 flex items-start gap-3">
                {(detailOrder.customer_avatar_url || user?.avatar_url) && !avatarImgErr ? (
                  <img
                    src={detailOrder.customer_avatar_url || user?.avatar_url}
                    alt={detailOrder.customer_name}
                    referrerPolicy="no-referrer"
                    className="w-10 h-10 rounded-full object-cover border border-[#DCE5F5] dark:border-slate-700 shrink-0"
                  />
                ) : (
                  <span className="w-10 h-10 rounded-full bg-[#EAF2FF] dark:bg-slate-900 text-[#0755E9] dark:text-blue-400 font-bold text-sm flex items-center justify-center shrink-0">
                    {(detailOrder.customer_name || user?.name || 'U').trim().charAt(0).toUpperCase()}
                  </span>
                )}
                <div className="space-y-1 min-w-0">
                  <p className="font-semibold text-[#071B42] dark:text-white">
                    {detailOrder.customer_name} · {detailOrder.phone}
                  </p>
                  <p className="text-[#64748B] dark:text-slate-300">
                    {detailOrder.full_address}, {detailOrder.upazila}, {detailOrder.district}, {detailOrder.division}
                  </p>
                  {detailOrder.courier_name && (
                    <p className="text-[#0755E9] dark:text-blue-400 font-medium pt-1">
                      {detailOrder.courier_name}
                      {detailOrder.tracking_number ? ` · Tracking #${detailOrder.tracking_number}` : ''}
                    </p>
                  )}
                </div>
              </div>

              <div className="space-y-2">
                <p className="font-bold text-[#071B42] dark:text-white">{isBn ? 'অর্ডারকৃত পণ্য' : 'Items'}</p>
                {detailOrder.items?.map((it) => (
                  <div key={it.id} className="flex justify-between gap-3 py-1.5 border-b border-dashed border-[#E4E7EC] dark:border-slate-800">
                    <span className="text-[#17233C] dark:text-slate-200">
                      {it.product_name} ({it.variant_label}) × {it.quantity}
                    </span>
                    <span className="font-semibold tabular-nums">{formatBDT(it.line_total)}</span>
                  </div>
                ))}
              </div>

              <div className="space-y-1.5 pt-1 text-xs">
                <div className="flex justify-between text-[#64748B] dark:text-slate-400">
                  <span>{ui.subtotal}</span>
                  <span className="tabular-nums">{formatBDT(detailOrder.subtotal)}</span>
                </div>
                <div className="flex justify-between text-[#64748B] dark:text-slate-400">
                  <span>{isBn ? 'ডেলিভারি চার্জ' : 'Delivery Charge'}</span>
                  <span className="tabular-nums">{detailOrder.delivery_charge === 0 ? ui.free : formatBDT(detailOrder.delivery_charge)}</span>
                </div>
                {detailOrder.discount_amount > 0 && (
                  <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                    <span>{isBn ? 'ডিসকাউন্ট' : 'Discount'}</span>
                    <span className="tabular-nums">-{formatBDT(detailOrder.discount_amount)}</span>
                  </div>
                )}
                <div className="flex justify-between font-display font-bold text-sm text-[#071B42] dark:text-white pt-2 border-t border-[#E4E7EC] dark:border-slate-800">
                  <span>{isBn ? 'সর্বমোট' : 'Total'}</span>
                  <span className="text-[#0755E9] dark:text-blue-400 tabular-nums">{formatBDT(detailOrder.total_amount)}</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                {detailOrder.payment_receipt_url && (
                  <button
                    type="button"
                    onClick={() => handleOpenReceipt(detailOrder.payment_receipt_url!, `Receipt — ${detailOrder.order_number}`)}
                    className="px-3.5 min-h-[36px] rounded-xl border border-[#DCE5F5] dark:border-slate-700 font-semibold text-[#0755E9] dark:text-blue-400 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>{isBn ? 'রসিদ দেখুন' : 'View Receipt'}</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={downloadingReceiptOrderId === detailOrder.id}
                  onClick={() => handleDownloadOrderPdf(detailOrder)}
                  className="px-3.5 min-h-[36px] rounded-xl border border-[#0755E9] font-semibold text-[#0755E9] dark:text-blue-300 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {downloadingReceiptOrderId === detailOrder.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FileDown className="w-3.5 h-3.5" />
                  )}
                  <span>{isBn ? 'পিডিএফ ডাউনলোড' : 'Download PDF'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTrackNum(detailOrder.order_number);
                    setTrackPhone(detailOrder.phone);
                    setTrackedOrder(detailOrder);
                    setDetailOrder(null);
                    setTab('track');
                  }}
                  className="px-4 min-h-[36px] rounded-xl bg-[#0755E9] text-white font-semibold cursor-pointer"
                >
                  {isBn ? 'অর্ডার ট্র্যাক করুন' : 'Track Status'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Support Ticket Conversation Thread Modal */}
      {activeThreadTicket && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          onClick={() => setActiveThreadTicket(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 rounded-2xl max-w-xl w-full overflow-hidden shadow-2xl max-h-[88vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-[#E4E7EC] dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-bold text-[#0755E9] dark:text-blue-400">
                    {activeThreadTicket.ticket_code || `#${activeThreadTicket.id}`}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-[#EAF2FF] text-[#0755E9] text-[10px] font-bold uppercase">
                    {activeThreadTicket.status.replace(/_/g, ' ')}
                  </span>
                </div>
                <h3 className="font-display font-bold text-sm text-[#071B42] dark:text-white truncate mt-0.5">
                  {activeThreadTicket.subject}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setActiveThreadTicket(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-3 flex-1 bg-[#F8FAFC] dark:bg-slate-950/60 text-xs">
              {loadingThread ? (
                <div className="py-8 flex items-center justify-center gap-2 text-[#64748B]">
                  <Loader2 className="w-4 h-4 animate-spin text-[#0755E9]" />
                  <span>Loading conversation...</span>
                </div>
              ) : (
                threadMessages.map((m) => {
                  const isStaff = m.sender_role === 'admin';
                  return (
                    <div
                      key={m.id}
                      className={`p-3.5 rounded-xl border ${
                        isStaff
                          ? 'bg-[#EAF2FF] dark:bg-slate-800 border-[#CFE0FF] dark:border-slate-700 mr-6'
                          : 'bg-white dark:bg-slate-900 border-[#E4E7EC] dark:border-slate-700 ml-6'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="font-bold text-[#071B42] dark:text-white">
                          {m.sender_name}{' '}
                          <span className="text-[10px] font-semibold uppercase text-[#0755E9] dark:text-blue-400">
                            ({isStaff ? 'NEXORA Support' : m.sender_role})
                          </span>
                        </span>
                        <span className="text-[10px] text-[#64748B] tabular-nums">
                          {String(m.created_at || '').slice(0, 16).replace('T', ' ')}
                        </span>
                      </div>
                      <p className="text-[#334155] dark:text-slate-200 whitespace-pre-wrap">{m.message}</p>
                      {m.attachment_url && (
                        <button
                          type="button"
                          onClick={() => handleOpenReceipt(m.attachment_url!, `Attachment — ${activeThreadTicket.ticket_code || activeThreadTicket.id}`)}
                          className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-[#0755E9] hover:underline cursor-pointer"
                        >
                          <Eye className="w-3 h-3" />
                          <span>View Screenshot Attachment</span>
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
            {activeThreadTicket.status !== 'closed' ? (
              <form onSubmit={handleSendTicketReply} className="p-4 border-t border-[#E4E7EC] dark:border-slate-800 space-y-2.5 bg-white dark:bg-slate-900 text-xs">
                <textarea
                  required
                  rows={2}
                  value={threadReplyMsg}
                  onChange={(e) => setThreadReplyMsg(e.target.value)}
                  placeholder={isBn ? 'আপনার উত্তর লিখুন...' : 'Write your follow-up message...'}
                  className="w-full px-3 py-2 rounded-xl border border-[#DCE5F5] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 px-3 min-h-[34px] rounded-lg border border-dashed border-[#0755E9]/50 text-[#0755E9] font-semibold cursor-pointer">
                      <Paperclip className="w-3.5 h-3.5" />
                      <span>{uploadingReplyAttach ? 'Uploading...' : threadReplyAttachUrl ? 'Attached' : 'Attach'}</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/avif"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          if (f) handleUploadTicketAttachment(f, 'reply');
                        }}
                        className="sr-only"
                      />
                    </label>
                    {threadReplyAttachPreview && (
                      <img src={threadReplyAttachPreview} alt="Reply preview" className="w-8 h-8 rounded object-cover border" />
                    )}
                  </div>
                  <button
                    type="submit"
                    disabled={sendingThreadReply || uploadingReplyAttach}
                    className="inline-flex items-center gap-1.5 px-4 min-h-[36px] rounded-xl bg-[#0755E9] hover:bg-[#0645C4] text-white font-semibold disabled:opacity-50 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{sendingThreadReply ? 'Sending...' : 'Send Reply'}</span>
                  </button>
                </div>
              </form>
            ) : (
              <div className="p-3 bg-slate-50 dark:bg-slate-800 text-center text-xs text-[#64748B]">
                This support ticket is closed. Open a new ticket if you need further help.
              </div>
            )}
          </div>
        </div>
      )}

      {/* Payment Receipt Modal */}
      {receiptModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={receiptModal.title}
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          onClick={closeReceiptModal}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 rounded-2xl max-w-lg w-full overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-[#E4E7EC] dark:border-slate-800 flex items-center justify-between">
              <h3 className="font-display font-bold text-sm text-[#071B42] dark:text-white">{receiptModal.title}</h3>
              <button type="button" onClick={closeReceiptModal} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 flex items-center justify-center min-h-[220px] bg-[#F7F9FD] dark:bg-slate-950">
              {receiptModal.loading ? (
                <p className="text-xs text-[#64748B]">Loading protected receipt...</p>
              ) : receiptModal.error ? (
                <p className="text-xs text-red-600">{receiptModal.error}</p>
              ) : (
                <img src={receiptModal.objectUrl} alt={receiptModal.title} className="max-h-[70vh] w-auto rounded-lg border border-[#E4E7EC]" />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
