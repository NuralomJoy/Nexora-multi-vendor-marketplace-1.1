import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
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
import { apiFetch, BD_DIVISIONS, normalizeBdPhoneInput, setAuthToken } from '../lib/api.ts';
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

const REMEMBER_EMAIL_KEY = 'nexora_remember_email';
const REMEMBER_ADMIN_KEY = 'nexora_remember_admin';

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
  const prefersReduced = useReducedMotion();
  const [mode, setMode] = useState<AuthExperienceMode>(initialMode);
  const [forgotOrigin, setForgotOrigin] = useState<'login' | 'seller-login' | 'admin'>('login');
  const [adminPasscodeMode, setAdminPasscodeMode] = useState(false);

  const readRemembered = (targetMode: AuthExperienceMode) => {
    try {
      return targetMode === 'admin'
        ? localStorage.getItem(REMEMBER_ADMIN_KEY) || ''
        : localStorage.getItem(REMEMBER_EMAIL_KEY) || '';
    } catch {
      return '';
    }
  };

  const [name, setName] = useState('');
  const [identifier, setIdentifier] = useState(() => readRemembered(initialMode));
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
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
  const [successDone, setSuccessDone] = useState(false);

  const allowCustomerReg = settings?.allow_customer_registration !== false;
  const allowSellerReg = settings?.seller_registration_enabled !== false;
  const siteName = settings?.site_name || 'NEXORA';
  const siteTagline = settings?.site_tagline || 'Shop Smart. Sell More. Grow Together.';
  const isBn = lang === 'bn';

  useEffect(() => {
    setMode(initialMode);
    setIdentifier(readRemembered(initialMode));
    setError('');
    setInfo('');
    setPassword('');
    setConfirmPassword('');
    setPasscode('');
    setResetCode('');
    setSuccessDone(false);
    setAdminPasscodeMode(false);
    setShowPassword(false);
    setShowConfirmPassword(false);
    setShowPasscode(false);
  }, [initialMode, open]);

  useEffect(() => {
    if (variant !== 'modal' || !open || !onClose) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [variant, open, onClose]);

  const pwStrength = useMemo(() => evaluatePasswordStrength(password), [password]);

  if (variant === 'modal' && !open) return null;

  const switchMode = (nextMode: AuthExperienceMode) => {
    if (nextMode === 'forgot' && (mode === 'login' || mode === 'seller-login' || mode === 'admin')) {
      setForgotOrigin(mode);
    }
    if (nextMode !== 'forgot') {
      setIdentifier(readRemembered(nextMode));
    }
    setMode(nextMode);
    setError('');
    setInfo('');
    setPassword('');
    setConfirmPassword('');
    setPasscode('');
    setResetCode('');
    setSuccessDone(false);
    setAdminPasscodeMode(false);
    setShowPassword(false);
    setShowConfirmPassword(false);
    setShowPasscode(false);
    if (variant === 'page' && onNavigateMode && nextMode !== 'forgot') {
      onNavigateMode(nextMode);
    }
  };

  const persistRememberedIdentifier = (idValue: string, targetPortal: 'standard' | 'admin' = 'standard') => {
    const key = targetPortal === 'admin' ? REMEMBER_ADMIN_KEY : REMEMBER_EMAIL_KEY;
    try {
      if (rememberMe && idValue.trim()) {
        localStorage.setItem(key, idValue.trim());
      } else {
        localStorage.removeItem(key);
      }
    } catch {
      // ignore storage availability errors
    }
  };

  const submitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');

    const cleanId = identifier.trim();

    if (mode === 'register-customer' || mode === 'register-seller' || (mode === 'admin' && adminNeedsClaim && !adminHasEnvPasscode)) {
      if (name.trim().length < 2) {
        setError(isBn ? 'কমপক্ষে ২ অক্ষরের পূর্ণ নাম দিন।' : 'Please enter your full name (at least 2 characters).');
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanId)) {
        setError(isBn ? 'সঠিক ইমেইল ঠিকানা দিন।' : 'Please enter a valid email address.');
        return;
      }
      if ((mode === 'register-customer' || mode === 'register-seller') && !isValidBangladeshPhoneInput(phone)) {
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

    if (mode === 'forgot') {
      if (forgotOrigin === 'admin') {
        return;
      }
      if (password.length < 6) {
        setError(isBn ? 'নতুন পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।' : 'New password must be at least 6 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError(isBn ? 'নতুন পাসওয়ার্ড দুটি মেলেনি।' : 'New password and Confirm Password do not match.');
        return;
      }
    }

    setLoading(true);
    try {
      if (mode === 'login') {
        const res = await apiFetch<{ user: User; token: string }>('/auth/login', {
          method: 'POST',
          body: JSON.stringify({
            email: cleanId,
            identifier: cleanId,
            password,
            rememberMe,
            portal: 'customer',
          }),
        });
        if (res.user.role === 'admin') {
          throw new Error(
            isBn
              ? 'অ্যাডমিন অ্যাকাউন্টের জন্য অ্যাডমিন লগইন ব্যবহার করুন।'
              : 'Administrator accounts must sign in through Admin Login.'
          );
        }
        persistRememberedIdentifier(cleanId, 'standard');
        setAuthToken(res.token);
        setSuccessDone(true);
        setTimeout(() => {
          onSuccess(res.user, res.token);
          onClose?.();
        }, 260);
      } else if (mode === 'seller-login') {
        const res = await apiFetch<{ user: User; token: string }>('/auth/login', {
          method: 'POST',
          body: JSON.stringify({
            email: cleanId,
            identifier: cleanId,
            password,
            rememberMe,
            portal: 'seller',
          }),
        });
        if (res.user.role !== 'seller') {
          throw new Error(
            isBn
              ? 'এই অ্যাকাউন্টটি সেলার স্টোর হিসেবে নিবন্ধিত নয়। ক্রেতা লগইন ব্যবহার করুন বা Apply Now থেকে আবেদন করুন।'
              : 'This account does not have a Seller store. Please use Customer Login or Apply Now as a Seller.'
          );
        }
        persistRememberedIdentifier(cleanId, 'standard');
        setAuthToken(res.token);
        setSuccessDone(true);
        setTimeout(() => {
          onSuccess(res.user, res.token);
          onClose?.();
        }, 260);
      } else if (mode === 'register-customer' || mode === 'register-seller') {
        const cleanPhone = normalizeBdPhoneInput(phone);
        const res = await apiFetch<{ user: User; token: string }>('/auth/register', {
          method: 'POST',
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
        persistRememberedIdentifier(cleanId, 'standard');
        setAuthToken(res.token);
        setSuccessDone(true);
        setTimeout(() => {
          onSuccess(res.user, res.token);
          onClose?.();
        }, 280);
      } else if (mode === 'forgot') {
        const res = await apiFetch<{ message: string }>('/auth/forgot-password', {
          method: 'POST',
          body: JSON.stringify({ email: cleanId, resetCode: resetCode.trim(), newPassword: password }),
        });
        setInfo(res.message);
        setResetCode('');
        setPassword('');
        setConfirmPassword('');
        setMode(forgotOrigin);
      } else if (mode === 'admin') {
        if (adminPasscodeMode && adminHasEnvPasscode) {
          const res = await apiFetch<{ user: User; token: string }>('/auth/admin-passcode-login', {
            method: 'POST',
            body: JSON.stringify({ passcode }),
          });
          setAuthToken(res.token);
          setSuccessDone(true);
          setTimeout(() => {
            onSuccess(res.user, res.token);
            onClose?.();
          }, 260);
        } else if (adminNeedsClaim && !adminHasEnvPasscode) {
          const res = await apiFetch<{ user: User; token: string }>('/auth/admin-claim', {
            method: 'POST',
            body: JSON.stringify({ name: name.trim(), email: cleanId, password }),
          });
          persistRememberedIdentifier(cleanId, 'admin');
          setAuthToken(res.token);
          setSuccessDone(true);
          setTimeout(() => {
            onSuccess(res.user, res.token);
            onClose?.();
          }, 260);
        } else {
          const res = await apiFetch<{ user: User; token: string }>('/auth/login', {
            method: 'POST',
            body: JSON.stringify({
              email: cleanId,
              identifier: cleanId,
              password,
              rememberMe,
              portal: 'admin',
            }),
          });
          if (res.user.role !== 'admin') {
            throw new Error(
              isBn
                ? 'এই অ্যাকাউন্টে অ্যাডমিনিস্ট্রেটর অ্যাক্সেস নেই।'
                : 'This account does not have Administrator privileges.'
            );
          }
          persistRememberedIdentifier(cleanId, 'admin');
          setAuthToken(res.token);
          setSuccessDone(true);
          setTimeout(() => {
            onSuccess(res.user, res.token);
            onClose?.();
          }, 260);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : isBn ? 'প্রমাণীকরণ ব্যর্থ হয়েছে।' : 'Authentication failed.');
    } finally {
      setLoading(false);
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
          welcomeTitle: isBn ? 'অ্যাডমিন অ্যাক্সেস' : 'Admin Access',
          welcomeSub: isBn
            ? 'শুধুমাত্র অনুমোদিত অ্যাডমিনিস্ট্রেটরদের জন্য সুরক্ষিত লগইন।'
            : 'Secure role-verified login for marketplace administrators only.',
          formHeading: adminNeedsClaim && !adminHasEnvPasscode ? (isBn ? 'অ্যাডমিন সেটআপ' : 'Claim Admin') : isBn ? 'অ্যাডমিন লগইন' : 'Admin Login',
          formSub:
            adminPasscodeMode && adminHasEnvPasscode
              ? isBn ? 'সার্ভার অ্যাডমিন পাসকোড লিখুন' : 'Enter server administrator passcode'
              : adminNeedsClaim && !adminHasEnvPasscode
              ? isBn ? 'প্রাথমিক অ্যাডমিন অ্যাকাউন্ট তৈরি করুন' : 'Set up your primary administrator credentials'
              : isBn ? 'অ্যাডমিন ইমেইল বা ইউজারনেম এবং পাসওয়ার্ড দিন' : 'Enter administrator email or username & password',
          illustration: <AdminSecurityIllustration />,
          mobileIllustration: <AdminSecurityIllustration compact />,
        };
      case 'forgot':
        return {
          brandVariant:
            forgotOrigin === 'seller-login'
              ? ('seller' as const)
              : forgotOrigin === 'admin'
              ? ('admin' as const)
              : ('customer' as const),
          brandSub:
            forgotOrigin === 'seller-login'
              ? 'Seller Panel'
              : forgotOrigin === 'admin'
              ? 'Admin Panel'
              : siteTagline,
          welcomeTitle:
            forgotOrigin === 'admin'
              ? isBn ? 'অ্যাডমিন পুনরুদ্ধার' : 'Admin Recovery'
              : isBn ? 'অ্যাকাউন্ট পুনরুদ্ধার' : 'Reset Access',
          welcomeSub:
            forgotOrigin === 'admin'
              ? isBn
                ? 'সুরক্ষার জন্য অ্যাডমিন পাসওয়ার্ড পাবলিক রিসেটের মাধ্যমে পরিবর্তন করা যায় না।'
                : 'For marketplace security, administrator passwords cannot be reset publicly.'
              : isBn
              ? 'সাপোর্ট প্রদত্ত এককালীন রিসেট কোড দিয়ে পাসওয়ার্ড আপডেট করুন।'
              : 'Set a new password securely using your verified reset code.',
          formHeading:
            forgotOrigin === 'admin'
              ? isBn ? 'অ্যাডমিন পাসওয়ার্ড সহায়তা' : 'Admin Credential Recovery'
              : isBn ? 'পাসওয়ার্ড রিসেট' : 'Reset Password',
          formSub:
            forgotOrigin === 'admin'
              ? isBn ? 'অনুমোদিত অ্যাডমিন পুনরুদ্ধার পদ্ধতি' : 'Authorized administrator recovery options'
              : isBn ? 'নিরাপদে নতুন পাসওয়ার্ড সেট করুন' : 'Enter your email and reset code',
          illustration: forgotOrigin === 'admin' ? <AdminSecurityIllustration /> : <CustomerLoginIllustration />,
          mobileIllustration: forgotOrigin === 'admin' ? <AdminSecurityIllustration compact /> : <CustomerLoginIllustration compact />,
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
    <motion.div
      initial={prefersReduced ? false : { opacity: 0, y: 14, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
      className="relative w-full max-w-[920px] rounded-[26px] sm:rounded-[30px] bg-white dark:bg-slate-900 shadow-[0_28px_72px_rgba(6,27,89,0.34)] border border-white/60 dark:border-slate-800 overflow-hidden flex flex-col md:flex-row"
      onClick={(e) => e.stopPropagation()}
    >
      {/* Close button for modal OR Back button for page */}
      {variant === 'modal' && onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label="Close authentication dialog"
          className="absolute top-3.5 right-3.5 z-30 w-9 h-9 rounded-full bg-white/90 md:bg-slate-100 dark:bg-slate-800 text-[#111827] dark:text-slate-200 hover:bg-[#F5F8FF] hover:text-[#0645D9] flex items-center justify-center shadow-xs transition-colors cursor-pointer"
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

            <AnimatePresence mode="wait">
              <motion.div
                key={`welcome-${mode}`}
                initial={prefersReduced ? false : { opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={prefersReduced ? undefined : { opacity: 0, x: 8 }}
                transition={{ duration: 0.22 }}
                className="space-y-1.5 max-w-[260px] sm:max-w-[290px]"
              >
                <h2 className="font-display font-extrabold text-2xl sm:text-[29px] leading-tight tracking-tight text-white">
                  {panelMeta.welcomeTitle}
                </h2>
                <p className="text-xs sm:text-sm text-blue-100/90 leading-relaxed">
                  {panelMeta.welcomeSub}
                </p>
              </motion.div>
            </AnimatePresence>
          </div>

          {/* Floating 3D Illustration */}
          <AnimatePresence mode="wait">
            <motion.div
              key={`art-${mode}`}
              initial={prefersReduced ? false : { opacity: 0, scale: 0.92 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={prefersReduced ? undefined : { opacity: 0, scale: 0.94 }}
              transition={{ duration: 0.26, ease: [0.16, 1, 0.3, 1] }}
              className="md:pr-8"
            >
              <div className="hidden md:block">{panelMeta.illustration}</div>
              <div className="md:hidden">{panelMeta.mobileIllustration}</div>
            </motion.div>
          </AnimatePresence>
        </div>
      </div>

      {/* RIGHT / BOTTOM WHITE FORM PANEL */}
      <div className="md:w-[54%] bg-white dark:bg-slate-900 px-5 py-6 sm:px-8 sm:py-8 lg:px-11 lg:py-10 flex flex-col justify-center">
        <AnimatePresence mode="wait">
          <motion.div
            key={`form-${mode}-${adminPasscodeMode ? 'passcode' : 'std'}`}
            initial={prefersReduced ? false : { opacity: 0, x: 12 }}
            animate={{ opacity: 1, x: 0 }}
            exit={prefersReduced ? undefined : { opacity: 0, x: -10 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="w-full max-w-[390px] mx-auto"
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
            <AnimatePresence>
              {successDone && (
                <motion.div
                  initial={prefersReduced ? false : { opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="mb-4 flex items-center gap-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 px-3.5 py-2.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300"
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{isBn ? 'সফলভাবে সাইন ইন সম্পন্ন হয়েছে!' : 'Authenticated! Redirecting...'}</span>
                </motion.div>
              )}
              {info && !successDone && (
                <motion.div
                  initial={prefersReduced ? false : { opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="mb-4 flex items-center gap-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 px-3.5 py-2.5 text-xs font-medium text-emerald-800 dark:text-emerald-300"
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{info}</span>
                </motion.div>
              )}
              {accessNotice && !error && !info && !successDone && (
                <motion.div
                  initial={prefersReduced ? false : { opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="mb-4 flex items-start gap-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 px-3.5 py-2.5 text-xs font-medium text-amber-800 dark:text-amber-200"
                >
                  <Shield className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{accessNotice}</span>
                </motion.div>
              )}
              {error && (
                <motion.div
                  role="alert"
                  initial={prefersReduced ? false : { opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className="mb-4 flex items-start gap-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:text-rose-300"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </motion.div>
              )}
            </AnimatePresence>

            {regClosed && (
              <p className="mb-4 text-xs bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200 rounded-xl p-3">
                {isBn
                  ? 'নতুন নিবন্ধন সাময়িকভাবে অ্যাডমিনিস্ট্রেশন কর্তৃক স্থগিত রয়েছে।'
                  : 'New registration for this role is temporarily paused by marketplace administration.'}
              </p>
            )}

            <form onSubmit={submitForm} className="space-y-3.5">
              {/* ADMIN PASSCODE MODE (Optional secondary flow when ADMIN_PASSCODE env var is set) */}
              {mode === 'admin' && adminHasEnvPasscode && adminPasscodeMode ? (
                <>
                  <div>
                    <label htmlFor="nx-admin-passcode" className="sr-only">
                      Admin Passcode
                    </label>
                    <div className={inputWrapCls}>
                      <Shield className="w-4 h-4 text-[#0645D9] dark:text-blue-400 absolute left-3.5 pointer-events-none" />
                      <input
                        id="nx-admin-passcode"
                        type={showPasscode ? 'text' : 'password'}
                        required
                        autoComplete="current-password"
                        value={passcode}
                        onChange={(e) => setPasscode(e.target.value)}
                        placeholder={isBn ? 'অ্যাডমিন পাসকোড' : 'Admin Passcode'}
                        className={`${inputFieldCls} pr-11`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPasscode((v) => !v)}
                        aria-label={showPasscode ? 'Hide admin passcode' : 'Show admin passcode'}
                        className="absolute right-2.5 p-1.5 rounded-lg text-[#6B7280] hover:text-[#111827] dark:text-slate-400 dark:hover:text-white cursor-pointer"
                      >
                        {showPasscode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <motion.button
                    type="submit"
                    disabled={loading}
                    whileHover={prefersReduced ? undefined : { y: -1 }}
                    whileTap={prefersReduced ? undefined : { scale: 0.985 }}
                    className="w-full min-h-[48px] rounded-xl bg-gradient-to-r from-[#061B59] via-[#0645D9] to-[#0875FF] hover:brightness-110 disabled:opacity-60 text-white text-sm font-bold shadow-[0_10px_24px_rgba(6,27,89,0.28)] flex items-center justify-center gap-2 transition-all cursor-pointer"
                  >
                    {loading ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <ShieldCheck className="w-4 h-4" />
                    )}
                    <span>{loading ? (isBn ? 'যাচাই হচ্ছে...' : 'Verifying...') : isBn ? 'অ্যাডমিন হিসেবে লগইন করুন' : 'Login as Admin'}</span>
                  </motion.button>

                  <div className="pt-1 text-center space-y-2">
                    <p className="text-[11px] text-[#4B5563] dark:text-slate-400 leading-relaxed flex items-center justify-center gap-1.5">
                      <Lock className="w-3.5 h-3.5 text-[#0645D9] dark:text-blue-400 shrink-0" />
                      <span>
                        {isBn
                          ? 'সার্ভার-সাইড ক্রিপ্টোগ্রাফিক ভেরিফিকেশন দ্বারা সুরক্ষিত।'
                          : 'Protected by server-side cryptographic verification.'}
                      </span>
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setAdminPasscodeMode(false);
                        setError('');
                      }}
                      className="text-xs font-semibold text-[#0645D9] dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      {isBn ? '← ইমেইল বা ইউজারনেম দিয়ে অ্যাডমিন লগইন' : '← Sign in with Admin Email or Username'}
                    </button>
                  </div>
                </>
              ) : mode === 'forgot' && forgotOrigin === 'admin' ? (
                <div className="space-y-3.5">
                  <div className="rounded-2xl bg-[#F5F8FF] dark:bg-slate-800/80 border border-[#DCE4F5] dark:border-slate-700 p-4 space-y-2 text-xs text-[#4B5563] dark:text-slate-300 leading-relaxed">
                    <p className="font-bold text-[#071B42] dark:text-white flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-[#0645D9] dark:text-blue-400 shrink-0" />
                      <span>
                        {isBn ? 'নিরাপদ অ্যাডমিন পাসওয়ার্ড পুনরুদ্ধার' : 'Protected Administrator Access'}
                      </span>
                    </p>
                    <p>
                      {isBn
                        ? 'সুরক্ষার স্বার্থে অ্যাডমিন অ্যাকাউন্টে স্বয়ংক্রিয় পাবলিক পাসওয়ার্ড রিসেট বন্ধ রয়েছে। আপনার পাসওয়ার্ড পুনরুদ্ধার করতে সুপার অ্যাডমিনের সাথে যোগাযোগ করুন অথবা সার্ভার পাসকোড ব্যবহার করুন।'
                        : 'Public self-service password resets are disabled for Administrator accounts. Contact your Super Admin to reset credentials or authenticate using the server Admin Passcode.'}
                    </p>
                  </div>
                  {adminHasEnvPasscode && (
                    <button
                      type="button"
                      onClick={() => {
                        setMode('admin');
                        setAdminPasscodeMode(true);
                        setError('');
                      }}
                      className="w-full min-h-[46px] rounded-xl bg-gradient-to-r from-[#061B59] via-[#0645D9] to-[#0875FF] text-white text-sm font-bold flex items-center justify-center gap-2 shadow-[0_10px_24px_rgba(6,27,89,0.28)] hover:brightness-110 transition-all cursor-pointer"
                    >
                      <KeyRound className="w-4 h-4" />
                      <span>{isBn ? 'সার্ভার অ্যাডমিন পাসকোড ব্যবহার করুন' : 'Use Server Admin Passcode'}</span>
                    </button>
                  )}
                </div>
              ) : (
                <>
                  {/* Full Name (Customer Register, Seller Apply, Admin Claim) */}
                  {(mode === 'register-customer' ||
                    mode === 'register-seller' ||
                    (mode === 'admin' && adminNeedsClaim && !adminHasEnvPasscode)) && (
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
                          placeholder={isBn ? 'পূর্ণ নাম' : 'Full Name'}
                          className={inputFieldCls}
                        />
                      </div>
                    </div>
                  )}

                  {/* Identifier / Email Field */}
                  <div>
                    <label htmlFor="nx-auth-identifier" className="sr-only">
                      {mode === 'login' || mode === 'admin'
                        ? 'Email or Username'
                        : mode === 'seller-login'
                        ? 'Seller Email or Store Username'
                        : 'Email Address'}
                    </label>
                    <div className={inputWrapCls}>
                      {mode === 'register-customer' || mode === 'register-seller' || mode === 'forgot' ? (
                        <Mail className="w-4 h-4 text-[#0645D9] dark:text-blue-400 absolute left-3.5 pointer-events-none" />
                      ) : (
                        <UserIcon className="w-4 h-4 text-[#0645D9] dark:text-blue-400 absolute left-3.5 pointer-events-none" />
                      )}
                      <input
                        id="nx-auth-identifier"
                        type={mode === 'register-customer' || mode === 'register-seller' || mode === 'forgot' ? 'email' : 'text'}
                        required
                        autoComplete={mode === 'login' || mode === 'seller-login' || mode === 'admin' ? 'username' : 'email'}
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                        placeholder={
                          mode === 'login'
                            ? isBn ? 'ইমেইল বা ইউজারনেম' : 'Email or Username'
                            : mode === 'seller-login'
                            ? isBn ? 'সেলার ইমেইল / স্টোর ইউজারনেম' : 'Seller Email / Username'
                            : mode === 'admin'
                            ? isBn ? 'অ্যাডমিন ইমেইল বা ইউজারনেম' : 'Email or Username'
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

                  {/* Password Field */}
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
                        minLength={mode === 'login' || mode === 'seller-login' || (mode === 'admin' && !adminNeedsClaim) ? 1 : 6}
                        autoComplete={
                          mode === 'register-customer' || mode === 'register-seller' || mode === 'forgot'
                            ? 'new-password'
                            : 'current-password'
                        }
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={
                          mode === 'forgot'
                            ? isBn ? 'নতুন পাসওয়ার্ড' : 'New Password'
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

                    {/* Password Strength Indicator (Registration / Seller Apply / Reset / Claim) */}
                    {(mode === 'register-customer' ||
                      mode === 'register-seller' ||
                      mode === 'forgot' ||
                      (mode === 'admin' && adminNeedsClaim && !adminHasEnvPasscode)) &&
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
                    (mode === 'admin' && adminNeedsClaim && !adminHasEnvPasscode)) && (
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

                  {/* Remember Me + Forgot Password Row (Login, Seller Login & Admin Login) */}
                  {(mode === 'login' || mode === 'seller-login' || (mode === 'admin' && !(adminNeedsClaim && !adminHasEnvPasscode))) && (
                    <div className="flex items-center justify-between gap-2 pt-0.5 text-xs">
                      <label className="inline-flex items-center gap-2 cursor-pointer text-[#4B5563] dark:text-slate-300 select-none">
                        <input
                          type="checkbox"
                          checked={rememberMe}
                          onChange={(e) => setRememberMe(e.target.checked)}
                          className="w-4 h-4 rounded border-slate-300 text-[#0645D9] focus:ring-[#0645D9] accent-[#0645D9] cursor-pointer"
                        />
                        <span>{isBn ? 'মনে রাখুন' : 'Remember me'}</span>
                      </label>
                      <button
                        type="button"
                        onClick={() => switchMode('forgot')}
                        className="font-semibold text-[#0645D9] dark:text-blue-400 hover:underline cursor-pointer"
                      >
                        {isBn ? 'পাসওয়ার্ড ভুলে গেছেন?' : 'Forgot Password?'}
                      </button>
                    </div>
                  )}

                  {mode === 'admin' && adminNeedsClaim && !adminHasEnvPasscode && (
                    <p className="text-[11px] text-[#4B5563] dark:text-slate-300 bg-[#F5F8FF] dark:bg-slate-800 border border-[#DCE4F5] dark:border-slate-700 rounded-xl p-2.5">
                      {isBn
                        ? 'প্রাথমিক অ্যাডমিন সেটআপ সম্পন্ন হলে এই ফর্মটি স্থায়ীভাবে লক হবে।'
                        : 'First-run setup: claim the primary Administrator account now. This form locks once claimed.'}
                    </p>
                  )}

                  {/* Primary Submit Button */}
                  <motion.button
                    type="submit"
                    disabled={loading || regClosed}
                    whileHover={prefersReduced ? undefined : { y: -1 }}
                    whileTap={prefersReduced ? undefined : { scale: 0.985 }}
                    className={`w-full min-h-[48px] rounded-xl text-white text-sm font-bold flex items-center justify-center gap-2 transition-all disabled:opacity-55 cursor-pointer ${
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
                        ? isBn ? 'অপেক্ষা করুন...' : 'Please wait...'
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
                        : adminNeedsClaim && !adminHasEnvPasscode
                        ? isBn ? 'অ্যাডমিন অ্যাক্সেস নিন' : 'Claim Admin Access'
                        : isBn ? 'অ্যাডমিন হিসেবে লগইন' : 'Login as Admin'}
                    </span>
                  </motion.button>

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
              )}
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
                    {forgotOrigin === 'admin'
                      ? isBn ? '← অ্যাডমিন লগইনে ফিরে যান' : '← Return to Admin Login'
                      : isBn ? '← লগইনে ফিরে যান' : '← Back to Login'}
                  </button>
                </p>
              )}

              {mode === 'admin' && !adminPasscodeMode && adminHasEnvPasscode && (
                <p className="text-xs text-[#4B5563] dark:text-slate-400">
                  <button
                    type="button"
                    onClick={() => {
                      setAdminPasscodeMode(true);
                      setError('');
                    }}
                    className="font-semibold text-[#0645D9] dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    {isBn ? 'সার্ভার অ্যাডমিন পাসকোড ব্যবহার করুন' : 'Use Server Admin Passcode instead'}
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
                        ? 'সুরক্ষিত অ্যাডমিন পোর্টাল · শুধুমাত্র অনুমোদিত কর্মীদের জন্য।'
                        : 'Restricted Admin Portal · Role & audit verified.'}
                    </span>
                  </p>
                </>
              )}
            </div>
          </motion.div>
        </AnimatePresence>
      </div>
    </motion.div>
  );

  if (variant === 'page') {
    return (
      <div className="relative min-h-screen w-full overflow-x-clip bg-gradient-to-br from-[#04123D] via-[#061B59] to-[#0645D9] flex items-center justify-center px-3 py-6 sm:p-6 lg:p-10">
        {/* Ambient Glowing Background Circles */}
        <motion.div
          aria-hidden="true"
          animate={prefersReduced ? undefined : { scale: [1, 1.08, 1], opacity: [0.35, 0.5, 0.35] }}
          transition={{ duration: 9, repeat: Infinity, ease: 'easeInOut' }}
          className="pointer-events-none fixed -top-28 -left-24 w-96 h-96 rounded-full bg-[#0875FF]/35 blur-3xl"
        />
        <motion.div
          aria-hidden="true"
          animate={prefersReduced ? undefined : { scale: [1, 1.06, 1], opacity: [0.28, 0.44, 0.28] }}
          transition={{ duration: 11, repeat: Infinity, ease: 'easeInOut' }}
          className="pointer-events-none fixed -bottom-32 -right-24 w-[28rem] h-[28rem] rounded-full bg-[#38BDF8]/25 blur-3xl"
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
      onClick={onClose}
    >
      <div className="my-auto w-full flex justify-center">{cardInner}</div>
    </div>
  );
}
