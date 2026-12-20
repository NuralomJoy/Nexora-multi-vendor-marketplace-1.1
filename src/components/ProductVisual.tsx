import React, { Suspense, useEffect, useState } from 'react';
import { Package } from 'lucide-react';

const CategoryIconGlyphs = React.lazy(() => import('./CategoryIconLazy.tsx'));

export function CategoryIcon({ name, className = 'w-5 h-5' }: { name: string; className?: string }) {
  return (
    <Suspense fallback={<Package className={className} aria-hidden="true" />}>
      <CategoryIconGlyphs name={name} className={className} />
    </Suspense>
  );
}

const SLUG_TO_ICON: Record<string, string> = {
  electronics: 'Cpu',
  'mobile-phones': 'Smartphone',
  'mobile-accessories': 'Headphones',
  'computers-laptops': 'Laptop',
  'computer-accessories': 'Mouse',
  'mens-fashion': 'Shirt',
  'womens-fashion': 'Sparkles',
  'kids-fashion': 'Smile',
  watches: 'Watch',
  shoes: 'Footprints',
  'bags-wallets': 'Briefcase',
  'beauty-personal-care': 'Heart',
  skincare: 'Droplets',
  'hair-care': 'Wind',
  'health-wellness': 'Activity',
  'home-living': 'Home',
  furniture: 'Armchair',
  'kitchen-appliances': 'Utensils',
  'home-appliances': 'Fan',
  'lighting-decoration': 'Lamp',
  'grocery-food': 'ShoppingBasket',
  'baby-products': 'Baby',
  'toys-games': 'Gamepad2',
  'books-stationery': 'BookOpen',
  'sports-fitness': 'Dumbbell',
  'outdoor-travel': 'Compass',
  'automotive-accessories': 'Car',
  'jewellery-accessories': 'Gem',
  'pet-supplies': 'PawPrint',
  'gaming-accessories': 'Joystick',
  'cameras-photography': 'Camera',
  'office-supplies': 'Printer',
  'mens-grooming': 'Scissors',
  'womens-accessories': 'Crown',
  'islamic-lifestyle-products': 'Moon',
};

function buildResponsiveSrcSet(url: string): string | undefined {
  if (!url.startsWith('https://')) return undefined;
  try {
    const parsed = new URL(url);
    if (parsed.hostname === 'images.unsplash.com') {
      const makeUrl = (w: number) => {
        const next = new URL(parsed.toString());
        next.searchParams.set('w', String(w));
        if (!next.searchParams.has('auto')) next.searchParams.set('auto', 'format');
        if (!next.searchParams.has('q')) next.searchParams.set('q', '78');
        return `${next.toString()} ${w}w`;
      };
      return [320, 480, 640, 960].map(makeUrl).join(', ');
    }
    if (parsed.hostname === 'res.cloudinary.com' && parsed.pathname.includes('/upload/')) {
      const makeUrl = (w: number) =>
        url.replace('/upload/', `/upload/f_auto,q_auto,w_${w}/`) + ` ${w}w`;
      return [320, 480, 640, 960].map(makeUrl).join(', ');
    }
  } catch {
    return undefined;
  }
  return undefined;
}

interface ProductVisualProps {
  imageUrl?: string;
  title: string;
  brand?: string;
  categorySlug?: string;
  className?: string;
  iconSize?: string;
  fit?: 'cover' | 'contain';
  priority?: boolean;
  width?: number;
  height?: number;
  sizes?: string;
}

export function ProductVisual({
  imageUrl = '',
  title,
  categorySlug = 'electronics',
  className = 'w-full h-full',
  iconSize = 'w-12 h-12',
  fit = 'cover',
  priority = false,
  width = 400,
  height = 300,
  sizes,
}: ProductVisualProps) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [imageUrl]);

  const isRealImage =
    Boolean(imageUrl) &&
    !imageUrl.startsWith('illustration:') &&
    !imgFailed &&
    (imageUrl.startsWith('/assets/') ||
      imageUrl.startsWith('/uploads/') ||
      imageUrl.startsWith('data:image/') ||
      imageUrl.startsWith('https://') ||
      imageUrl.startsWith('http://'));

  if (isRealImage) {
    const srcSet = buildResponsiveSrcSet(imageUrl);
    return (
      <img
        key={imageUrl}
        src={imageUrl}
        srcSet={srcSet}
        alt={title}
        width={width}
        height={height}
        sizes={sizes}
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className={`${className} ${fit === 'contain' ? 'object-contain' : 'object-cover'}`}
        loading={priority ? 'eager' : 'lazy'}
        decoding={priority ? 'sync' : 'async'}
        fetchPriority={priority ? 'high' : undefined}
      />
    );
  }

  const slug = imageUrl.startsWith('illustration:') ? imageUrl.replace('illustration:', '') : categorySlug;
  const iconName = SLUG_TO_ICON[slug] || 'Package';

  return (
    <div className={`${className} relative flex items-center justify-center bg-slate-100 dark:bg-slate-800 p-4 select-none overflow-hidden`}>
      <div className="w-14 h-14 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-400 dark:text-slate-500">
        <CategoryIcon name={iconName} className={iconSize} />
      </div>
    </div>
  );
}
