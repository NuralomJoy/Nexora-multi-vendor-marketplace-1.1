import { db } from './db.ts';
import { DEFAULT_SITE_SETTINGS } from './settingsDefaults.ts';

interface CategorySeed {
  name: string;
  slug: string;
  icon_name: string;
  description: string;
  is_featured: number;
}

const CATEGORIES: CategorySeed[] = [
  { name: 'Electronics', slug: 'electronics', icon_name: 'Cpu', description: 'Smart TVs, audio systems, and home entertainment gear', is_featured: 1 },
  { name: 'Mobile Phones', slug: 'mobile-phones', icon_name: 'Smartphone', description: 'Smartphones and mobile devices', is_featured: 1 },
  { name: 'Mobile Accessories', slug: 'mobile-accessories', icon_name: 'Headphones', description: 'Chargers, power banks, earbuds, and cases', is_featured: 1 },
  { name: 'Computers & Laptops', slug: 'computers-laptops', icon_name: 'Laptop', description: 'Laptops, desktops, and tablets', is_featured: 1 },
  { name: 'Computer Accessories', slug: 'computer-accessories', icon_name: 'Mouse', description: 'Keyboards, mice, monitors, SSDs, and routers', is_featured: 0 },
  { name: "Men's Fashion", slug: 'mens-fashion', icon_name: 'Shirt', description: 'Panjabis, polo shirts, formal wear, and denim', is_featured: 1 },
  { name: "Women's Fashion", slug: 'womens-fashion', icon_name: 'Sparkles', description: 'Sharees, salwar kameez, kurtis, and modest wear', is_featured: 1 },
  { name: "Kids' Fashion", slug: 'kids-fashion', icon_name: 'Smile', description: 'Cotton outfits and everyday wear for kids', is_featured: 0 },
  { name: 'Watches', slug: 'watches', icon_name: 'Watch', description: 'Analog, digital, and smart timepieces', is_featured: 1 },
  { name: 'Shoes', slug: 'shoes', icon_name: 'Footprints', description: 'Formal shoes, sneakers, and sandals', is_featured: 1 },
  { name: 'Bags & Wallets', slug: 'bags-wallets', icon_name: 'Briefcase', description: 'Wallets, laptop backpacks, and totes', is_featured: 1 },
  { name: 'Beauty & Personal Care', slug: 'beauty-personal-care', icon_name: 'Heart', description: 'Cleansers, fragrances, and personal hygiene', is_featured: 1 },
  { name: 'Skincare', slug: 'skincare', icon_name: 'Droplets', description: 'Serums, sunscreens, moisturizers, and face washes', is_featured: 1 },
  { name: 'Hair Care', slug: 'hair-care', icon_name: 'Wind', description: 'Oils, shampoos, and styling tools', is_featured: 0 },
  { name: 'Health & Wellness', slug: 'health-wellness', icon_name: 'Activity', description: 'Monitors, diagnostics, and wellness gear', is_featured: 0 },
  { name: 'Home & Living', slug: 'home-living', icon_name: 'Home', description: 'Bedding, curtains, organizers, and home textiles', is_featured: 1 },
  { name: 'Furniture', slug: 'furniture', icon_name: 'Armchair', description: 'Chairs, study desks, and storage', is_featured: 0 },
  { name: 'Kitchen Appliances', slug: 'kitchen-appliances', icon_name: 'Utensils', description: 'Rice cookers, blenders, kettles, and cooktops', is_featured: 1 },
  { name: 'Home Appliances', slug: 'home-appliances', icon_name: 'Fan', description: 'Coolers, irons, vacuums, and purifiers', is_featured: 0 },
  { name: 'Lighting & Decoration', slug: 'lighting-decoration', icon_name: 'Lamp', description: 'LED desk lamps, lights, and wall clocks', is_featured: 0 },
  { name: 'Grocery & Food', slug: 'grocery-food', icon_name: 'ShoppingBasket', description: 'Rice, cooking oil, honey, and tea', is_featured: 0 },
  { name: 'Baby Products', slug: 'baby-products', icon_name: 'Baby', description: 'Diapers, wipes, lotions, and feeding bottles', is_featured: 0 },
  { name: 'Toys & Games', slug: 'toys-games', icon_name: 'Gamepad2', description: 'Educational blocks, board games, and puzzles', is_featured: 0 },
  { name: 'Books & Stationery', slug: 'books-stationery', icon_name: 'BookOpen', description: 'Books, notebooks, and scientific calculators', is_featured: 0 },
  { name: 'Sports & Fitness', slug: 'sports-fitness', icon_name: 'Dumbbell', description: 'Rackets, bats, yoga mats, and fitness gear', is_featured: 1 },
  { name: 'Outdoor & Travel', slug: 'outdoor-travel', icon_name: 'Compass', description: 'Luggage, camping gear, and flasks', is_featured: 0 },
  { name: 'Automotive Accessories', slug: 'automotive-accessories', icon_name: 'Car', description: 'Engine oils, helmets, and mounts', is_featured: 0 },
  { name: 'Jewellery & Accessories', slug: 'jewellery-accessories', icon_name: 'Gem', description: 'Rings, necklaces, and earrings', is_featured: 0 },
  { name: 'Pet Supplies', slug: 'pet-supplies', icon_name: 'PawPrint', description: 'Pet food, litter, and grooming tools', is_featured: 0 },
  { name: 'Gaming Accessories', slug: 'gaming-accessories', icon_name: 'Joystick', description: 'Mechanical keyboards, headsets, and controllers', is_featured: 0 },
  { name: 'Cameras & Photography', slug: 'cameras-photography', icon_name: 'Camera', description: 'Cameras, tripods, memory cards, and lighting', is_featured: 0 },
  { name: 'Office Supplies', slug: 'office-supplies', icon_name: 'Printer', description: 'Printers, paper reams, and desk organizers', is_featured: 0 },
  { name: "Men's Grooming", slug: 'mens-grooming', icon_name: 'Scissors', description: 'Trimmers, razors, and grooming essentials', is_featured: 0 },
  { name: "Women's Accessories", slug: 'womens-accessories', icon_name: 'Crown', description: 'Hijabs, sunglasses, and scarves', is_featured: 0 },
  { name: 'Islamic Lifestyle Products', slug: 'islamic-lifestyle-products', icon_name: 'Moon', description: 'Prayer mats, attar, tasbih, and Quran stands', is_featured: 0 },
];

export async function seedDatabaseIfEmpty(): Promise<void> {
  const existingCats = (await db.get<{ c: number }>('SELECT COUNT(*) as c FROM categories')) || { c: 0 };

  await db.transaction(async (tx) => {
    if (Number(existingCats.c) === 0) {
      for (let idx = 0; idx < CATEGORIES.length; idx++) {
        const c = CATEGORIES[idx];
        await tx.run(
          'INSERT INTO categories (name, slug, icon_name, image_url, description, sort_order, is_visible, is_featured) VALUES (?, ?, ?, ?, ?, ?, 1, ?)',
          c.name,
          c.slug,
          c.icon_name,
          '',
          c.description,
          idx + 1,
          c.is_featured
        );
      }

      const divisions = [
        ['Dhaka', 60, 110, '1–2 Days', 3000],
        ['Chattogram', 110, 170, '2–3 Days', 4500],
        ['Sylhet', 120, 180, '2–4 Days', 5000],
        ['Rajshahi', 120, 180, '2–4 Days', 5000],
        ['Khulna', 120, 180, '2–4 Days', 5000],
        ['Gazipur', 75, 120, '1–2 Days', 3500],
        ['Rangpur', 130, 190, '3–5 Days', 5500],
        ['Barishal', 130, 190, '3–5 Days', 5500],
        ['Mymensingh', 110, 160, '2–3 Days', 4500],
      ] as const;
      for (const [div, std, exp, days, free] of divisions) {
        await tx.run(
          'INSERT INTO delivery_zones (division, standard_charge, express_charge, estimated_days, free_threshold) VALUES (?, ?, ?, ?, ?)',
          div,
          std,
          exp,
          days,
          free
        );
      }
    }

    // Ensure default site_settings keys exist without overwriting existing configured values
    for (const [k, v] of Object.entries(DEFAULT_SITE_SETTINGS)) {
      const serialized = typeof v === 'string' ? v : JSON.stringify(v);
      await tx.run('INSERT OR IGNORE INTO site_settings (key, value) VALUES (?, ?)', k, serialized);
    }

    // Ensure all 5 primary Bangladesh payment methods exist idempotently (never overwrite admin-configured accounts)
    const bkashRow = await tx.get<{ value: string }>("SELECT value FROM site_settings WHERE key = 'bkash_merchant_number'");
    const bkashNum = bkashRow?.value || '';
    const defaultMethods: Array<{
      code: string;
      display_name: string;
      payment_type: 'manual' | 'cod';
      is_enabled: number;
      sort_order: number;
      merchant_account: string;
      account_type: string;
      instructions: string;
      verification_rules: string;
      bank_details: string;
    }> = [
      {
        code: 'bkash',
        display_name: 'bKash Personal',
        payment_type: 'manual',
        is_enabled: 1,
        sort_order: 1,
        merchant_account: bkashNum,
        account_type: 'Personal (Send Money)',
        instructions: 'Send Money to our bKash Personal number below, then enter your Sender Number, Transaction ID (TrxID), and optional receipt screenshot. Order stays Pending Verification until confirmed by Admin.',
        verification_rules: 'Manual verification against bKash Personal statement before dispatch. Not an automated merchant gateway.',
        bank_details: '',
      },
      {
        code: 'nagad',
        display_name: 'Nagad Personal',
        payment_type: 'manual',
        is_enabled: 1,
        sort_order: 2,
        merchant_account: '',
        account_type: 'Personal (Send Money)',
        instructions: 'Send Money to our Nagad Personal number below, then submit your Sender Number, Transaction ID (TrxID), and optional receipt screenshot. Order stays Pending Verification until confirmed by Admin.',
        verification_rules: 'Manual verification against Nagad Personal statement before dispatch. Not an automated merchant gateway.',
        bank_details: '',
      },
      {
        code: 'rocket',
        display_name: 'Rocket Personal',
        payment_type: 'manual',
        is_enabled: 1,
        sort_order: 3,
        merchant_account: '',
        account_type: 'Personal (Send Money)',
        instructions: 'Send Money to our Rocket Personal number below, then submit your Sender Number, Transaction ID (TrxID), and optional receipt screenshot. Order stays Pending Verification until confirmed by Admin.',
        verification_rules: 'Manual verification against Rocket Personal statement before dispatch. Not an automated merchant gateway.',
        bank_details: '',
      },
      {
        code: 'bank',
        display_name: 'Bank Transfer',
        payment_type: 'manual',
        is_enabled: 1,
        sort_order: 4,
        merchant_account: '',
        account_type: 'Bank Deposit / EFT / NPSB',
        instructions: 'Transfer the exact order total to the listed NEXORA bank account and submit your Sender Bank Name, Account Number/Title, Reference/Slip ID, and optional receipt screenshot.',
        verification_rules: 'Manual reconciliation against bank statement before dispatch.',
        bank_details: '',
      },
      {
        code: 'cod',
        display_name: 'Cash on Delivery (COD)',
        payment_type: 'cod',
        is_enabled: 1,
        sort_order: 5,
        merchant_account: '',
        account_type: 'Cash at Doorstep',
        instructions: 'Pay in cash to the Steadfast Courier delivery rider when your parcel arrives anywhere in Bangladesh.',
        verification_rules: 'Steadfast rider cash collection & admin COD reconciliation upon delivery.',
        bank_details: '',
      },
    ];

    for (const m of defaultMethods) {
      await tx.run(
        `INSERT OR IGNORE INTO payment_methods (code, display_name, payment_type, is_enabled, sort_order, merchant_account, account_type, instructions, verification_rules, bank_details)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        m.code,
        m.display_name,
        m.payment_type,
        m.is_enabled,
        m.sort_order,
        m.merchant_account,
        m.account_type,
        m.instructions,
        m.verification_rules,
        m.bank_details
      );
    }

    // One-time non-destructive alignment to 5 manual/COD methods (keeps existing accounts intact; keeps official gateways disabled)
    const fiveMethodMigrationFlag = await tx.get<{ value: string }>(
      "SELECT value FROM site_settings WHERE key = '__nexora_five_manual_payments_v1'"
    );
    if (!fiveMethodMigrationFlag) {
      await tx.run("UPDATE payment_methods SET is_enabled = 0, payment_type = 'gateway_ready' WHERE code = 'sslcommerz'");
      await tx.run(
        "UPDATE payment_methods SET display_name = 'bKash Personal', account_type = 'Personal (Send Money)', sort_order = 1, instructions = 'Send Money to our bKash Personal number below, then enter your Sender Number, Transaction ID (TrxID), and optional receipt screenshot. Order stays Pending Verification until confirmed by Admin.', verification_rules = 'Manual verification against bKash Personal statement before dispatch. Not an automated merchant gateway.' WHERE code = 'bkash' AND payment_type = 'manual'"
      );
      await tx.run(
        "UPDATE payment_methods SET sort_order = 5, instructions = 'Pay in cash to the assigned courier delivery rider when your parcel arrives anywhere in Bangladesh.' WHERE code = 'cod'"
      );
      await tx.run(
        "UPDATE delivery_zones SET courier_name = 'Manual Courier' WHERE courier_name IS NULL OR courier_name = '' OR courier_name = 'NEXORA Express' OR courier_name = 'Steadfast Courier'"
      );
      await tx.run(
        "UPDATE faqs SET question = 'How do manual payments (bKash, Nagad, Rocket, Bank Transfer) work?', answer = 'NEXORA supports 5 primary payment methods: bKash Personal, Nagad Personal, Rocket Personal, Bank Transfer, and Cash on Delivery (COD). For manual transfers, send the exact BDT total to the listed receiving account and submit your Sender details, TrxID/reference, and optional receipt screenshot. Admin verifies payment before dispatch. Automated merchant gateways remain separate and disabled until configured.' WHERE question LIKE '%bKash payment verification%' OR question LIKE '%Nagad%'"
      );
      await tx.run(
        "UPDATE ai_knowledge_base SET title = '5 Manual Payment Methods & COD Guide', keywords = 'bkash nagad rocket bank transfer cod cash on delivery payment checkout trxid manual verification', content = 'NEXORA accepts 5 primary payment methods: bKash Personal, Nagad Personal, Rocket Personal, Bank Transfer (all manual verification), and Cash on Delivery (COD). Personal accounts are NOT official merchant gateways—every transfer is manually verified by Admin before order dispatch. Official online gateways (such as bKash Tokenized Checkout or SSLCommerz) remain separate and disabled unless configured.' WHERE category = 'Payments' AND language = 'en'"
      );
      await tx.run(
        "UPDATE ai_knowledge_base SET title = '৫টি পেমেন্ট মাধ্যম ও ম্যানুয়াল ভেরিফিকেশন নিয়মাবলী', keywords = 'বিকাশ নগদ রকেট ব্যাংক ট্রান্সফার ক্যাশ অন ডেলিভারি পেমেন্ট bkash nagad rocket bank cod trxid', content = 'NEXORA-তে ৫টি প্রাথমিক পেমেন্ট মাধ্যম রয়েছে: bKash Personal, Nagad Personal, Rocket Personal, Bank Transfer (সবগুলো ম্যানুয়াল ভেরিফিকেশন) এবং ক্যাশ অন ডেলিভারি (COD)। পার্সোনাল অ্যাকাউন্টগুলো অফিসিয়াল মার্চেন্ট গেটওয়ে নয়—ডেলিভারির আগে অ্যাডমিন আপনার TrxID ও রসিদ যাচাই করবেন।' WHERE category = 'Payments' AND language = 'bn'"
      );
      await tx.run(
        "INSERT OR IGNORE INTO site_settings (key, value) VALUES ('__nexora_five_manual_payments_v1', '1')"
      );
    }

    // Safely backfill any historical non-COD manual orders that do not yet have a payment_submissions record
    const legacyManualOrders = (await tx.all(
      `SELECT o.id, o.order_number, o.customer_id, o.payment_method, o.total_amount, o.bkash_tx_id, o.bkash_sender_number,
              o.payment_receipt_url, o.payment_status, o.payment_rejection_reason, o.payment_verified_at, o.created_at
       FROM orders o
       WHERE o.payment_method IN ('bkash', 'nagad', 'rocket', 'bank')
         AND NOT EXISTS (SELECT 1 FROM payment_submissions ps WHERE ps.order_id = o.id)`
    )) as Array<{
      id: number;
      order_number: string;
      customer_id: number | null;
      payment_method: string;
      total_amount: number;
      bkash_tx_id: string;
      bkash_sender_number: string;
      payment_receipt_url: string;
      payment_status: string;
      payment_rejection_reason: string;
      payment_verified_at: string;
      created_at: string;
    }>;
    for (const o of legacyManualOrders) {
      const cleanTrx = String(o.bkash_tx_id || '').trim();
      const mappedStatus =
        o.payment_status === 'verified'
          ? 'verified'
          : o.payment_status === 'refunded'
            ? 'refunded'
            : o.payment_status === 'failed' || o.payment_status === 'rejected'
              ? 'rejected'
              : 'pending';
      await tx.run(
        `INSERT INTO payment_submissions (
           order_id, order_number, user_id, payment_method, expected_amount, submitted_amount, received_amount,
           sender_number, trx_id, trx_id_norm, receipt_url, status, rejection_reason, verified_by, verified_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        o.id,
        o.order_number,
        o.customer_id ?? null,
        o.payment_method,
        Number(o.total_amount || 0),
        Number(o.total_amount || 0),
        mappedStatus === 'verified' ? Number(o.total_amount || 0) : 0,
        o.bkash_sender_number || '',
        cleanTrx,
        cleanTrx.toUpperCase().replace(/\s+/g, ''),
        o.payment_receipt_url || '',
        mappedStatus,
        o.payment_rejection_reason || '',
        mappedStatus === 'verified' ? 'Legacy Migration' : '',
        o.payment_verified_at || '',
        o.created_at,
        o.created_at
      );
    }

    // Backfill referral codes for existing users that do not have one yet
    const usersMissingCode = (await tx.all(
      "SELECT id FROM users WHERE referral_code IS NULL OR referral_code = ''"
    )) as Array<{ id: number }>;
    for (const u of usersMissingCode) {
      const refCode = `NXR${Number(u.id).toString(36).toUpperCase().padStart(3, '0')}${((Number(u.id) * 7919) % 1296).toString(36).toUpperCase().padStart(2, '0')}`;
      await tx.run('UPDATE users SET referral_code = ? WHERE id = ?', refCode, u.id);
    }

    // Ensure default FAQs exist if empty
    const faqCountRow = (await tx.get<{ c: number }>('SELECT COUNT(*) as c FROM faqs')) || { c: 0 };
    if (Number(faqCountRow.c) === 0) {
      const insertFaqSql = 'INSERT INTO faqs (category, question, answer, sort_order, is_active) VALUES (?, ?, ?, ?, 1)';
      await tx.run(
        insertFaqSql,
        'Pricing & Transparency',
        'How does NEXORA price transparency work?',
        'Every product displays its full NEXORA selling price upfront in BDT (৳) with clear shipping fees and instant coupon calculations.',
        1
      );
      await tx.run(
        insertFaqSql,
        'Payments & Verification',
        'How do manual payments (bKash, Nagad, Rocket, Bank Transfer) work?',
        'NEXORA supports 5 primary payment methods: bKash Personal, Nagad Personal, Rocket Personal, Bank Transfer, and Cash on Delivery (COD). For manual transfers, send the exact BDT total to the listed receiving account and submit your Sender details, TrxID/reference, and optional receipt screenshot. Admin verifies payment before dispatch.',
        2
      );
      await tx.run(
        insertFaqSql,
        'Delivery & Shipping',
        'How does Steadfast Courier deliver across Bangladesh?',
        'Dhaka & Gazipur orders typically deliver in 1–2 days via Steadfast Courier; outside Dhaka takes 2–5 business days with live consignment tracking.',
        3
      );
      await tx.run(
        insertFaqSql,
        'Seller Program',
        'How can I become a seller on NEXORA?',
        'Click Become a Seller in the header, register your business store name and division, and start listing products from your Seller Dashboard.',
        4
      );
    }

    // Ensure bilingual NEXORA AI PRO Knowledge Base defaults exist
    const kbCountRow = (await tx.get<{ c: number }>('SELECT COUNT(*) as c FROM ai_knowledge_base')) || { c: 0 };
    if (Number(kbCountRow.c) === 0) {
      const insertKbSql =
        'INSERT INTO ai_knowledge_base (category, language, title, keywords, content, is_active) VALUES (?, ?, ?, ?, ?, 1)';
      const kbSeeds: Array<[string, 'en' | 'bn', string, string, string]> = [
        [
          'Shipping',
          'en',
          'Nationwide Courier Delivery & Charges',
          'delivery shipping courier tracking charge days dhaka outside',
          'NEXORA dispatches nationwide parcels across all 64 districts via trusted couriers assigned manually by our fulfillment team. Dhaka & Gazipur typically take 1–2 days (from ৳60–75); other divisions take 2–5 days (৳110–130). Track your courier name, tracking ID, and shipment status directly in your Order Dashboard.',
        ],
        [
          'Shipping',
          'bn',
          'সারা দেশে কুরিয়ার ডেলিভারি ও চার্জ',
          'ডেলিভারি কুরিয়ার চার্জ কত দিন ঢাকা বাইরে delivery tracking',
          'NEXORA আমাদের ফুলফিলমেন্ট টিম কর্তৃক নির্ধারিত কুরিয়ারের মাধ্যমে সারাদেশের ৬৪ জেলায় ডেলিভারি করে। ঢাকা ও গাজীপুরে ১–২ দিন (৳৬০–৭৫ থেকে শুরু) এবং ঢাকার বাইরে ২–৫ দিন (৳১১০–১৩০) সময় লাগে। আপনার অর্ডার ড্যাশবোর্ডেই কুরিয়ার নাম, ট্র্যাকিং আইডি এবং শিপমেন্ট স্ট্যাটাস দেখতে পারবেন।',
        ],
        [
          'Payments',
          'en',
          '5 Manual Payment Methods & COD Guide',
          'bkash nagad rocket bank transfer cod cash on delivery payment checkout trxid manual verification',
          'NEXORA accepts 5 primary payment methods: bKash Personal, Nagad Personal, Rocket Personal, Bank Transfer (all manual verification), and Cash on Delivery (COD). Personal accounts are NOT official merchant gateways—every transfer is manually verified by Admin before order dispatch. Official online gateways remain separate and disabled unless configured.',
        ],
        [
          'Payments',
          'bn',
          '৫টি পেমেন্ট মাধ্যম ও ম্যানুয়াল ভেরিফিকেশন নিয়মাবলী',
          'বিকাশ নগদ রকেট ব্যাংক ট্রান্সফার ক্যাশ অন ডেলিভারি পেমেন্ট bkash nagad rocket bank cod trxid',
          'NEXORA-তে ৫টি প্রাথমিক পেমেন্ট মাধ্যম রয়েছে: bKash Personal, Nagad Personal, Rocket Personal, Bank Transfer (সবগুলো ম্যানুয়াল ভেরিফিকেশন) এবং ক্যাশ অন ডেলিভারি (COD)। পার্সোনাল অ্যাকাউন্টগুলো অফিসিয়াল মার্চেন্ট গেটওয়ে নয়—ডেলিভারির আগে অ্যাডমিন আপনার TrxID ও রসিদ যাচাই করবেন।',
        ],
        [
          'Returns',
          'en',
          '7-Day Return & Refund Policy',
          'return refund exchange broken damaged wrong item warranty',
          'Unopened, damaged, or wrong items can be requested for return within 7 days of delivery from Account -> My Orders. Approved refunds are reconciled directly via Payment Center to your original payment channel.',
        ],
        [
          'Returns',
          'bn',
          '৭ দিনের রিটার্ন ও রিফান্ড নীতিমালা',
          'রিটার্ন রিফান্ড নষ্ট ভাঙা ফেরত warranty',
          'ডেলিভারির ৭ দিনের মধ্যে ক্ষতিগ্রস্ত, ভুল বা অব্যবহৃত পণ্যের জন্য Account -> My Orders থেকে রিটার্ন অনুরোধ করতে পারবেন। অনুমোদিত রিফান্ড সরাসরি মূল মাধ্যমে ফেরত দেওয়া হয়।',
        ],
        [
          'Rewards',
          'en',
          'Loyalty Points & Referral Rewards',
          'loyalty points referral discount reward bonus earn redeem',
          'Verified customers earn loyalty points on completed orders and bonus points when referring friends using their NEXORA referral code. Redeem points directly at checkout for BDT discounts.',
        ],
        [
          'Rewards',
          'bn',
          'লয়্যালটি পয়েন্ট ও রেফারেল বোনাস',
          'পয়েন্ট রেফারেল ছাড় বোনাস loyalty points',
          'নিবন্ধিত ক্রেতারা প্রতিটি সম্পন্ন অর্ডারে লয়্যালটি পয়েন্ট অর্জন করেন এবং বন্ধুদের রেফার করলে বোনাস পয়েন্ট পান। চেকআউটে পয়েন্ট ব্যবহার করে সরাসরি ৳ ছাড় পাওয়া যায়।',
        ],
      ];
      for (const [cat, lang, title, kw, content] of kbSeeds) {
        await tx.run(insertKbSql, cat, lang, title, kw, content);
      }
    }
  });
}
