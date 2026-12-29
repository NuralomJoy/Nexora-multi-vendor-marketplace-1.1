import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  MapPin,
  Phone,
  Shield,
  ShieldCheck,
  Store,
  User as UserIcon,
  UserPlus,
  X,
} from 'lucide-react';
import type { AuthModalMode, SiteSettings, User } from '../types.ts';
import { ApiError, apiFetch, BD_DIVISIONS, isAbortError, normalizeBdPhoneInput, setAuthToken } from '../lib/api.ts';
import { type AppLanguage, isValidBangladeshPhoneInput } from '../lib/i18n.ts';
import {
  AdminSecurityIllustration,
  CustomerLoginIllustration,
  CustomerRegisterIllustration,
  NexoraAuthBrandLockup,
  SellerGrowthIllustration,
} from './NexoraAuthIllustrations.tsx';

export type AuthExperienceMode = AuthModalMode | 'forgot';

interface NexoraAuthProps {
  variant?: 'modal' | 'page';
  open?: boolean;
  initialMode: AuthExperienceMode;
  adminNeedsClaim: boolean;
  adminNeedsSetup?: boolean;
  adminHasEnvPasscode: boolean;
  googleOAuthEnabled?: boolean;
  settings?: SiteSettings;
  lang?: AppLanguage;
  onClose?: () => void;
  onNavigateMode?: (mode: AuthExperienceMode) => void;
  onBackToStore?: () => void;
  onSuccess: (user: User, token: string) => void;
  accessNotice?: string;
}

const LEGACY_REMEMBER_EMAIL_KEY = 'nexora_remember_email';
const REMEMBER_CUSTOMER_KEY = 'nexora_remember_customer';
const REMEMBER_SELLER_KEY = 'nexora_remember_seller';
const REMEMBER_ME_PREF_KEY = 'nexora_remember_me';
const AUTH_REQUEST_TIMEOUT_MS = 30_000;

function evaluatePasswordStrength(pw: string): {
  score: 0 | 1 | 2 | 3 | 4;
  labelEn: string;
  labelBn: string;
  barColor: string;
  textColor: string;
} {
  if (!pw) {
    return {
      score: 0,
      labelEn: '',
      labelBn: '',
      barColor: 'bg-slate-200',
      textColor: 'text-slate-500',
    };
  }
  let points = 0;
  if (pw.length >= 6) points++;
  if (pw.length >= 10) points++;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) points++;
  if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) points++;
  else if (/\d/.test(pw) || /[^A-Za-z0-9]/.test(pw)) points += 0.5;

  const score = Math.min(4, Math.max(1, Math.round(points))) as 1 | 2 | 3 | 4;
  if (score === 1) {
    return {
      score: 1,
      labelEn: 'Weak — use 8+ chars with letters & numbers',
      labelBn: 'দুর্বল — কমপক্ষে ৮ অক্ষর ও সংখ্যা ব্যবহার করুন',
      barColor: 'bg-rose-500',
      textColor: 'text-rose-600 dark:text-rose-400',
    };
  }
  if (score === 2) {
    return {
      score: 2,
      labelEn: 'Fair — add uppercase or symbols',
      labelBn: 'মোটামুটি — বড় হাতের অক্ষর বা চিহ্ন যোগ করুন',
      barColor: 'bg-amber-500',
      textColor: 'text-amber-600 dark:text-amber-400',
    };
  }
  if (score === 3) {
    return {
      score: 3,
      labelEn: 'Good password',
      labelBn: 'ভালো পাসওয়ার্ড',
      barColor: 'bg-[#0875FF]',
      textColor: 'text-[#0645D9] dark:text-blue-400',
    };
  }
  return {
    score: 4,
    labelEn: 'Strong password',
    labelBn: 'শক্তিশালী পাসওয়ার্ড',
    barColor: 'bg-emerald-500',
    textColor: 'text-emerald-600 dark:text-emerald-400',
  };
}

export function NexoraAuth({
  variant = 'modal',
  open = true,
  initialMode,
  adminNeedsClaim,
  adminNeedsSetup = false,
  adminHasEnvPasscode,
  googleOAuthEnabled = false,
  settings,
  lang = 'en',
  onClose,
  onNavigateMode,
  onBackToStore,
  onSuccess,
  accessNotice,
}: NexoraAuthProps) {
  const [mode, setMode] = useState<AuthExperienceMode>(initialMode);
  const [forgotOrigin, setForgotOrigin] = useState<'login' | 'seller-login'>('login');
  const [adminSetupView, setAdminSetupView] = useState<boolean>(
    () => initialMode === 'admin' && Boolean(adminNeedsSetup || adminNeedsClaim)
  );

  const readRemembered = (targetMode: AuthExperienceMode) => {
    if (targetMode === 'admin') return '';
    try {
      if (targetMode === 'seller-login' || targetMode === 'register-seller') {
        return localStorage.getItem(REMEMBER_SELLER_KEY) || '';
      }
      return localStorage.getItem(REMEMBER_CUSTOMER_KEY) || localStorage.getItem(LEGACY_REMEMBER_EMAIL_KEY) || '';
    } catch {
      return '';
    }
  };

  const readRememberMePref = () => {
    try {
      const saved = localStorage.getItem(REMEMBER_ME_PREF_KEY);
      if (saved === '0' || saved === 'false') return false;
      return true;
    } catch {
      return true;
    }
  };

  const [name, setName] = useState('');
  const [identifier, setIdentifier] = useState(() => readRemembered(initialMode));
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [rememberMe, setRememberMe] = useState<boolean>(() => readRememberMePref());
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [showPasscode, setShowPasscode] = useState(false);

  const [storeName, setStoreName] = useState('');
  const [storeDescription, setStoreDescription] = useState('');
  const [division, setDivision] = useState('Dhaka');
  const [passcode, setPasscode] = useState('');
  const [resetCode, setResetCode] = useState('');

  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [loading, setLoading] = useState(false);
  const [slowNotice, setSlowNotice] = useState(false);
  const [successDone, setSuccessDone] = useState(false);

  const submittingRef = useRef(false);
  const mountedRef = useRef(true);
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const slowTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevOpenRef = useRef(open);
  const prevInitialModeRef = useRef(initialMode);
  const userInteractedRef = useRef(false);

  const allowCustomerReg = settings?.allow_customer_registration !== false;
  const allowSellerReg = settings?.seller_registration_enabled !== false;
  const siteName = settings?.site_name || 'NEXORA';
  const siteTagline = settings?.site_tagline || 'Shop Smart. Sell More. Grow Together.';
  const isBn = lang === 'bn';

  const clearPendingTimers = () => {
    if (redirectTimerRef.current) {
      clearTimeout(redirectTimerRef.current);
      redirectTimerRef.current = null;
    }
    if (slowTimerRef.current) {
      clearTimeout(slowTimerRef.current);
      slowTimerRef.current = null;
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearPendingTimers();
    };
  }, []);

  // Only reset form fields when modal re-opens or initialMode genuinely changes.
  // Never wipe typed credentials, errors, or in-flight requests when background checkAuth() finishes.
  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    const modePropChanged = initialMode !== prevInitialModeRef.current;
    prevOpenRef.current = open;
    prevInitialModeRef.current = initialMode;

    if (!justOpened && !modePropChanged) {
      return;
    }
    if (submittingRef.current) {
      return;
    }
    clearPendingTimers();
    userInteractedRef.current = false;
    setMode(initialMode);
    setAdminSetupView(initialMode === 'admin' && Boolean(adminNeedsSetup || adminNeedsClaim));
    setIdentifier(readRemembered(initialMode));
    setRememberMe(readRememberMePref());
    setError('');
    setInfo('');
    setSlowNotice(false);
    setPassword('');
    setConfirmPassword('');
    setPasscode('');
    setResetCode('');
    setSuccessDone(false);
    setShowPassword(false);
    setShowConfirmPassword(false);
    setShowPasscode(false);
  }, [initialMode, open, adminNeedsSetup, adminNeedsClaim]);

  // If background checkAuth discovers first-time admin setup is needed and user hasn't interacted yet, reflect it.
  useEffect(() => {
    if (mode !== 'admin' || userInteractedRef.current || submittingRef.current) return;
    if (adminNeedsSetup || adminNeedsClaim) {
      setAdminSetupView(true);
    }
  }, [mode, adminNeedsSetup, adminNeedsClaim]);

  useEffect(() => {
    if (variant !== 'modal' || !open || !onClose) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submittingRef.current && !loading && !successDone) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [variant, open, onClose, loading, successDone]);

  const pwStrength = useMemo(() => evaluatePasswordStrength(password), [password]);

  if (variant === 'modal' && !open) return null;

  const switchMode = (nextMode: AuthExperienceMode) => {
    if (submittingRef.current || loading) return;
    clearPendingTimers();
    userInteractedRef.current = false;
    if (nextMode === 'forgot' && (mode === 'login' || mode === 'seller-login')) {
      setForgotOrigin(mode);
    }
    if (nextMode !== 'forgot') {
      setIdentifier(readRemembered(nextMode));
    }
    setMode(nextMode);
    setAdminSetupView(nextMode === 'admin' && Boolean(adminNeedsSetup || adminNeedsClaim));
    setError('');
    setInfo('');
    setSlowNotice(false);
    setPassword('');
    setConfirmPassword('');
    setPasscode('');
    setResetCode('');
    setSuccessDone(false);
    setShowPassword(false);
    setShowConfirmPassword(false);
    setShowPasscode(false);
    if (variant === 'page' && onNavigateMode && nextMode !== 'forgot') {
      onNavigateMode(nextMode);
    }
  };

  const persistRememberedIdentifier = (idValue: string, targetMode: AuthExperienceMode) => {
    try {
      localStorage.setItem(REMEMBER_ME_PREF_KEY, rememberMe ? '1' : '0');
      if (targetMode === 'admin') return;
      const key =
        targetMode === 'seller-login' || targetMode === 'register-seller'
          ? REMEMBER_SELLER_KEY
          : REMEMBER_CUSTOMER_KEY;
      if (rememberMe && idValue.trim()) {
        localStorage.setItem(key, idValue.trim());
        if (key === REMEMBER_CUSTOMER_KEY) {
          localStorage.removeItem(LEGACY_REMEMBER_EMAIL_KEY);
        }
      } else {
        localStorage.removeItem(key);
        if (key === REMEMBER_CUSTOMER_KEY) {
          localStorage.removeItem(LEGACY_REMEMBER_EMAIL_KEY);
        }
      }
    } catch {
      // ignore storage availability errors
    }
  };

  const formatAuthError = (err: unknown): string => {
    if (err instanceof ApiError) {
      if (err.code === 'TIMEOUT') {
        return isBn
          ? 'সার্ভার থেকে উত্তর আসতে দেরি হচ্ছে। ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।'
          : 'Login request timed out. The server took too long to respond—please try again.';
      }
      if (err.code === 'NETWORK') {
        return isBn
          ? 'নেটওয়ার্ক সমস্যা হয়েছে। আপনার ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।'
          : 'Network error. Please check your internet connection and try again.';
      }
      if (err.code === 'ABORTED') {
        return isBn
          ? 'অনুরোধটি বাতিল হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।'
          : 'The sign-in request was cancelled. Please try again.';
      }
      if (err.status === 503) {
        return isBn
          ? 'সার্ভার বা ডাটাবেস সাময়িকভাবে অনুপলব্ধ। কয়েক সেকেন্ড পর আবার চেষ্টা করুন।'
          : 'Server or database is temporarily unavailable. Please try again in a few seconds.';
      }
      if (err.status === 429) {
        return (
          err.message ||
          (isBn
            ? 'অনেকবার চেষ্টা করা হয়েছে। অনুগ্রহ করে কিছুক্ষণ অপেক্ষা করে আবার চেষ্টা করুন।'
            : 'Too many attempts. Please wait a moment and try again.')
        );
      }
      if (err.status && err.status >= 500) {
        return isBn
          ? 'সার্ভারে একটি অস্থায়ী সমস্যা হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।'
          : err.message || 'A temporary server error occurred. Please try again.';
      }
      return err.message;
    }
    if (isAbortError(err)) {
      return isBn
        ? 'সংযোগ বিচ্ছিন্ন হয়ে গেছে। অনুগ্রহ করে আবার চেষ্টা করুন।'
        : 'Connection was interrupted. Please try again.';
    }
    const rawMsg = err instanceof Error ? err.message : '';
    if (/signal is aborted|aborted without reason/i.test(rawMsg)) {
      return isBn
        ? 'সার্ভারের সাথে সংযোগ বিচ্ছিন্ন হয়েছে। আবার চেষ্টা করুন।'
        : 'The connection timed out before login completed. Please try again.';
    }
    return rawMsg || (isBn ? 'প্রমাণীকরণ ব্যর্থ হয়েছে।' : 'Authentication failed.');
  };

  const clearStraySession = () => {
    setAuthToken(null);
    apiFetch('/auth/logout', { method: 'POST', timeoutMs: 8_000 }).catch(() => {});
  };

  const completeAuthSuccess = (loggedInUser: User, token: string) => {
    if (redirectTimerRef.current) {
      clearTimeout(redirectTimerRef.current);
      redirectTimerRef.current = null;
    }
    setAuthToken(token);
    setSuccessDone(true);
    setSlowNotice(false);
    // Invoke onSuccess immediately so a concurrent unmount/route transition can never drop the login redirect.
    onSuccess(loggedInUser, token);
    onClose?.();
  };

  const submitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || loading || successDone) return;
    userInteractedRef.current = true;
    setError('');
    setInfo('');

    const cleanId = identifier.trim();

    if (mode === 'register-customer' || mode === 'register-seller') {
      if (name.trim().length < 2) {
        setError(isBn ? 'কমপক্ষে ২ অক্ষরের পূর্ণ নাম দিন।' : 'Please enter your full name (at least 2 characters).');
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanId)) {
        setError(isBn ? 'সঠিক ইমেইল ঠিকানা দিন।' : 'Please enter a valid email address.');
        return;
      }
      if (!isValidBangladeshPhoneInput(phone)) {
        setError(
          isBn
            ? 'সঠিক বাংলাদেশি মোবাইল নম্বর দিন (যেমন 017XXXXXXXX)।'
            : 'Please enter a valid Bangladesh mobile number (e.g. 017XXXXXXXX).'
        );
        return;
      }
      if (mode === 'register-seller' && storeName.trim().length < 2) {
        setError(isBn ? 'কমপক্ষে ২ অক্ষরের স্টোরের নাম দিন।' : 'Please enter your Store / Business Name.');
        return;
      }
      if (password.length < 6) {
        setError(isBn ? 'পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।' : 'Password must be at least 6 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError(isBn ? 'পাসওয়ার্ড এবং কনফার্ম পাসওয়ার্ড মেলেনি।' : 'Password and Confirm Password do not match.');
        return;
      }
    }

    if (mode === 'admin') {
      if (adminSetupView && name.trim().length < 2) {
        setError(isBn ? 'কমপক্ষে ২ অক্ষরের অ্যাডমিন নাম দিন।' : 'Please enter your full Admin name (at least 2 characters).');
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanId)) {
        setError(isBn ? 'সঠিক অ্যাডমিন ইমেইল (Gmail) ঠিকানা দিন।' : 'Please enter a valid Admin Email address.');
        return;
      }
      if (adminSetupView) {
        if (password.length < 8) {
          setError(isBn ? 'অ্যাডমিন পাসওয়ার্ড কমপক্ষে ৮ অক্ষরের হতে হবে।' : 'Admin Password must be at least 8 characters.');
          return;
        }
        if (password !== confirmPassword) {
          setError(isBn ? 'পাসওয়ার্ড এবং কনফার্ম পাসওয়ার্ড মেলেনি।' : 'Password and Confirm Password do not match.');
          return;
        }
        if (!passcode.trim() || (!adminHasEnvPasscode && passcode.trim().length < 8)) {
          setError(
            adminHasEnvPasscode
              ? isBn
                ? 'সার্ভারের ADMIN_PASSCODE দিন।'
                : 'Enter the configured ADMIN_PASSCODE to initialize the primary Admin.'
              : isBn
              ? 'কমপক্ষে ৮ অক্ষরের মাস্টার অ্যাডমিন পাসকোড সেট করুন।'
              : 'Set a Master Admin Passcode (at least 8 characters).'
          );
          return;
        }
      } else {
        if (!password) {
          setError(isBn ? 'অ্যাডমিন পাসওয়ার্ড দিন।' : 'Please enter your Admin Password.');
          return;
        }
        if (!passcode.trim()) {
          setError(isBn ? 'অ্যাডমিন পাসকোড দিন।' : 'Please enter your Admin Passcode.');
          return;
        }
      }
    }

    if (mode === 'forgot') {
      if (password.length < 6) {
        setError(isBn ? 'নতুন পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।' : 'New password must be at least 6 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError(isBn ? 'নতুন পাসওয়ার্ড দুটি মেলেনি।' : 'New password and Confirm Password do not match.');
        return;
      }
    }

    submittingRef.current = true;
    setLoading(true);
    setSlowNotice(false);
    if (slowTimerRef.current) clearTimeout(slowTimerRef.current);
    slowTimerRef.current = setTimeout(() => {
      if (mountedRef.current && submittingRef.current) {
        setSlowNotice(true);
      }
    }, 5_000);

    try {
      if (mode === 'login') {
        const res = await apiFetch<{ user: User; token: string }>('/auth/login', {
          method: 'POST',
          timeoutMs: AUTH_REQUEST_TIMEOUT_MS,
          body: JSON.stringify({
            email: cleanId,
            identifier: cleanId,
            password,
            rememberMe,
            portal: 'customer',
          }),
        });
        if (res.user.role === 'admin') {
          clearStraySession();
          throw new Error(
            isBn
              ? 'অ্যাডমিন অ্যাকাউন্টের জন্য অ্যাডমিন লগইন ব্যবহার করুন।'
              : 'Administrator accounts must sign in through Admin Login.'
          );
        }
        persistRememberedIdentifier(cleanId, mode);
        if (!mountedRef.current) return;
        completeAuthSuccess(res.user, res.token);
      } else if (mode === 'seller-login') {
        const res = await apiFetch<{ user: User; token: string }>('/auth/login', {
          method: 'POST',
          timeoutMs: AUTH_REQUEST_TIMEOUT_MS,
          body: JSON.stringify({
            email: cleanId,
            identifier: cleanId,
            password,
            rememberMe,
            portal: 'seller',
          }),
        });
        if (res.user.role !== 'seller') {
          clearStraySession();
          throw new Error(
            isBn
              ? 'এই অ্যাকাউন্টটি সেলার স্টোর হিসেবে নিবন্ধিত নয়। ক্রেতা লগইন ব্যবহার করুন বা Apply Now থেকে আবেদন করুন।'
              : 'This account does not have a Seller store. Please use Customer Login or Apply Now as a Seller.'
          );
        }
        persistRememberedIdentifier(cleanId, mode);
        if (!mountedRef.current) return;
        completeAuthSuccess(res.user, res.token);
      } else if (mode === 'register-customer' || mode === 'register-seller') {
        const cleanPhone = normalizeBdPhoneInput(phone);
        const res = await apiFetch<{ user: User; token: string }>('/auth/register', {
          method: 'POST',
          timeoutMs: AUTH_REQUEST_TIMEOUT_MS,
          body: JSON.stringify({
            name: name.trim(),
            email: cleanId,
            phone: cleanPhone,
            password,
            confirmPassword,
            role: mode === 'register-seller' ? 'seller' : 'customer',
            storeName: mode === 'register-seller' ? storeName.trim() : undefined,
            storeDescription: mode === 'register-seller' ? storeDescription.trim() : undefined,
            division,
            district: division,
          }),
        });
        persistRememberedIdentifier(cleanId, mode);
        if (!mountedRef.current) return;
        completeAuthSuccess(res.user, res.token);
      } else if (mode === 'forgot') {
        const res = await apiFetch<{ message: string }>('/auth/forgot-password', {
          method: 'POST',
          timeoutMs: AUTH_REQUEST_TIMEOUT_MS,
          body: JSON.stringify({ email: cleanId, resetCode: resetCode.trim(), newPassword: password }),
        });
        if (!mountedRef.current) return;
        setInfo(res.message);
        setResetCode('');
        setPassword('');
        setConfirmPassword('');
        setMode(forgotOrigin);
      } else if (mode === 'admin') {
        const res = adminSetupView
          ? await apiFetch<{ user: User; token: string }>('/auth/admin-claim', {
              method: 'POST',
              timeoutMs: AUTH_REQUEST_TIMEOUT_MS,
              body: JSON.stringify({
                name: name.trim(),
                email: cleanId,
                password,
                passcode: passcode.trim(),
              }),
            })
          : await apiFetch<{ user: User; token: string }>('/auth/admin-login', {
              method: 'POST',
              timeoutMs: AUTH_REQUEST_TIMEOUT_MS,
              body: JSON.stringify({
                email: cleanId,
                password,
                passcode: passcode.trim(),
                rememberMe,
              }),
            });
        if (res.user.role !== 'admin') {
          clearStraySession();
          throw new Error(
            isBn
              ? 'এই অ্যাকাউন্টে অ্যাডমিনিস্ট্রেটর অ্যাক্সেস নেই।'
              : 'This account does not have Administrator privileges.'
          );
        }
        if (!mountedRef.current) return;
        completeAuthSuccess(res.user, res.token);
      }
    } catch (err) {
      if (mountedRef.current) {
        setError(formatAuthError(err));
      }
    } finally {
      if (slowTimerRef.current) {
        clearTimeout(slowTimerRef.current);
        slowTimerRef.current = null;
      }
      submittingRef.current = false;
      if (mountedRef.current) {
        setLoading(false);
        setSlowNotice(false);
      }
    }
  };

  const regClosed =
    (mode === 'register-customer' && !allowCustomerReg) || (mode === 'register-seller' && !allowSellerReg);

  const panelMeta = (() => {
    switch (mode) {
      case 'register-customer':
        return {
          brandVariant: 'customer' as const,
          brandSub: siteTagline,
          welcomeTitle: isBn ? `যোগ দিন ${siteName}-এ!` : `Join ${siteName}!`,
          welcomeSub: isBn
            ? 'নতুন অ্যাকাউন্ট তৈরি করুন এবং আজই শপিং শুরু করুন।'
            : 'Create your account and start shopping today.',
          formHeading: isBn ? 'রেজিস্টার' : 'Register',
          formSub: isBn ? 'অ্যাকাউন্ট তৈরি করতে তথ্য পূরণ করুন' : 'Fill up the form to create account',
          illustration: <CustomerRegisterIllustration />,
          mobileIllustration: <CustomerRegisterIllustration compact />,
        };
      case 'seller-login':
        return {
          brandVariant: 'seller' as const,
          brandSub: isBn ? 'সেলার প্যানেল' : 'Seller Panel',
          welcomeTitle: isBn ? 'স্বাগতম সেলার!' : 'Welcome Seller!',
          welcomeSub: isBn
            ? 'আপনার স্টোর পরিচালনা করুন এবং ব্যবসা বাড়ান।'
            : 'Login to manage your store and grow your business.',
          formHeading: isBn ? 'সেলার লগইন' : 'Seller Login',
          formSub: isBn ? 'আপনার সেলার অ্যাকাউন্টে প্রবেশ করুন' : 'Enter your seller account',
          illustration: <SellerGrowthIllustration />,
          mobileIllustration: <SellerGrowthIllustration compact />,
        };
      case 'register-seller':
        return {
          brandVariant: 'seller' as const,
          brandSub: isBn ? 'সেলার প্যানেল' : 'Seller Panel',
          welcomeTitle: isBn ? 'মার্চেন্ট হোন!' : 'Become a Seller!',
          welcomeSub: isBn
            ? 'আপনার স্টোরের আবেদন জমা দিন এবং সারা বাংলাদেশে বিক্রি করুন।'
            : 'Apply to open your store and grow across Bangladesh.',
          formHeading: isBn ? 'সেলার আবেদন' : 'Seller Application',
          formSub: isBn ? 'নতুন সেলার স্টোরের তথ্য দিন' : 'Complete your seller store details',
          illustration: <SellerGrowthIllustration />,
          mobileIllustration: <SellerGrowthIllustration compact />,
        };
      case 'admin':
        return {
          brandVariant: 'admin' as const,
          brandSub: isBn ? 'অ্যাডমিন প্যানেল' : 'Admin Panel',
          welcomeTitle: adminSetupView
            ? isBn ? 'প্রাইমারি অ্যাডমিন সেটআপ' : 'Initialize Primary Admin'
            : isBn ? 'অ্যাডমিন অ্যাক্সেস' : 'Admin Access',
          welcomeSub: adminSetupView
            ? isBn
              ? 'আপনার অ্যাডমিন Gmail, শক্তিশালী পাসওয়ার্ড এবং পাসকোড দিয়ে সুপার অ্যাডমিন চালু করুন।'
              : 'Configure your Primary Super Admin account with Email, Password, and Admin Passcode.'
            : isBn
            ? 'অ্যাডমিন Gmail, পাসওয়ার্ড এবং পাসকোড যাচাইয়ের মাধ্যমে নিরাপদ প্রবেশ।'
            : 'Strict 3-factor verification (Email + Password + Admin Passcode) for administrators.',
          formHeading: adminSetupView
            ? isBn ? 'অ্যাডমিন সেটআপ' : 'Primary Admin Setup'
            : isBn ? 'অ্যাডমিন লগইন' : 'Admin Login',
          formSub: adminSetupView
            ? isBn ? 'নিরাপদ সুপার অ্যাডমিন অ্যাকাউন্ট তৈরি করুন' : 'Verify server Admin Passcode and set your Admin credentials'
            : isBn ? 'অ্যাডমিন Gmail, পাসওয়ার্ড ও পাসকোড দিন' : 'Enter your Admin Email, Password, and Admin Passcode',
          illustration: <AdminSecurityIllustration />,
          mobileIllustration: <AdminSecurityIllustration compact />,
        };
      case 'forgot':
        return {
          brandVariant: forgotOrigin === 'seller-login' ? ('seller' as const) : ('customer' as const),
          brandSub: forgotOrigin === 'seller-login' ? 'Seller Panel' : siteTagline,
          welcomeTitle: isBn ? 'অ্যাকাউন্ট পুনরুদ্ধার' : 'Reset Access',
          welcomeSub: isBn
            ? 'সাপোর্ট প্রদত্ত এককালীন রিসেট কোড দিয়ে পাসওয়ার্ড আপডেট করুন।'
            : 'Set a new password securely using your verified reset code.',
          formHeading: isBn ? 'পাসওয়ার্ড রিসেট' : 'Reset Password',
          formSub: isBn ? 'নিরাপদে নতুন পাসওয়ার্ড সেট করুন' : 'Enter your email and reset code',
          illustration: <CustomerLoginIllustration />,
          mobileIllustration: <CustomerLoginIllustration compact />,
        };
      case 'login':
      default:
        return {
          brandVariant: 'customer' as const,
          brandSub: siteTagline,
          welcomeTitle: isBn ? 'স্বাগতম!' : 'Welcome Back!',
          welcomeSub: isBn
            ? 'আপনার অ্যাকাউন্টে সাইন ইন করুন এবং কেনাকাটা চালিয়ে যান।'
            : 'Sign in to your account and continue your journey.',
          formHeading: isBn ? 'লগইন' : 'Login',
          formSub: isBn ? 'লগইন করতে আপনার তথ্য দিন' : 'Enter your details to login',
          illustration: <CustomerLoginIllustration />,
          mobileIllustration: <CustomerLoginIllustration compact />,
        };
    }
  })();

  const inputWrapCls =
    'relative flex items-center rounded-xl border border-[#DCE4F5] dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800/80 transition-all focus-within:bg-white dark:focus-within:bg-slate-800 focus-within:border-[#0645D9] focus-within:ring-3 focus-within:ring-[#0645D9]/15';
  const inputFieldCls =
    'w-full min-h-[46px] bg-transparent pl-10 pr-3.5 text-sm text-[#111827] dark:text-slate-100 placeholder:text-[#6B7280] dark:placeholder:text-slate-400 focus:outline-none';

  const cardInner = (
    <div
      className="animate-nx-scale-in relative w-full max-w-[920px] rounded-[26px] sm:rounded-[30px] bg-white dark:bg-slate-900 shadow-[0_28px_72px_rgba(6,27,89,0.34)] border border-white/60 dark:border-slate-800 overflow-hidden flex flex-col md:flex-row"
      onClick={(e) => e.stopPropagation()}
    >
      {/* Close button for modal OR Back button for page */}
      {variant === 'modal' && onClose && (
        <button
          type="button"
          onClick={() => {
            if (!submittingRef.current && !loading && !successDone) onClose();
          }}
          disabled={loading || successDone}
          aria-label="Close authentication dialog"
          className="absolute top-3.5 right-3.5 z-30 w-9 h-9 rounded-full bg-white/90 md:bg-slate-100 dark:bg-slate-800 text-[#111827] dark:text-slate-200 hover:bg-[#F5F8FF] hover:text-[#0645D9] flex items-center justify-center shadow-xs transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <X className="w-4 h-4" />
        </button>
      )}

      {/* LEFT / TOP CURVED BLUE WELCOME PANEL */}
      <div className="relative md:w-[46%] shrink-0 bg-gradient-to-br from-[#061B59] via-[#0645D9] to-[#0875FF] text-white overflow-hidden">
        {/* Flowing Layered Curved Blobs inside the blue panel */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-16 w-72 h-72 rounded-full bg-[#38BDF8]/20 blur-xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-24 -left-16 w-80 h-80 rounded-full bg-[#061B59]/55"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-1/3 left-1/4 w-64 h-64 rounded-full bg-[#0875FF]/35 blur-2xl"
        />

        {/* Desktop Organic S-Curve Edge joining White Panel */}
        <svg
          aria-hidden="true"
          viewBox="0 0 100 600"
          preserveAspectRatio="none"
          className="hidden md:block absolute top-0 right-[-1px] h-full w-16 lg:w-20 z-20 pointer-events-none text-white dark:text-slate-900"
        >
          <path
            d="M100 0H54C20 110 88 215 62 340C38 455 18 525 58 600H100V0Z"
            fill="currentColor"
          />
        </svg>

        {/* Mobile Bottom Curve Wave joining White Form */}
        <svg
          aria-hidden="true"
          viewBox="0 0 400 36"
          preserveAspectRatio="none"
          className="md:hidden absolute bottom-[-1px] left-0 w-full h-7 z-20 pointer-events-none text-white dark:text-slate-900"
        >
          <path
            d="M0 14C95 36 275 0 400 22V36H0V14Z"
            fill="currentColor"
          />
        </svg>

        <div className="relative z-10 h-full px-6 pt-6 pb-9 md:px-8 md:py-9 lg:px-10 flex flex-col justify-between gap-4 md:gap-6">
          <div className="space-y-4 sm:space-y-6 pr-8 md:pr-6">
            {variant === 'page' && onBackToStore && (
              <button
                type="button"
                onClick={onBackToStore}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-semibold backdrop-blur-xs transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{isBn ? 'মার্কেটপ্লেসে ফিরুন' : 'Back to Marketplace'}</span>
              </button>
            )}

            <NexoraAuthBrandLockup
              variant={panelMeta.brandVariant}
              subtitle={panelMeta.brandSub}
              siteName={siteName}
            />

            <div
              key={`welcome-${mode}`}
              className="animate-nx-fade-up space-y-1.5 max-w-[260px] sm:max-w-[290px]"
            >
              <h2 className="font-display font-extrabold text-2xl sm:text-[29px] leading-tight tracking-tight text-white">
                {panelMeta.welcomeTitle}
              </h2>
              <p className="text-xs sm:text-sm text-blue-100/90 leading-relaxed">
                {panelMeta.welcomeSub}
              </p>
            </div>
          </div>

          {/* Floating 3D Illustration */}
          <div
            key={`art-${mode}`}
            className="animate-nx-scale-in md:pr-8"
          >
            <div className="hidden md:block">{panelMeta.illustration}</div>
            <div className="md:hidden">{panelMeta.mobileIllustration}</div>
          </div>
        </div>
      </div>

      {/* RIGHT / BOTTOM WHITE FORM PANEL */}
      <div className="md:w-[54%] bg-white dark:bg-slate-900 px-5 py-6 sm:px-8 sm:py-8 lg:px-11 lg:py-10 flex flex-col justify-center">
        <div
          key={`form-${mode}`}
          className="animate-nx-fade-up w-full max-w-[390px] mx-auto"
        >
            {/* Form Heading */}
            <div className="mb-5 sm:mb-6">
              <h1
                id="nexora-auth-heading"
                className="font-display font-extrabold text-2xl sm:text-[28px] tracking-tight text-[#111827] dark:text-white leading-tight"
              >
                {panelMeta.formHeading}
              </h1>
              <p className="text-sm text-[#4B5563] dark:text-slate-400 mt-1">{panelMeta.formSub}</p>
            </div>

            {/* Alerts */}
            {successDone && (
              <div
                className="animate-nx-fade-up mb-4 flex items-center gap-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 px-3.5 py-2.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{isBn ? 'সফলভাবে সাইন ইন সম্পন্ন হয়েছে!' : 'Authenticated! Redirecting...'}</span>
              </div>
            )}
            {info && !successDone && (
              <div
                className="animate-nx-fade-up mb-4 flex items-center gap-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 px-3.5 py-2.5 text-xs font-medium text-emerald-800 dark:text-emerald-300"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{info}</span>
              </div>
            )}
            {accessNotice && !error && !info && !successDone && (
              <div
                className="animate-nx-fade-up mb-4 flex items-start gap-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 px-3.5 py-2.5 text-xs font-medium text-amber-800 dark:text-amber-200"
              >
                <Shield className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{accessNotice}</span>
              </div>
            )}
            {error && (
              <div
                role="alert"
                className="animate-nx-fade-up mb-4 flex items-start gap-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:text-rose-300"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {regClosed && (
              <p className="mb-4 text-xs bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200 rounded-xl p-3">
                {isBn
                  ? 'নতুন নিবন্ধন সাময়িকভাবে অ্যাডমিনিস্ট্রেশন কর্তৃক স্থগিত রয়েছে।'
                  : 'New registration for this role is temporarily paused by marketplace administration.'}
              </p>
            )}

            <form onSubmit={submitForm} className="space-y-3.5">
              <>
                  {/* Full Name (Customer Register, Seller Apply & Admin Primary Setup) */}
                  {(mode === 'register-customer' || mode === 'register-seller' || (mode === 'admin' && adminSetupView)) && (
                    <div>
                      <label htmlFor="nx-auth-name" className="sr-only">
                        Full Name
                      </label>
                      <div className={inputWrapCls}>
                        <UserIcon className="w-4 h-4 text-[#0645D9] dark:text-blue-400 absolute left-3.5 pointer-events-none" />
                        <input
                          id="nx-auth-name"
                          type="text"
                          required
                          autoComplete="name"
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          placeholder={mode === 'admin' ? (isBn ? 'অ্যাডমিনের পূর্ণ নাম' : 'Super Admin Full Name') : isBn ? 'পূর্ণ নাম' : 'Full Name'}
                          className={inputFieldCls}
                        />
                      </div>
                    </div>
                  )}

                  {/* Identifier / Email Field (All Login/Register Modes including 3-Factor Admin Login) */}
                  <div>
                    <label htmlFor="nx-auth-identifier" className="sr-only">
                      {mode === 'login'
                        ? 'Email or Username'
                        : mode === 'seller-login'
                        ? 'Seller Email or Store Username'
                        : mode === 'admin'
                        ? 'Admin Email (Gmail)'
                        : 'Email Address'}
                    </label>
                    <div className={inputWrapCls}>
                      {mode === 'register-customer' || mode === 'register-seller' || mode === 'forgot' || mode === 'admin' ? (
                        <Mail className="w-4 h-4 text-[#0645D9] dark:text-blue-400 absolute left-3.5 pointer-events-none" />
                      ) : (
                        <UserIcon className="w-4 h-4 text-[#0645D9] dark:text-blue-400 absolute left-3.5 pointer-events-none" />
                      )}
                      <input
                        id="nx-auth-identifier"
                        type={
                          mode === 'register-customer' || mode === 'register-seller' || mode === 'forgot' || mode === 'admin'
                            ? 'email'
                            : 'text'
                        }
                        required
                        autoComplete={mode === 'login' || mode === 'seller-login' ? 'username' : 'email'}
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                        placeholder={
                          mode === 'admin'
                            ? isBn ? 'অ্যাডমিন Gmail (যেমন admin@gmail.com)' : 'Admin Gmail (e.g. admin@gmail.com)'
                            : mode === 'login'
                            ? isBn ? 'ইমেইল বা ইউজারনেম' : 'Email or Username'
                            : mode === 'seller-login'
                            ? isBn ? 'সেলার ইমেইল / স্টোর ইউজারনেম' : 'Seller Email / Username'
                            : isBn ? 'ইমেইল ঠিকানা' : 'Email Address'
                        }
                        className={inputFieldCls}
                      />
                    </div>
                  </div>

                  {/* Bangladesh Phone (Registration & Seller Application) */}
                  {(mode === 'register-customer' || mode === 'register-seller') && (
                    <div>
                      <label htmlFor="nx-auth-phone" className="sr-only">
                        Phone Number
                      </label>
                      <div className={inputWrapCls}>
                        <Phone className="w-4 h-4 text-[#0645D9] dark:text-blue-400 absolute left-3.5 pointer-events-none" />
                        <input
                          id="nx-auth-phone"
                          type="tel"
                          required
                          autoComplete="tel"
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          placeholder={isBn ? 'ফোন নম্বর (017XXXXXXXX)' : 'Phone Number (017XXXXXXXX)'}
                          className={`${inputFieldCls} tabular-nums`}
                        />
                      </div>
                    </div>
                  )}

                  {/* Seller Application Fields */}
                  {mode === 'register-seller' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="nx-store-name" className="sr-only">
                          Store Name
                        </label>
                        <div className={inputWrapCls}>
                          <Store className="w-4 h-4 text-[#0645D9] dark:text-blue-400 absolute left-3.5 pointer-events-none" />
                          <input
                            id="nx-store-name"
                            type="text"
                            required
                            value={storeName}
                            onChange={(e) => setStoreName(e.target.value)}
                            placeholder={isBn ? 'স্টোর / প্রতিষ্ঠানের নাম' : 'Store / Business Name'}
                            className={inputFieldCls}
                          />
                        </div>
                      </div>
                      <div>
                        <label htmlFor="nx-store-division" className="sr-only">
                          Division
                        </label>
                        <div className={inputWrapCls}>
                          <MapPin className="w-4 h-4 text-[#0645D9] dark:text-blue-400 absolute left-3.5 pointer-events-none" />
                          <select
                            id="nx-store-division"
                            value={division}
                            onChange={(e) => setDivision(e.target.value)}
                            className={`${inputFieldCls} pr-3 cursor-pointer`}
                          >
                            {BD_DIVISIONS.map((d) => (
                              <option key={d} value={d} className="bg-white dark:bg-slate-900">
                                {d}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                      <div className="sm:col-span-2">
                        <label htmlFor="nx-store-desc" className="sr-only">
                          Store Description
                        </label>
                        <div className={inputWrapCls}>
                          <Store className="w-4 h-4 text-[#0645D9] dark:text-blue-400 absolute left-3.5 pointer-events-none" />
                          <input
                            id="nx-store-desc"
                            type="text"
                            value={storeDescription}
                            onChange={(e) => setStoreDescription(e.target.value)}
                            placeholder={isBn ? 'স্টোরের সংক্ষিপ্ত বিবরণ (ঐচ্ছিক)' : 'What products will you sell? (optional)'}
                            className={inputFieldCls}
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Reset Code (Forgot Password Mode) */}
                  {mode === 'forgot' && (
                    <div>
                      <label htmlFor="nx-reset-code" className="sr-only">
                        Single-Use Reset Code
                      </label>
                      <div className={inputWrapCls}>
                        <KeyRound className="w-4 h-4 text-[#0645D9] dark:text-blue-400 absolute left-3.5 pointer-events-none" />
                        <input
                          id="nx-reset-code"
                          type="text"
                          required
                          value={resetCode}
                          onChange={(e) => setResetCode(e.target.value.toUpperCase())}
                          placeholder={isBn ? 'সাপোর্ট থেকে প্রাপ্ত রিসেট কোড' : '10-character Reset Code (from Support)'}
                          className={`${inputFieldCls} font-mono uppercase`}
                        />
                      </div>
                    </div>
                  )}

                  {/* Password Field (All Login/Register Modes including 3-Factor Admin Login) */}
                  <div>
                    <label htmlFor="nx-auth-password" className="sr-only">
                      Password
                    </label>
                    <div className={inputWrapCls}>
                      <Lock className="w-4 h-4 text-[#0645D9] dark:text-blue-400 absolute left-3.5 pointer-events-none" />
                      <input
                        id="nx-auth-password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={
                          mode === 'login' || mode === 'seller-login' || (mode === 'admin' && !adminSetupView)
                            ? 1
                            : mode === 'admin'
                            ? 8
                            : 6
                        }
                        autoComplete={
                          mode === 'register-customer' ||
                          mode === 'register-seller' ||
                          mode === 'forgot' ||
                          (mode === 'admin' && adminSetupView)
                            ? 'new-password'
                            : 'current-password'
                        }
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={
                          mode === 'forgot'
                            ? isBn ? 'নতুন পাসওয়ার্ড' : 'New Password'
                            : mode === 'admin' && adminSetupView
                            ? isBn ? 'অ্যাডমিন পাসওয়ার্ড সেট করুন (৮+ অক্ষর)' : 'Set Admin Password (8+ chars)'
                            : mode === 'admin'
                            ? isBn ? 'অ্যাডমিন পাসওয়ার্ড' : 'Admin Password'
                            : isBn ? 'পাসওয়ার্ড' : 'Password'
                        }
                        className={`${inputFieldCls} pr-11`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2.5 p-1.5 rounded-lg text-[#6B7280] hover:text-[#111827] dark:text-slate-400 dark:hover:text-white cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>

                    {/* Password Strength Indicator */}
                    {(mode === 'register-customer' ||
                      mode === 'register-seller' ||
                      mode === 'forgot' ||
                      (mode === 'admin' && adminSetupView)) &&
                      password.length > 0 && (
                        <div className="mt-2 space-y-1">
                          <div className="grid grid-cols-4 gap-1.5" aria-hidden="true">
                            {[1, 2, 3, 4].map((level) => (
                              <div
                                key={level}
                                className={`h-1.5 rounded-full transition-colors duration-200 ${
                                  pwStrength.score >= level ? pwStrength.barColor : 'bg-slate-200 dark:bg-slate-700'
                                }`}
                              />
                            ))}
                          </div>
                          <p className={`text-[11px] font-medium ${pwStrength.textColor}`}>
                            {isBn ? pwStrength.labelBn : pwStrength.labelEn}
                          </p>
                        </div>
                      )}
                  </div>

                  {/* Confirm Password Field */}
                  {(mode === 'register-customer' ||
                    mode === 'register-seller' ||
                    mode === 'forgot' ||
                    (mode === 'admin' && adminSetupView)) && (
                    <div>
                      <label htmlFor="nx-auth-confirm-password" className="sr-only">
                        Confirm Password
                      </label>
                      <div className={inputWrapCls}>
                        <Lock className="w-4 h-4 text-[#0645D9] dark:text-blue-400 absolute left-3.5 pointer-events-none" />
                        <input
                          id="nx-auth-confirm-password"
                          type={showConfirmPassword ? 'text' : 'password'}
                          required
                          autoComplete="new-password"
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          placeholder={isBn ? 'কনফার্ম পাসওয়ার্ড' : 'Confirm Password'}
                          className={`${inputFieldCls} pr-11`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowConfirmPassword((v) => !v)}
                          aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                          className="absolute right-2.5 p-1.5 rounded-lg text-[#6B7280] hover:text-[#111827] dark:text-slate-400 dark:hover:text-white cursor-pointer"
                        >
                          {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                      {confirmPassword && confirmPassword !== password && (
                        <p className="mt-1 text-[11px] font-medium text-rose-600 dark:text-rose-400">
                          {isBn ? 'পাসওয়ার্ড মিলছে না' : 'Passwords do not match'}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Admin Passcode Field (3-Factor Admin Login & Setup) */}
                  {mode === 'admin' && (
                    <div>
                      <label htmlFor="nx-admin-passcode" className="sr-only">
                        Admin Passcode
                      </label>
                      <div className={inputWrapCls}>
                        <KeyRound className="w-4 h-4 text-[#0645D9] dark:text-blue-400 absolute left-3.5 pointer-events-none" />
                        <input
                          id="nx-admin-passcode"
                          type={showPasscode ? 'text' : 'password'}
                          required
                          autoComplete="one-time-code"
                          value={passcode}
                          onChange={(e) => setPasscode(e.target.value)}
                          placeholder={
                            adminSetupView && !adminHasEnvPasscode
                              ? isBn
                                ? 'মাস্টার পাসকোড সেট করুন (৮+ অক্ষর)'
                                : 'Create Admin Passcode (8+ chars)'
                              : adminSetupView
                              ? isBn
                                ? 'সার্ভারের ADMIN_PASSCODE দিন'
                                : 'Server ADMIN_PASSCODE'
                              : isBn
                              ? 'অ্যাডমিন পাসকোড'
                              : 'Admin Passcode'
                          }
                          className={`${inputFieldCls} pr-11`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowPasscode((v) => !v)}
                          aria-label={showPasscode ? 'Hide passcode' : 'Show passcode'}
                          className="absolute right-2.5 p-1.5 rounded-lg text-[#6B7280] hover:text-[#111827] dark:text-slate-400 dark:hover:text-white cursor-pointer"
                        >
                          {showPasscode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Remember Me + Forgot Password Row */}
                  {(mode === 'login' || mode === 'seller-login' || (mode === 'admin' && !adminSetupView)) && (
                    <div className="flex items-center justify-between gap-2 pt-0.5 text-xs">
                      <label className="inline-flex items-center gap-2 cursor-pointer text-[#4B5563] dark:text-slate-300 select-none">
                        <input
                          type="checkbox"
                          checked={rememberMe}
                          onChange={(e) => setRememberMe(e.target.checked)}
                          className="w-4 h-4 rounded border-slate-300 text-[#0645D9] focus:ring-[#0645D9] accent-[#0645D9] cursor-pointer"
                        />
                        <span>{isBn ? 'সেশন মনে রাখুন' : 'Keep me signed in'}</span>
                      </label>
                      {mode !== 'admin' && (
                        <button
                          type="button"
                          onClick={() => switchMode('forgot')}
                          className="font-semibold text-[#0645D9] dark:text-blue-400 hover:underline cursor-pointer"
                        >
                          {isBn ? 'পাসওয়ার্ড ভুলে গেছেন?' : 'Forgot Password?'}
                        </button>
                      )}
                    </div>
                  )}

                  {mode === 'admin' && (adminNeedsSetup || adminNeedsClaim) && (
                    <div className="text-[11px] text-[#4B5563] dark:text-slate-300 bg-[#F5F8FF] dark:bg-slate-800 border border-[#DCE4F5] dark:border-slate-700 rounded-xl p-2.5 flex items-center justify-between gap-2">
                      <span>
                        {adminSetupView
                          ? adminHasEnvPasscode
                            ? isBn
                              ? 'ADMIN_PASSCODE যাচাই করে প্রথম অ্যাডমিন অ্যাকাউন্ট তৈরি করুন।'
                              : 'Verify ADMIN_PASSCODE to register your Primary Admin Gmail & Password.'
                            : isBn
                            ? 'প্রথমবার সুপার অ্যাডমিন অ্যাকাউন্ট সেটআপ।'
                            : 'First-time Primary Super Admin initialization.'
                          : isBn
                          ? 'প্রাথমিক অ্যাডমিন অ্যাকাউন্ট এখনও তৈরি হয়নি?'
                          : 'Primary Admin account not initialized yet?'}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setAdminSetupView((v) => !v);
                          setError('');
                          setInfo('');
                        }}
                        className="font-bold text-[#0645D9] dark:text-blue-400 hover:underline shrink-0 cursor-pointer"
                      >
                        {adminSetupView
                          ? isBn ? 'লগইন করুন' : 'Admin Login'
                          : isBn ? 'সেটআপ করুন' : 'Setup Admin'}
                      </button>
                    </div>
                  )}

                  {slowNotice && loading && (
                    <p
                      role="status"
                      className="text-[11px] text-[#0645D9] dark:text-blue-300 bg-[#F5F8FF] dark:bg-slate-800/80 border border-[#DCE4F5] dark:border-slate-700 rounded-xl px-3 py-2 text-center"
                    >
                      {isBn
                        ? 'নিরাপদভাবে সংযোগ স্থাপন হচ্ছে — মোবাইল নেটওয়ার্কে একটু সময় লাগতে পারে...'
                        : 'Connecting securely — this can take a few extra seconds on mobile networks...'}
                    </p>
                  )}

                  {/* Primary Submit Button */}
                  <button
                    type="submit"
                    disabled={loading || successDone || regClosed}
                    className={`w-full min-h-[48px] rounded-xl text-white text-sm font-bold flex items-center justify-center gap-2 transition-all duration-150 hover:-translate-y-0.5 active:scale-[0.985] disabled:opacity-55 cursor-pointer ${
                      mode === 'admin'
                        ? 'bg-gradient-to-r from-[#061B59] via-[#0645D9] to-[#0875FF] shadow-[0_10px_24px_rgba(6,27,89,0.28)]'
                        : 'bg-gradient-to-r from-[#0645D9] to-[#0875FF] shadow-[0_10px_24px_rgba(6,69,217,0.28)]'
                    } hover:brightness-105`}
                  >
                    {loading ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : mode === 'register-customer' || mode === 'register-seller' ? (
                      <UserPlus className="w-4 h-4" />
                    ) : mode === 'seller-login' ? (
                      <Store className="w-4 h-4" />
                    ) : mode === 'admin' ? (
                      <ShieldCheck className="w-4 h-4" />
                    ) : (
                      <ArrowRight className="w-4 h-4" />
                    )}
                    <span>
                      {loading
                        ? isBn ? 'অপেক্ষা করুন...' : 'Signing in...'
                        : successDone
                        ? isBn ? 'সফল!' : 'Signed In'
                        : mode === 'login'
                        ? isBn ? 'লগইন' : 'Login'
                        : mode === 'register-customer'
                        ? isBn ? 'অ্যাকাউন্ট তৈরি করুন' : 'Create Account'
                        : mode === 'seller-login'
                        ? isBn ? 'সেলার হিসেবে লগইন' : 'Login as Seller'
                        : mode === 'register-seller'
                        ? isBn ? 'সেলার আবেদন জমা দিন' : 'Submit Seller Application'
                        : mode === 'forgot'
                        ? isBn ? 'পাসওয়ার্ড আপডেট করুন' : 'Update Password'
                        : adminSetupView
                        ? isBn ? 'প্রাইমারি অ্যাডমিন চালু করুন' : 'Initialize Primary Admin'
                        : isBn ? 'অ্যাডমিন হিসেবে লগইন' : 'Verify & Login as Admin'}
                    </span>
                  </button>

                  {/* Continue with Google (rendered ONLY if Google OAuth is actually configured) */}
                  {mode === 'login' && googleOAuthEnabled && (
                    <>
                      <div className="relative flex items-center py-1">
                        <div className="flex-1 border-t border-slate-200 dark:border-slate-700" />
                        <span className="px-3 text-xs text-[#6B7280] dark:text-slate-400">or</span>
                        <div className="flex-1 border-t border-slate-200 dark:border-slate-700" />
                      </div>
                      <a
                        href="/api/auth/google"
                        className="w-full min-h-[46px] rounded-xl border border-[#DCE4F5] dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-[#F5F8FF] dark:hover:bg-slate-700 text-sm font-semibold text-[#111827] dark:text-slate-100 flex items-center justify-center gap-2.5 transition-colors"
                      >
                        <svg viewBox="0 0 24 24" className="w-4 h-4" aria-hidden="true">
                          <path fill="#EA4335" d="M12 10.2v3.9h5.5c-.2 1.3-1.5 3.9-5.5 3.9-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.1.8 3.9 1.5l2.7-2.6C16.9 3.3 14.7 2.4 12 2.4 6.7 2.4 2.4 6.7 2.4 12s4.3 9.6 9.6 9.6c5.5 0 9.2-3.9 9.2-9.4 0-.6-.1-1.1-.2-1.6H12z" />
                        </svg>
                        <span>{isBn ? 'Google দিয়ে এগিয়ে যান' : 'Continue with Google'}</span>
                      </a>
                    </>
                  )}
                </>
            </form>

            {/* Bottom Navigation Links */}
            <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 text-center space-y-2">
              {mode === 'login' && allowCustomerReg && (
                <p className="text-xs text-[#4B5563] dark:text-slate-400">
                  {isBn ? 'অ্যাকাউন্ট নেই? ' : "Don't have an account? "}
                  <button
                    type="button"
                    onClick={() => switchMode('register-customer')}
                    className="font-bold text-[#0645D9] dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    {isBn ? 'রেজিস্টার' : 'Register'}
                  </button>
                </p>
              )}

              {mode === 'login' && (
                <p className="text-[11px] text-[#6B7280] dark:text-slate-400">
                  {isBn ? 'সেলার পোর্টালে যেতে চান? ' : 'Selling on NEXORA? '}
                  <button
                    type="button"
                    onClick={() => switchMode('seller-login')}
                    className="font-semibold text-[#0645D9] dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    {isBn ? 'সেলার লগইন' : 'Seller Login'}
                  </button>
                </p>
              )}

              {mode === 'login' && (
                <p className="text-[11px] text-[#6B7280] dark:text-slate-400">
                  {isBn ? 'মার্কেটপ্লেস অ্যাডমিন? ' : 'Marketplace Admin? '}
                  <button
                    type="button"
                    onClick={() => switchMode('admin')}
                    className="font-semibold text-[#061B59] dark:text-blue-300 hover:text-[#0645D9] hover:underline cursor-pointer inline-flex items-center gap-1"
                  >
                    <ShieldCheck className="w-3 h-3 inline" />
                    <span>{isBn ? 'অ্যাডমিন লগইন' : 'Admin Login'}</span>
                  </button>
                </p>
              )}

              {mode === 'register-customer' && (
                <p className="text-xs text-[#4B5563] dark:text-slate-400">
                  {isBn ? 'ইতিমধ্যেই অ্যাকাউন্ট আছে? ' : 'Already have an account? '}
                  <button
                    type="button"
                    onClick={() => switchMode('login')}
                    className="font-bold text-[#0645D9] dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    {isBn ? 'লগইন' : 'Login'}
                  </button>
                </p>
              )}

              {mode === 'seller-login' && allowSellerReg && (
                <p className="text-xs text-[#4B5563] dark:text-slate-400">
                  {isBn ? 'সেলার অ্যাকাউন্ট নেই? ' : "Don't have a seller account? "}
                  <button
                    type="button"
                    onClick={() => switchMode('register-seller')}
                    className="font-bold text-[#0645D9] dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    {isBn ? 'আবেদন করুন' : 'Apply Now'}
                  </button>
                </p>
              )}

              {mode === 'seller-login' && (
                <p className="text-[11px] text-[#6B7280] dark:text-slate-400">
                  {isBn ? 'ক্রেতা অ্যাকাউন্ট? ' : 'Shopping as a customer? '}
                  <button
                    type="button"
                    onClick={() => switchMode('login')}
                    className="font-semibold text-[#0645D9] dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    {isBn ? 'ক্রেতা লগইন' : 'Customer Login'}
                  </button>
                </p>
              )}

              {mode === 'register-seller' && (
                <p className="text-xs text-[#4B5563] dark:text-slate-400">
                  {isBn ? 'আগেই সেলার অ্যাকাউন্ট আছে? ' : 'Already have a seller account? '}
                  <button
                    type="button"
                    onClick={() => switchMode('seller-login')}
                    className="font-bold text-[#0645D9] dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    {isBn ? 'সেলার লগইন' : 'Login'}
                  </button>
                </p>
              )}

              {mode === 'forgot' && (
                <p className="text-xs text-[#4B5563] dark:text-slate-400">
                  <button
                    type="button"
                    onClick={() => switchMode(forgotOrigin)}
                    className="font-bold text-[#0645D9] dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    {isBn ? '← লগইনে ফিরে যান' : '← Back to Login'}
                  </button>
                </p>
              )}

              {mode === 'admin' && (
                <>
                  <p className="text-xs text-[#4B5563] dark:text-slate-400">
                    <button
                      type="button"
                      onClick={() => switchMode('login')}
                      className="font-semibold text-[#0645D9] dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      {isBn ? '← কাস্টমার লগইনে ফিরে যান' : '← Return to Customer Login'}
                    </button>
                  </p>
                  <p className="text-[11px] text-[#4B5563] dark:text-slate-400 flex items-center justify-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-[#0645D9] shrink-0" />
                    <span>
                      {isBn
                        ? 'সুরক্ষিত ৩-ধাপের অ্যাডমিন পোর্টাল · শুধুমাত্র অনুমোদিত কর্মীদের জন্য।'
                        : '3-Factor Protected Admin Portal · Email, Password & Passcode verified.'}
                    </span>
                  </p>
                </>
              )}
            </div>
        </div>
      </div>
    </div>
  );

  if (variant === 'page') {
    return (
      <div className="relative min-h-screen w-full overflow-x-clip bg-gradient-to-br from-[#04123D] via-[#061B59] to-[#0645D9] flex items-center justify-center px-3 py-6 sm:p-6 lg:p-10">
        {/* Ambient Glowing Background Circles */}
        <div
          aria-hidden="true"
          className="animate-pulse pointer-events-none fixed -top-28 -left-24 w-96 h-96 rounded-full bg-[#0875FF]/35 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="animate-pulse pointer-events-none fixed -bottom-32 -right-24 w-[28rem] h-[28rem] rounded-full bg-[#38BDF8]/25 blur-3xl"
        />

        <div className="relative z-10 w-full flex justify-center">{cardInner}</div>
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="nexora-auth-heading"
      className="fixed inset-0 z-50 bg-[#04123D]/72 backdrop-blur-md flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
      onClick={() => {
        if (!submittingRef.current && !loading && !successDone) onClose?.();
      }}
    >
      <div className="my-auto w-full flex justify-center">{cardInner}</div>
    </div>
  );
}
