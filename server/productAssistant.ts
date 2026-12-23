import { GoogleGenAI } from '@google/genai';
import { db } from './db.ts';
import { getAppConfig } from './env.ts';

const PRODUCT_ASSISTANT_MODEL = 'gemini-3.5-flash-lite';

export interface ProductAssistantCategoryOption {
  id: number;
  name: string;
  slug: string;
}

export interface ProductAssistantInput {
  name: string;
  brand?: string;
  categoryName?: string;
  categoryId?: number | null;
  priceBdt?: number | null;
  discountPriceBdt?: number | null;
  discountPercent?: number | null;
  stockQty?: number | null;
  condition?: string;
  freeDelivery?: boolean;
  notes?: string;
  productUrl?: string;
  storeName?: string;
  fbPageName?: string;
  variants?: string[];
}

export interface ProductAssistantOutput {
  improvedTitle: string;
  description: string;
  shortDescriptionEn: string;
  shortDescriptionBn: string;
  captionEn: string;
  captionBn: string;
  seoTitle: string;
  metaDescription: string;
  suggestedCategoryId: number | null;
  suggestedCategoryName: string;
  modelUsed: string;
  usedFallback: boolean;
}

function matchBestCategory(
  text: string,
  categories: ProductAssistantCategoryOption[],
  explicitCategoryId?: number | null
): ProductAssistantCategoryOption | null {
  if (explicitCategoryId) {
    const exact = categories.find((c) => Number(c.id) === Number(explicitCategoryId));
    if (exact) return exact;
  }
  const lower = text.toLowerCase();
  if (!lower.trim()) return null;

  let best: ProductAssistantCategoryOption | null = null;
  let bestScore = 0;

  for (const cat of categories) {
    const tokens = `${cat.name} ${cat.slug}`
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 3);
    let score = 0;
    for (const token of tokens) {
      if (lower.includes(token)) score += 2;
    }
    if (score > bestScore) {
      bestScore = score;
      best = cat;
    }
  }

  return bestScore > 0 ? best : null;
}

export function buildDeterministicProductAssistant(
  input: ProductAssistantInput,
  categories: ProductAssistantCategoryOption[]
): ProductAssistantOutput {
  const name = String(input.name || 'NEXORA Featured Product').trim().slice(0, 140);
  const brand = String(input.brand || '').trim().slice(0, 80);
  const notes = String(input.notes || '').trim().slice(0, 1200);
  const storeName = String(input.storeName || '').trim().slice(0, 80);
  const productUrl = String(input.productUrl || '').trim();
  const hasPrice =
    typeof input.priceBdt === 'number' && Number.isFinite(input.priceBdt) && input.priceBdt > 0;
  const price = hasPrice ? Math.round(Number(input.priceBdt)) : null;
  const discount =
    typeof input.discountPercent === 'number' &&
    Number.isFinite(input.discountPercent) &&
    input.discountPercent > 0
      ? Math.min(90, Math.round(input.discountPercent))
      : 0;
  const hasStock =
    typeof input.stockQty === 'number' && Number.isFinite(input.stockQty) && input.stockQty >= 0;
  const stockQty = hasStock ? Math.floor(Number(input.stockQty)) : null;
  const matchedCategory = matchBestCategory(
    `${name} ${brand} ${input.categoryName || ''} ${notes}`,
    categories,
    input.categoryId
  );
  const categoryLabel =
    String(input.categoryName || matchedCategory?.name || '').trim() || 'Marketplace Essentials';

  const descParts: string[] = [];
  descParts.push(
    brand && brand.toLowerCase() !== 'generic'
      ? `${name} by ${brand} — available now on NEXORA Bangladesh (${categoryLabel}).`
      : `${name} — available now on NEXORA Bangladesh (${categoryLabel}).`
  );
  if (notes) {
    descParts.push(notes);
  }
  const specBullets: string[] = [];
  if (brand) specBullets.push(`Brand: ${brand}`);
  if (categoryLabel) specBullets.push(`Category: ${categoryLabel}`);
  if (input.condition === 'refurbished') {
    specBullets.push('Condition: Refurbished');
  } else if (input.condition === 'new') {
    specBullets.push('Condition: Brand New');
  }
  if (input.freeDelivery) specBullets.push('Delivery: Free Delivery Available');
  if (stockQty !== null) {
    specBullets.push(stockQty > 0 ? `Availability: In Stock (${stockQty} units)` : 'Availability: Out of Stock');
  }
  if (specBullets.length > 0) {
    descParts.push(specBullets.map((b) => `• ${b}`).join('\n'));
  }
  descParts.push(
    'Cash on Delivery & verified bKash / Nagad / Rocket / Bank payments across all 64 districts of Bangladesh.'
  );
  const description = descParts.join('\n\n').slice(0, 2200);

  const enLines: string[] = [
    brand && brand.toLowerCase() !== 'generic' ? `✨ ${name} (${brand})` : `✨ ${name}`,
  ];
  if (notes) {
    enLines.push('', notes.slice(0, 280));
  }
  if (price !== null) {
    enLines.push(
      '',
      discount > 0
        ? `💰 Price: ৳${price.toLocaleString('en-US')} (${discount}% OFF)`
        : `💰 Price: ৳${price.toLocaleString('en-US')}`
    );
  } else {
    enLines.push('', '💰 Check live price on NEXORA');
  }
  if (input.freeDelivery) {
    enLines.push('🚚 Free Delivery Eligible');
  }
  if (storeName) {
    enLines.push(`🏪 Seller: ${storeName}`);
  }
  enLines.push('📦 Nationwide Delivery Across Bangladesh (COD / bKash / Nagad / Rocket)');
  if (productUrl) {
    enLines.push('', `🛒 Order directly on NEXORA:\n${productUrl}`);
  }
  enLines.push('', '#NEXORA #NexoraBangladesh #OnlineShoppingBD');

  const bnLines: string[] = [
    brand && brand.toLowerCase() !== 'generic' ? `✨ ${name} (${brand})` : `✨ ${name}`,
  ];
  if (notes) {
    bnLines.push('', notes.slice(0, 260));
  }
  if (price !== null) {
    bnLines.push(
      '',
      discount > 0
        ? `💰 মূল্য: ৳${price.toLocaleString('en-US')} (${discount}% ছাড়)`
        : `💰 মূল্য: ৳${price.toLocaleString('en-US')}`
    );
  } else {
    bnLines.push('', '💰 বর্তমান মূল্য জানতে NEXORA ওয়েবসাইট ভিজিট করুন');
  }
  if (input.freeDelivery) {
    bnLines.push('🚚 ফ্রি ডেলিভারি সুবিধা রয়েছে');
  }
  bnLines.push('📦 সারা বাংলাদেশে ক্যাশ অন ডেলিভারি এবং বিকাশ/নগদ/রকেটে নিরাপদ পেমেন্ট');
  if (productUrl) {
    bnLines.push('', `🛒 এখনই অর্ডার করুন:\n${productUrl}`);
  }
  bnLines.push('', '#NEXORA #নেক্সোরা #বাংলাদেশশপিং');

  const seoTitleBase =
    brand && brand.toLowerCase() !== 'generic'
      ? `${name} by ${brand} | NEXORA Bangladesh`
      : `${name} | NEXORA Bangladesh`;
  const seoTitle = seoTitleBase.slice(0, 70);

  const metaParts = [
    `Buy ${name}${brand && brand.toLowerCase() !== 'generic' ? ` by ${brand}` : ''} on NEXORA Bangladesh.`,
    price !== null ? `Price: ৳${price.toLocaleString('en-US')}.` : '',
    input.freeDelivery ? 'Free delivery eligible.' : 'Fast nationwide delivery & Cash on Delivery.',
  ].filter(Boolean);
  const metaDescription = metaParts.join(' ').slice(0, 160);

  const cleanTitle = name
    .replace(/\s+/g, ' ')
    .replace(/[|•★🔥✨💥🚀]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  const improvedTitle =
    brand && brand.toLowerCase() !== 'generic' && !cleanTitle.toLowerCase().includes(brand.toLowerCase())
      ? `${brand} ${cleanTitle}`.slice(0, 120)
      : cleanTitle || name;

  const shortDescriptionEnParts = [
    `${improvedTitle}${categoryLabel ? ` (${categoryLabel})` : ''}.`,
    notes ? notes.split(/\n+/)[0].slice(0, 120) : '',
    price !== null ? `Price: ৳${price.toLocaleString('en-US')}.` : '',
    input.freeDelivery ? 'Free delivery available.' : 'Fast nationwide delivery in Bangladesh.',
  ].filter(Boolean);
  const shortDescriptionEn = shortDescriptionEnParts.join(' ').slice(0, 220);

  const shortDescriptionBnParts = [
    `${improvedTitle}${categoryLabel ? ` (${categoryLabel})` : ''}।`,
    price !== null ? `মূল্য: ৳${price.toLocaleString('en-US')}।` : '',
    input.freeDelivery ? 'ফ্রি ডেলিভারি সুবিধা রয়েছে।' : 'সারা বাংলাদেশে দ্রুত ক্যাশ অন ডেলিভারি।',
  ].filter(Boolean);
  const shortDescriptionBn = shortDescriptionBnParts.join(' ').slice(0, 240);

  return {
    improvedTitle,
    description,
    shortDescriptionEn,
    shortDescriptionBn,
    captionEn: enLines.join('\n'),
    captionBn: bnLines.join('\n'),
    seoTitle,
    metaDescription,
    suggestedCategoryId: matchedCategory ? Number(matchedCategory.id) : null,
    suggestedCategoryName: matchedCategory ? matchedCategory.name : categoryLabel,
    modelUsed: 'deterministic-template',
    usedFallback: true,
  };
}

export async function generateProductAssistantContent(
  input: ProductAssistantInput
): Promise<ProductAssistantOutput> {
  const categories = (await db.all<ProductAssistantCategoryOption>(
    'SELECT id, name, slug FROM categories ORDER BY sort_order ASC, id ASC'
  )) as ProductAssistantCategoryOption[];

  const fallback = buildDeterministicProductAssistant(input, categories);
  const { geminiApiKey } = getAppConfig();

  if (!geminiApiKey) {
    return fallback;
  }

  try {
    const ai = new GoogleGenAI({
      apiKey: geminiApiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const categoryList = categories.map((c) => `${c.id}: ${c.name}`).join('\n');
    const systemInstruction = [
      'You are the NEXORA Bangladesh Marketplace Merchandising & Bilingual Copy Assistant.',
      'Clean up and organize raw Facebook post or seller product text into polished marketplace copy.',
      'CRITICAL NON-INVENTION RULES:',
      '1. NEVER invent a price if price_bdt is null/absent. Do not fabricate discounts, warranties, specs, battery hours, or stock quantities that were not provided.',
      '2. improved_title must be clear, concise, e-commerce ready (no spam emojis, no ALL CAPS shouting, max 120 chars).',
      '3. description must organize provided facts cleanly with short overview + bullet points for key details.',
      '4. short_description_en: 1-2 crisp English sentences (max 220 chars).',
      '5. short_description_bn: 1-2 natural, polite Bangladeshi Bengali (বাংলা) sentences (max 240 chars).',
      '6. If product_url is provided, include that exact product_url inside both caption_en and caption_bn.',
      '7. seo_title max 70 characters; meta_description max 160 characters.',
      '8. suggested_category_id MUST be one of the provided category IDs or null.',
    ].join('\n');

    const prompt = JSON.stringify(
      {
        product_name: String(input.name || '').trim(),
        brand: String(input.brand || '').trim() || null,
        selected_category: String(input.categoryName || '').trim() || null,
        fb_page_name: String(input.fbPageName || '').trim() || null,
        variants: Array.isArray(input.variants) && input.variants.length > 0 ? input.variants : null,
        price_bdt:
          typeof input.priceBdt === 'number' && Number.isFinite(input.priceBdt) && input.priceBdt > 0
            ? Math.round(input.priceBdt)
            : null,
        discount_price_bdt:
          typeof input.discountPriceBdt === 'number' && Number.isFinite(input.discountPriceBdt) && input.discountPriceBdt > 0
            ? Math.round(input.discountPriceBdt)
            : null,
        discount_percent:
          typeof input.discountPercent === 'number' && Number.isFinite(input.discountPercent)
            ? Math.round(input.discountPercent)
            : 0,
        stock_qty:
          typeof input.stockQty === 'number' && Number.isFinite(input.stockQty)
            ? Math.floor(input.stockQty)
            : null,
        condition: input.condition || 'new',
        free_delivery: Boolean(input.freeDelivery),
        store_name: String(input.storeName || '').trim() || null,
        product_url: String(input.productUrl || '').trim() || null,
        seller_notes: String(input.notes || '').trim().slice(0, 1500) || null,
        available_categories: categoryList,
      },
      null,
      2
    );

    const interaction = await Promise.race([
      ai.interactions.create({
        model: PRODUCT_ASSISTANT_MODEL,
        input: prompt,
        system_instruction: systemInstruction,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              improved_title: { type: 'string' },
              description: { type: 'string' },
              short_description_en: { type: 'string' },
              short_description_bn: { type: 'string' },
              caption_en: { type: 'string' },
              caption_bn: { type: 'string' },
              seo_title: { type: 'string' },
              meta_description: { type: 'string' },
              suggested_category_id: { type: ['integer', 'null'] },
            },
            required: [
              'improved_title',
              'description',
              'short_description_en',
              'short_description_bn',
              'caption_en',
              'caption_bn',
              'seo_title',
              'meta_description',
              'suggested_category_id',
            ],
          },
        },
      } as Parameters<typeof ai.interactions.create>[0]),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Gemini product assistant timeout')), 10_000)
      ),
    ]);

    const rawText = ((interaction as { output_text?: string }).output_text || '').trim();
    if (!rawText) return fallback;

    const parsed = JSON.parse(rawText) as {
      improved_title?: string;
      description?: string;
      short_description_en?: string;
      short_description_bn?: string;
      caption_en?: string;
      caption_bn?: string;
      seo_title?: string;
      meta_description?: string;
      suggested_category_id?: number | null;
    };

    const matchedCat =
      parsed.suggested_category_id !== null && parsed.suggested_category_id !== undefined
        ? categories.find((c) => Number(c.id) === Number(parsed.suggested_category_id)) || null
        : null;

    const productUrl = String(input.productUrl || '').trim();
    let captionEn = String(parsed.caption_en || fallback.captionEn).trim().slice(0, 3000);
    let captionBn = String(parsed.caption_bn || fallback.captionBn).trim().slice(0, 3000);
    if (productUrl && !captionEn.includes(productUrl)) {
      captionEn = `${captionEn}\n\n🛒 ${productUrl}`;
    }
    if (productUrl && !captionBn.includes(productUrl)) {
      captionBn = `${captionBn}\n\n🛒 ${productUrl}`;
    }

    return {
      improvedTitle: String(parsed.improved_title || fallback.improvedTitle).trim().slice(0, 120),
      description: String(parsed.description || fallback.description).trim().slice(0, 2500),
      shortDescriptionEn: String(parsed.short_description_en || fallback.shortDescriptionEn).trim().slice(0, 240),
      shortDescriptionBn: String(parsed.short_description_bn || fallback.shortDescriptionBn).trim().slice(0, 260),
      captionEn,
      captionBn,
      seoTitle: String(parsed.seo_title || fallback.seoTitle).trim().slice(0, 70),
      metaDescription: String(parsed.meta_description || fallback.metaDescription).trim().slice(0, 160),
      suggestedCategoryId: matchedCat
        ? Number(matchedCat.id)
        : fallback.suggestedCategoryId,
      suggestedCategoryName: matchedCat
        ? matchedCat.name
        : fallback.suggestedCategoryName,
      modelUsed: PRODUCT_ASSISTANT_MODEL,
      usedFallback: false,
    };
  } catch (err) {
    console.warn('[PRODUCT_ASSISTANT] Falling back to deterministic template:', err instanceof Error ? err.message : 'unknown');
    return fallback;
  }
}
