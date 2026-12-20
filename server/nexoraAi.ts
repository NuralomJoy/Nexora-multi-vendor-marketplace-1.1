import crypto from 'crypto';
import { GoogleGenAI } from '@google/genai';
import { db } from './db.ts';
import { getAllSettingsMap } from './settingsDefaults.ts';

const FAST_MODEL = 'gemini-3.5-flash-lite';
const DEEP_MODEL = 'gemini-4-hydrogen';
const STT_MODEL = 'gemini-3.5-transcribe';
const TTS_MODEL = 'gemini-3.8-flash-lite-tts';
const AI_CACHE_TTL_MS = 10 * 60 * 1000;

export type AiLanguage = 'en' | 'bn';
export type AiUrgency = 'low' | 'medium' | 'high';
export type AiIssueCategory =
  | 'product_discovery'
  | 'recommendation'
  | 'comparison'
  | 'pricing'
  | 'order_creation'
  | 'order_tracking'
  | 'delivery_issue'
  | 'payment_issue'
  | 'refund_return'
  | 'seller_inquiry'
  | 'general_support';

export interface AiProductCard {
  id: number;
  slug: string;
  name: string;
  brand: string;
  store_name: string;
  selling_price: number;
  discount_percent: number;
  effective_price: number;
  stock_qty: number;
  rating_avg: number;
  image_url: string;
  free_delivery: number;
}

export interface AiOrderDraftPayload {
  id?: number;
  product_id: number;
  product_name: string;
  product_slug: string;
  variant_label: string;
  quantity: number;
  unit_price: number;
  delivery_charge: number;
  total_amount: number;
  customer_name: string;
  customer_phone: string;
  division: string;
  district: string;
  upazila: string;
  full_address: string;
  payment_method: 'cod' | 'bkash' | 'nagad' | 'rocket' | 'bank';
  bkash_tx_id?: string;
  bkash_sender_number?: string;
  status?: 'pending_admin_approval' | 'approved' | 'rejected' | 'converted';
  order_number?: string;
}

export interface AiResponsePayload {
  reply: string;
  intent: AiIssueCategory | string;
  secondaryIntent?: string;
  urgency: AiUrgency;
  missingInfo?: string[];
  language: AiLanguage;
  modelUsed: string;
  latencyMs: number;
  tokensUsed: number;
  cards?: AiProductCard[];
  comparison?: AiProductCard[];
  order_tracking?: {
    order_number: string;
    order_status: string;
    payment_status: string;
    payment_method: string;
    total_amount: number;
    courier_name?: string;
    tracking_number?: string;
    shipment_status?: string;
    delivery_charge?: number;
    estimated_days?: string;
  };
  order_draft?: AiOrderDraftPayload;
}

export interface AiStreamEvent {
  event: 'meta' | 'delta' | 'done' | 'error';
  data: Record<string, unknown>;
}

// Separate clients: default v1 for text Interactions, v1beta for STT/TTS audio models
let cachedTextKey = '';
let cachedTextClient: GoogleGenAI | null = null;
let cachedAudioKey = '';
let cachedAudioClient: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  if (!cachedTextClient || cachedTextKey !== apiKey) {
    cachedTextKey = apiKey;
    cachedTextClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedTextClient;
}

function getAudioGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  if (!cachedAudioClient || cachedAudioKey !== apiKey) {
    cachedAudioKey = apiKey;
    cachedAudioClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedAudioClient;
}

export function isGeminiAudioConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

function getEffectivePrice(sellingPrice: number, discountPercent = 0): number {
  if (!discountPercent || discountPercent <= 0) return Math.round(sellingPrice);
  return Math.max(1, Math.round(sellingPrice * (1 - discountPercent / 100)));
}

function redactSensitiveText(raw: string): string {
  return raw
    .replace(/\b(AIza[0-9A-Za-z\-_]{20,}|sk-[0-9A-Za-z]{20,})\b/g, '[REDACTED_KEY]')
    .replace(/(password|passcode|otp|pin)\s*[:=]\s*\S+/gi, '$1: [REDACTED]');
}

function normalizeBanglaAndTypoQuery(raw: string): string {
  const map: Record<string, string> = {
    taka: 'bdt',
    tk: 'bdt',
    'টাকা': 'bdt',
    'স্মার্টওয়াচ': 'smartwatch watch',
    'স্মার্টওয়াচ': 'smartwatch watch',
    'ঘড়ি': 'watch',
    'ইয়ারবাড': 'earbuds headphone audio',
    'ইয়ারবাড': 'earbuds headphone audio',
    'হেডফোন': 'headphone earbuds audio',
    'মোবাইল': 'phone smartphone mobile',
    'ফোন': 'phone smartphone mobile',
    'জুতা': 'shoes sneakers',
    'পাঞ্জাবি': 'panjabi',
    'শাড়ি': 'sharee saree',
    'শাড়ি': 'sharee saree',
    'কুরিয়ার': 'courier delivery shipment',
    'কুরিয়ার': 'courier delivery shipment',
    'বিকাশ': 'bkash',
    'নগদ': 'nagad',
    'রকেট': 'rocket',
    'ব্যাংক': 'bank transfer',
    'অর্ডার': 'order',
    'দাম': 'price',
    'কম': 'under cheap budget',
    'ভালো': 'best top rated',
    'ফেরত': 'refund return',
    'নষ্ট': 'damaged broken return',
    'ভাঙা': 'damaged broken return',
    'দেরি': 'delay delivery issue',
    'সেলার': 'seller store vendor',
    kinbo: 'buy order',
    'kinte chai': 'buy order',
    'order korbo': 'buy order',
    'dam koto': 'price',
    koto: 'price',
    'track koro': 'track order',
    'parcel kothay': 'track order',
    kothay: 'track order',
    'delivery kobe': 'delivery issue track',
    'tk kete geche': 'payment issue deducted',
    'ferot chai': 'refund return',
    'nosto mal': 'refund return damaged',
    'compare koro': 'compare vs',
    'konta bhalo': 'recommend compare best',
    'valota dekhao': 'recommend best',
    smartwach: 'smartwatch',
    earbud: 'earbuds',
    hedphone: 'headphone',
    shose: 'shoes',
    panjaby: 'panjabi',
    bksh: 'bkash',
    ngd: 'nagad',
    rckt: 'rocket',
  };

  let out = raw.trim();
  for (const [k, v] of Object.entries(map)) {
    const re = new RegExp(k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    if (re.test(out)) {
      out = `${out} ${v}`;
    }
  }
  return out.trim();
}

export function detectQueryLanguage(text: string, fallback: AiLanguage = 'en'): AiLanguage {
  if (/[\u0980-\u09FF]/.test(text)) return 'bn';
  // Detect strong Banglish tokens while honoring user fallback preference
  if (/\b(kinte|kinbo|dam|koto|kothay|dekhao|korbo|chai|bhalo|taka|ferot|nosto|deri|parbo|ki|amar|apnar)\b/i.test(text)) {
    return fallback;
  }
  return fallback;
}

export function classifyIntentAndUrgency(
  raw: string,
  normalizedLower: string,
  hasOrderNum: boolean
): {
  primary: AiIssueCategory;
  secondary?: AiIssueCategory;
  urgency: AiUrgency;
  missingInfo: string[];
  needsDeepReasoning: boolean;
} {
  const hits: AiIssueCategory[] = [];
  const missingInfo: string[] = [];

  if (/\b(refund|return|exchange|damaged|broken|defective|wrong item|ferot|nosto|রিফান্ড|রিটার্ন|নষ্ট|ভাঙা|ভুল পণ্য|ফেরত)\b/i.test(normalizedLower)) {
    hits.push('refund_return');
  }
  if (/\b(bkash|nagad|rocket|bank|trxid|payment|deducted|paid|failed|rejected|pending verification|বিকাশ|নগদ|রকেট|ব্যাংক|পেমেন্ট|টাকা কেটে)\b/i.test(normalizedLower)) {
    hits.push('payment_issue');
  }
  if (/\b(delay|late|missing parcel|not received|rider|delivery issue|deri|পাইনি|দেরি|কুরিয়ার সমস্যা)\b/i.test(normalizedLower)) {
    hits.push('delivery_issue');
  }
  if (hasOrderNum || /\b(track|tracking|parcel|shipment|courier|where is my order|ট্র্যাক|পার্সেল|কোথায়)\b/i.test(normalizedLower)) {
    hits.push('order_tracking');
  }
  if (/\b(compare|vs|versus|difference|better between|তুলনা|পার্থক্য|কোনটা ভালো)\b/i.test(normalizedLower)) {
    hits.push('comparison');
  }
  if (/\b(buy|order|kinbo|kinte chai|purchase|book|অর্ডার করতে|কিনতে চাই|বুক কর)\b/i.test(normalizedLower) && !hits.includes('order_tracking') && !hits.includes('refund_return')) {
    hits.push('order_creation');
  }
  if (/\b(seller|vendor|merchant|open shop|become a seller|store verify|payout|commission|সেলার|দোকান|ভেন্ডর|বিক্রেতা)\b/i.test(normalizedLower)) {
    hits.push('seller_inquiry');
  }
  if (/\b(recommend|suggest|best for|gift|which should|konta bhalo|পরামর্শ|সেরা|সাজেস্ট)\b/i.test(normalizedLower)) {
    hits.push('recommendation');
  }
  if (/\b(price|cost|discount|coupon|offer|under|budget|dam|koto|দাম|ছাড়|কুপন|অফার)\b/i.test(normalizedLower)) {
    hits.push('pricing');
  }
  if (/\b(find|search|show|looking for|stock|available|watch|earbuds|headphone|phone|laptop|shoes|panjabi|sharee|bag|skincare|দেখাও|আছে কি|খুঁজছি)\b/i.test(normalizedLower)) {
    hits.push('product_discovery');
  }

  const primary: AiIssueCategory = hits[0] || 'general_support';
  const secondary: AiIssueCategory | undefined = hits.length > 1 ? hits[1] : undefined;

  let urgency: AiUrgency = 'low';
  if (
    primary === 'payment_issue' && /deducted| কেটে|wrong|failed|rejected|fraud|scam/i.test(normalizedLower) ||
    primary === 'refund_return' && /damaged|broken|wrong|fraud|urgent|নষ্ট|ভাঙা/i.test(normalizedLower) ||
    /\b(urgent|emergency|angry|complaint|scam|fraud|lawyer|police|জরুরি|অভিযোগ|প্রতারণা)\b/i.test(normalizedLower)
  ) {
    urgency = 'high';
  } else if (primary === 'delivery_issue' || primary === 'refund_return' || primary === 'payment_issue' || primary === 'order_tracking') {
    urgency = 'medium';
  }

  if ((primary === 'order_tracking' || primary === 'delivery_issue' || primary === 'refund_return') && !hasOrderNum) {
    missingInfo.push('order_number');
  }
  if (primary === 'order_creation') {
    if (!extractBdPhone(raw)) missingInfo.push('phone_number');
    if (raw.trim().length < 25) missingInfo.push('delivery_address');
  }
  if (primary === 'payment_issue' && /verify|submitted|trxid|deducted|failed/i.test(normalizedLower) && !hasOrderNum) {
    missingInfo.push('order_number_or_trxid');
  }

  const needsDeepReasoning =
    primary === 'comparison' ||
    primary === 'recommendation' ||
    primary === 'refund_return' ||
    primary === 'delivery_issue' ||
    urgency === 'high' ||
    Boolean(secondary);

  return { primary, secondary, urgency, missingInfo, needsDeepReasoning };
}

function extractInteractionText(interaction: unknown): string {
  if (!interaction || typeof interaction !== 'object') return '';
  const obj = interaction as {
    output_text?: string;
    outputs?: Array<{ type?: string; text?: string }>;
    text?: string;
  };
  if (typeof obj.output_text === 'string' && obj.output_text.trim()) return obj.output_text.trim();
  if (typeof obj.text === 'string' && obj.text.trim()) return obj.text.trim();
  if (Array.isArray(obj.outputs)) {
    const chunks = obj.outputs
      .filter((o) => o && (o.type === 'text' || typeof o.text === 'string') && o.text)
      .map((o) => String(o.text).trim());
    if (chunks.length > 0) return chunks.join('\n\n');
  }
  return '';
}

function extractTotalTokens(interaction: unknown): number {
  if (!interaction || typeof interaction !== 'object') return 0;
  const usage = (interaction as { usage?: { total_tokens?: number; input_tokens?: number; output_tokens?: number } }).usage;
  if (!usage) return 0;
  return Number(usage.total_tokens || (Number(usage.input_tokens || 0) + Number(usage.output_tokens || 0)) || 0);
}

async function logAiUsage(entry: {
  conversationId?: number | null;
  endpoint: string;
  modelUsed: string;
  inputMode: 'text' | 'voice';
  tokensUsed: number;
  latencyMs: number;
  cached?: boolean;
  success?: boolean;
  errorCode?: string;
}): Promise<void> {
  try {
    // Estimated USD micro-cost heuristic (for internal telemetry dashboards only)
    const ratePer1k = entry.modelUsed.includes('hydrogen') ? 0.0025 : entry.modelUsed.includes('tts') ? 0.004 : entry.modelUsed.includes('transcribe') ? 0.003 : 0.0004;
    const estCostUsd = entry.cached ? 0 : (entry.tokensUsed / 1000) * ratePer1k;
    await db.run(
      `INSERT INTO ai_usage_logs (conversation_id, channel, intent, model_used, prompt_tokens, output_tokens, estimated_cost_usd, latency_ms, cache_hit, status, error_message)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      entry.conversationId ?? null,
      entry.inputMode,
      entry.endpoint,
      entry.modelUsed,
      0,
      Math.max(0, Math.round(entry.tokensUsed)),
      Number(estCostUsd.toFixed(6)),
      Math.max(0, Math.round(entry.latencyMs)),
      entry.cached ? 1 : 0,
      entry.success === false ? 'error' : 'ok',
      entry.errorCode || ''
    );
  } catch (err) {
    console.warn('[NEXORA AI PRO] Failed to record telemetry row:', err instanceof Error ? err.message : err);
  }
}

async function runGeminiInteraction(
  model: string,
  systemInstruction: string,
  prompt: string,
  thinkingLevel?: 'low' | 'medium' | 'high'
): Promise<{ text: string | null; tokens: number }> {
  const ai = getGeminiClient();
  if (!ai) return { text: null, tokens: 0 };
  try {
    const params: Record<string, unknown> = {
      model,
      input: prompt,
      system_instruction: systemInstruction,
      store: false,
    };
    if (model === DEEP_MODEL && thinkingLevel) {
      params.generation_config = { thinking_level: thinkingLevel };
    }
    const interaction = await Promise.race([
      ai.interactions.create(params as Parameters<typeof ai.interactions.create>[0]),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Gemini timeout')), 25_000)),
    ]);
    const txt = extractInteractionText(interaction);
    return { text: txt || null, tokens: extractTotalTokens(interaction) };
  } catch {
    return { text: null, tokens: 0 };
  }
}

async function searchLiveProducts(query: string, maxBudget?: number, limit = 4): Promise<AiProductCard[]> {
  const normalized = normalizeBanglaAndTypoQuery(query);
  const stopWords = new Set([
    'under', 'below', 'best', 'good', 'cheap', 'top', 'rated', 'show', 'me', 'find', 'for', 'the', 'and', 'with',
    'bdt', 'taka', 'tk', 'compare', 'vs', 'versus', 'product', 'products', 'buy', 'order', 'want', 'price',
    'ami', 'chai', 'dekhao', 'kinbo', 'er', 'moddhe', 'koto', 'please', 'hello', 'hi', 'ki', 'korte', 'hobe',
  ]);
  const tokens = normalized
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !stopWords.has(w) && !/^\d+$/.test(w))
    .slice(0, 6);

  const rows = (await db.all(
    `SELECT p.id, p.slug, p.name, p.brand, p.selling_price, p.discount_percent, p.stock_qty, p.rating_avg,
            p.image_url, p.free_delivery, c.name as category_name, s.name as store_name
     FROM products p
     JOIN categories c ON c.id = p.category_id
     JOIN stores s ON s.id = p.store_id
     WHERE p.status = 'approved' AND c.is_visible = 1 AND s.status = 'active' AND p.stock_qty > 0
     ORDER BY p.is_best_seller DESC, p.rating_avg DESC, p.id DESC
     LIMIT 120`
  )) as Array<Record<string, unknown>>;

  const scored = rows
    .map((r) => {
      const eff = getEffectivePrice(Number(r.selling_price || 0), Number(r.discount_percent || 0));
      if (maxBudget && eff > maxBudget) return { card: null, score: -1 };
      const hay = `${r.name} ${r.brand} ${r.category_name} ${r.store_name}`.toLowerCase();
      let score = Number(r.rating_avg || 0) * 3;
      if (tokens.length > 0) {
        let matched = 0;
        for (const tok of tokens) {
          if (hay.includes(tok)) matched++;
        }
        if (matched === 0) return { card: null, score: -1 };
        score += matched * 30;
      }
      const card: AiProductCard = {
        id: Number(r.id),
        slug: String(r.slug),
        name: String(r.name),
        brand: String(r.brand || ''),
        store_name: String(r.store_name || ''),
        selling_price: Number(r.selling_price || 0),
        discount_percent: Number(r.discount_percent || 0),
        effective_price: eff,
        stock_qty: Number(r.stock_qty || 0),
        rating_avg: Number(r.rating_avg || 0),
        image_url: String(r.image_url || ''),
        free_delivery: Number(r.free_delivery || 0),
      };
      return { card, score };
    })
    .filter((x): x is { card: AiProductCard; score: number } => Boolean(x.card));

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.card);
}

async function lookupKnowledgeAndFaqs(query: string, lang: AiLanguage): Promise<Array<{ title: string; content: string; source: 'kb' | 'faq' }>> {
  const [kbRows, faqRows] = await Promise.all([
    db.all<{ title: string; keywords: string; content: string; language: string }>(
      'SELECT title, keywords, content, language FROM ai_knowledge_base WHERE is_active = 1 ORDER BY id DESC'
    ),
    db.all<{ category: string; question: string; answer: string }>(
      'SELECT category, question, answer FROM faqs WHERE is_active = 1 ORDER BY sort_order ASC LIMIT 25'
    ),
  ]);

  const qNorm = normalizeBanglaAndTypoQuery(query).toLowerCase();
  const tokens = qNorm.split(/\s+/).filter((w) => w.length >= 2);

  const scored: Array<{ title: string; content: string; source: 'kb' | 'faq'; score: number }> = [];
  for (const r of kbRows) {
    const hay = `${r.title} ${r.keywords} ${r.content}`.toLowerCase();
    let score = r.language === lang ? 10 : 0;
    for (const tok of tokens) {
      if (hay.includes(tok)) score += 15;
    }
    scored.push({ title: r.title, content: r.content, source: 'kb', score });
  }
  for (const f of faqRows) {
    const hay = `${f.category} ${f.question} ${f.answer}`.toLowerCase();
    let score = 0;
    for (const tok of tokens) {
      if (hay.includes(tok)) score += 12;
    }
    scored.push({ title: f.question, content: f.answer, source: 'faq', score });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.filter((s) => s.score >= 15).slice(0, 4).map(({ title, content, source }) => ({ title, content, source }));
}

async function lookupCustomerAccountContext(userId?: number | null): Promise<Record<string, unknown> | null> {
  if (!userId) return null;
  const [recentOrders, recentPayments, recentReturns] = await Promise.all([
    db.all<{ order_number: string; order_status: string; payment_status: string; payment_method: string; total_amount: number; courier_name: string; tracking_number: string; steadfast_status: string }>(
      'SELECT order_number, order_status, payment_status, payment_method, total_amount, courier_name, tracking_number, steadfast_status FROM orders WHERE customer_id = ? ORDER BY id DESC LIMIT 3',
      userId
    ),
    db.all<{ order_number: string; payment_method: string; status: string; expected_amount: number; rejection_reason: string }>(
      'SELECT order_number, payment_method, status, expected_amount, rejection_reason FROM payment_submissions WHERE user_id = ? ORDER BY id DESC LIMIT 3',
      userId
    ),
    db.all<{ order_id: number; status: string; reason: string }>(
      'SELECT order_id, status, reason FROM return_requests WHERE user_id = ? ORDER BY id DESC LIMIT 2',
      userId
    ).catch(() => []),
  ]);
  return { recentOrders, recentPayments, recentReturns };
}

function extractBudgetFromText(text: string): number | undefined {
  const bengaliDigits = text.replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
  const cleaned = bengaliDigits.replace(/,/g, '');
  const m =
    cleaned.match(/(?:under|below|within|max|budget|কম|ভিতর|মধ্যে|নিচে|under\s*৳|৳)\s*[:\-]?\s*(\d{2,6})/i) ||
    cleaned.match(/(\d{3,6})\s*(?:bdt|tk|taka|টাকা)/i);
  if (m) {
    const num = Number(m[1]);
    if (Number.isFinite(num) && num >= 50) return num;
  }
  return undefined;
}

function extractOrderNumber(text: string): string | null {
  const m = text.match(/\b(NXR-\d{6,10}-\d{3,6})\b/i);
  return m ? m[1].toUpperCase() : null;
}

function extractBdPhone(text: string): string | null {
  const cleaned = text.replace(/[\s()-]/g, '');
  const m = cleaned.match(/(?:\+?88)?(01[3-9]\d{8})/);
  return m ? m[1] : null;
}

function detectRequestedPaymentMethod(lower: string): 'cod' | 'bkash' | 'nagad' | 'rocket' | 'bank' {
  if (/\b(nagad|নগদ)\b/i.test(lower)) return 'nagad';
  if (/\b(rocket|রকেট)\b/i.test(lower)) return 'rocket';
  if (/\b(bank|ব্যাংক|transfer|eft|npsb)\b/i.test(lower)) return 'bank';
  if (/\b(bkash|বিকাশ)\b/i.test(lower)) return 'bkash';
  return 'cod';
}

function buildSystemInstruction(siteName: string, lang: AiLanguage, activeMethodLabels: string[]): string {
  return [
    `You are NEXORA AI PRO, the official bilingual (English, Bengali / বাংলা, and Banglish-aware) shopping, customer support, manual payment, and Steadfast Courier assistant for ${siteName} Marketplace in Bangladesh.`,
    `Internal 12-step reasoning discipline (never reveal these steps or chain-of-thought): detect language, review context, classify primary/secondary intent & urgency, check missing info, ground strictly in live DB facts below, verify consistency, check privacy, and reply clearly.`,
    `Marketplace Facts: Currency is BDT (৳). Timezone is Asia/Dhaka. Primary delivery courier is Steadfast Courier.`,
    `Primary Payment Methods (ONLY these 5): ${activeMethodLabels.join(', ')}. IMPORTANT: bKash Personal, Nagad Personal, Rocket Personal, and Bank Transfer are MANUAL VERIFICATION accounts (orders stay Pending Verification until Admin confirms). NEVER claim personal accounts are official merchant gateways. Automated merchant gateways remain disabled until configured.`,
    `NEVER invent products, stock counts, prices, tracking numbers, refund statuses, or payment confirmations not present in the context.`,
    `Reply naturally in ${lang === 'bn' ? 'clear, respectful Bengali (বাংলা)' : 'clear, helpful English'} in 2–5 concise sentences. Ask for any missing order number, phone number, or address cleanly when needed.`,
  ].join('\n');
}

async function prepareAiTurnContext(input: {
  message: string;
  language: AiLanguage;
  userId?: number | null;
  conversationId?: number | null;
  inputMode?: 'text' | 'voice';
  history?: Array<{ sender_role: string; content: string }>;
}) {
  const startMs = Date.now();
  const text = redactSensitiveText(input.message.trim());
  const lang = detectQueryLanguage(text, input.language);
  const lower = normalizeBanglaAndTypoQuery(text).toLowerCase();
  const orderNum = extractOrderNumber(text);
  const classification = classifyIntentAndUrgency(text, lower, Boolean(orderNum));
  const settings = await getAllSettingsMap();
  const cacheEnabled = settings.ai_cache_enabled !== false;
  const reasoningMode = String(settings.ai_reasoning_mode || 'balanced');

  const isPersonalLookup =
    classification.primary === 'order_tracking' ||
    classification.primary === 'order_creation' ||
    classification.primary === 'payment_issue' ||
    classification.primary === 'refund_return' ||
    classification.primary === 'delivery_issue';

  const cacheKey =
    cacheEnabled && !isPersonalLookup
      ? crypto.createHash('sha256').update(`${lang}:${reasoningMode}:${lower}`).digest('hex')
      : '';

  return {
    startMs,
    text,
    lang,
    lower,
    orderNum,
    classification,
    settings,
    reasoningMode,
    cacheKey,
    inputMode: input.inputMode || 'text',
  };
}

export async function processCustomerAiMessage(input: {
  message: string;
  language: AiLanguage;
  userId?: number | null;
  conversationId?: number | null;
  inputMode?: 'text' | 'voice';
  history?: Array<{ sender_role: string; content: string }>;
}): Promise<AiResponsePayload> {
  const ctx = await prepareAiTurnContext(input);

  if (ctx.cacheKey) {
    const cached = await db.get<{ response_json: string; expires_at: number }>(
      'SELECT response_json, expires_at FROM ai_response_cache WHERE cache_key = ?',
      ctx.cacheKey
    );
    if (cached && Number(cached.expires_at) > Date.now()) {
      try {
        const parsed = JSON.parse(cached.response_json) as AiResponsePayload;
        const latencyMs = Date.now() - ctx.startMs;
        await logAiUsage({
          conversationId: input.conversationId,
          endpoint: 'chat',
          modelUsed: parsed.modelUsed,
          inputMode: ctx.inputMode,
          tokensUsed: 0,
          latencyMs,
          cached: true,
        });
        return { ...parsed, modelUsed: `${parsed.modelUsed} (cached)`, latencyMs, tokensUsed: 0 };
      } catch {
        // continue fresh
      }
    }
  }

  // 1. Order Tracking & Live Steadfast Courier Lookup
  if (ctx.classification.primary === 'order_tracking') {
    const trackingPayload = await handleTrackingLookup(ctx.text, ctx.orderNum, ctx.lang, input.userId, ctx.startMs, ctx.classification.urgency, ctx.classification.secondary, ctx.classification.missingInfo);
    await logAiUsage({
      conversationId: input.conversationId,
      endpoint: 'chat',
      modelUsed: trackingPayload.modelUsed,
      inputMode: ctx.inputMode,
      tokensUsed: trackingPayload.tokensUsed,
      latencyMs: trackingPayload.latencyMs,
    });
    return trackingPayload;
  }

  // 2. Conversational Order Creation Draft -> Admin Approval Queue
  if (ctx.classification.primary === 'order_creation') {
    const draftPayload = await handleOrderDraft(ctx.text, ctx.lower, ctx.lang, input.userId, ctx.startMs, ctx.classification.missingInfo);
    if (draftPayload) {
      await logAiUsage({
        conversationId: input.conversationId,
        endpoint: 'chat',
        modelUsed: draftPayload.modelUsed,
        inputMode: ctx.inputMode,
        tokensUsed: draftPayload.tokensUsed,
        latencyMs: draftPayload.latencyMs,
      });
      return draftPayload;
    }
  }

  // 3. Multi-Source Grounding (Products, Stores, KB, FAQs, Delivery Zones, Payment Methods, Account Context)
  const budget = extractBudgetFromText(ctx.text);
  const isCompareQuery = ctx.classification.primary === 'comparison';
  const [products, kbArticles, zones, paymentMethods, accountCtx] = await Promise.all([
    searchLiveProducts(ctx.text, budget, isCompareQuery ? 3 : 4),
    lookupKnowledgeAndFaqs(ctx.text, ctx.lang),
    db.all<{ division: string; standard_charge: number; estimated_days: string; free_threshold: number }>(
      'SELECT division, standard_charge, estimated_days, free_threshold FROM delivery_zones WHERE is_enabled = 1 ORDER BY id ASC LIMIT 9'
    ),
    db.all<{ display_name: string; code: string; payment_type: string; account_type: string }>(
      'SELECT display_name, code, payment_type, account_type FROM payment_methods WHERE is_enabled = 1 ORDER BY sort_order ASC'
    ),
    lookupCustomerAccountContext(input.userId),
  ]);

  const useDeep =
    ctx.reasoningMode === 'deep' ||
    ctx.reasoningMode === 'advanced' ||
    (ctx.reasoningMode === 'balanced' && (ctx.classification.needsDeepReasoning || products.length > 0));
  const model = useDeep ? DEEP_MODEL : FAST_MODEL;
  const thinkingLevel: 'low' | 'medium' | 'high' =
    ctx.classification.urgency === 'high' ? 'high' : ctx.reasoningMode === 'fast' ? 'low' : 'medium';

  const siteName = String(ctx.settings.site_name || 'NEXORA');
  const activeMethodLabels = paymentMethods.map((m) => `${m.display_name} (${m.payment_type === 'cod' ? 'COD' : 'manual verification'})`);
  const systemInstruction = buildSystemInstruction(
    siteName,
    ctx.lang,
    activeMethodLabels.length > 0
      ? activeMethodLabels
      : ['bKash Personal', 'Nagad Personal', 'Rocket Personal', 'Bank Transfer', 'Cash on Delivery (COD)']
  );

  const contextBlock = JSON.stringify({
    detectedIntent: ctx.classification.primary,
    secondaryIntent: ctx.classification.secondary || null,
    urgency: ctx.classification.urgency,
    missingInfo: ctx.classification.missingInfo,
    matchedProducts: products.map((p) => ({
      name: p.name,
      brand: p.brand,
      store: p.store_name,
      priceBDT: p.effective_price,
      discountPct: p.discount_percent,
      stock: p.stock_qty,
      rating: p.rating_avg,
      freeDelivery: p.free_delivery === 1,
    })),
    knowledgeBaseAndFaqs: kbArticles,
    deliveryZones: zones.slice(0, 6),
    paymentMethods: paymentMethods.map((m) => ({ name: m.display_name, mode: m.payment_type, type: m.account_type })),
    customerAccountSummary: accountCtx,
    loyaltyEnabled: ctx.settings.loyalty_enabled !== false,
    loyaltyPointsPer100Bdt: Number(ctx.settings.loyalty_points_per_100_bdt ?? 2),
    recentHistory: (input.history || []).slice(-6),
    userQuery: ctx.text,
  });

  const { text: aiReply, tokens } = await runGeminiInteraction(model, systemInstruction, contextBlock, thinkingLevel);
  const finalReply = aiReply || buildDeterministicFallback(ctx.classification.primary, ctx.lang, products, kbArticles, budget);

  const latencyMs = Date.now() - ctx.startMs;
  const responsePayload: AiResponsePayload = {
    reply: finalReply,
    intent: ctx.classification.primary,
    secondaryIntent: ctx.classification.secondary,
    urgency: ctx.classification.urgency,
    missingInfo: ctx.classification.missingInfo,
    language: ctx.lang,
    modelUsed: aiReply ? model : `${model}-kb-fallback`,
    latencyMs,
    tokensUsed: tokens,
    ...(isCompareQuery && products.length >= 2 ? { comparison: products } : products.length > 0 ? { cards: products } : {}),
  };

  await logAiUsage({
    conversationId: input.conversationId,
    endpoint: 'chat',
    modelUsed: responsePayload.modelUsed,
    inputMode: ctx.inputMode,
    tokensUsed: tokens,
    latencyMs,
    cached: false,
  });

  if (ctx.cacheKey && aiReply) {
    try {
      await db.run(
        `INSERT INTO ai_response_cache (cache_key, language, intent, response_json, expires_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(cache_key) DO UPDATE SET response_json = excluded.response_json, expires_at = excluded.expires_at`,
        ctx.cacheKey,
        ctx.lang,
        responsePayload.intent,
        JSON.stringify(responsePayload),
        Date.now() + AI_CACHE_TTL_MS
      );
    } catch {
      // ignore non-critical cache write error
    }
  }

  return responsePayload;
}

export async function* processCustomerAiStream(input: {
  message: string;
  language: AiLanguage;
  userId?: number | null;
  conversationId?: number | null;
  inputMode?: 'text' | 'voice';
  history?: Array<{ sender_role: string; content: string }>;
}): AsyncGenerator<AiStreamEvent, AiResponsePayload, unknown> {
  const ctx = await prepareAiTurnContext(input);

  // Instant cached response
  if (ctx.cacheKey) {
    const cached = await db.get<{ response_json: string; expires_at: number }>(
      'SELECT response_json, expires_at FROM ai_response_cache WHERE cache_key = ?',
      ctx.cacheKey
    );
    if (cached && Number(cached.expires_at) > Date.now()) {
      try {
        const parsed = JSON.parse(cached.response_json) as AiResponsePayload;
        const latencyMs = Date.now() - ctx.startMs;
        yield { event: 'meta', data: { intent: parsed.intent, urgency: parsed.urgency, cached: true } };
        yield { event: 'delta', data: { text: parsed.reply } };
        await logAiUsage({
          conversationId: input.conversationId,
          endpoint: 'chat/stream',
          modelUsed: parsed.modelUsed,
          inputMode: ctx.inputMode,
          tokensUsed: 0,
          latencyMs,
          cached: true,
        });
        return { ...parsed, modelUsed: `${parsed.modelUsed} (cached)`, latencyMs, tokensUsed: 0 };
      } catch {
        // continue fresh
      }
    }
  }

  // Deterministic tracking & order draft paths emit immediately
  if (ctx.classification.primary === 'order_tracking') {
    const res = await handleTrackingLookup(ctx.text, ctx.orderNum, ctx.lang, input.userId, ctx.startMs, ctx.classification.urgency, ctx.classification.secondary, ctx.classification.missingInfo);
    yield { event: 'meta', data: { intent: res.intent, urgency: res.urgency, order_tracking: res.order_tracking } };
    yield { event: 'delta', data: { text: res.reply } };
    await logAiUsage({ conversationId: input.conversationId, endpoint: 'chat/stream', modelUsed: res.modelUsed, inputMode: ctx.inputMode, tokensUsed: 0, latencyMs: res.latencyMs });
    return res;
  }

  if (ctx.classification.primary === 'order_creation') {
    const draftRes = await handleOrderDraft(ctx.text, ctx.lower, ctx.lang, input.userId, ctx.startMs, ctx.classification.missingInfo);
    if (draftRes) {
      yield { event: 'meta', data: { intent: draftRes.intent, urgency: draftRes.urgency, cards: draftRes.cards, order_draft: draftRes.order_draft } };
      yield { event: 'delta', data: { text: draftRes.reply } };
      await logAiUsage({ conversationId: input.conversationId, endpoint: 'chat/stream', modelUsed: draftRes.modelUsed, inputMode: ctx.inputMode, tokensUsed: 0, latencyMs: draftRes.latencyMs });
      return draftRes;
    }
  }

  // Gather live DB context
  const budget = extractBudgetFromText(ctx.text);
  const isCompareQuery = ctx.classification.primary === 'comparison';
  const [products, kbArticles, zones, paymentMethods, accountCtx] = await Promise.all([
    searchLiveProducts(ctx.text, budget, isCompareQuery ? 3 : 4),
    lookupKnowledgeAndFaqs(ctx.text, ctx.lang),
    db.all<{ division: string; standard_charge: number; estimated_days: string; free_threshold: number }>(
      'SELECT division, standard_charge, estimated_days, free_threshold FROM delivery_zones WHERE is_enabled = 1 ORDER BY id ASC LIMIT 9'
    ),
    db.all<{ display_name: string; code: string; payment_type: string; account_type: string }>(
      'SELECT display_name, code, payment_type, account_type FROM payment_methods WHERE is_enabled = 1 ORDER BY sort_order ASC'
    ),
    lookupCustomerAccountContext(input.userId),
  ]);

  const useDeep =
    ctx.reasoningMode === 'deep' ||
    ctx.reasoningMode === 'advanced' ||
    (ctx.reasoningMode === 'balanced' && (ctx.classification.needsDeepReasoning || products.length > 0));
  const model = useDeep ? DEEP_MODEL : FAST_MODEL;
  const thinkingLevel: 'low' | 'medium' | 'high' =
    ctx.classification.urgency === 'high' ? 'high' : ctx.reasoningMode === 'fast' ? 'low' : 'medium';

  const cardsMeta = isCompareQuery && products.length >= 2 ? { comparison: products } : products.length > 0 ? { cards: products } : {};
  yield {
    event: 'meta',
    data: {
      intent: ctx.classification.primary,
      secondaryIntent: ctx.classification.secondary,
      urgency: ctx.classification.urgency,
      model,
      ...cardsMeta,
    },
  };

  const ai = getGeminiClient();
  let fullReply = '';
  let tokensUsed = 0;

  if (ai) {
    const siteName = String(ctx.settings.site_name || 'NEXORA');
    const activeMethodLabels = paymentMethods.map((m) => `${m.display_name} (${m.payment_type === 'cod' ? 'COD' : 'manual verification'})`);
    const systemInstruction = buildSystemInstruction(
      siteName,
      ctx.lang,
      activeMethodLabels.length > 0
        ? activeMethodLabels
        : ['bKash Personal', 'Nagad Personal', 'Rocket Personal', 'Bank Transfer', 'Cash on Delivery (COD)']
    );
    const contextBlock = JSON.stringify({
      detectedIntent: ctx.classification.primary,
      secondaryIntent: ctx.classification.secondary || null,
      urgency: ctx.classification.urgency,
      missingInfo: ctx.classification.missingInfo,
      matchedProducts: products.map((p) => ({
        name: p.name,
        brand: p.brand,
        store: p.store_name,
        priceBDT: p.effective_price,
        discountPct: p.discount_percent,
        stock: p.stock_qty,
        rating: p.rating_avg,
        freeDelivery: p.free_delivery === 1,
      })),
      knowledgeBaseAndFaqs: kbArticles,
      deliveryZones: zones.slice(0, 6),
      paymentMethods: paymentMethods.map((m) => ({ name: m.display_name, mode: m.payment_type, type: m.account_type })),
      customerAccountSummary: accountCtx,
      recentHistory: (input.history || []).slice(-6),
      userQuery: ctx.text,
    });

    try {
      const reqParams: Record<string, unknown> = {
        model,
        input: contextBlock,
        system_instruction: systemInstruction,
        store: false,
        stream: true,
      };
      if (model === DEEP_MODEL) {
        reqParams.generation_config = { thinking_level: thinkingLevel };
      }
      const stream = (await ai.interactions.create(reqParams as Parameters<typeof ai.interactions.create>[0])) as AsyncIterable<Record<string, unknown>>;
      for await (const evt of stream) {
        const eventType = String(evt.event_type || evt.type || '');
        if (eventType === 'content.delta') {
          const deltaObj = evt.delta as { text?: string; type?: string } | undefined;
          if (deltaObj?.text) {
            fullReply += deltaObj.text;
            yield { event: 'delta', data: { text: deltaObj.text } };
          }
        } else if (eventType === 'interaction.completed') {
          const interObj = evt.interaction as { usage?: { total_tokens?: number }; output_text?: string } | undefined;
          if (interObj?.usage?.total_tokens) tokensUsed = Number(interObj.usage.total_tokens);
          if (!fullReply && interObj?.output_text) {
            fullReply = interObj.output_text;
            yield { event: 'delta', data: { text: fullReply } };
          }
        }
      }
    } catch {
      // Fall back gracefully below
    }
  }

  const usedGemini = Boolean(fullReply.trim());
  if (!usedGemini) {
    fullReply = buildDeterministicFallback(ctx.classification.primary, ctx.lang, products, kbArticles, budget);
    // Stream deterministic reply cleanly in two quick chunks for smooth UI rendering
    yield { event: 'delta', data: { text: fullReply } };
  }

  const latencyMs = Date.now() - ctx.startMs;
  const result: AiResponsePayload = {
    reply: fullReply,
    intent: ctx.classification.primary,
    secondaryIntent: ctx.classification.secondary,
    urgency: ctx.classification.urgency,
    missingInfo: ctx.classification.missingInfo,
    language: ctx.lang,
    modelUsed: usedGemini ? model : `${model}-kb-fallback`,
    latencyMs,
    tokensUsed,
    ...cardsMeta,
  };

  await logAiUsage({
    conversationId: input.conversationId,
    endpoint: 'chat/stream',
    modelUsed: result.modelUsed,
    inputMode: ctx.inputMode,
    tokensUsed,
    latencyMs,
    cached: false,
  });

  if (ctx.cacheKey && usedGemini) {
    try {
      await db.run(
        `INSERT INTO ai_response_cache (cache_key, language, intent, response_json, expires_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(cache_key) DO UPDATE SET response_json = excluded.response_json, expires_at = excluded.expires_at`,
        ctx.cacheKey,
        ctx.lang,
        result.intent,
        JSON.stringify(result),
        Date.now() + AI_CACHE_TTL_MS
      );
    } catch {
      // ignore non-critical cache write
    }
  }

  return result;
}

function buildDeterministicFallback(
  intent: AiIssueCategory,
  lang: AiLanguage,
  products: AiProductCard[],
  kbArticles: Array<{ title: string; content: string }>,
  budget?: number
): string {
  if (intent === 'comparison' && products.length >= 2) {
    return lang === 'bn'
      ? `এখানে ${products.length}টি পণ্যের সরাসরি তুলনা দেওয়া হলো: ${products.map((p) => `${p.name} (৳${p.effective_price.toLocaleString()}, রেটিং ${p.rating_avg.toFixed(1)})`).join(' বনাম ')}।`
      : `Here is a side-by-side comparison from our live catalog: ${products.map((p) => `${p.name} (৳${p.effective_price.toLocaleString()}, Rating ${p.rating_avg.toFixed(1)})`).join(' vs ')}.`;
  }
  if (products.length > 0) {
    return lang === 'bn'
      ? `আপনার চাহিদা অনুযায়ী ${products.length}টি যাচাইকৃত পণ্য পাওয়া গেছে${budget ? ` (৳${budget.toLocaleString()}-এর মধ্যে)` : ''}। কার্ড থেকে বিস্তারিত দেখুন অথবা কার্টে যোগ করুন।`
      : `I found ${products.length} verified in-stock product${products.length > 1 ? 's' : ''}${budget ? ` within ৳${budget.toLocaleString()}` : ''}. Select any item below to view specs or add to cart.`;
  }
  if (intent === 'payment_issue') {
    return lang === 'bn'
      ? `NEXORA-তে ৫টি প্রাথমিক পেমেন্ট মাধ্যম রয়েছে: bKash Personal, Nagad Personal, Rocket Personal, Bank Transfer (সবগুলো ম্যানুয়াল ভেরিফিকেশন) এবং ক্যাশ অন ডেলিভারি (COD)। পেমেন্ট যাচাইয়ে সমস্যা হলে আপনার অর্ডার নম্বর ও TrxID দিন বা মানব সহায়তায় যোগাযোগ করুন।`
      : `NEXORA supports 5 primary payment methods: bKash Personal, Nagad Personal, Rocket Personal, Bank Transfer (all manual verification), and Cash on Delivery (COD). Personal accounts are not official merchant gateways. If a transfer is pending or rejected, share your Order Number and TrxID or tap Human Support.`;
  }
  if (kbArticles.length > 0) {
    return kbArticles.slice(0, 2).map((a) => `${a.title}: ${a.content}`).join('\n\n');
  }
  return lang === 'bn'
    ? `আমি NEXORA AI PRO — পণ্য খোঁজা, মূল্য তুলনা, Steadfast কুরিয়ার ট্র্যাকিং, ৫টি পেমেন্ট মাধ্যম (bKash, Nagad, Rocket, Bank Transfer, COD) এবং অর্ডার তৈরিতে সাহায্য করতে পারি।`
    : `I am NEXORA AI PRO. I can help you discover verified marketplace products in BDT (৳), compare items, track Steadfast parcels, answer questions on our 5 payment methods (bKash, Nagad, Rocket, Bank Transfer, COD), or prepare an order draft.`;
}

async function handleTrackingLookup(
  text: string,
  orderNum: string | null,
  lang: AiLanguage,
  userId: number | null | undefined,
  startMs: number,
  urgency: AiUrgency,
  secondary?: AiIssueCategory,
  missingInfo?: string[]
): Promise<AiResponsePayload> {
  if (!orderNum && userId) {
    const latest = await db.get<Record<string, unknown>>(
      'SELECT * FROM orders WHERE customer_id = ? ORDER BY id DESC LIMIT 1',
      userId
    );
    if (latest) {
      return buildTrackingResponse(latest, lang, startMs, urgency, secondary);
    }
  } else if (orderNum) {
    const found = await db.get<Record<string, unknown>>(
      'SELECT * FROM orders WHERE UPPER(order_number) = UPPER(?)',
      orderNum
    );
    const phoneInMsg = extractBdPhone(text);
    const phoneMatches =
      phoneInMsg &&
      found &&
      String(found.phone || '').replace(/\D/g, '').endsWith(phoneInMsg.slice(-8));
    const isOwner = found && userId && Number(found.customer_id) === userId;

    if (found && (isOwner || phoneMatches)) {
      return buildTrackingResponse(found, lang, startMs, urgency, secondary);
    }
    if (found) {
      return {
        reply:
          lang === 'bn'
            ? `নিরাপত্তার জন্য ${orderNum} অর্ডারের স্ট্যাটাস দেখতে অনুগ্রহ করে অর্ডারে ব্যবহৃত বাংলাদেশি মোবাইল নম্বরটিও লিখুন অথবা সাইন ইন করুন।`
            : `For privacy protection, please include the matching Bangladesh phone number used on order ${orderNum} (or sign in) so I can share live Steadfast tracking details.`,
        intent: 'order_tracking',
        secondaryIntent: secondary,
        urgency,
        missingInfo: ['matching_phone_number'],
        language: lang,
        modelUsed: FAST_MODEL,
        latencyMs: Date.now() - startMs,
        tokensUsed: 0,
      };
    }
  }
  return {
    reply:
      lang === 'bn'
        ? 'অর্ডার ট্র্যাক করতে অনুগ্রহ করে আপনার অর্ডার নম্বর (যেমন: NXR-20261217-1234) এবং মোবাইল নম্বর দিন।'
        : 'To track your parcel live with Steadfast Courier, please share your Order Number (e.g., NXR-20261217-1234) and phone number.',
    intent: 'order_tracking',
    secondaryIntent: secondary,
    urgency,
    missingInfo: missingInfo || ['order_number'],
    language: lang,
    modelUsed: FAST_MODEL,
    latencyMs: Date.now() - startMs,
    tokensUsed: 0,
  };
}

async function handleOrderDraft(
  text: string,
  lower: string,
  lang: AiLanguage,
  userId: number | null | undefined,
  startMs: number,
  missingInfo: string[]
): Promise<AiResponsePayload | null> {
  const budget = extractBudgetFromText(text);
  const matchingProducts = await searchLiveProducts(text, budget, 3);
  if (matchingProducts.length === 0) return null;

  const chosen = matchingProducts[0];
  const phoneInText = extractBdPhone(text);
  const zone = await db.get<{ standard_charge: number; free_threshold: number }>(
    "SELECT standard_charge, free_threshold FROM delivery_zones WHERE LOWER(division) = 'dhaka' LIMIT 1"
  );
  const deliveryFee =
    chosen.free_delivery === 1 || chosen.effective_price >= Number(zone?.free_threshold || 3000)
      ? 0
      : Number(zone?.standard_charge ?? 60);
  const userRow = userId
    ? await db.get<{ name: string; phone: string; division: string; district: string }>(
        'SELECT name, phone, division, district FROM users WHERE id = ?',
        userId
      )
    : undefined;

  const paymentMethod = detectRequestedPaymentMethod(lower);
  const draft: AiOrderDraftPayload = {
    product_id: chosen.id,
    product_name: chosen.name,
    product_slug: chosen.slug,
    variant_label: 'Standard',
    quantity: 1,
    unit_price: chosen.effective_price,
    delivery_charge: deliveryFee,
    total_amount: chosen.effective_price + deliveryFee,
    customer_name: userRow?.name || '',
    customer_phone: phoneInText || userRow?.phone || '',
    division: userRow?.division || 'Dhaka',
    district: userRow?.district || 'Dhaka',
    upazila: '',
    full_address: phoneInText && text.length >= 25 ? text.slice(0, 200) : '',
    payment_method: paymentMethod,
    status: 'pending_admin_approval',
  };

  return {
    reply:
      lang === 'bn'
        ? `আমি "${chosen.name}" (৳${chosen.effective_price.toLocaleString()}) এর জন্য অর্ডার ড্রাফট তৈরি করেছি। নিচে ঠিকানা ও পেমেন্ট মাধ্যম যাচাই করে "অ্যাডমিন অনুমোদনের জন্য জমা দিন" বাটনে ক্লিক করুন — অ্যাডমিন অনুমোদনের আগে কোনো অর্ডার চূড়ান্ত হবে না।`
        : `I prepared an order draft for "${chosen.name}" at ৳${chosen.effective_price.toLocaleString()}. Please confirm your name, BD mobile number, address, and payment method below before submitting for Admin approval.`,
    intent: 'order_creation',
    urgency: 'low',
    missingInfo,
    language: lang,
    modelUsed: DEEP_MODEL,
    latencyMs: Date.now() - startMs,
    tokensUsed: 0,
    cards: matchingProducts,
    order_draft: draft,
  };
}

async function buildTrackingResponse(
  order: Record<string, unknown>,
  lang: AiLanguage,
  startMs: number,
  urgency: AiUrgency,
  secondary?: AiIssueCategory
): Promise<AiResponsePayload> {
  const ordNum = String(order.order_number || '');
  const latestShipment = await db.get<{ courier_code: string; tracking_code: string; courier_status: string }>(
    'SELECT courier_code, tracking_code, courier_status FROM courier_shipments WHERE order_id = ? ORDER BY id DESC LIMIT 1',
    order.id
  );

  const shipmentStatus = String(latestShipment?.courier_status || order.steadfast_status || '').trim();
  const courierName = String(order.courier_name || '').trim();
  const trackingNumber = String(order.tracking_number || latestShipment?.tracking_code || order.steadfast_tracking_code || '').trim();
  const deliveryCharge = Number(order.delivery_charge || 0);

  const zone = await db.get<{ estimated_days: string }>(
    'SELECT estimated_days FROM delivery_zones WHERE division = ?',
    String(order.division || 'Dhaka')
  );

  const trackingData = {
    order_number: ordNum,
    order_status: String(order.order_status || 'pending'),
    payment_status: String(order.payment_status || 'pending'),
    payment_method: String(order.payment_method || 'cod'),
    total_amount: Number(order.total_amount || 0),
    courier_name: courierName || undefined,
    tracking_number: trackingNumber || undefined,
    shipment_status: shipmentStatus || undefined,
    delivery_charge: deliveryCharge,
    estimated_days: zone?.estimated_days || '1–3 Days',
  };

  const reply =
    lang === 'bn'
      ? `অর্ডার ${ordNum}: স্ট্যাটাস "${trackingData.order_status}", পেমেন্ট "${trackingData.payment_status}" (৳${trackingData.total_amount.toLocaleString()})।${shipmentStatus || courierName ? ` কুরিয়ার: ${courierName || 'Manual'} (${shipmentStatus || 'pending'}${trackingNumber ? ` · ট্র্যাকিং: ${trackingNumber}` : ''})।` : ` সম্ভাব্য ডেলিভারি: ${trackingData.estimated_days}।`}`
      : `Order ${ordNum} is currently "${trackingData.order_status}" with payment status "${trackingData.payment_status}" (৳${trackingData.total_amount.toLocaleString()}).${shipmentStatus || courierName ? ` Courier: ${courierName || 'Manual'} · Shipment: ${shipmentStatus || 'pending'}${trackingNumber ? ` · Tracking ID: ${trackingNumber}` : ''}.` : ` Estimated delivery: ${trackingData.estimated_days}.`}`;

  return {
    reply,
    intent: 'order_tracking',
    secondaryIntent: secondary,
    urgency,
    language: lang,
    modelUsed: FAST_MODEL,
    latencyMs: Date.now() - startMs,
    tokensUsed: 0,
    order_tracking: trackingData,
  };
}

// ==================== VOICE STT & TTS (Gemini v1beta audio models) ====================
export async function transcribeAudioWithGemini(input: {
  audioBase64: string;
  mimeType: string;
  languageHint?: AiLanguage;
  conversationId?: number | null;
}): Promise<{ transcript: string; language: AiLanguage; modelUsed: string; latencyMs: number }> {
  const ai = getAudioGeminiClient();
  if (!ai) {
    throw new Error('GEMINI_AUDIO_NOT_CONFIGURED');
  }
  const startMs = Date.now();
  const prompt =
    input.languageHint === 'bn'
      ? 'Transcribe this spoken Bangladesh customer message accurately in Bengali or Banglish/English exactly as spoken. Output only the transcript.'
      : 'Transcribe this spoken Bangladesh e-commerce customer message accurately (English, Bengali, or Banglish). Output only the transcript.';

  const interaction = await ai.interactions.create({
    model: STT_MODEL,
    input: [
      { type: 'text', text: prompt },
      { type: 'audio', data: input.audioBase64, mime_type: input.mimeType },
    ],
    store: false,
  } as Parameters<typeof ai.interactions.create>[0]);

  const transcript = extractInteractionText(interaction).trim();
  const latencyMs = Date.now() - startMs;
  await logAiUsage({
    conversationId: input.conversationId,
    endpoint: 'transcribe',
    modelUsed: STT_MODEL,
    inputMode: 'voice',
    tokensUsed: extractTotalTokens(interaction) || 250,
    latencyMs,
  });

  return {
    transcript,
    language: detectQueryLanguage(transcript, input.languageHint || 'en'),
    modelUsed: STT_MODEL,
    latencyMs,
  };
}

export async function synthesizeSpeechWithGemini(input: {
  text: string;
  language?: AiLanguage;
  conversationId?: number | null;
}): Promise<{ audioBuffer: Buffer; mimeType: string; modelUsed: string; latencyMs: number }> {
  const ai = getAudioGeminiClient();
  if (!ai) {
    throw new Error('GEMINI_AUDIO_NOT_CONFIGURED');
  }
  const startMs = Date.now();
  const cleanText = redactSensitiveText(input.text).slice(0, 900);

  const interaction = (await ai.interactions.create({
    model: TTS_MODEL,
    input: cleanText,
    response_format: { type: 'audio' },
    store: false,
  } as Parameters<typeof ai.interactions.create>[0])) as {
    outputs?: Array<{ type?: string; data?: string; mime_type?: string }>;
    output_audio?: { data?: string; mime_type?: string };
    usage?: { total_tokens?: number };
  };

  let audioBase64 = interaction.output_audio?.data || '';
  let mimeType = interaction.output_audio?.mime_type || 'audio/wav';
  if (!audioBase64 && Array.isArray(interaction.outputs)) {
    const audioPart = interaction.outputs.find((o) => o && (o.type === 'audio' || o.mime_type?.startsWith('audio/')) && o.data);
    if (audioPart?.data) {
      audioBase64 = audioPart.data;
      mimeType = audioPart.mime_type || 'audio/wav';
    }
  }
  if (!audioBase64) {
    throw new Error('No audio returned by TTS model');
  }

  const latencyMs = Date.now() - startMs;
  await logAiUsage({
    conversationId: input.conversationId,
    endpoint: 'tts',
    modelUsed: TTS_MODEL,
    inputMode: 'voice',
    tokensUsed: extractTotalTokens(interaction) || Math.ceil(cleanText.length / 4),
    latencyMs,
  });

  return {
    audioBuffer: Buffer.from(audioBase64, 'base64'),
    mimeType,
    modelUsed: TTS_MODEL,
    latencyMs,
  };
}

// ==================== ADMIN 13 AI OPERATIONS MODULES ====================
export const ADMIN_AI_MODULES = [
  'marketplace_overview',
  'sales_forecasting',
  'fraud_risk_audit',
  'bkash_reconciliation',
  'manual_logistics_audit',
  'inventory_restock_alerts',
  'seller_performance_ranking',
  'customer_churn_retention',
  'pricing_margin_optimizer',
  'catalog_quality_check',
  'coupon_campaign_roi',
  'support_ticket_triage',
  'executive_growth_plan',
] as const;

export type AdminAiModuleKey = (typeof ADMIN_AI_MODULES)[number];

export async function runAdminAiModule(input: {
  moduleName: AdminAiModuleKey | string;
  customPrompt?: string;
  adminUserId: number;
}): Promise<{ moduleName: string; modelUsed: string; summary: string; insights: string[]; metrics: Record<string, unknown> }> {
  const startMs = Date.now();
  const [
    orderAgg,
    pendingSubs,
    openFraud,
    lowStock,
    openTickets,
    pendingAiOrders,
    topStores,
    sfStats,
  ] = await Promise.all([
    db.get<{
      total_orders: number;
      gmv: number;
      cod_count: number;
      bkash_count: number;
      nagad_count: number;
      rocket_count: number;
      bank_count: number;
      cancelled_count: number;
    }>(
      `SELECT COUNT(*) as total_orders,
              COALESCE(SUM(CASE WHEN order_status != 'cancelled' THEN total_amount ELSE 0 END), 0) as gmv,
              SUM(CASE WHEN payment_method = 'cod' THEN 1 ELSE 0 END) as cod_count,
              SUM(CASE WHEN payment_method = 'bkash' THEN 1 ELSE 0 END) as bkash_count,
              SUM(CASE WHEN payment_method = 'nagad' THEN 1 ELSE 0 END) as nagad_count,
              SUM(CASE WHEN payment_method = 'rocket' THEN 1 ELSE 0 END) as rocket_count,
              SUM(CASE WHEN payment_method = 'bank' THEN 1 ELSE 0 END) as bank_count,
              SUM(CASE WHEN order_status = 'cancelled' THEN 1 ELSE 0 END) as cancelled_count
       FROM orders`
    ),
    db.get<{ c: number; amt: number }>(
      "SELECT COUNT(*) as c, COALESCE(SUM(expected_amount), 0) as amt FROM payment_submissions WHERE status = 'pending'"
    ),
    db.get<{ c: number }>("SELECT COUNT(*) as c FROM fraud_alerts WHERE status = 'open'"),
    db.all<{ name: string; stock_qty: number }>(
      "SELECT name, stock_qty FROM products WHERE status = 'approved' AND stock_qty <= 5 ORDER BY stock_qty ASC LIMIT 8"
    ),
    db.get<{ c: number }>("SELECT COUNT(*) as c FROM support_tickets WHERE status IN ('open', 'in_progress')"),
    db.get<{ c: number }>("SELECT COUNT(*) as c FROM ai_order_requests WHERE status = 'pending_admin_approval'"),
    db.all<{ name: string; items_sold: number; revenue: number }>(
      `SELECT s.name, COALESCE(SUM(oi.quantity), 0) as items_sold, COALESCE(SUM(oi.line_total), 0) as revenue
       FROM stores s
       LEFT JOIN order_items oi ON oi.store_id = s.id
       GROUP BY s.id, s.name
       ORDER BY revenue DESC LIMIT 5`
    ),
    db.get<{ total_shipments: number; delivered: number }>(
      `SELECT COUNT(*) as total_shipments,
              SUM(CASE WHEN LOWER(courier_status) LIKE '%delivered%' THEN 1 ELSE 0 END) as delivered
       FROM courier_shipments`
    ),
  ]);

  const metrics: Record<string, unknown> = {
    totalOrders: Number(orderAgg?.total_orders || 0),
    grossMerchandiseValueBDT: Number(orderAgg?.gmv || 0),
    codOrders: Number(orderAgg?.cod_count || 0),
    bkashOrders: Number(orderAgg?.bkash_count || 0),
    nagadOrders: Number(orderAgg?.nagad_count || 0),
    rocketOrders: Number(orderAgg?.rocket_count || 0),
    bankOrders: Number(orderAgg?.bank_count || 0),
    cancelledOrders: Number(orderAgg?.cancelled_count || 0),
    pendingManualVerifications: Number(pendingSubs?.c || 0),
    pendingManualAmountBDT: Number(pendingSubs?.amt || 0),
    openFraudAlerts: Number(openFraud?.c || 0),
    lowStockCount: lowStock.length,
    openSupportTickets: Number(openTickets?.c || 0),
    pendingAiOrderApprovals: Number(pendingAiOrders?.c || 0),
    manualShipmentsTotal: Number(sfStats?.total_shipments || 0),
    shipmentsDeliveredCount: Number(sfStats?.delivered || 0),
  };

  const model = DEEP_MODEL;
  const sysPrompt = `You are NEXORA AI PRO Admin Executive Copilot for a Bangladesh Multi-Vendor Marketplace (5 primary payment methods: bKash Personal, Nagad Personal, Rocket Personal, Bank Transfer, and COD; 100% Manual Courier logistics; BDT ৳ currency).
Analyze the live metrics for module "${input.moduleName}" and return strictly concise, actionable operational insights in plain text bullet points (prefix each bullet with "• "). Avoid filler and never invent data.`;

  const aiPrompt = JSON.stringify({
    module: input.moduleName,
    customQuestion: input.customPrompt || '',
    liveMetrics: metrics,
    lowStockSample: lowStock,
    topStores,
  });

  const { text: aiOutput, tokens } = await runGeminiInteraction(model, sysPrompt, aiPrompt, 'medium');
  const summary =
    aiOutput ||
    [
      `NEXORA AI PRO (${input.moduleName.replace(/_/g, ' ')}): GMV ৳${Number(metrics.grossMerchandiseValueBDT).toLocaleString()} across ${metrics.totalOrders} total orders.`,
      `• Payments: ${metrics.bkashOrders} bKash, ${metrics.nagadOrders} Nagad, ${metrics.rocketOrders} Rocket, ${metrics.bankOrders} Bank, and ${metrics.codOrders} COD (${metrics.pendingManualVerifications} pending manual verifications totaling ৳${Number(metrics.pendingManualAmountBDT).toLocaleString()}).`,
      `• Logistics & Risk: ${metrics.manualShipmentsTotal} manual courier shipments tracked (${metrics.shipmentsDeliveredCount} delivered); ${metrics.openFraudAlerts} open fraud alerts.`,
      `• Operations Queue: ${metrics.pendingAiOrderApprovals} AI chat order drafts awaiting approval, ${metrics.openSupportTickets} open support tickets, and ${metrics.lowStockCount} low-stock SKUs needing seller restock.`,
    ].join('\n');

  const insights = summary
    .split('\n')
    .map((line) => line.replace(/^[•\-*\s]+/, '').trim())
    .filter(Boolean)
    .slice(0, 8);

  const usedModel = aiOutput ? model : `${model}-live-db`;
  await db.run(
    'INSERT INTO ai_admin_logs (admin_user_id, module_name, prompt, model_used, result_summary) VALUES (?, ?, ?, ?, ?)',
    input.adminUserId,
    input.moduleName,
    String(input.customPrompt || '').slice(0, 500),
    usedModel,
    summary.slice(0, 1200)
  );
  await logAiUsage({
    endpoint: `admin:${input.moduleName}`,
    modelUsed: usedModel,
    inputMode: 'text',
    tokensUsed: tokens,
    latencyMs: Date.now() - startMs,
  });

  return {
    moduleName: input.moduleName,
    modelUsed: usedModel,
    summary,
    insights,
    metrics,
  };
}
