import { GoogleGenAI } from '@google/genai';
import { db } from './db.ts';
import { getAppConfig } from './env.ts';
import { logIntegrationEvent } from './commerceCrypto.ts';
import { processCustomerAiMessage, transcribeAudioWithGemini, type AiLanguage } from './nexoraAi.ts';
import { getAllSettingsMap } from './settingsDefaults.ts';

const VISION_MODEL = 'gemini-3.5-flash-lite';

function getGeminiClient(): GoogleGenAI | null {
  const { geminiApiKey } = getAppConfig();
  if (!geminiApiKey) return null;
  return new GoogleGenAI({
    apiKey: geminiApiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

export interface ImageProductAnalysis {
  detectedCategory: string;
  productType: string;
  dominantColors: string[];
  styleKeywords: string[];
  brandHint: string;
  summary: string;
  confidence: 'high' | 'medium' | 'low';
  usedGemini: boolean;
  exactMatchVerified: false;
  clarifyingQuestion: string;
  matchedProducts: Array<{
    id: number;
    slug: string;
    name: string;
    brand: string;
    category_name: string;
    store_name: string;
    selling_price: number;
    effective_price: number;
    discount_percent: number;
    stock_qty: number;
    image_url: string;
    variants: string[];
    matchReason: string;
  }>;
}

export async function analyzeProductImageAndSearch(input: {
  base64Data: string;
  mimeType: string;
  userNote?: string;
  language?: AiLanguage;
}): Promise<ImageProductAnalysis> {
  const lang: AiLanguage = input.language === 'bn' ? 'bn' : 'en';
  const allowedMimes = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
  const safeMime = allowedMimes.has(input.mimeType.toLowerCase()) ? input.mimeType.toLowerCase() : 'image/jpeg';
  const cleanB64 = String(input.base64Data || '').replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '').trim();

  if (!cleanB64 || cleanB64.length > 7_000_000) {
    throw Object.assign(new Error('Image must be a valid JPEG, PNG, or WebP under 5 MB.'), { statusCode: 400 });
  }

  let detectedCategory = '';
  let productType = '';
  let dominantColors: string[] = [];
  let styleKeywords: string[] = [];
  let brandHint = '';
  let summary = '';
  let confidence: 'high' | 'medium' | 'low' = 'low';
  let usedGemini = false;
  let clarifyingQuestion =
    lang === 'bn'
      ? 'আপনি কি নির্দিষ্ট কোন সাইজ, কালার বা বাজেটের মধ্যে পণ্যটি খুঁজছেন?'
      : 'Are you looking for a specific size, color, or budget range in BDT?';

  const ai = getGeminiClient();
  if (ai) {
    try {
      const interaction = await Promise.race([
        ai.interactions.create({
          model: VISION_MODEL,
          store: false,
          system_instruction:
            'You are a product vision analyst for NEXORA Bangladesh multi-vendor marketplace. Describe ONLY clearly visible attributes of the product in the image. Never invent prices, discounts, stock, or confirm exact brand ownership unless clearly readable.',
          input: [
            { type: 'image', mime_type: safeMime, data: cleanB64 },
            {
              type: 'text',
              text: `Analyze this customer product photo. ${input.userNote ? `Customer note: "${input.userNote.slice(0, 200)}".` : ''} Return structured attributes in English keywords so we can search the marketplace database.`,
            },
          ],
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                detectedCategory: { type: 'string' },
                productType: { type: 'string' },
                dominantColors: { type: 'array', items: { type: 'string' } },
                styleKeywords: { type: 'array', items: { type: 'string' } },
                brandHint: { type: 'string' },
                summary: { type: 'string' },
                confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
                clarifyingQuestion: { type: 'string' },
              },
              required: ['detectedCategory', 'productType', 'dominantColors', 'styleKeywords', 'summary', 'confidence'],
            },
          },
        }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Vision analysis timeout')), 12_000)),
      ]);
      const parsed = JSON.parse(String(interaction.output_text || '{}')) as Record<string, unknown>;
      detectedCategory = String(parsed.detectedCategory || '').slice(0, 80);
      productType = String(parsed.productType || '').slice(0, 80);
      dominantColors = Array.isArray(parsed.dominantColors) ? parsed.dominantColors.map((x) => String(x).slice(0, 40)).slice(0, 5) : [];
      styleKeywords = Array.isArray(parsed.styleKeywords) ? parsed.styleKeywords.map((x) => String(x).slice(0, 40)).slice(0, 8) : [];
      brandHint = String(parsed.brandHint || '').slice(0, 60);
      summary = String(parsed.summary || '').slice(0, 300);
      confidence = parsed.confidence === 'high' || parsed.confidence === 'medium' ? parsed.confidence : 'low';
      if (typeof parsed.clarifyingQuestion === 'string' && parsed.clarifyingQuestion.trim()) {
        clarifyingQuestion = parsed.clarifyingQuestion.trim().slice(0, 200);
      }
      usedGemini = true;
    } catch (err) {
      await logIntegrationEvent({
        category: 'ai',
        provider: 'gemini-vision',
        level: 'warn',
        eventType: 'image_analysis_fallback',
        message: err instanceof Error ? err.message : 'Vision analysis failed',
      });
    }
  }

  // Fallback keyword search from customer note when AI vision is unavailable or timed out
  if (!summary) {
    summary = input.userNote?.trim()
      ? `Searched NEXORA catalog using your note: "${input.userNote.trim().slice(0, 120)}".`
      : 'Image received. Visual AI matching requires GEMINI_API_KEY; please share the product name or budget to search live stock.';
  }

  const terms = Array.from(
    new Set(
      [
        productType,
        detectedCategory,
        brandHint,
        ...dominantColors,
        ...styleKeywords,
        ...String(input.userNote || '').split(/\s+/),
      ]
        .map((t) => t.toLowerCase().replace(/[^a-z0-9\u0980-\u09ff]+/g, '').trim())
        .filter((t) => t.length >= 2)
    )
  ).slice(0, 10);

  // Search ONLY real, published/approved, in-stock products
  const catalogRows = await db.all<Record<string, unknown>>(
    `SELECT p.id, p.slug, p.name, p.brand, p.description, p.selling_price, p.discount_percent,
            p.stock_qty, p.image_url, p.variants_json, c.name as category_name, s.name as store_name
     FROM products p
     JOIN categories c ON c.id = p.category_id
     JOIN stores s ON s.id = p.store_id
     WHERE p.status IN ('approved', 'published')
       AND s.status = 'active'
       AND p.stock_qty > 0
     ORDER BY p.is_best_seller DESC, p.id DESC
     LIMIT 120`
  );

  const scored = catalogRows
    .map((row) => {
      const hay = `${row.name} ${row.brand} ${row.category_name} ${row.description} ${row.variants_json}`.toLowerCase();
      const matchedTerms = terms.filter((t) => hay.includes(t));
      let variants: string[] = [];
      try {
        const pv = JSON.parse(String(row.variants_json || '[]'));
        if (Array.isArray(pv)) variants = pv.map(String).slice(0, 10);
      } catch {
        variants = [];
      }
      const sp = Math.round(Number(row.selling_price || 0));
      const disc = Math.max(0, Math.min(95, Number(row.discount_percent || 0)));
      const effectivePrice = Math.max(1, Math.round(sp * (1 - disc / 100)));
      return {
        id: Number(row.id),
        slug: String(row.slug || ''),
        name: String(row.name || ''),
        brand: String(row.brand || ''),
        category_name: String(row.category_name || ''),
        store_name: String(row.store_name || ''),
        selling_price: sp,
        effective_price: effectivePrice,
        discount_percent: disc,
        stock_qty: Number(row.stock_qty || 0),
        image_url: String(row.image_url || ''),
        variants,
        score: matchedTerms.length,
        matchReason: matchedTerms.length > 0 ? `Similar keywords: ${matchedTerms.slice(0, 4).join(', ')}` : '',
      };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 6);

  await logIntegrationEvent({
    category: 'ai',
    provider: 'gemini-vision',
    level: 'info',
    eventType: 'image_product_search',
    message: `Analyzed image (usedGemini=${usedGemini}, terms=${terms.length}, matches=${scored.length})`,
  });

  return {
    detectedCategory,
    productType,
    dominantColors,
    styleKeywords,
    brandHint,
    summary,
    confidence,
    usedGemini,
    exactMatchVerified: false,
    clarifyingQuestion,
    matchedProducts: scored.map(({ score: _s, ...rest }) => rest),
  };
}

export async function processVoiceMessageWithAi(input: {
  audioBuffer: Buffer;
  mimeType: string;
  languageHint?: AiLanguage;
  userId?: number | null;
  conversationId?: number | null;
}) {
  const stt = await transcribeAudioWithGemini({
    audioBase64: input.audioBuffer.toString('base64'),
    mimeType: input.mimeType,
    languageHint: input.languageHint || 'en',
    conversationId: input.conversationId ?? null,
  });
  const transcript = String(stt.transcript || '').trim();
  if (!transcript) {
    throw Object.assign(new Error('Could not transcribe clear speech from the audio clip.'), { statusCode: 422 });
  }

  const hasBanglaScript = /[\u0980-\u09FF]/.test(transcript);
  const detectedLang: AiLanguage = hasBanglaScript ? 'bn' : stt.language === 'bn' ? 'bn' : input.languageHint || 'en';

  const settings = await getAllSettingsMap();
  const aiReply = await processCustomerAiMessage({
    message: transcript,
    language: detectedLang,
    userId: input.userId ?? null,
    conversationId: input.conversationId ?? null,
    inputMode: 'voice',
    history: [],
    settings,
  });

  await logIntegrationEvent({
    category: 'ai',
    provider: 'gemini-voice',
    level: 'info',
    eventType: 'voice_message_processed',
    message: `Transcribed audio (${detectedLang}, ${transcript.length} chars) and generated DB-grounded reply.`,
  });

  return {
    transcript,
    detectedLanguage: detectedLang,
    langStyle: aiReply.langStyle || detectedLang,
    reply: aiReply.reply,
    intent: aiReply.intent,
    cards: aiReply.cards,
    suggestEscalation: aiReply.suggestEscalation,
    modelUsed: stt.modelUsed || 'gemini-3.5-transcribe',
  };
}
