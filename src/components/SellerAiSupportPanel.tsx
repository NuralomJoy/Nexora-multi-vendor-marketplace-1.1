import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bot,
  Globe,
  Loader2,
  MessageSquarePlus,
  Send,
  ShieldCheck,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import type { AppLanguage } from '../lib/i18n.ts';

interface SellerAiMessage {
  id: number;
  conversation_id: number;
  sender_role: 'seller' | 'ai' | 'admin';
  content: string;
  intent?: string;
  model_used?: string;
  metadata_json?: string;
  created_at: string;
}

interface SellerAiConversation {
  id: number;
  title?: string;
  language: 'en' | 'bn';
  ai_paused?: number;
  status?: string;
  message_count?: number;
  last_message?: string;
  updated_at?: string;
  created_at: string;
}

const DEFAULT_PROMPTS_EN = [
  'What is my store revenue, escrow & available wallet balance?',
  'Check my pending seller orders and fulfillment steps',
  'How can I reach the next Seller Rank & unlock Mystery Box?',
  'Explain NEXORA commission rates & payout withdrawal rules',
];

const DEFAULT_PROMPTS_BN = [
  'আমার স্টোরের মোট আয়, পেন্ডিং ও উত্তোলনযোগ্য ব্যালেন্স কত?',
  'আমার অপেক্ষমাণ অর্ডার ও ডেলিভারি অবস্থা দেখান',
  'পরবর্তী সেলার র‍্যাংক ও মিস্ট্রি বক্স পেতে কী প্রয়োজন?',
  'NEXORA কমিশন হার ও পেআউট নিয়মাবলি জানান',
];

export function SellerAiSupportPanel({
  storeName,
  lang = 'en',
}: {
  storeName?: string;
  lang?: AppLanguage;
}) {
  const [aiLang, setAiLang] = useState<'en' | 'bn'>(lang === 'bn' ? 'bn' : 'en');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [conversations, setConversations] = useState<SellerAiConversation[]>([]);
  const [activeConv, setActiveConv] = useState<SellerAiConversation | null>(null);
  const [messages, setMessages] = useState<SellerAiMessage[]>([]);
  const [quickReplies, setQuickReplies] = useState<string[]>([]);
  const [input, setInput] = useState('');
  const listEndRef = useRef<HTMLDivElement>(null);

  const loadSession = useCallback(
    async (convId?: number) => {
      setError('');
      try {
        const [sess, list] = await Promise.all([
          apiFetch<{ conversation: SellerAiConversation; messages: SellerAiMessage[] }>(
            `/seller/ai/session?language=${aiLang}${convId ? `&conversationId=${convId}` : ''}`
          ),
          apiFetch<{ conversations: SellerAiConversation[] }>('/seller/ai/conversations'),
        ]);
        setActiveConv(sess.conversation);
        setMessages(sess.messages || []);
        setConversations(list.conversations || []);
        const lastAi = [...(sess.messages || [])].reverse().find((m) => m.sender_role === 'ai' && m.metadata_json);
        if (lastAi?.metadata_json) {
          try {
            const parsed = JSON.parse(lastAi.metadata_json) as { quickReplies?: string[] };
            if (Array.isArray(parsed.quickReplies)) setQuickReplies(parsed.quickReplies);
          } catch {
            // ignore
          }
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load Seller AI Support.');
      } finally {
        setLoading(false);
      }
    },
    [aiLang]
  );

  useEffect(() => {
    loadSession();
  }, [loadSession]);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const sendMessage = async (textToSend: string, createNew = false) => {
    const clean = textToSend.trim();
    if (!clean || sending) return;
    setError('');
    setInput('');
    setSending(true);
    try {
      const res = await apiFetch<{
        conversationId: number;
        aiPaused?: boolean;
        reply: string;
        quickReplies?: string[];
        modelUsed?: string;
      }>('/seller/ai/chat', {
        method: 'POST',
        body: JSON.stringify({
          conversationId: createNew ? undefined : activeConv?.id,
          message: clean,
          language: aiLang,
          createNew,
        }),
      });
      if (Array.isArray(res.quickReplies) && res.quickReplies.length > 0) {
        setQuickReplies(res.quickReplies);
      }
      await loadSession(res.conversationId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send message to Seller AI.');
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    sendMessage(input);
  };

  const starterPrompts = aiLang === 'bn' ? DEFAULT_PROMPTS_BN : DEFAULT_PROMPTS_EN;
  const displayedQuickReplies = quickReplies.length > 0 ? quickReplies : starterPrompts;

  if (loading) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-10 flex items-center justify-center gap-2 text-xs text-[#64748B]">
        <Loader2 className="w-4 h-4 animate-spin text-[#0755E9]" />
        <span>Loading Seller AI Support...</span>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Left Conversation History */}
      <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="font-display font-bold text-sm text-[#071B42] dark:text-white flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-[#0755E9]" />
              <span>Seller AI Threads</span>
            </h2>
            <p className="text-[11px] text-[#64748B] dark:text-slate-400">
              Scoped strictly to {storeName || 'your store'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setMessages([]);
              setActiveConv(null);
              setQuickReplies([]);
            }}
            className="inline-flex items-center gap-1 px-2.5 min-h-[32px] rounded-lg bg-[#EAF2FF] dark:bg-slate-800 text-[#0755E9] dark:text-blue-400 text-xs font-semibold cursor-pointer"
          >
            <MessageSquarePlus className="w-3.5 h-3.5" />
            <span>New Chat</span>
          </button>
        </div>

        <div className="space-y-1.5 max-h-[420px] overflow-y-auto">
          {conversations.length === 0 ? (
            <p className="text-xs text-[#64748B] dark:text-slate-400 py-4 text-center">
              Start a conversation for instant store guidance.
            </p>
          ) : (
            conversations.map((c) => {
              const selected = activeConv?.id === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => loadSession(c.id)}
                  className={`w-full text-left p-3 rounded-xl border text-xs transition-colors cursor-pointer ${
                    selected
                      ? 'bg-[#EAF2FF] dark:bg-slate-800 border-[#0755E9] text-[#071B42] dark:text-white'
                      : 'bg-[#F8FAFC] dark:bg-slate-800/50 border-[#E4E7EC] dark:border-slate-700 hover:border-[#0755E9]/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold truncate">{c.title || `Seller Thread #${c.id}`}</span>
                    {c.ai_paused === 1 && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold shrink-0">
                        Admin Joined
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[#64748B] dark:text-slate-400 truncate mt-0.5">
                    {c.last_message || 'No messages yet'}
                  </p>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Right Chat Workspace */}
      <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl overflow-hidden flex flex-col h-[620px]">
        <div className="px-5 py-3.5 bg-[#071B42] text-white flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#0755E9] flex items-center justify-center shrink-0">
              <Bot className="w-5 h-5 text-white" />
            </div>
            <div>
              <p className="font-display font-bold text-sm">NEXORA Seller AI Support</p>
              <p className="text-[11px] text-blue-200 flex items-center gap-1">
                <ShieldCheck className="w-3 h-3 text-emerald-300" />
                <span>Private store insights, payouts, policy & rank guidance</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 bg-white/10 p-1 rounded-xl text-xs">
            <Globe className="w-3.5 h-3.5 text-blue-200 ml-1" />
            {(['en', 'bn'] as const).map((l) => (
              <button
                key={l}
                type="button"
                onClick={() => setAiLang(l)}
                className={`px-2.5 py-1 rounded-lg font-bold cursor-pointer ${
                  aiLang === l ? 'bg-[#0755E9] text-white' : 'text-blue-100 hover:bg-white/10'
                }`}
              >
                {l === 'en' ? 'EN' : 'বাংলা'}
              </button>
            ))}
          </div>
        </div>

        {activeConv?.ai_paused === 1 && (
          <div className="px-4 py-2 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
            <UserCheck className="w-4 h-4 shrink-0" />
            <span>A human NEXORA Admin agent has taken over this conversation and will reply here directly.</span>
          </div>
        )}

        {error && (
          <div className="px-4 py-2.5 bg-rose-50 dark:bg-rose-950/40 border-b border-rose-200 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3 bg-[#F8FAFC] dark:bg-slate-950/50 text-xs">
          {messages.length === 0 ? (
            <div className="py-8 text-center space-y-3 max-w-md mx-auto">
              <div className="w-12 h-12 mx-auto rounded-2xl bg-[#EAF2FF] dark:bg-slate-800 text-[#0755E9] flex items-center justify-center">
                <Bot className="w-6 h-6" />
              </div>
              <p className="font-display font-bold text-sm text-[#071B42] dark:text-white">
                {aiLang === 'bn'
                  ? 'হ্যালো! আপনার সেলার স্টোর পরিচালনায় কীভাবে সাহায্য করতে পারি?'
                  : `Hello! Ask anything about ${storeName || 'your store'} operations.`}
              </p>
              <p className="text-[#64748B] dark:text-slate-400">
                {aiLang === 'bn'
                  ? 'আপনি অর্ডার, পেআউট, কমিশন, র‍্যাংকিং বা পণ্য অনুমোদন সম্পর্কে প্রশ্ন করতে পারেন।'
                  : 'Ask about pending orders, wallet & escrow balance, payout rules, Seller Rank milestones, or product listing approval.'}
              </p>
            </div>
          ) : (
            messages.map((m) => {
              const isSeller = m.sender_role === 'seller';
              const isAdmin = m.sender_role === 'admin';
              return (
                <div
                  key={m.id}
                  className={`flex ${isSeller ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[85%] rounded-2xl px-4 py-3 border ${
                      isSeller
                        ? 'bg-[#0755E9] text-white border-[#0755E9]'
                        : isAdmin
                          ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-[#071B42] dark:text-amber-100'
                          : 'bg-white dark:bg-slate-900 border-[#DCE5F5] dark:border-slate-700 text-[#101828] dark:text-slate-100'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3 mb-1 text-[10px] opacity-75">
                      <span className="font-bold uppercase">
                        {isSeller ? storeName || 'You (Seller)' : isAdmin ? 'NEXORA Admin Agent' : 'Seller AI'}
                      </span>
                      <span className="tabular-nums">{String(m.created_at || '').slice(11, 16)}</span>
                    </div>
                    <p className="whitespace-pre-wrap leading-relaxed">{m.content}</p>
                  </div>
                </div>
              );
            })
          )}
          {sending && (
            <div className="flex justify-start">
              <div className="rounded-2xl px-4 py-2.5 bg-white dark:bg-slate-900 border border-[#DCE5F5] text-xs text-[#64748B] flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0755E9]" />
                <span>{aiLang === 'bn' ? 'চিন্তা করছি...' : 'Analyzing store records...'}</span>
              </div>
            </div>
          )}
          <div ref={listEndRef} />
        </div>

        {/* Quick prompts */}
        <div className="px-4 py-2.5 bg-white dark:bg-slate-900 border-t border-[#E4E7EC] dark:border-slate-800 flex items-center gap-2 overflow-x-auto">
          {displayedQuickReplies.map((q, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => sendMessage(q, !activeConv)}
              className="px-3 py-1.5 rounded-xl bg-[#EAF2FF] dark:bg-slate-800 hover:bg-[#0755E9] hover:text-white text-[#0755E9] dark:text-blue-300 text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              {q}
            </button>
          ))}
        </div>

        {/* Input box */}
        <form onSubmit={handleSubmit} className="p-3 sm:p-4 bg-white dark:bg-slate-900 border-t border-[#E4E7EC] dark:border-slate-800 flex items-center gap-2.5">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              aiLang === 'bn'
                ? 'অর্ডার, পেআউট, র‍্যাংক বা নীতি সম্পর্কে জিজ্ঞাসা করুন...'
                : 'Ask Seller AI about orders, payouts, commission, or policies...'
            }
            className="flex-1 px-4 min-h-[42px] rounded-xl border border-[#DCE5F5] dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800 text-xs sm:text-sm text-[#101828] dark:text-white focus:outline-none focus:border-[#0755E9]"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="px-4 min-h-[42px] rounded-xl bg-[#0755E9] hover:bg-[#0645C4] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <Send className="w-4 h-4" />
            <span className="hidden sm:inline">{aiLang === 'bn' ? 'পাঠান' : 'Send'}</span>
          </button>
        </form>
      </div>
    </div>
  );
}

export default SellerAiSupportPanel;
