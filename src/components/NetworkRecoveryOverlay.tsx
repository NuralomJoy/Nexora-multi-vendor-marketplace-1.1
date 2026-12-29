import React, { useEffect, useState, useSyncExternalStore } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  Database,
  Headphones,
  Heart,
  Home,
  LayoutGrid,
  RefreshCw,
  Search,
  ShoppingCart,
  Store,
  Tag,
  User as UserIcon,
  Wifi,
  Zap,
} from 'lucide-react';
import type { AppView, SiteSettings, User } from '../types.ts';
import { networkMonitor } from '../lib/networkMonitor.ts';
import { NexoraBrandMark } from './HeaderAndNav.tsx';

interface NetworkRecoveryOverlayProps {
  settings?: SiteSettings;
  user: User | null;
  cartCount: number;
  wishlistCount: number;
  onNavigate?: (view: AppView) => void;
  onQueueNavigate?: (view: AppView) => void;
}

interface NavItemDef {
  id: string;
  label: string;
  view: AppView;
  icon: React.ComponentType<{ className?: string }>;
  hasChevron?: boolean;
}

const NAV_ITEMS: NavItemDef[] = [
  { id: 'home', label: 'Home', view: { name: 'home' }, icon: Home },
  { id: 'categories', label: 'Categories', view: { name: 'catalog' }, icon: LayoutGrid, hasChevron: true },
  { id: 'deals', label: 'Deals', view: { name: 'catalog', flag: 'flash' }, icon: Tag },
  { id: 'sellers', label: 'Sellers', view: { name: 'auth', mode: 'seller-login' }, icon: Store },
  { id: 'support', label: 'Support', view: { name: 'contact' }, icon: Headphones },
];

const PARTICLES = [
  { left: '9%', top: '18%', size: 4, color: '#a855f7', delay: '0s', duration: '6.5s' },
  { left: '16%', top: '42%', size: 3, color: '#00d8ff', delay: '1.1s', duration: '5.6s' },
  { left: '24%', top: '71%', size: 4, color: '#38bdf8', delay: '2.4s', duration: '7.2s' },
  { left: '34%', top: '26%', size: 3, color: '#c084fc', delay: '0.6s', duration: '6.1s' },
  { left: '66%', top: '24%', size: 3, color: '#38bdf8', delay: '1.8s', duration: '6.8s' },
  { left: '78%', top: '34%', size: 4, color: '#e879f9', delay: '0.3s', duration: '5.9s' },
  { left: '88%', top: '17%', size: 5, color: '#d946ef', delay: '2.1s', duration: '7.4s' },
  { left: '82%', top: '69%', size: 3, color: '#a855f7', delay: '1.4s', duration: '6.3s' },
  { left: '14%', top: '63%', size: 4, color: '#00d8ff', delay: '0.9s', duration: '5.8s' },
  { left: '91%', top: '53%', size: 3, color: '#00d8ff', delay: '2.7s', duration: '6.6s' },
];

// Lightweight dot-matrix continent clusters for the world-map backdrop
const MAP_DOTS: Array<[number, number, number]> = [
  // North America
  [180, 128, 2.2], [198, 124, 2.2], [218, 122, 2.4], [240, 124, 2.2], [262, 128, 2.2], [284, 136, 2],
  [172, 146, 2], [192, 146, 2.4], [212, 144, 2.4], [234, 144, 2.4], [256, 146, 2.4], [278, 150, 2.2], [298, 154, 2],
  [186, 166, 2.2], [206, 166, 2.4], [228, 166, 2.6], [250, 166, 2.4], [272, 168, 2.2], [292, 172, 2],
  [202, 186, 2.2], [222, 186, 2.4], [244, 186, 2.4], [266, 188, 2.2],
  [218, 206, 2], [238, 206, 2.2], [256, 208, 2],
  [234, 226, 2], [250, 232, 2], [264, 244, 1.8],
  // Greenland
  [330, 108, 2], [348, 106, 2.2], [364, 112, 2], [342, 124, 2], [358, 126, 2],
  // South America
  [288, 266, 2.2], [308, 268, 2.4], [326, 276, 2.2],
  [292, 286, 2.4], [312, 288, 2.6], [332, 294, 2.2],
  [300, 308, 2.4], [320, 310, 2.4], [336, 318, 2],
  [306, 330, 2.2], [324, 334, 2.2],
  [310, 352, 2], [322, 358, 1.8],
  [314, 376, 1.8],
  // Europe
  [472, 122, 2], [492, 118, 2.2], [514, 116, 2.2], [536, 118, 2.2], [556, 124, 2],
  [468, 140, 2.2], [488, 140, 2.4], [510, 138, 2.4], [532, 138, 2.4], [554, 142, 2.2],
  [476, 158, 2], [498, 158, 2.2], [520, 158, 2.2], [542, 160, 2.2],
  [486, 174, 2], [508, 176, 2], [530, 176, 2],
  // Africa
  [470, 200, 2.2], [492, 198, 2.4], [514, 198, 2.4], [536, 202, 2.4], [556, 208, 2.2],
  [464, 220, 2.2], [486, 220, 2.6], [508, 220, 2.6], [530, 222, 2.4], [552, 228, 2.2],
  [482, 240, 2.2], [504, 242, 2.4], [526, 244, 2.4], [548, 248, 2.2],
  [502, 264, 2.2], [524, 264, 2.4], [544, 268, 2],
  [508, 286, 2.2], [528, 288, 2.2], [544, 294, 1.8],
  [514, 308, 2], [530, 312, 2], [520, 330, 1.8],
  // Asia
  [580, 122, 2.2], [604, 118, 2.4], [628, 116, 2.4], [652, 116, 2.4], [676, 118, 2.4], [700, 122, 2.2], [724, 126, 2.2], [748, 130, 2],
  [578, 142, 2.2], [602, 140, 2.4], [626, 138, 2.6], [650, 138, 2.6], [674, 140, 2.4], [698, 142, 2.4], [722, 146, 2.2], [746, 150, 2],
  [582, 162, 2.2], [606, 160, 2.4], [630, 160, 2.6], [654, 160, 2.6], [678, 162, 2.4], [702, 164, 2.4], [726, 168, 2.2], [750, 174, 2],
  [588, 182, 2.2], [612, 182, 2.4], [636, 182, 2.4], [660, 182, 2.4], [684, 184, 2.4], [708, 186, 2.2], [730, 192, 2],
  [608, 202, 2.2], [632, 202, 2.4], [656, 204, 2.4], [680, 206, 2.4], [704, 210, 2.2], [726, 216, 2],
  [646, 224, 2.2], [670, 224, 2.2], [694, 228, 2.2], [716, 236, 2],
  [668, 246, 2], [692, 248, 2], [718, 252, 2], [742, 258, 1.8],
  [704, 268, 1.8], [730, 272, 1.8], [754, 276, 1.8],
  // Australia
  [758, 304, 2.2], [780, 302, 2.4], [802, 306, 2.2], [822, 314, 2],
  [752, 324, 2.2], [774, 324, 2.6], [796, 326, 2.4], [818, 332, 2.2],
  [766, 344, 2], [788, 346, 2.2], [810, 350, 2],
  [828, 368, 1.8],
];

const RING_RADIUS = 88;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export function NetworkRecoveryOverlay({
  settings,
  user,
  cartCount,
  wishlistCount,
  onNavigate,
  onQueueNavigate,
}: NetworkRecoveryOverlayProps) {
  const net = useSyncExternalStore(
    networkMonitor.subscribe,
    networkMonitor.getSnapshot,
    networkMonitor.getSnapshot
  );

  const [mounted, setMounted] = useState(false);
  const [visible, setVisible] = useState(false);
  const [actionNotice, setActionNotice] = useState<string>('');

  useEffect(() => {
    const cleanup = networkMonitor.start();
    return cleanup;
  }, []);

  useEffect(() => {
    if (net.status === 'healthy') {
      setVisible(false);
      const timer = setTimeout(() => {
        setMounted(false);
        setActionNotice('');
      }, 360);
      return () => clearTimeout(timer);
    }
    setMounted(true);
    const raf = requestAnimationFrame(() => setVisible(true));
    return () => cancelAnimationFrame(raf);
  }, [net.status]);

  useEffect(() => {
    if (!actionNotice) return;
    const t = setTimeout(() => setActionNotice(''), 4000);
    return () => clearTimeout(t);
  }, [actionNotice]);

  if (!mounted) return null;

  const isRestored = net.restoredOk && net.status === 'restoring';
  const isRestoring = net.status === 'restoring' && !net.restoredOk;
  const clampedProgress = Math.max(0, Math.min(100, net.progress));
  const strokeDashoffset = RING_CIRCUMFERENCE * (1 - clampedProgress / 100);

  const ringLabel = isRestored
    ? 'CONNECTED'
    : isRestoring
      ? 'RESTORING...'
      : net.autoPaused && !net.isChecking
        ? 'PAUSED'
        : 'RECONNECTING...';

  const statusBadgeText = isRestored ? 'Connection Restored' : 'Connection Interrupted';

  const subtitleText = isRestored
    ? 'Your connection is back. Restoring your exact page...'
    : "We're trying to restore your connection.";

  const step1State: 'done' | 'active' | 'idle' = net.internetOk
    ? 'done'
    : net.step === 'checking_internet'
      ? 'active'
      : 'idle';

  const step2State: 'done' | 'active' | 'idle' = net.serverOk
    ? 'done'
    : net.step === 'reconnecting_server' || (net.internetOk && !net.serverOk)
      ? 'active'
      : 'idle';

  const step3State: 'done' | 'active' | 'idle' = net.restoredOk
    ? 'done'
    : net.step === 'restoring_experience' || isRestoring
      ? 'active'
      : 'idle';

  const handleRetryClick = () => {
    if (net.isChecking) return;
    setActionNotice('');
    void networkMonitor.retryNow(true);
  };

  const handleHeaderNav = (item: NavItemDef) => {
    if (net.status === 'healthy' && onNavigate) {
      onNavigate(item.view);
      return;
    }
    onQueueNavigate?.(item.view);
    setActionNotice(`${item.label} will open automatically once your connection returns.`);
    if (!net.isChecking) {
      void networkMonitor.retryNow(true);
    }
  };

  const handlePreservedInfo = (kind: 'search' | 'account' | 'cart') => {
    if (kind === 'cart') {
      setActionNotice(
        cartCount > 0
          ? `Your cart (${cartCount} ${cartCount === 1 ? 'item' : 'items'}) is safely preserved while reconnecting.`
          : 'Your cart session is safely preserved while reconnecting.'
      );
      return;
    }
    if (kind === 'account') {
      setActionNotice(
        user
          ? `Signed in as ${user.name || user.email}. Your session is safely preserved.`
          : wishlistCount > 0
            ? `Your wishlist (${wishlistCount}) and browsing progress are preserved.`
            : 'Your browsing session is safely preserved while reconnecting.'
      );
      return;
    }
    setActionNotice('Search will resume as soon as your connection is restored.');
  };

  const siteLogoUrl = settings?.site_logo_url;
  const siteName = settings?.site_name || 'NEXORA';
  const showPreservedLine = cartCount > 0 || Boolean(user);

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-live="assertive"
      aria-label="NEXORA Network Recovery"
      className={`fixed inset-0 z-[100] min-h-[100dvh] w-full overflow-y-auto overflow-x-hidden flex flex-col justify-between text-white select-none transition-opacity duration-300 ease-out ${
        visible ? 'opacity-100' : 'opacity-0 pointer-events-none'
      }`}
      style={{
        background:
          'radial-gradient(ellipse 85% 60% at 50% 42%, #07143A 0%, #03081E 54%, #020514 100%)',
      }}
    >
      {/* Background atmospheric layers */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
        {/* Top subtle vignette */}
        <div
          className="absolute inset-x-0 top-0 h-40"
          style={{
            background: 'linear-gradient(180deg, rgba(2,5,20,0.92) 0%, rgba(2,5,20,0) 100%)',
          }}
        />

        {/* Dot-matrix world map SVG */}
        <svg
          viewBox="0 0 1000 440"
          className="absolute left-1/2 top-[44%] -translate-x-1/2 -translate-y-1/2 w-[min(1280px,130vw)] max-w-none opacity-[0.26]"
          fill="none"
        >
          {MAP_DOTS.map(([cx, cy, r], i) => (
            <circle
              key={i}
              cx={cx}
              cy={cy}
              r={r}
              fill={cx < 500 ? '#38bdf8' : cx < 690 ? '#818cf8' : '#a855f7'}
              fillOpacity={0.62}
            />
          ))}
        </svg>

        {/* Sweeping left cyan neon arc & angular frame */}
        <svg
          viewBox="0 0 1440 900"
          preserveAspectRatio="none"
          className="absolute inset-0 w-full h-full"
          fill="none"
        >
          <defs>
            <linearGradient id="nx-arc-left" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#00D8FF" stopOpacity="0.95" />
              <stop offset="55%" stopColor="#0755E9" stopOpacity="0.55" />
              <stop offset="100%" stopColor="#0755E9" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="nx-arc-right" x1="1" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#E879F9" stopOpacity="0.95" />
              <stop offset="55%" stopColor="#9333EA" stopOpacity="0.55" />
              <stop offset="100%" stopColor="#9333EA" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="nx-horizon-line" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#00D8FF" stopOpacity="0.2" />
              <stop offset="22%" stopColor="#00D8FF" stopOpacity="0.95" />
              <stop offset="50%" stopColor="#3B82F6" stopOpacity="0.85" />
              <stop offset="78%" stopColor="#C026D3" stopOpacity="0.95" />
              <stop offset="100%" stopColor="#C026D3" stopOpacity="0.2" />
            </linearGradient>
          </defs>

          {/* Outer sweeping side arcs */}
          <path
            d="M -40 160 C 120 390, 210 610, 520 790"
            stroke="url(#nx-arc-left)"
            strokeWidth="1.5"
            strokeOpacity="0.55"
          />
          <path
            d="M -20 340 C 140 530, 280 680, 610 810"
            stroke="url(#nx-arc-left)"
            strokeWidth="1.1"
            strokeOpacity="0.35"
          />
          <path
            d="M 1480 160 C 1320 390, 1230 610, 920 790"
            stroke="url(#nx-arc-right)"
            strokeWidth="1.5"
            strokeOpacity="0.55"
          />
          <path
            d="M 1460 340 C 1300 530, 1160 680, 830 810"
            stroke="url(#nx-arc-right)"
            strokeWidth="1.1"
            strokeOpacity="0.35"
          />

          {/* Futuristic chamfered left/right glowing edge accents (desktop emphasis) */}
          <path
            d="M 0 215 L 82 292 L 0 385"
            stroke="#00D8FF"
            strokeWidth="2.5"
            strokeOpacity="0.82"
          />
          <path
            d="M 1440 215 L 1358 292 L 1440 385"
            stroke="#E879F9"
            strokeWidth="2.5"
            strokeOpacity="0.82"
          />

          {/* Curved glowing horizon line */}
          <path
            d="M -60 770 Q 720 675 1500 770"
            stroke="url(#nx-horizon-line)"
            strokeWidth="2.5"
          />
        </svg>

        {/* Soft ambient side glow orbs */}
        <div
          className="nx-net-pulse-glow absolute -left-24 bottom-[10%] w-80 h-80 rounded-full blur-3xl"
          style={{ background: 'radial-gradient(circle, rgba(0,216,255,0.28) 0%, transparent 70%)' }}
        />
        <div
          className="nx-net-pulse-glow absolute -right-24 bottom-[10%] w-80 h-80 rounded-full blur-3xl"
          style={{
            background: 'radial-gradient(circle, rgba(192,38,211,0.26) 0%, transparent 70%)',
            animationDelay: '1.6s',
          }}
        />
        <div
          className="absolute left-1/2 top-[38%] -translate-x-1/2 -translate-y-1/2 w-[380px] h-[380px] rounded-full blur-3xl opacity-45"
          style={{
            background:
              'radial-gradient(circle, rgba(7,85,233,0.42) 0%, rgba(147,51,234,0.24) 48%, transparent 72%)',
          }}
        />

        {/* Perspective bottom grid */}
        <div className="absolute inset-x-0 bottom-0 h-44 sm:h-52 overflow-hidden">
          <div className="nx-net-grid-bg w-[160%] -ml-[30%] h-full opacity-75" />
          <div
            className="absolute inset-x-0 bottom-0 h-20"
            style={{ background: 'linear-gradient(180deg, transparent 0%, rgba(2,5,20,0.92) 100%)' }}
          />
        </div>

        {/* Lightweight CSS-only floating neon particles */}
        {PARTICLES.map((p, idx) => (
          <span
            key={idx}
            className="nx-net-particle absolute rounded-full"
            style={{
              left: p.left,
              top: p.top,
              width: `${p.size}px`,
              height: `${p.size}px`,
              backgroundColor: p.color,
              boxShadow: `0 0 10px ${p.color}`,
              animationDelay: p.delay,
              animationDuration: p.duration,
            }}
          />
        ))}
      </div>

      {/* Top Navigation Bar */}
      <header className="relative z-10 w-full border-b border-white/[0.08] bg-[#020514]/65 backdrop-blur-md">
        <div className="max-w-[1380px] mx-auto px-4 sm:px-6 lg:px-8 h-16 sm:h-[74px] flex items-center justify-between gap-3">
          {/* Brand Logo + Tagline */}
          <button
            type="button"
            onClick={() => handleHeaderNav(NAV_ITEMS[0])}
            className="flex items-center gap-2.5 sm:gap-3 text-left shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 rounded-lg"
          >
            {siteLogoUrl ? (
              <img
                src={siteLogoUrl}
                alt={siteName}
                className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl object-contain bg-white/10 p-0.5 border border-cyan-400/30 shadow-[0_0_16px_rgba(0,216,255,0.28)]"
              />
            ) : (
              <span className="inline-flex rounded-xl shadow-[0_0_18px_rgba(0,216,255,0.4)]">
                <NexoraBrandMark size="md" />
              </span>
            )}
            <span className="flex flex-col leading-none">
              <span className="font-display font-extrabold text-lg sm:text-xl tracking-wider text-white">
                {siteName === 'NEXORA' ? (
                  <>
                    NEX
                    <span className="bg-gradient-to-r from-[#00D8FF] to-[#3B82F6] bg-clip-text text-transparent">
                      ORA
                    </span>
                  </>
                ) : (
                  siteName
                )}
              </span>
              <span className="text-[9.5px] sm:text-[11px] text-slate-300/90 italic tracking-wide mt-0.5 whitespace-nowrap">
                Shop Smart. Sell More. Grow Together.
              </span>
            </span>
          </button>

          {/* Desktop Center Navigation */}
          <nav className="hidden lg:flex items-center gap-1 xl:gap-2" aria-label="Marketplace navigation">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = item.id === 'home';
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleHeaderNav(item)}
                  className={`relative px-3.5 py-2 text-sm font-medium inline-flex items-center gap-2 rounded-lg transition-colors cursor-pointer ${
                    active ? 'text-[#00D8FF]' : 'text-slate-200/85 hover:text-white hover:bg-white/[0.05]'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                  {item.hasChevron && <ChevronDown className="w-3.5 h-3.5 opacity-80 -ml-1" />}
                  {active && (
                    <span className="absolute left-3 right-3 -bottom-[17px] h-[2px] rounded-full bg-gradient-to-r from-[#00D8FF] to-[#3B82F6] shadow-[0_0_10px_#00D8FF]" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Right Action Icons with live preserved Cart badge */}
          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => handlePreservedInfo('search')}
              aria-label="Search status"
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-full border border-white/20 bg-white/[0.03] hover:bg-white/[0.09] text-slate-100 inline-flex items-center justify-center transition-colors cursor-pointer"
            >
              <Search className="w-4 h-4 sm:w-[18px] sm:h-[18px]" />
            </button>
            <button
              type="button"
              onClick={() => handlePreservedInfo('account')}
              aria-label="Account session status"
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-full border border-white/20 bg-white/[0.03] hover:bg-white/[0.09] text-slate-100 inline-flex items-center justify-center transition-colors cursor-pointer"
            >
              <UserIcon className="w-4 h-4 sm:w-[18px] sm:h-[18px]" />
            </button>
            <button
              type="button"
              onClick={() => handlePreservedInfo('cart')}
              aria-label={`Cart (${cartCount} items preserved)`}
              className="relative w-9 h-9 sm:w-10 sm:h-10 rounded-full border border-white/20 bg-white/[0.03] hover:bg-white/[0.09] text-slate-100 inline-flex items-center justify-center transition-colors cursor-pointer"
            >
              <ShoppingCart className="w-4 h-4 sm:w-[18px] sm:h-[18px]" />
              <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-gradient-to-r from-[#00C6FF] to-[#0755E9] text-[10px] font-bold text-white flex items-center justify-center tabular-nums shadow-[0_0_8px_rgba(0,198,255,0.65)]">
                {cartCount}
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Centered Recovery Hero */}
      <main className="relative z-10 flex-1 flex flex-col items-center justify-center px-4 sm:px-6 py-8 sm:py-10 text-center">
        {/* Progress Ring Container */}
        <div
          className="relative flex items-center justify-center mb-6 sm:mb-7"
          style={{ width: 'clamp(192px, 48vw, 248px)', height: 'clamp(192px, 48vw, 248px)' }}
          role="progressbar"
          aria-valuenow={clampedProgress}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={ringLabel}
        >
          {/* Decorative orbital ellipse with glowing dots */}
          <svg
            viewBox="0 0 320 220"
            className="pointer-events-none absolute -inset-x-[42px] top-1/2 -translate-y-1/2 w-[calc(100%+84px)] h-auto opacity-80"
            fill="none"
            aria-hidden="true"
          >
            <ellipse
              cx="160"
              cy="110"
              rx="148"
              ry="42"
              transform="rotate(-8 160 110)"
              stroke="url(#nx-orbit-grad)"
              strokeWidth="1.2"
              strokeOpacity="0.6"
            />
            <defs>
              <linearGradient id="nx-orbit-grad" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#00D8FF" />
                <stop offset="50%" stopColor="#3B82F6" stopOpacity="0.25" />
                <stop offset="100%" stopColor="#E879F9" />
              </linearGradient>
            </defs>
            <circle cx="24" cy="128" r="4" fill="#00D8FF" />
            <circle cx="298" cy="92" r="4" fill="#C084FC" />
          </svg>

          {/* Subtle spinning outer arc highlight */}
          <svg
            viewBox="0 0 220 220"
            className={`absolute inset-0 w-full h-full ${net.autoPaused ? '' : 'nx-net-ring-spin'}`}
            fill="none"
            aria-hidden="true"
          >
            <circle
              cx="110"
              cy="110"
              r="102"
              stroke="url(#nx-outer-arc)"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeDasharray="110 530"
              opacity="0.72"
            />
            <defs>
              <linearGradient id="nx-outer-arc" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#00D8FF" />
                <stop offset="100%" stopColor="#A855F7" />
              </linearGradient>
            </defs>
          </svg>

          {/* Main Progress Ring SVG */}
          <svg viewBox="0 0 200 200" className="absolute inset-2 w-[calc(100%-16px)] h-[calc(100%-16px)] -rotate-90" fill="none">
            <defs>
              <linearGradient id="nx-ring-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#00D8FF" />
                <stop offset="38%" stopColor="#0755E9" />
                <stop offset="72%" stopColor="#9333EA" />
                <stop offset="100%" stopColor="#E879F9" />
              </linearGradient>
              <filter id="nx-ring-glow" x="-25%" y="-25%" width="150%" height="150%">
                <feGaussianBlur stdDeviation="3.5" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>
            {/* Dark interior fill */}
            <circle cx="100" cy="100" r="88" fill="#03091F" fillOpacity="0.88" />
            {/* Base track */}
            <circle
              cx="100"
              cy="100"
              r={RING_RADIUS}
              stroke="rgba(56,189,248,0.22)"
              strokeWidth="8"
            />
            {/* Secondary full neon rim (matches screenshot glow even at 0%) */}
            <circle
              cx="100"
              cy="100"
              r={RING_RADIUS}
              stroke="url(#nx-ring-grad)"
              strokeWidth="3.5"
              strokeOpacity="0.72"
            />
            {/* Real verified checkpoint progress stroke */}
            <circle
              cx="100"
              cy="100"
              r={RING_RADIUS}
              stroke="url(#nx-ring-grad)"
              strokeWidth="8.5"
              strokeLinecap="round"
              strokeDasharray={RING_CIRCUMFERENCE}
              strokeDashoffset={strokeDashoffset}
              filter="url(#nx-ring-glow)"
              className="transition-[stroke-dashoffset] duration-500 ease-out"
            />
          </svg>

          {/* Center Icon + Real Percentage + Status Label */}
          <div className="relative z-10 flex flex-col items-center justify-center px-4">
            <div className="relative mb-1.5 sm:mb-2">
              {isRestored ? (
                <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-full bg-emerald-500/20 border border-emerald-400/60 flex items-center justify-center shadow-[0_0_20px_rgba(16,185,129,0.45)]">
                  <CheckCircle2 className="w-7 h-7 sm:w-8 sm:h-8 text-emerald-300" />
                </div>
              ) : isRestoring ? (
                <Wifi className="w-11 h-11 sm:w-12 sm:h-12 text-[#00D8FF] drop-shadow-[0_0_12px_rgba(0,216,255,0.65)] animate-pulse" />
              ) : (
                <div className="relative inline-flex items-center justify-center">
                  <Wifi
                    className={`w-11 h-11 sm:w-12 sm:h-12 ${
                      net.internetOk
                        ? 'text-[#38BDF8] drop-shadow-[0_0_12px_rgba(56,189,248,0.6)]'
                        : 'text-[#38BDF8]/85'
                    }`}
                  />
                  <span
                    className="absolute -bottom-0.5 -right-1 w-5 h-5 rounded-full bg-gradient-to-br from-[#F43F5E] to-[#E11D48] text-white flex items-center justify-center border-2 border-[#03091F] shadow-[0_0_10px_rgba(244,63,94,0.7)]"
                    aria-hidden="true"
                  >
                    <span className="text-[11px] font-black leading-none">×</span>
                  </span>
                </div>
              )}
            </div>

            <div className="font-display font-extrabold text-[40px] sm:text-[50px] leading-none tracking-tight tabular-nums text-white drop-shadow-[0_2px_12px_rgba(0,216,255,0.28)]">
              {clampedProgress}
              <span className="text-xl sm:text-2xl font-bold text-slate-200 ml-0.5">%</span>
            </div>

            <div className="mt-1.5 text-[10px] sm:text-[11px] font-semibold uppercase tracking-[0.2em] text-slate-200/90">
              {ringLabel}
            </div>
          </div>
        </div>

        {/* Exact Required Headline */}
        <h1 className="font-display font-extrabold text-[28px] sm:text-[42px] lg:text-[48px] leading-[1.12] tracking-tight text-white max-w-2xl">
          Connecting to the{' '}
          <span className="bg-gradient-to-r from-[#00D8FF] via-[#60A5FA] to-[#E879F9] bg-clip-text text-transparent">
            Future.
          </span>
        </h1>

        <p className="mt-2.5 sm:mt-3 text-sm sm:text-base lg:text-lg text-slate-200/90 max-w-xl leading-relaxed">
          {subtitleText}
        </p>

        {/* Status Badge */}
        <div
          className={`mt-5 sm:mt-6 inline-flex items-center gap-2.5 px-5 sm:px-6 py-2.5 rounded-full border backdrop-blur-md text-sm sm:text-[15px] font-semibold tracking-wide transition-colors ${
            isRestored
              ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-200 shadow-[0_0_24px_rgba(16,185,129,0.22)]'
              : 'bg-[#4C1128]/55 border-[#F43F5E]/45 text-[#FDA4AF] shadow-[0_0_24px_rgba(244,63,94,0.2)]'
          }`}
        >
          {isRestored ? (
            <Check className="w-4 h-4 sm:w-[18px] sm:h-[18px] text-emerald-300 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 sm:w-[18px] sm:h-[18px] text-[#FB7185] shrink-0" />
          )}
          <span>{statusBadgeText}</span>
        </div>

        {/* Manual Retry Feedback */}
        {net.manualFeedback && (
          <p className="mt-3 text-xs sm:text-sm text-rose-200/95 max-w-md leading-relaxed" role="status">
            {net.manualFeedback}
          </p>
        )}

        {/* Quiet Auto-paused / Preserved Session Info */}
        {!isRestored && (actionNotice || (net.autoPaused && !net.isChecking) || showPreservedLine) && (
          <p className="mt-2.5 text-[11.5px] sm:text-xs text-cyan-200/80 max-w-md leading-relaxed min-h-[18px]">
            {actionNotice
              ? actionNotice
              : net.autoPaused && !net.isChecking
                ? 'Automatic retries paused to save battery. Tap Try Again whenever ready.'
                : cartCount > 0
                  ? `Your session and ${cartCount} cart ${cartCount === 1 ? 'item are' : 'items are'} safely preserved.`
                  : 'Your signed-in session and progress are safely preserved.'}
          </p>
        )}

        {/* Primary Glowing Try Again Button */}
        <div className="mt-5 sm:mt-6">
          <button
            type="button"
            onClick={handleRetryClick}
            disabled={net.isChecking || isRestored}
            className="nx-net-btn min-h-[48px] sm:min-h-[52px] px-8 sm:px-10 rounded-full text-white font-display font-bold text-sm sm:text-base tracking-wide inline-flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-75 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 focus-visible:ring-offset-2 focus-visible:ring-offset-[#020514]"
          >
            <RefreshCw className={`w-4 h-4 sm:w-5 sm:h-5 ${net.isChecking ? 'animate-spin' : ''}`} />
            <span>{net.isChecking ? 'Checking...' : isRestored ? 'Restored' : 'Try Again'}</span>
          </button>
        </div>

        {/* Bottom 3 Real-Stage Status Indicators */}
        <div className="mt-9 sm:mt-11 w-full max-w-3xl grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-0 items-center">
          <StageIndicator
            icon={Wifi}
            label="Checking Internet..."
            status={step1State}
            withDivider={false}
          />
          <StageIndicator
            icon={Database}
            label="Reconnecting to Server..."
            status={step2State}
            withDivider
          />
          <StageIndicator
            icon={Zap}
            label="Restoring Your Experience..."
            status={step3State}
            withDivider
          />
        </div>
      </main>

      {/* Footer */}
      <footer className="relative z-10 w-full px-4 sm:px-6 pb-5 sm:pb-6 pt-2">
        <div className="max-w-3xl mx-auto flex items-center justify-center gap-4">
          <span className="hidden sm:block h-px flex-1 bg-gradient-to-r from-transparent via-cyan-400/35 to-cyan-400/45" />
          <p className="text-xs sm:text-[13px] text-slate-300/90 inline-flex items-center gap-1.5 whitespace-nowrap">
            <span>Made with</span>
            <Heart
              className="w-3.5 h-3.5 text-[#38BDF8] fill-[#00D8FF] drop-shadow-[0_0_8px_rgba(0,216,255,0.75)]"
              aria-label="love"
            />
            <span>by</span>
            <span className="font-display font-bold tracking-wider text-[#00D8FF]">NEXORA</span>
          </p>
          <span className="hidden sm:block h-px flex-1 bg-gradient-to-l from-transparent via-cyan-400/35 to-cyan-400/45" />
        </div>
      </footer>
    </div>
  );
}

function StageIndicator({
  icon: Icon,
  label,
  status,
  withDivider,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  status: 'done' | 'active' | 'idle';
  withDivider: boolean;
}) {
  const colorClass =
    status === 'done'
      ? 'text-[#00D8FF]'
      : status === 'active'
        ? 'text-white'
        : 'text-slate-400/80';

  const iconClass =
    status === 'done'
      ? 'text-[#00D8FF] drop-shadow-[0_0_8px_rgba(0,216,255,0.65)]'
      : status === 'active'
        ? 'text-[#38BDF8] animate-pulse'
        : 'text-slate-400/70';

  return (
    <div
      className={`flex items-center justify-center gap-2.5 px-3 py-1 text-xs sm:text-[13px] font-medium transition-colors ${
        withDivider ? 'sm:border-l sm:border-white/20' : ''
      } ${colorClass}`}
    >
      <span className="relative inline-flex items-center justify-center shrink-0">
        {status === 'done' ? (
          <CheckCircle2 className={`w-4 h-4 ${iconClass}`} />
        ) : (
          <Icon className={`w-4 h-4 ${iconClass}`} />
        )}
      </span>
      <span className="whitespace-nowrap">{label}</span>
    </div>
  );
}
