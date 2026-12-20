import React from 'react';
import { motion, useReducedMotion } from 'framer-motion';

interface BrandLockupProps {
  subtitle?: string;
  variant: 'customer' | 'seller' | 'admin';
  siteName?: string;
  compact?: boolean;
}

export function NexoraAuthBrandLockup({
  subtitle,
  variant,
  siteName = 'NEXORA',
  compact = false,
}: BrandLockupProps) {
  const displaySubtitle =
    subtitle ||
    (variant === 'seller'
      ? 'Seller Panel'
      : variant === 'admin'
      ? 'Admin Panel'
      : 'Shop Smart. Sell More. Grow Together.');

  const trimmed = String(siteName || 'NEXORA').trim() || 'NEXORA';
  const isDefaultNexora = trimmed.toUpperCase() === 'NEXORA';

  return (
    <div className="flex items-center gap-3">
      {/* Custom White/Glass Emblem matching reference */}
      <div className={`${compact ? 'w-11 h-11' : 'w-12 h-12 sm:w-13 sm:h-13'} shrink-0 flex items-center justify-center`}>
        {variant === 'customer' && (
          <svg viewBox="0 0 64 64" className="w-full h-full drop-shadow-[0_8px_16px_rgba(6,27,89,0.35)]" aria-hidden="true">
            <defs>
              <linearGradient id="nxBagBody" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#FFFFFF" />
                <stop offset="100%" stopColor="#DCE8FF" />
              </linearGradient>
              <linearGradient id="nxBagInner" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#0875FF" />
                <stop offset="100%" stopColor="#061B59" />
              </linearGradient>
            </defs>
            <path
              d="M22 22V17C22 11.477 26.477 7 32 7C37.523 7 42 11.477 42 17V22"
              fill="none"
              stroke="#FFFFFF"
              strokeWidth="4.2"
              strokeLinecap="round"
            />
            <path
              d="M13 21.5C13 19.567 14.567 18 16.5 18H47.5C49.433 18 51 19.567 51 21.5L54.2 50.5C54.55 53.7 52.04 56.5 48.82 56.5H15.18C11.96 56.5 9.45 53.7 9.8 50.5L13 21.5Z"
              fill="url(#nxBagBody)"
            />
            <path
              d="M20 26L25 46L32 37L39 46L44 26L34.5 31.5L32 25L29.5 31.5L20 26Z"
              fill="url(#nxBagInner)"
            />
          </svg>
        )}

        {variant === 'seller' && (
          <svg viewBox="0 0 64 64" className="w-full h-full drop-shadow-[0_8px_16px_rgba(6,27,89,0.35)]" aria-hidden="true">
            <defs>
              <linearGradient id="nxStoreRoof" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#FFFFFF" />
                <stop offset="100%" stopColor="#CBE0FF" />
              </linearGradient>
            </defs>
            <path
              d="M11 21L15 12H49L53 21C53 25.4 49.4 29 45 29C42.2 29 39.7 27.5 38.4 25.3C37.1 27.5 34.7 29 32 29C29.3 29 26.9 27.5 25.6 25.3C24.3 27.5 21.8 29 19 29C14.6 29 11 25.4 11 21Z"
              fill="url(#nxStoreRoof)"
            />
            <rect x="14" y="30" width="36" height="22" rx="4" fill="#FFFFFF" fillOpacity="0.92" />
            <rect x="25" y="36" width="14" height="16" rx="2.5" fill="#0645D9" />
            <rect x="18" y="36" width="5" height="6" rx="1" fill="#60A5FA" />
            <rect x="41" y="36" width="5" height="6" rx="1" fill="#60A5FA" />
          </svg>
        )}

        {variant === 'admin' && (
          <svg viewBox="0 0 64 64" className="w-full h-full drop-shadow-[0_8px_16px_rgba(6,27,89,0.4)]" aria-hidden="true">
            <defs>
              <linearGradient id="nxShieldFill" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#0875FF" />
                <stop offset="100%" stopColor="#061B59" />
              </linearGradient>
            </defs>
            <path
              d="M32 7L52 15.5V30.5C52 44.2 43.3 53.7 32 57.5C20.7 53.7 12 44.2 12 30.5V15.5L32 7Z"
              fill="url(#nxShieldFill)"
              stroke="#FFFFFF"
              strokeWidth="3.5"
              strokeLinejoin="round"
            />
            <path
              d="M21 37L23.5 25L29 30L32 23L35 30L40.5 25L43 37H21ZM22 40H42V43H22V40Z"
              fill="#FFFFFF"
            />
          </svg>
        )}
      </div>

      {/* Wordmark + Tagline / Panel Subtext */}
      <div className="min-w-0">
        {isDefaultNexora ? (
          <div className={`font-display font-extrabold tracking-tight leading-none text-white ${compact ? 'text-xl' : 'text-2xl sm:text-[27px]'}`}>
            <span>NE</span>
            <span className="text-[#7CC4FF]">X</span>
            <span className="text-[#BAE0FF]">O</span>
            <span>RA</span>
          </div>
        ) : (
          <div className={`font-display font-extrabold tracking-tight leading-none text-white truncate ${compact ? 'text-xl' : 'text-2xl sm:text-[26px]'}`}>
            {trimmed}
          </div>
        )}
        <p className={`text-blue-100/90 font-medium leading-snug mt-0.5 truncate ${compact ? 'text-[11px]' : variant === 'customer' ? 'text-[10.5px]' : 'text-sm font-semibold text-white/95'}`}>
          {displaySubtitle}
        </p>
      </div>
    </div>
  );
}

export function CustomerLoginIllustration({ compact = false }: { compact?: boolean }) {
  const reduced = useReducedMotion();

  return (
    <div className={`relative mx-auto select-none ${compact ? 'w-36 h-28' : 'w-60 h-48 sm:w-64 sm:h-52'}`}>
      {/* Ambient soft floor glow */}
      <div className="absolute bottom-2 left-1/2 -translate-x-1/2 w-40 h-5 rounded-full bg-[#061B59]/45 blur-md" aria-hidden="true" />

      {/* Floating heart message bubble */}
      <motion.div
        animate={reduced ? undefined : { y: [0, -7, 0], rotate: [-2, 2, -2] }}
        transition={{ duration: 3.6, repeat: Infinity, ease: 'easeInOut' }}
        className={`absolute ${compact ? 'right-1 top-1 w-10 h-10' : 'right-4 top-2 w-14 h-14'} z-20`}
      >
        <svg viewBox="0 0 64 64" className="w-full h-full drop-shadow-[0_12px_20px_rgba(6,27,89,0.45)]" aria-hidden="true">
          <defs>
            <linearGradient id="nxHeartCard" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#60A5FA" />
              <stop offset="100%" stopColor="#0645D9" />
            </linearGradient>
          </defs>
          <path
            d="M14 14C14 9.58 17.58 6 22 6H48C52.42 6 56 9.58 56 14V36C56 40.42 52.42 44 48 44H30L18 54V44C15.79 44 14 42.21 14 40V14Z"
            fill="url(#nxHeartCard)"
            stroke="#93C5FD"
            strokeWidth="2"
          />
          <path
            d="M35 34.5C35 34.5 24 27.6 24 20.8C24 17.6 26.5 15.2 29.6 15.2C31.7 15.2 33.6 16.3 35 18.1C36.4 16.3 38.3 15.2 40.4 15.2C43.5 15.2 46 17.6 46 20.8C46 27.6 35 34.5 35 34.5Z"
            fill="#FFFFFF"
          />
        </svg>
      </motion.div>

      {/* Floating spark pill */}
      <motion.div
        animate={reduced ? undefined : { y: [0, 5, 0], x: [0, -3, 0] }}
        transition={{ duration: 4.2, repeat: Infinity, ease: 'easeInOut' }}
        className={`absolute ${compact ? 'left-1 top-3 w-7 h-7' : 'left-3 top-6 w-10 h-10'} z-10`}
      >
        <svg viewBox="0 0 40 40" className="w-full h-full drop-shadow-md" aria-hidden="true">
          <rect x="6" y="10" width="28" height="22" rx="6" fill="#93C5FD" fillOpacity="0.28" stroke="#DBEAFE" strokeOpacity="0.65" strokeWidth="1.5" />
          <path d="M14 10V8C14 5.8 16.2 4 19 4H21C23.8 4 26 5.8 26 8V10" fill="none" stroke="#DBEAFE" strokeWidth="2" />
          <circle cx="20" cy="21" r="3.5" fill="#FFFFFF" fillOpacity="0.9" />
        </svg>
      </motion.div>

      {/* Main 3D Shopping Cart + Bags */}
      <motion.div
        animate={reduced ? undefined : { y: [0, -6, 0], rotate: [-0.6, 0.6, -0.6] }}
        transition={{ duration: 4.6, repeat: Infinity, ease: 'easeInOut' }}
        className="relative w-full h-full flex items-center justify-center"
      >
        <svg viewBox="0 0 240 200" className="w-full h-full drop-shadow-[0_18px_28px_rgba(6,27,89,0.5)]" aria-hidden="true">
          <defs>
            <linearGradient id="cartBag1" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#60A5FA" />
              <stop offset="100%" stopColor="#0645D9" />
            </linearGradient>
            <linearGradient id="cartBag2" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#3B82F6" />
              <stop offset="100%" stopColor="#1E3A8A" />
            </linearGradient>
            <linearGradient id="cartMetal" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#FFFFFF" />
              <stop offset="100%" stopColor="#BFDBFE" />
            </linearGradient>
          </defs>

          {/* Back shopping bags */}
          <path d="M126 42C126 36 131 31 137 31C143 31 148 36 148 42" fill="none" stroke="#DBEAFE" strokeWidth="3.2" strokeLinecap="round" />
          <rect x="118" y="42" width="44" height="58" rx="6" transform="rotate(8 140 70)" fill="url(#cartBag2)" stroke="#93C5FD" strokeWidth="1.5" />

          {/* Front tall shopping bag */}
          <path d="M84 36C84 26 91 19 101 19C111 19 118 26 118 36" fill="none" stroke="#FFFFFF" strokeWidth="3.8" strokeLinecap="round" />
          <rect x="74" y="34" width="54" height="72" rx="7" transform="rotate(-7 101 70)" fill="url(#cartBag1)" stroke="#BFDBFE" strokeWidth="1.8" />
          <rect x="132" y="54" width="38" height="48" rx="5" fill="#1D4ED8" stroke="#93C5FD" strokeWidth="1.4" />

          {/* Cart Handle & Frame */}
          <path
            d="M26 42H46C51 42 54 45 56 50L74 128C75 133 79 136 84 136H176"
            fill="none"
            stroke="url(#cartMetal)"
            strokeWidth="7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <rect x="20" y="37" width="18" height="9" rx="4.5" fill="#FFFFFF" />

          {/* Cart Basket */}
          <path
            d="M58 64H190C193 64 195 67 194 70L178 122C177 125 174 127 171 127H74L58 64Z"
            fill="#DBEAFE"
            fillOpacity="0.22"
            stroke="url(#cartMetal)"
            strokeWidth="5.5"
            strokeLinejoin="round"
          />
          {/* Basket grid ribs */}
          <line x1="88" y1="67" x2="96" y2="125" stroke="#E0F2FE" strokeWidth="3" strokeLinecap="round" />
          <line x1="118" y1="67" x2="122" y2="125" stroke="#E0F2FE" strokeWidth="3" strokeLinecap="round" />
          <line x1="148" y1="67" x2="147" y2="125" stroke="#E0F2FE" strokeWidth="3" strokeLinecap="round" />
          <line x1="172" y1="67" x2="167" y2="125" stroke="#E0F2FE" strokeWidth="3" strokeLinecap="round" />
          <line x1="66" y1="86" x2="188" y2="86" stroke="#E0F2FE" strokeWidth="3" strokeLinecap="round" />
          <line x1="70" y1="106" x2="182" y2="106" stroke="#E0F2FE" strokeWidth="3" strokeLinecap="round" />

          {/* Base tray & 3D wheels */}
          <path d="M84 136H172C177 136 180 140 179 144" fill="none" stroke="#93C5FD" strokeWidth="5.5" strokeLinecap="round" />
          <circle cx="92" cy="156" r="14" fill="#061B59" stroke="#FFFFFF" strokeWidth="4.5" />
          <circle cx="92" cy="156" r="4.5" fill="#93C5FD" />
          <circle cx="164" cy="156" r="14" fill="#061B59" stroke="#FFFFFF" strokeWidth="4.5" />
          <circle cx="164" cy="156" r="4.5" fill="#93C5FD" />
        </svg>
      </motion.div>
    </div>
  );
}

export function CustomerRegisterIllustration({ compact = false }: { compact?: boolean }) {
  const reduced = useReducedMotion();

  return (
    <div className={`relative mx-auto select-none ${compact ? 'w-32 h-28' : 'w-56 h-48 sm:w-60 sm:h-52'}`}>
      <div className="absolute bottom-2 left-1/2 -translate-x-1/2 w-36 h-5 rounded-full bg-[#061B59]/45 blur-md" aria-hidden="true" />

      <motion.div
        animate={reduced ? undefined : { y: [0, -8, 0], rotate: [-1.2, 1.2, -1.2] }}
        transition={{ duration: 4.1, repeat: Infinity, ease: 'easeInOut' }}
        className="w-full h-full flex items-center justify-center"
      >
        <svg viewBox="0 0 220 200" className="w-full h-full drop-shadow-[0_18px_28px_rgba(6,27,89,0.5)]" aria-hidden="true">
          <defs>
            <linearGradient id="giftLeft" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#FFFFFF" />
              <stop offset="100%" stopColor="#C7DCFF" />
            </linearGradient>
            <linearGradient id="giftRight" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#EBF3FF" />
              <stop offset="100%" stopColor="#9EC1FF" />
            </linearGradient>
            <linearGradient id="giftRibbon" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#60A5FA" />
              <stop offset="100%" stopColor="#0645D9" />
            </linearGradient>
          </defs>

          {/* Celebratory burst strokes matching reference */}
          <motion.g
            animate={reduced ? undefined : { opacity: [0.65, 1, 0.65], scale: [0.96, 1.04, 0.96] }}
            transition={{ duration: 2.6, repeat: Infinity, ease: 'easeInOut' }}
            style={{ transformOrigin: '110px 44px' }}
          >
            <line x1="42" y1="54" x2="58" y2="62" stroke="#FFFFFF" strokeWidth="4.5" strokeLinecap="round" />
            <line x1="36" y1="74" x2="54" y2="75" stroke="#BAE6FD" strokeWidth="4" strokeLinecap="round" />
            <line x1="178" y1="54" x2="162" y2="62" stroke="#FFFFFF" strokeWidth="4.5" strokeLinecap="round" />
            <line x1="184" y1="74" x2="166" y2="75" stroke="#BAE6FD" strokeWidth="4" strokeLinecap="round" />
          </motion.g>

          {/* Gift Box Base */}
          <polygon points="48,92 110,118 110,174 48,146" fill="url(#giftLeft)" />
          <polygon points="110,118 172,92 172,146 110,174" fill="url(#giftRight)" />

          {/* Vertical Ribbons on Base */}
          <polygon points="73,103 87,109 87,164 73,157" fill="url(#giftRibbon)" />
          <polygon points="133,109 147,103 147,157 133,164" fill="#1D4ED8" />

          {/* Lid */}
          <polygon points="42,74 110,48 178,74 110,100" fill="#FFFFFF" />
          <polygon points="42,74 110,100 110,118 42,90" fill="#DBEAFE" />
          <polygon points="110,100 178,74 178,90 110,118" fill="#93C5FD" />

          {/* Lid Ribbons */}
          <polygon points="70,63 85,57 151,85 135,91" fill="url(#giftRibbon)" />
          <polygon points="135,57 150,63 85,91 70,85" fill="#1D4ED8" />
          <polygon points="70,85 86,91 86,108 70,102" fill="#0645D9" />
          <polygon points="134,91 150,85 150,102 134,108" fill="#1E40AF" />

          {/* Satin Bow */}
          <path d="M110 66C95 45 73 43 72 57C71 68 92 71 110 66Z" fill="url(#giftRibbon)" stroke="#BFDBFE" strokeWidth="1.5" />
          <path d="M110 66C125 45 147 43 148 57C149 68 128 71 110 66Z" fill="#0875FF" stroke="#BFDBFE" strokeWidth="1.5" />
          <circle cx="110" cy="66" r="8.5" fill="#60A5FA" stroke="#FFFFFF" strokeWidth="2" />
        </svg>
      </motion.div>
    </div>
  );
}

export function SellerGrowthIllustration({ compact = false }: { compact?: boolean }) {
  const reduced = useReducedMotion();

  return (
    <div className={`relative mx-auto select-none ${compact ? 'w-32 h-24' : 'w-56 h-44 sm:w-60 sm:h-48'}`}>
      <div className="absolute bottom-2 left-1/2 -translate-x-1/2 w-40 h-5 rounded-full bg-[#061B59]/45 blur-md" aria-hidden="true" />

      <motion.div
        animate={reduced ? undefined : { y: [0, -6, 0] }}
        transition={{ duration: 4.3, repeat: Infinity, ease: 'easeInOut' }}
        className="w-full h-full flex items-center justify-center"
      >
        <svg viewBox="0 0 220 180" className="w-full h-full drop-shadow-[0_18px_28px_rgba(6,27,89,0.45)]" aria-hidden="true">
          <defs>
            <linearGradient id="barGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#93C5FD" />
              <stop offset="55%" stopColor="#3B82F6" />
              <stop offset="100%" stopColor="#1E3A8A" />
            </linearGradient>
            <linearGradient id="arrowGrad" x1="0" y1="1" x2="1" y2="0">
              <stop offset="0%" stopColor="#DBEAFE" />
              <stop offset="100%" stopColor="#FFFFFF" />
            </linearGradient>
          </defs>

          {/* 4 ascending 3D bars */}
          <rect x="38" y="118" width="26" height="40" rx="6" fill="url(#barGrad)" stroke="#BFDBFE" strokeWidth="1.4" />
          <rect x="76" y="100" width="26" height="58" rx="6" fill="url(#barGrad)" stroke="#BFDBFE" strokeWidth="1.4" />
          <rect x="114" y="80" width="26" height="78" rx="6" fill="url(#barGrad)" stroke="#BFDBFE" strokeWidth="1.4" />
          <rect x="152" y="54" width="26" height="104" rx="6" fill="url(#barGrad)" stroke="#FFFFFF" strokeWidth="1.6" />

          {/* Smooth Ascending Arrow */}
          <motion.g
            animate={reduced ? undefined : { y: [0, -4, 0], x: [0, 2, 0] }}
            transition={{ duration: 3.2, repeat: Infinity, ease: 'easeInOut' }}
          >
            <path
              d="M36 102L78 82L108 90L166 30"
              fill="none"
              stroke="url(#arrowGrad)"
              strokeWidth="8.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <polygon points="150,24 176,20 172,46" fill="#FFFFFF" />
          </motion.g>
        </svg>
      </motion.div>
    </div>
  );
}

export function AdminSecurityIllustration({ compact = false }: { compact?: boolean }) {
  const reduced = useReducedMotion();

  return (
    <div className={`relative mx-auto select-none ${compact ? 'w-36 h-26' : 'w-60 h-44 sm:w-64 sm:h-48'}`}>
      <div className="absolute bottom-1 left-1/2 -translate-x-1/2 w-44 h-5 rounded-full bg-[#061B59]/55 blur-md" aria-hidden="true" />

      <motion.div
        animate={reduced ? undefined : { y: [0, -6, 0] }}
        transition={{ duration: 4.5, repeat: Infinity, ease: 'easeInOut' }}
        className="w-full h-full flex items-center justify-center"
      >
        <svg viewBox="0 0 240 185" className="w-full h-full drop-shadow-[0_20px_30px_rgba(6,27,89,0.5)]" aria-hidden="true">
          <defs>
            <linearGradient id="laptopScreen" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#0875FF" />
              <stop offset="100%" stopColor="#061B59" />
            </linearGradient>
            <linearGradient id="laptopBody" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#E2E8F0" />
              <stop offset="100%" stopColor="#FFFFFF" />
            </linearGradient>
          </defs>

          {/* Subtle rotating gears behind laptop */}
          <motion.g
            animate={reduced ? undefined : { rotate: 360 }}
            transition={{ duration: 24, repeat: Infinity, ease: 'linear' }}
            style={{ transformOrigin: '60px 66px' }}
            opacity="0.35"
          >
            <circle cx="60" cy="66" r="18" fill="none" stroke="#93C5FD" strokeWidth="6" strokeDasharray="7 5" />
            <circle cx="60" cy="66" r="7" fill="#60A5FA" />
          </motion.g>
          <motion.g
            animate={reduced ? undefined : { rotate: -360 }}
            transition={{ duration: 18, repeat: Infinity, ease: 'linear' }}
            style={{ transformOrigin: '188px 86px' }}
            opacity="0.32"
          >
            <circle cx="188" cy="86" r="14" fill="none" stroke="#93C5FD" strokeWidth="5" strokeDasharray="6 4" />
            <circle cx="188" cy="86" r="5.5" fill="#60A5FA" />
          </motion.g>

          {/* Laptop Screen Lid */}
          <polygon points="64,34 176,20 184,114 72,128" rx="10" fill="#CBD5E1" stroke="#FFFFFF" strokeWidth="2.5" />
          <polygon points="71,40 170,28 177,108 78,120" fill="url(#laptopScreen)" />

          {/* Glowing Glass Shield / Padlock inside screen */}
          <rect x="103" y="54" width="44" height="44" rx="10" transform="rotate(-7 125 76)" fill="#FFFFFF" fillOpacity="0.16" stroke="#93C5FD" strokeWidth="1.5" />
          <path
            d="M117 65V60C117 55.5 120.5 52 125 52C129.5 52 133 55.5 133 60V65"
            fill="none"
            stroke="#FFFFFF"
            strokeWidth="3.2"
            strokeLinecap="round"
            transform="rotate(-7 125 76)"
          />
          <rect x="113" y="65" width="24" height="20" rx="4.5" transform="rotate(-7 125 76)" fill="#FFFFFF" />
          <circle cx="125" cy="74" r="2.6" fill="#0645D9" transform="rotate(-7 125 76)" />

          {/* Laptop Keyboard Base */}
          <polygon points="72,128 184,114 208,144 90,162" fill="url(#laptopBody)" />
          <polygon points="90,162 208,144 208,150 90,169" fill="#94A3B8" />
          <polygon points="95,134 174,123 185,137 104,148" fill="#CBD5E1" />
          <polygon points="134,149 162,144 167,151 139,156" fill="#94A3B8" />
        </svg>
      </motion.div>
    </div>
  );
}
