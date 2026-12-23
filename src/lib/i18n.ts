export type AppLanguage = 'bn' | 'en';

export function resolveLanguage(settingsLang?: string, override?: AppLanguage | null): AppLanguage {
  if (override === 'bn' || override === 'en') return override;
  if (settingsLang === 'bn') return 'bn';
  return 'en';
}

export function normalizeBangladeshPhoneInput(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.startsWith('8801') && digits.length === 13) {
    return digits.slice(2);
  }
  if (digits.startsWith('1') && digits.length === 10) {
    return `0${digits}`;
  }
  return digits;
}

export function isValidBangladeshPhoneInput(raw: string): boolean {
  return /^01[3-9]\d{8}$/.test(normalizeBangladeshPhoneInput(raw));
}

export interface StorefrontCopy {
  langLabel: string;
  back: string;
  allCategories: string;
  searchPlaceholder: string;
  viewAllResults: (q: string) => string;
  recentSearches: string;
  wishlist: string;
  cart: string;
  sellerCenter: string;
  signIn: string;
  adminPanel: string;
  stores: string;
  becomeSeller: string;
  trackOrder: string;
  support: string;
  sellerLogin: string;
  adminConsole: string;
  adminShort: string;
  home: string;
  categories: string;
  account: string;
  marketplaceTitle: (siteName: string) => string;
  exploreCategories: string;
  viewAll: string;
  featuredDeal: string;
  exploreDeals: string;
  categoriesHeading: (count: number) => string;
  showPopular12: string;
  viewAllCategories: (count: number) => string;
  productsCount: (count: number) => string;
  noProductsTitle: string;
  noProductsDesc: string;
  openSellerStore: string;
  customerReviews: string;
  sellerProgram: string;
  openYourStore: (siteName: string) => string;
  sellerCtaDesc: (currency: string) => string;
  popularBrands: string;
  verifiedSellerStores: string;
  verifiedSeller: string;
  featurePricingTitle: (currency: string) => string;
  featurePricingDesc: (currency: string, symbol: string) => string;
  featureDeliveryTitle: string;
  featureDeliveryDesc: string;
  featureCheckoutTitle: string;
  featureCheckoutDesc: string;
  shoppingCart: (count: number) => string;
  emptyCartTitle: string;
  emptyCartDesc: string;
  exploreProducts: string;
  subtotal: string;
  checkoutCalcNote: string;
  continueShopping: string;
  proceedToCheckout: string;
  secureCheckout: string;
  checkoutCustomerHeading: string;
  fullName: string;
  bdPhone: string;
  bdPhoneInvalid: string;
  division: string;
  district: string;
  upazila: string;
  streetAddress: string;
  deliveryNotes: string;
  paymentMethod: string;
  orderSummary: string;
  couponLabel: string;
  couponPlaceholder: string;
  apply: string;
  productSubtotal: string;
  deliveryCharge: (div: string) => string;
  free: string;
  couponDiscount: string;
  additionalFee: string;
  finalTotal: string;
  confirmingOrder: string;
  confirmOrder: (total: string) => string;
  serverVerifiedNote: string;
  orderConfirmed: string;
  printInvoice: string;
  backToMarketplace: string;
  footerMarketplace: string;
  footerCustomerSeller: string;
  footerBdSupport: string;
  footerBrowseCats: (count: number) => string;
  footerCompare: string;
  footerSupportFaq: string;
  footerActiveSummary: (products: number, categories: number) => string;

  // Extended mega-menu, search, product, catalog, account, and error/empty copy
  browseDepartments: string;
  curatedCollections: string;
  noSearchMatches: (q: string) => string;
  clearSearch: string;
  inStock: string;
  outOfStock: string;
  onlyLeft: (qty: number) => string;
  freeDelivery: string;
  soldCount: (qty: number) => string;
  addToCart: string;
  addedToCart: string;
  buyNow: string;
  quickView: string;
  compareProduct: string;
  addedToCompare: string;
  saveToWishlist: string;
  savedInWishlist: string;
  selectOption: string;
  quantity: string;
  deliveryEstimate: string;
  visitStore: string;
  description: string;
  specifications: string;
  reviewsTab: (count: number) => string;
  deliveryAndReturns: string;
  fromSameStore: string;
  relatedProducts: string;
  recentlyViewed: string;
  filters: string;
  resetFilters: string;
  clearAllFilters: string;
  department: string;
  priceRange: string;
  brand: string;
  sellerStore: string;
  allVerifiedSellers: string;
  productRating: string;
  discount: string;
  deliveryAndCondition: string;
  inStockOnly: string;
  freeDeliveryEligible: string;
  anyCondition: string;
  brandNew: string;
  refurbished: string;
  sortBy: string;
  showingOf: (shown: number, total: number) => string;
  previous: string;
  next: string;
  noMatchingProducts: string;
  noMatchingDesc: string;
  allProductsHeading: string;
  availableProductsLabel: string;
  subcategoriesHeading: (catName?: string) => string;
  showAllSubcategories: string;
  itemsCount: (count: number) => string;
  freeShippingProgress: (remaining: string) => string;
  freeShippingUnlocked: string;
  noItemsCheckout: string;
  browseMarketplace: string;
  accountProfile: string;
  myOrders: string;
  trackOrderTab: string;
  savedAddresses: string;
  supportFaq: string;
  signOut: string;
  signInRegister: string;
  profileSettings: string;
  saveProfileChanges: string;
  profileSaved: string;
  notifications: string;
  noNotifications: string;
  noOrdersYet: string;
  startShopping: string;
  cancelOrder: string;
  requestReturn: string;
  checkOrderStatus: string;
  saveAddress: string;
  openSupportTicket: string;
  submitTicket: string;
  faqTitle: string;
  loyaltyRewards: string;
  steadfastLabel: string;
  steadfastTrackNote: string;
  bkashGatewayLabel: string;
  aiAssistantTitle: string;
  aiAssistantSubtitle: string;
  aiQuickPrompts: string[];
  heroBadgeFallback: string;
  heroHighlights: string[];
}

const BN_COPY: StorefrontCopy = {
  langLabel: 'EN',
  back: 'পেছনে',
  allCategories: 'সকল ক্যাটাগরি',
  searchPlaceholder: 'পণ্য, ব্র্যান্ড বা ক্যাটাগরি খুঁজুন...',
  viewAllResults: (q) => `"${q}" এর সব ফলাফল দেখুন`,
  recentSearches: 'সাম্প্রতিক অনুসন্ধান',
  wishlist: 'উইশলিস্ট',
  cart: 'কার্ট',
  sellerCenter: 'সেলার সেন্টার',
  signIn: 'সাইন ইন',
  adminPanel: 'অ্যাডমিন প্যানেল',
  stores: 'স্টোরসমূহ',
  becomeSeller: 'সেলার হোন',
  trackOrder: 'অর্ডার ট্র্যাক',
  support: 'সাপোর্ট',
  sellerLogin: 'সেলার লগইন',
  adminConsole: 'অ্যাডমিন কনসোল',
  adminShort: 'অ্যাডমিন',
  home: 'হোম',
  categories: 'ক্যাটাগরি',
  account: 'অ্যাকাউন্ট',
  marketplaceTitle: (siteName) => `${siteName} বাংলাদেশ মার্কেটপ্লেস`,
  exploreCategories: 'ক্যাটাগরি দেখুন',
  viewAll: 'সব দেখুন',
  featuredDeal: 'সেরা অফার',
  exploreDeals: 'অফার দেখুন',
  categoriesHeading: (count) => `ক্যাটাগরি সমূহ (${count})`,
  showPopular12: 'জনপ্রিয় ১২টি দেখুন',
  viewAllCategories: (count) => `সকল ${count}টি ক্যাটাগরি দেখুন`,
  productsCount: (count) => `${count}টি পণ্য`,
  noProductsTitle: 'এখনো কোনো পণ্য প্রকাশিত হয়নি',
  noProductsDesc: 'সেলার বা অ্যাডমিন নতুন পণ্য যোগ করলে এখানে স্বয়ংক্রিয়ভাবে প্রদর্শিত হবে।',
  openSellerStore: 'সেলার স্টোর খুলুন',
  customerReviews: 'ক্রেতাদের রিভিউ',
  sellerProgram: 'সেলার প্রোগ্রাম',
  openYourStore: (siteName) => `${siteName}-এ আপনার স্টোর খুলুন`,
  sellerCtaDesc: (currency) => `সহজেই আপনার পণ্যের ক্যাটালগ, স্টক, অর্ডার এবং ${currency} পেআউট পরিচালনা করুন।`,
  popularBrands: 'জনপ্রিয় ব্র্যান্ডসমূহ',
  verifiedSellerStores: 'ভেরিফায়েড সেলার স্টোর',
  verifiedSeller: 'ভেরিফায়েড',
  featurePricingTitle: (currency) => `${currency} স্বচ্ছ মূল্য`,
  featurePricingDesc: (currency, symbol) => `সকল পণ্যের মূল্য স্বচ্ছভাবে ${currency} (${symbol}) টাকায় প্রদর্শিত।`,
  featureDeliveryTitle: 'সারা দেশে কুরিয়ার ডেলিভারি',
  featureDeliveryDesc: 'অর্ডার ড্যাশবোর্ডে ট্র্যাকিং আইডি ও শিপমেন্ট স্ট্যাটাসসহ দেশের ৬৪ জেলায় নির্ভরযোগ্য ডেলিভারি।',
  featureCheckoutTitle: 'bKash ও COD চেকআউট',
  featureCheckoutDesc: 'নিরাপদ bKash পেমেন্ট এবং ক্যাশ অন ডেলিভারি সুবিধা।',
  shoppingCart: (count) => `শপিং কার্ট (${count})`,
  emptyCartTitle: 'আপনার কার্ট খালি',
  emptyCartDesc: 'শুরু করতে আমাদের মার্কেটপ্লেস ক্যাটাগরি থেকে পছন্দের পণ্য যোগ করুন।',
  exploreProducts: 'পণ্য দেখুন',
  subtotal: 'মোট মূল্য',
  checkoutCalcNote: 'ডেলিভারি চার্জ ও কুপন ছাড় চেকআউট ধাপে হিসাব করা হবে।',
  continueShopping: 'কেনাকাটা চালিয়ে যান',
  proceedToCheckout: 'চেকআউট করুন',
  secureCheckout: 'নিরাপদ চেকআউট',
  checkoutCustomerHeading: 'ক্রেতা ও ডেলিভারি ঠিকানা (বাংলাদেশ)',
  fullName: 'গ্রাহকের পূর্ণ নাম *',
  bdPhone: 'বাংলাদেশি মোবাইল নম্বর *',
  bdPhoneInvalid: 'সঠিক বাংলাদেশি মোবাইল নম্বর দিন (যেমন: 017XXXXXXXX বা +88017XXXXXXXX)।',
  division: 'বিভাগ *',
  district: 'জেলা *',
  upazila: 'উপজেলা / থানা *',
  streetAddress: 'বাসা / রোড / পূর্ণ ঠিকানা *',
  deliveryNotes: 'ডেলিভারি নির্দেশনা (ঐচ্ছিক)',
  paymentMethod: 'পেমেন্ট মেথড (bKash / COD)',
  orderSummary: 'অর্ডার সারাংশ',
  couponLabel: 'প্রোমো / কুপন কোড',
  couponPlaceholder: 'কুপন কোড লিখুন',
  apply: 'প্রয়োগ করুন',
  productSubtotal: 'পণ্যের মোট মূল্য',
  deliveryCharge: (div) => `ডেলিভারি চার্জ (${div})`,
  free: 'ফ্রি',
  couponDiscount: 'কুপন ছাড়',
  additionalFee: 'অতিরিক্ত চার্জ',
  finalTotal: 'সর্বমোট মূল্য',
  confirmingOrder: 'অর্ডার নিশ্চিত করা হচ্ছে...',
  confirmOrder: (total) => `অর্ডার নিশ্চিত করুন · ${total}`,
  serverVerifiedNote: 'অর্ডার নিশ্চিত করার আগে সার্ভারে মূল্য ও স্টক যাচাই করা হয়',
  orderConfirmed: 'অর্ডার সফলভাবে গৃহীত হয়েছে',
  printInvoice: 'ইনভয়েস প্রিন্ট',
  backToMarketplace: 'মার্কেটপ্লেসে ফিরুন',
  footerMarketplace: 'মার্কেটপ্লেস',
  footerCustomerSeller: 'ক্রেতা ও সেলার',
  footerBdSupport: 'বাংলাদেশ সাপোর্ট',
  footerBrowseCats: (count) => `ক্যাটাগরি ব্রাউজ করুন (${count})`,
  footerCompare: 'পণ্য তুলনা করুন',
  footerSupportFaq: 'কাস্টমার সাপোর্ট ও প্রশ্নোত্তর',
  footerActiveSummary: (products, categories) => `${products}টি সক্রিয় পণ্য · ${categories}টি ক্যাটাগরি`,

  browseDepartments: 'মার্কেটপ্লেস বিভাগসমূহ',
  curatedCollections: 'নির্বাচিত কালেকশন',
  noSearchMatches: (q) => `"${q}" এর জন্য কোনো ফলাফল পাওয়া যায়নি`,
  clearSearch: 'অনুসন্ধান মুছুন',
  inStock: 'স্টকে আছে',
  outOfStock: 'স্টক শেষ',
  onlyLeft: (qty) => `মাত্র ${qty}টি বাকি`,
  freeDelivery: 'ফ্রি ডেলিভারি',
  soldCount: (qty) => `${qty}টি বিক্রি`,
  addToCart: 'কার্টে যোগ করুন',
  addedToCart: 'কার্টে যোগ হয়েছে',
  buyNow: 'এখনই কিনুন',
  quickView: 'দ্রুত দেখুন',
  compareProduct: 'তুলনা করুন',
  addedToCompare: 'তুলনায় যুক্ত',
  saveToWishlist: 'উইশলিস্টে রাখুন',
  savedInWishlist: 'উইশলিস্টে সংরক্ষিত',
  selectOption: 'অপশন নির্বাচন করুন',
  quantity: 'পরিমাণ',
  deliveryEstimate: 'ডেলিভারি অনুমান',
  visitStore: 'স্টোর দেখুন',
  description: 'বিবরণ',
  specifications: 'স্পেসিফিকেশন',
  reviewsTab: (count) => `রিভিউ (${count})`,
  deliveryAndReturns: 'ডেলিভারি ও রিটার্ন নীতি',
  fromSameStore: 'একই স্টোরের আরও পণ্য',
  relatedProducts: 'সম্পর্কিত পণ্যসমূহ',
  recentlyViewed: 'সম্প্রতি দেখা পণ্য',
  filters: 'ফিল্টার',
  resetFilters: 'রিসেট',
  clearAllFilters: 'সব ফিল্টার মুছুন',
  department: 'বিভাগ',
  priceRange: 'মূল্য সীমা (BDT ৳)',
  brand: 'ব্র্যান্ড',
  sellerStore: 'সেলার স্টোর',
  allVerifiedSellers: 'সকল ভেরিফায়েড সেলার',
  productRating: 'পণ্যের রেটিং',
  discount: 'ছাড়',
  deliveryAndCondition: 'ডেলিভারি ও অবস্থা',
  inStockOnly: 'শুধুমাত্র স্টকে থাকা পণ্য',
  freeDeliveryEligible: 'ফ্রি ডেলিভারি প্রযোজ্য',
  anyCondition: 'যেকোনো অবস্থা',
  brandNew: 'নতুন পণ্য',
  refurbished: 'রিফার্বিশড',
  sortBy: 'সাজান',
  showingOf: (shown, total) => `${total}টির মধ্যে ${shown}টি পণ্য`,
  previous: 'পূর্ববর্তী',
  next: 'পরবর্তী',
  noMatchingProducts: 'কোনো মিল পাওয়া যায়নি',
  noMatchingDesc: 'কিছু ফিল্টার কমিয়ে অথবা অন্য কীওয়ার্ড দিয়ে আবার অনুসন্ধান করুন।',
  allProductsHeading: 'মার্কেটপ্লেসের সকল পণ্য',
  availableProductsLabel: 'উপলব্ধ পণ্য',
  subcategoriesHeading: (catName) => (catName ? `${catName} সাব-ক্যাটাগরি` : 'জনপ্রিয় সাব-ক্যাটাগরি'),
  showAllSubcategories: 'সব সাব-ক্যাটাগরি দেখুন',
  itemsCount: (count) => `${count}টি আইটেম`,
  freeShippingProgress: (remaining) => `ফ্রি ডেলিভারির জন্য আর মাত্র ${remaining} টাকার পণ্য যোগ করুন`,
  freeShippingUnlocked: 'অভিনন্দন! ফ্রি ডেলিভারি প্রযোজ্য হয়েছে',
  noItemsCheckout: 'চেকআউটের জন্য কোনো পণ্য নির্বাচিত নেই',
  browseMarketplace: 'মার্কেটপ্লেস ব্রাউজ করুন',
  accountProfile: 'অ্যাকাউন্ট ও প্রোফাইল',
  myOrders: 'আমার অর্ডার',
  trackOrderTab: 'অর্ডার ট্র্যাক',
  savedAddresses: 'সংরক্ষিত ঠিকানা',
  supportFaq: 'সাপোর্ট ও প্রশ্নোত্তর',
  signOut: 'সাইন আউট',
  signInRegister: 'সাইন ইন / নিবন্ধন',
  profileSettings: 'প্রোফাইল সেটিংস',
  saveProfileChanges: 'পরিবর্তন সংরক্ষণ করুন',
  profileSaved: 'প্রোফাইল সংরক্ষিত হয়েছে।',
  notifications: 'নোটিফিকেশন',
  noNotifications: 'এখনো কোনো অর্ডার নোটিফিকেশন নেই।',
  noOrdersYet: 'আপনি এখনো কোনো অর্ডার করেননি।',
  startShopping: 'কেনাকাটা শুরু করুন',
  cancelOrder: 'অর্ডার বাতিল করুন',
  requestReturn: 'রিটার্ন / রিফান্ড অনুরোধ',
  checkOrderStatus: 'অর্ডারের অবস্থা দেখুন',
  saveAddress: 'ঠিকানা সংরক্ষণ করুন',
  openSupportTicket: 'সাপোর্ট টিকেট খুলুন',
  submitTicket: 'টিকেট পাঠান',
  faqTitle: 'সাধারণ প্রশ্নোত্তর',
  loyaltyRewards: 'লয়্যালটি ও রেফারেল',
  steadfastLabel: 'কুরিয়ার ও শিপমেন্ট ট্র্যাকিং',
  steadfastTrackNote: 'ম্যানুয়াল কুরিয়ার শিপমেন্ট ও ট্র্যাকিং স্ট্যাটাস',
  bkashGatewayLabel: 'bKash অফিসিয়াল চেকআউট / পেমেন্ট',
  aiAssistantTitle: 'NEXORA AI PRO',
  aiAssistantSubtitle: 'বাংলা ও ইংরেজি স্মার্ট শপিং ও সাপোর্ট অ্যাসিস্ট্যান্ট',
  aiQuickPrompts: [
    '২,০০০ টাকার মধ্যে সেরা স্মার্টওয়াচ বা ইয়ারবাড দেখাও',
    'আমার অর্ডার ট্র্যাক করতে চাই',
    'bKash পেমেন্ট ও ডেলিভারি চার্জ কত?',
    'চ্যাটের মাধ্যমে পণ্য অর্ডার করতে চাই',
  ],
  heroBadgeFallback: 'ভেরিফায়েড বাংলাদেশি মার্কেটপ্লেস',
  heroHighlights: ['ভেরিফায়েড সেলার', 'স্বচ্ছ ৳ মূল্য', '৬৪-জেলা কুরিয়ার ডেলিভারি'],
};

const EN_COPY: StorefrontCopy = {
  langLabel: 'বাং',
  back: 'Back',
  allCategories: 'All Categories',
  searchPlaceholder: 'Search products, brands, or categories...',
  viewAllResults: (q) => `View all results for "${q}"`,
  recentSearches: 'Recent Searches',
  wishlist: 'Wishlist',
  cart: 'Cart',
  sellerCenter: 'Seller Center',
  signIn: 'Sign In',
  adminPanel: 'Admin Panel',
  stores: 'Stores',
  becomeSeller: 'Become a Seller',
  trackOrder: 'Track Order',
  support: 'Support',
  sellerLogin: 'Seller Login',
  adminConsole: 'Admin Console',
  adminShort: 'Admin',
  home: 'Home',
  categories: 'Categories',
  account: 'Account',
  marketplaceTitle: (siteName) => `${siteName} Marketplace`,
  exploreCategories: 'Explore Categories',
  viewAll: 'View All',
  featuredDeal: 'Featured Deal',
  exploreDeals: 'Explore Deals',
  categoriesHeading: (count) => `Categories (${count})`,
  showPopular12: 'Show Popular 12',
  viewAllCategories: (count) => `View All ${count} Categories`,
  productsCount: (count) => `${count} Products`,
  noProductsTitle: 'No products published yet',
  noProductsDesc: 'Products added by sellers or marketplace administrators will appear here automatically.',
  openSellerStore: 'Open Seller Store',
  customerReviews: 'Customer Reviews',
  sellerProgram: 'Seller Program',
  openYourStore: (siteName) => `Open your store on ${siteName}`,
  sellerCtaDesc: (currency) => `Manage your product catalog, inventory, orders, and payouts in ${currency}.`,
  popularBrands: 'Featured Brands',
  verifiedSellerStores: 'Verified Seller Stores',
  verifiedSeller: 'Verified',
  featurePricingTitle: (currency) => `${currency} Pricing`,
  featurePricingDesc: (currency, symbol) => `All product prices displayed transparently in ${currency} (${symbol}).`,
  featureDeliveryTitle: 'Nationwide Courier Delivery',
  featureDeliveryDesc: 'Reliable delivery across all 64 districts with tracking ID and shipment status updates.',
  featureCheckoutTitle: 'bKash & COD Checkout',
  featureCheckoutDesc: 'Pay seamlessly via bKash or Cash on Delivery across Bangladesh.',
  shoppingCart: (count) => `Shopping Cart (${count})`,
  emptyCartTitle: 'Your cart is empty',
  emptyCartDesc: 'Add verified products from our marketplace categories to get started.',
  exploreProducts: 'Explore Products',
  subtotal: 'Subtotal',
  checkoutCalcNote: 'Delivery charge & coupons calculated transparently at checkout.',
  continueShopping: 'Continue Shopping',
  proceedToCheckout: 'Proceed to Checkout',
  secureCheckout: 'Secure Checkout',
  checkoutCustomerHeading: 'Customer & Delivery Address (Bangladesh)',
  fullName: 'Customer Full Name *',
  bdPhone: 'Bangladesh Mobile Number *',
  bdPhoneInvalid: 'Please enter a valid Bangladesh mobile number (e.g. 017XXXXXXXX or +88017XXXXXXXX).',
  division: 'Division *',
  district: 'District *',
  upazila: 'Upazila / Thana *',
  streetAddress: 'Full Street / House / Road Address *',
  deliveryNotes: 'Delivery Instructions (Optional)',
  paymentMethod: 'Payment Method (bKash / COD)',
  orderSummary: 'Order Summary',
  couponLabel: 'Promo / Coupon Code',
  couponPlaceholder: 'Enter coupon code',
  apply: 'Apply',
  productSubtotal: 'Product Subtotal',
  deliveryCharge: (div) => `Delivery Charge (${div})`,
  free: 'FREE',
  couponDiscount: 'Coupon Discount',
  additionalFee: 'Additional Checkout Fee',
  finalTotal: 'Final Total',
  confirmingOrder: 'Confirming Order...',
  confirmOrder: (total) => `Confirm Order · ${total}`,
  serverVerifiedNote: 'Prices & stock verified on server before confirmation',
  orderConfirmed: 'Order Confirmed',
  printInvoice: 'Print Invoice',
  backToMarketplace: 'Back to Marketplace',
  footerMarketplace: 'Marketplace',
  footerCustomerSeller: 'Customer & Seller',
  footerBdSupport: 'Bangladesh Support',
  footerBrowseCats: (count) => `Browse Categories (${count})`,
  footerCompare: 'Compare Products',
  footerSupportFaq: 'Customer Support & FAQ',
  footerActiveSummary: (products, categories) => `${products} Active Products · ${categories} Categories`,

  browseDepartments: 'Marketplace Departments',
  curatedCollections: 'Curated Collections',
  noSearchMatches: (q) => `No instant matches for "${q}"`,
  clearSearch: 'Clear search',
  inStock: 'In Stock',
  outOfStock: 'Out of Stock',
  onlyLeft: (qty) => `Only ${qty} left`,
  freeDelivery: 'Free Delivery',
  soldCount: (qty) => `${qty} sold`,
  addToCart: 'Add to Cart',
  addedToCart: 'Added to Cart',
  buyNow: 'Buy Now',
  quickView: 'Quick view',
  compareProduct: 'Compare product',
  addedToCompare: 'Added to Compare',
  saveToWishlist: 'Add to Wishlist',
  savedInWishlist: 'Saved in Wishlist',
  selectOption: 'Select Option',
  quantity: 'Quantity',
  deliveryEstimate: 'Delivery Estimate',
  visitStore: 'Visit Store',
  description: 'Description',
  specifications: 'Specifications',
  reviewsTab: (count) => `Reviews (${count})`,
  deliveryAndReturns: 'Delivery & Returns',
  fromSameStore: 'From the Same Store',
  relatedProducts: 'Related Products',
  recentlyViewed: 'Recently Viewed',
  filters: 'Filters',
  resetFilters: 'Reset',
  clearAllFilters: 'Clear All Filters',
  department: 'Department',
  priceRange: 'Price Range (BDT ৳)',
  brand: 'Brand',
  sellerStore: 'Seller Store',
  allVerifiedSellers: 'All Verified Sellers',
  productRating: 'Product Rating',
  discount: 'Discount',
  deliveryAndCondition: 'Delivery & Condition',
  inStockOnly: 'In Stock Only',
  freeDeliveryEligible: 'Free Delivery Eligible',
  anyCondition: 'Any Condition',
  brandNew: 'Brand New',
  refurbished: 'Refurbished',
  sortBy: 'Sort by',
  showingOf: (shown, total) => `Showing ${shown} of ${total}`,
  previous: 'Previous',
  next: 'Next',
  noMatchingProducts: 'No matching products found',
  noMatchingDesc: 'Try removing some active filters or searching a broader product keyword.',
  allProductsHeading: 'All Marketplace Products',
  availableProductsLabel: 'Available Products',
  subcategoriesHeading: (catName) => (catName ? `${catName} Subcategories` : 'Popular Subcategories'),
  showAllSubcategories: 'Show All Subcategories',
  itemsCount: (count) => `${count} items`,
  freeShippingProgress: (remaining) => `Add ${remaining} more to unlock free delivery`,
  freeShippingUnlocked: 'Free delivery unlocked on eligible threshold',
  noItemsCheckout: 'No items ready for checkout',
  browseMarketplace: 'Browse Marketplace',
  accountProfile: 'Account & Profile',
  myOrders: 'My Orders',
  trackOrderTab: 'Track Order',
  savedAddresses: 'Saved Addresses',
  supportFaq: 'Support & FAQ',
  signOut: 'Sign Out',
  signInRegister: 'Sign In / Register',
  profileSettings: 'Profile Settings',
  saveProfileChanges: 'Save Profile Changes',
  profileSaved: 'Profile saved.',
  notifications: 'Notifications',
  noNotifications: 'No order notifications yet.',
  noOrdersYet: "You haven't placed any orders yet.",
  startShopping: 'Start Shopping',
  cancelOrder: 'Cancel Order',
  requestReturn: 'Request Return / Refund',
  checkOrderStatus: 'Check Order Status',
  saveAddress: 'Save Address',
  openSupportTicket: 'Open a Support Ticket',
  submitTicket: 'Submit Ticket',
  faqTitle: 'Frequently Asked Questions',
  loyaltyRewards: 'Rewards & Referrals',
  steadfastLabel: 'Courier & Shipment Tracking',
  steadfastTrackNote: 'Parcel tracking ID and shipment delivery status',
  bkashGatewayLabel: 'bKash Official Checkout / Payment',
  aiAssistantTitle: 'NEXORA AI PRO',
  aiAssistantSubtitle: 'Bilingual Shopping, Tracking & Support Concierge',
  aiQuickPrompts: [
    'Best wireless earbuds or smartwatch under 2,500 BDT',
    'Track my order shipment status',
    'How does bKash payment & Dhaka delivery work?',
    'Help me place a product order via chat',
  ],
  heroBadgeFallback: 'Verified Bangladesh Marketplace',
  heroHighlights: ['Verified Sellers', 'Transparent ৳ Pricing', '64-District Delivery'],
};

const NAV_BN_LABELS: Record<string, string> = {
  home: 'হোম',
  categories: 'ক্যাটাগরি',
  flash: 'ফ্ল্যাশ সেল',
  best: 'বেস্ট সেলার',
  new: 'নতুন পণ্য',
  compare: 'তুলনা',
};

const SECTION_BN_LABELS: Record<string, string> = {
  flash_sale: 'ফ্ল্যাশ ডিলস',
  best_sellers: 'সেরা বিক্রিত পণ্য',
  recommended: 'আপনার জন্য নির্বাচিত',
  trending: 'ট্রেন্ডিং পণ্য',
  new_arrivals: 'নতুন পণ্য',
  top_rated: 'শীর্ষ রেটেড পণ্য',
  special_offers: 'বিশেষ অফার',
  featured_products: 'ফিচার্ড পণ্য',
  featured_brands: 'জনপ্রিয় ব্র্যান্ড',
  popular_categories: 'জনপ্রিয় ক্যাটাগরি',
  popular_stores: 'ভেরিফায়েড সেলার স্টোর',
};

const STATUS_BN_LABELS: Record<string, string> = {
  pending: 'অপেক্ষমাণ',
  under_review: 'পর্যালোচনাধীন',
  confirmed: 'নিশ্চিত',
  processing: 'প্রক্রিয়াধীন',
  shipped: 'প্রেরিত',
  out_for_delivery: 'ডেলিভারির পথে',
  delivered: 'ডেলিভারি সম্পন্ন',
  cancelled: 'বাতিল',
  returned: 'রিটার্ন',
  verified: 'যাচাইকৃত',
  failed: 'ব্যর্থ',
  refund_pending: 'রিফান্ড অপেক্ষমাণ',
  refunded: 'রিফান্ড',
  approved: 'অনুমোদিত',
  published: 'প্রকাশিত',
  draft: 'খসড়া',
  pending_review: 'রিভিউ অপেক্ষায়',
  archived: 'আর্কাইভকৃত',
  paid: 'পরিশোধিত',
  rejected: 'প্রত্যাখ্যাত',
  open: 'খোলা',
  in_progress: 'চলমান',
  resolved: 'সমাধানকৃত',
  closed: 'বন্ধ',
  packed: 'প্যাক সম্পন্ন',
  picked_up: 'কুরিয়ারে হস্তান্তরিত',
  in_transit: 'পথে রয়েছে',
  reconciled: 'সমন্বিত',
  collected: 'নগদ সংগৃহীত',
  initiated: 'প্রক্রিয়া শুরু',
  dismissed: 'বাতিলকৃত',
  blocked: 'ব্লকড',
  in_review: 'রিভিউতে',
  delivered_approval_pending: 'ডেলিভারি অনুমোদন বাকি',
  partial_delivered: 'আংশিক ডেলিভারি',
  unknown: 'অজানা',
  pending_admin_approval: 'অ্যাডমিন অনুমোদনের অপেক্ষায়',
  converted: 'অর্ডারে রূপান্তরিত',
  earning_credit: 'বিক্রয় আয়',
  refund_debit: 'রিফান্ড কর্তন',
  payout_debit: 'পে-আউট',
};

export function localizeNavLabel(id: string, defaultLabel: string, lang: AppLanguage): string {
  if (lang === 'en') return defaultLabel;
  return NAV_BN_LABELS[id] || defaultLabel;
}

export function localizeSectionTitle(key: string, defaultLabel: string, lang: AppLanguage): string {
  if (lang === 'en') return defaultLabel;
  return SECTION_BN_LABELS[key] || defaultLabel;
}

export function localizeStatus(status: string, lang: AppLanguage): string {
  const key = String(status || '').toLowerCase();
  if (lang === 'bn' && STATUS_BN_LABELS[key]) return STATUS_BN_LABELS[key];
  return String(status || '').replace(/_/g, ' ');
}

export function getUiCopy(lang: AppLanguage): StorefrontCopy {
  return lang === 'en' ? EN_COPY : BN_COPY;
}
