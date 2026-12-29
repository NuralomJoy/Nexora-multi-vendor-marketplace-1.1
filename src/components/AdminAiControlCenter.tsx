import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  BookOpen,
  Bot,
  CheckCircle2,
  Edit3,
  Headphones,
  MessageSquare,
  RefreshCw,
  Save,
  Search,
  Send,
  Settings2,
  ShieldAlert,
  Sparkles,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  AiChatMessage,
  AiConversationSummary,
  AiKnowledgeArticle,
  AiOrderRequestRecord,
  SupportAgent,
  SupportTicket,
} from '../types.ts';
import { apiFetch, formatBDT } from '../lib/api.ts';

type ControlTab =
  | 'overview'
  | 'config'
  | 'kb'
  | 'conversations'
  | 'agents'
  | 'analytics'
  | 'security';

export interface AdminAiOverviewData {
  geminiConfigured: boolean;
  modules: Array<string | { id: string; title: string; description: string }>;
  orderRequests: AiOrderRequestRecord[];
  knowledgeBase: AiKnowledgeArticle[];
  faqs?: Array<{ id: number; category: string; question: string; answer: string; sort_order: number; is_active: number }>;
  recentLogs: Array<{ id: number; module_name: string; prompt?: string; prompt_summary?: string; model_used: string; created_at: string }>;
  conversations: AiConversationSummary[];
  supportAgents?: SupportAgent[];
  settings?: {
    ai_assistant_enabled: boolean;
    ai_text_enabled: boolean;
    ai_voice_enabled: boolean;
    ai_default_language: string;
    ai_reasoning_mode: string;
    ai_cache_enabled: boolean;
    ai_voice_auto_read_default: boolean;
    ai_welcome_message_en?: string;
    ai_welcome_message_bn?: string;
    ai_response_tone?: string;
    ai_auto_escalate_disputes?: boolean;
  };
}

export interface AdminAiAnalyticsData {
  totalRequests: number;
  totalTokens: number;
  estimatedCostUsd: number;
  avgLatencyMs: number;
  cacheHitRate: number;
  satisfactionRate: number | null;
  thumbsUp: number;
  thumbsDown: number;
  avgTicketRating: number;
  ratedTickets: number;
  totalConversations?: number;
  aiResolvedCount?: number;
  humanEscalationsCount?: number;
  unansweredCount?: number;
  unansweredQuestions?: Array<{ id: number; conversation_id: number; content: string; created_at: string }>;
  commonInquiries?: Array<{ intent: string; cnt: number }>;
  injectionBlockedCount?: number;
  errorCount?: number;
  topIntents: Array<{ intent: string; cnt: number }>;
}

interface SecurityLogsData {
  activityLogs: Array<{ id: number; actor_name: string; action: string; entity_type: string; entity_id: string; details: string; created_at: string }>;
  settingsHistory: Array<{ id: number; actor_name: string; summary: string; created_at: string }>;
  errorLogs: Array<{ id: number; channel: string; intent: string; model_used: string; error_message: string; latency_ms: number; created_at: string }>;
  injectionAttempts: Array<{ id: number; conversation_id: number; content: string; created_at: string }>;
}

interface AdminAiControlCenterProps {
  aiOverview: AdminAiOverviewData | null;
  aiAnalytics: AdminAiAnalyticsData | null;
  aiLoading: boolean;
  aiSettingsBusy: boolean;
  supportTickets: SupportTicket[];
  onLoadOverview: (silent?: boolean) => Promise<void>;
  onUpdateSettings: (patch: Record<string, unknown>) => Promise<void>;
  onReloadAdmin: (silent?: boolean) => Promise<void>;
  onRefreshBootstrap: () => void;
  onNotify: (msg: string) => void;
}

const SUB_TABS: Array<{ id: ControlTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'overview', label: 'Overview & Orders', icon: Sparkles },
  { id: 'config', label: 'AI Configuration', icon: Settings2 },
  { id: 'kb', label: 'Knowledge Base', icon: BookOpen },
  { id: 'conversations', label: 'Conversations', icon: MessageSquare },
  { id: 'agents', label: 'Support & Agents', icon: Headphones },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  { id: 'security', label: 'Security & Logs', icon: ShieldAlert },
];

export const AdminAiControlCenter: React.FC<AdminAiControlCenterProps> = ({
  aiOverview,
  aiAnalytics,
  aiLoading,
  aiSettingsBusy,
  supportTickets,
  onLoadOverview,
  onUpdateSettings,
  onReloadAdmin,
  onRefreshBootstrap,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<ControlTab>('overview');

  // Module runner
  const [selectedModule, setSelectedModule] = useState('marketplace_overview');
  const [customPrompt, setCustomPrompt] = useState('');
  const [moduleOutput, setModuleOutput] = useState<{ moduleName: string; output: string; modelUsed?: string } | null>(null);
  const [moduleBusy, setModuleBusy] = useState(false);

  // Order request decision notes
  const [decisionNotes, setDecisionNotes] = useState<Record<number, string>>({});
  const [decisionBusyId, setDecisionBusyId] = useState<number | null>(null);

  // Welcome messages draft
  const [welcomeEn, setWelcomeEn] = useState('');
  const [welcomeBn, setWelcomeBn] = useState('');

  // KB Create / Edit
  const [editingKbId, setEditingKbId] = useState<number | null>(null);
  const [kbCategory, setKbCategory] = useState('Delivery & Shipping');
  const [kbLang, setKbLang] = useState<'en' | 'bn'>('en');
  const [kbTitle, setKbTitle] = useState('');
  const [kbKeywords, setKbKeywords] = useState('');
  const [kbContent, setKbContent] = useState('');
  const [kbActive, setKbActive] = useState(true);
  const [kbBusy, setKbBusy] = useState(false);

  // FAQ Create / Edit / Delete
  const [editingFaqId, setEditingFaqId] = useState<number | null>(null);
  const [faqCategory, setFaqCategory] = useState('General');
  const [faqQuestion, setFaqQuestion] = useState('');
  const [faqAnswer, setFaqAnswer] = useState('');
  const [faqActive, setFaqActive] = useState(true);
  const [faqBusy, setFaqBusy] = useState(false);

  // Conversations viewer & live human reply
  const [convSearch, setConvSearch] = useState('');
  const [convAccountType, setConvAccountType] = useState<'all' | 'customer' | 'seller' | 'guest'>('all');
  const [convFilter, setConvFilter] = useState<'all' | 'unanswered' | 'escalated' | 'paused'>('all');
  const [convLang, setConvLang] = useState<'all' | 'en' | 'bn' | 'banglish'>('all');
  const [convList, setConvList] = useState<AiConversationSummary[]>([]);
  const [convLoading, setConvLoading] = useState(false);
  const [activeConv, setActiveConv] = useState<AiConversationSummary | null>(null);
  const [activeMessages, setActiveMessages] = useState<AiChatMessage[]>([]);
  const [transcriptLoading, setTranscriptLoading] = useState(false);
  const [agentReply, setAgentReply] = useState('');
  const [replyBusy, setReplyBusy] = useState(false);
  const [escalatingBusy, setEscalatingBusy] = useState(false);

  // Support agents CRUD
  const [agents, setAgents] = useState<SupportAgent[]>([]);
  const [agentLoading, setAgentLoading] = useState(false);
  const [newAgentName, setNewAgentName] = useState('');
  const [newAgentEmail, setNewAgentEmail] = useState('');
  const [newAgentSpecialty, setNewAgentSpecialty] = useState('General Support');
  const [newAgentStatus, setNewAgentStatus] = useState<'online' | 'busy' | 'offline'>('online');
  const [ticketBusyId, setTicketBusyId] = useState<number | null>(null);

  // Security logs
  const [secLogs, setSecLogs] = useState<SecurityLogsData | null>(null);
  const [secLoading, setSecLoading] = useState(false);

  useEffect(() => {
    if (aiOverview?.settings) {
      setWelcomeEn(aiOverview.settings.ai_welcome_message_en || '');
      setWelcomeBn(aiOverview.settings.ai_welcome_message_bn || '');
    }
    if (aiOverview?.supportAgents) {
      setAgents(aiOverview.supportAgents);
    }
    const firstId = typeof aiOverview?.modules?.[0] === 'string' ? aiOverview.modules[0] : aiOverview?.modules?.[0]?.id;
    if (firstId && !aiOverview?.modules?.some((m) => (typeof m === 'string' ? m : m.id) === selectedModule)) {
      setSelectedModule(firstId);
    }
  }, [aiOverview, selectedModule]);

  const loadConversations = useCallback(async () => {
    setConvLoading(true);
    try {
      const qs = new URLSearchParams();
      if (convSearch.trim()) qs.set('q', convSearch.trim());
      if (convAccountType !== 'all') qs.set('accountType', convAccountType);
      if (convFilter !== 'all') qs.set('filter', convFilter);
      if (convLang !== 'all') qs.set('lang', convLang);
      const res = await apiFetch<{ conversations: AiConversationSummary[] }>(`/admin/ai/conversations?${qs.toString()}`);
      setConvList(res.conversations || []);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load conversations.');
    } finally {
      setConvLoading(false);
    }
  }, [convSearch, convAccountType, convFilter, convLang, onNotify]);

  const loadTranscript = async (conv: AiConversationSummary) => {
    setActiveConv(conv);
    setTranscriptLoading(true);
    try {
      const res = await apiFetch<{ conversation: AiConversationSummary; messages: AiChatMessage[] }>(
        `/admin/ai/conversations/${conv.id}/messages`
      );
      setActiveConv(res.conversation);
      setActiveMessages(res.messages || []);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load transcript.');
    } finally {
      setTranscriptLoading(false);
    }
  };

  const loadAgents = useCallback(async () => {
    setAgentLoading(true);
    try {
      const res = await apiFetch<{ agents: SupportAgent[] }>('/admin/ai/agents');
      setAgents(res.agents || []);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load support agents.');
    } finally {
      setAgentLoading(false);
    }
  }, [onNotify]);

  const loadSecurityLogs = useCallback(async () => {
    setSecLoading(true);
    try {
      const res = await apiFetch<SecurityLogsData>('/admin/ai/security-logs');
      setSecLogs(res);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load security logs.');
    } finally {
      setSecLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    if (subTab === 'conversations') loadConversations();
    if (subTab === 'agents') loadAgents();
    if (subTab === 'security') loadSecurityLogs();
  }, [subTab, loadConversations, loadAgents, loadSecurityLogs]);

  const handleSaveKb = async (e: React.FormEvent) => {
    e.preventDefault();
    setKbBusy(true);
    try {
      const payload = {
        category: kbCategory.trim() || 'General',
        language: kbLang,
        title: kbTitle.trim(),
        keywords: kbKeywords.trim(),
        content: kbContent.trim(),
        isActive: kbActive,
      };
      if (editingKbId) {
        await apiFetch(`/admin/ai/knowledge-base/${editingKbId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        onNotify(`Knowledge article #${editingKbId} updated.`);
      } else {
        await apiFetch('/admin/ai/knowledge-base', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onNotify('Knowledge Base article added.');
      }
      setEditingKbId(null);
      setKbTitle('');
      setKbKeywords('');
      setKbContent('');
      setKbActive(true);
      await onLoadOverview(true);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save knowledge article.');
    } finally {
      setKbBusy(false);
    }
  };

  const handleStartEditKb = (art: AiKnowledgeArticle) => {
    setEditingKbId(art.id);
    setKbCategory(art.category);
    setKbLang(art.language);
    setKbTitle(art.title);
    setKbKeywords(art.keywords || '');
    setKbContent(art.content);
    setKbActive(Number(art.is_active) === 1);
  };

  const handleSendAgentReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConv || !agentReply.trim()) return;
    setReplyBusy(true);
    try {
      const res = await apiFetch<{ ok: boolean; message: AiChatMessage }>(`/admin/ai/conversations/${activeConv.id}/reply`, {
        method: 'POST',
        body: JSON.stringify({ content: agentReply.trim() }),
      });
      setActiveMessages((prev) => [...prev, res.message]);
      setActiveConv((prev) => (prev ? { ...prev, ai_paused: 1, unanswered_flag: 0 } : prev));
      setAgentReply('');
      onNotify('Live reply sent to customer & AI paused for takeover.');
      loadConversations();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to send reply.');
    } finally {
      setReplyBusy(false);
    }
  };

  const handleTogglePause = async (conv: AiConversationSummary) => {
    const paused = Boolean(conv.ai_paused);
    try {
      await apiFetch(`/admin/ai/conversations/${conv.id}/pause`, {
        method: 'PATCH',
        body: JSON.stringify({ aiPaused: !paused }),
      });
      onNotify(paused ? `AI resumed on #${conv.id}.` : `AI paused for human takeover on #${conv.id}.`);
      await Promise.all([onLoadOverview(true), loadConversations()]);
      if (activeConv?.id === conv.id) {
        setActiveConv((prev) => (prev ? { ...prev, ai_paused: paused ? 0 : 1 } : prev));
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to toggle pause state.');
    }
  };

  const handleEscalateConversation = async (conv: AiConversationSummary) => {
    setEscalatingBusy(true);
    try {
      const res = await apiFetch<{ ticket?: SupportTicket; alreadyEscalated?: boolean }>(
        `/admin/ai/conversations/${conv.id}/escalate`,
        { method: 'POST', body: JSON.stringify({}) }
      );
      const code = res.ticket?.ticket_code || (res.ticket?.id ? `#${res.ticket.id}` : '');
      onNotify(
        res.alreadyEscalated
          ? `Conversation #${conv.id} was already escalated to Ticket ${code}.`
          : `Escalated conversation #${conv.id} to Support Ticket ${code}.`
      );
      if (res.ticket?.id) {
        setActiveConv((prev) => (prev ? { ...prev, escalated_ticket_id: res.ticket!.id, ai_paused: 1 } : prev));
      }
      await Promise.all([loadConversations(), onReloadAdmin(true)]);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to escalate conversation to ticket.');
    } finally {
      setEscalatingBusy(false);
    }
  };

  const handleAddAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAgentName.trim()) return;
    try {
      await apiFetch('/admin/ai/agents', {
        method: 'POST',
        body: JSON.stringify({
          displayName: newAgentName.trim(),
          email: newAgentEmail.trim(),
          specialty: newAgentSpecialty.trim() || 'General Support',
          availabilityStatus: newAgentStatus,
        }),
      });
      setNewAgentName('');
      setNewAgentEmail('');
      onNotify('Support agent added.');
      await loadAgents();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to add agent.');
    }
  };

  const handleUpdateAgentStatus = async (agentId: number, status: 'online' | 'busy' | 'offline') => {
    try {
      await apiFetch(`/admin/ai/agents/${agentId}`, {
        method: 'PATCH',
        body: JSON.stringify({ availabilityStatus: status }),
      });
      onNotify('Agent status updated.');
      await loadAgents();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update agent status.');
    }
  };

  const handleDeleteAgent = async (agentId: number) => {
    try {
      await apiFetch(`/admin/ai/agents/${agentId}`, { method: 'DELETE' });
      onNotify('Support agent removed.');
      await loadAgents();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to delete agent.');
    }
  };

  const handleAssignTicket = async (ticketId: number, patch: { agentId?: number | null; priority?: string; status?: string }) => {
    setTicketBusyId(ticketId);
    try {
      await apiFetch(`/admin/ai/tickets/${ticketId}/assign`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      onNotify(`Ticket #${ticketId} updated.`);
      await Promise.all([onReloadAdmin(true), loadAgents()]);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update ticket.');
    } finally {
      setTicketBusyId(null);
    }
  };

  const pendingOrderCount = (aiOverview?.orderRequests || []).filter((r) => r.status === 'pending_admin_approval').length;

  return (
    <div className="space-y-5 text-xs">
      {/* Header Banner */}
      <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display font-bold text-base text-[#0B1F3A] dark:text-white flex items-center gap-2">
            <Bot className="w-5 h-5 text-[#1746A2] dark:text-blue-400" />
            <span>NEXORA AI Support Control Center</span>
          </h2>
          <p className="text-[#667085] dark:text-slate-400 mt-0.5">
            Manage multilingual AI behavior (EN / বাংলা / Banglish), knowledge base, live human handovers, support agents, analytics, and security logs.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`px-3 py-1.5 rounded-lg font-bold inline-flex items-center gap-1.5 ${
              aiOverview?.geminiConfigured
                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                : 'bg-blue-50 text-[#1746A2] dark:bg-blue-950/50 dark:text-blue-300'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            <span>{aiOverview?.geminiConfigured ? 'GEMINI_API_KEY Active (Server Env)' : 'Deterministic Grounded Engine'}</span>
          </span>
          <button
            type="button"
            disabled={aiLoading}
            onClick={() => onLoadOverview(false)}
            className="px-3.5 py-2 rounded-xl border border-[#E4E7EC] dark:border-slate-700 font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:bg-[#F7F8FA] dark:hover:bg-slate-800"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${aiLoading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {SUB_TABS.map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`px-3.5 py-2 rounded-xl font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition border ${
                active
                  ? 'bg-[#1746A2] text-white border-[#1746A2]'
                  : 'bg-white dark:bg-slate-900 text-[#475467] dark:text-slate-300 border-[#E4E7EC] dark:border-slate-800 hover:border-[#1746A2]/50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
              {t.id === 'overview' && pendingOrderCount > 0 && (
                <span className={`ml-1 px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-nums ${active ? 'bg-[#F97316] text-white' : 'bg-orange-100 text-[#F97316]'}`}>
                  {pendingOrderCount}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* A. OVERVIEW, 13 MODULES & ORDER APPROVAL QUEUE */}
      {subTab === 'overview' && (
        <div className="space-y-5">
          {/* Quick KPI strip */}
          {aiAnalytics && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800">
                <p className="text-[11px] text-[#667085]">Conversations</p>
                <p className="font-display font-bold text-xl text-[#0B1F3A] dark:text-white tabular-nums mt-0.5">
                  {aiAnalytics.totalConversations ?? aiOverview?.conversations.length ?? 0}
                </p>
              </div>
              <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800">
                <p className="text-[11px] text-[#667085]">AI-Resolved</p>
                <p className="font-display font-bold text-xl text-emerald-700 dark:text-emerald-400 tabular-nums mt-0.5">
                  {aiAnalytics.aiResolvedCount ?? 0}
                </p>
              </div>
              <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800">
                <p className="text-[11px] text-[#667085]">Escalated to Human</p>
                <p className="font-display font-bold text-xl text-[#F97316] tabular-nums mt-0.5">
                  {aiAnalytics.humanEscalationsCount ?? 0}
                </p>
              </div>
              <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800">
                <p className="text-[11px] text-[#667085]">Pending Order Drafts</p>
                <p className="font-display font-bold text-xl text-[#1746A2] dark:text-blue-400 tabular-nums mt-0.5">
                  {pendingOrderCount}
                </p>
              </div>
            </div>
          )}

          {/* AI Order Requests Approval Queue */}
          <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white">
                AI Order Requests Queue ({aiOverview?.orderRequests.length || 0})
              </h3>
              <span className="text-xs font-semibold text-[#F97316] tabular-nums">
                Pending Approval: {pendingOrderCount}
              </span>
            </div>
            {!aiOverview || aiOverview.orderRequests.length === 0 ? (
              <p className="text-[#667085] dark:text-slate-400">
                No AI chat order drafts submitted yet. Customers can confirm direct checkout or submit drafts for approval inside NEXORA AI.
              </p>
            ) : (
              <div className="space-y-3">
                {aiOverview.orderRequests.map((reqItem) => {
                  const isPending = reqItem.status === 'pending_admin_approval';
                  return (
                    <div
                      key={reqItem.id}
                      className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-slate-800/70 border border-[#E4E7EC] dark:border-slate-700 space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <p className="font-bold text-[#0B1F3A] dark:text-white">
                            Draft #{reqItem.id} · {reqItem.product_name} ({reqItem.variant_label}) × {reqItem.quantity}
                          </p>
                          <p className="text-[#475467] dark:text-slate-300 mt-0.5">
                            {reqItem.customer_name} · <span className="font-mono">{reqItem.customer_phone}</span> ·{' '}
                            {reqItem.full_address}, {reqItem.district}, {reqItem.division}
                          </p>
                          <p className="text-[#667085] dark:text-slate-400 mt-0.5 uppercase">
                            Method: <strong>{reqItem.payment_method}</strong>
                            {reqItem.bkash_tx_id ? ` · TrxID: ${reqItem.bkash_tx_id}` : ''}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="font-display font-bold text-base text-[#1746A2] dark:text-blue-400 tabular-nums">
                            {formatBDT(reqItem.total_amount)}
                          </p>
                          <span
                            className={`inline-flex px-2 py-0.5 rounded font-bold uppercase text-[10px] mt-1 ${
                              reqItem.status === 'converted'
                                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                : reqItem.status === 'rejected'
                                  ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                                  : 'bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                            }`}
                          >
                            {reqItem.status.replace(/_/g, ' ')}
                          </span>
                          {reqItem.converted_order_number && (
                            <p className="font-mono text-[11px] font-bold text-emerald-700 dark:text-emerald-400 mt-0.5">
                              Order: {reqItem.converted_order_number}
                            </p>
                          )}
                        </div>
                      </div>
                      {isPending && (
                        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#E4E7EC] dark:border-slate-700">
                          <input
                            value={decisionNotes[reqItem.id] || ''}
                            onChange={(e) => setDecisionNotes((prev) => ({ ...prev, [reqItem.id]: e.target.value }))}
                            placeholder="Optional admin approval / rejection note..."
                            className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-900"
                          />
                          <button
                            type="button"
                            disabled={decisionBusyId === reqItem.id}
                            onClick={async () => {
                              setDecisionBusyId(reqItem.id);
                              try {
                                const res = await apiFetch<{ orderNumber?: string }>(`/admin/ai/order-requests/${reqItem.id}/decision`, {
                                  method: 'POST',
                                  body: JSON.stringify({ action: 'approve', adminNote: decisionNotes[reqItem.id] || '' }),
                                });
                                onNotify(`Approved and converted to Order ${res.orderNumber}.`);
                                await Promise.all([onLoadOverview(true), onReloadAdmin(true)]);
                                onRefreshBootstrap();
                              } catch (err) {
                                onNotify(err instanceof Error ? err.message : 'Unable to approve AI order.');
                              } finally {
                                setDecisionBusyId(null);
                              }
                            }}
                            className="px-3.5 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold cursor-pointer disabled:opacity-50"
                          >
                            Approve &amp; Convert
                          </button>
                          <button
                            type="button"
                            disabled={decisionBusyId === reqItem.id}
                            onClick={async () => {
                              setDecisionBusyId(reqItem.id);
                              try {
                                await apiFetch(`/admin/ai/order-requests/${reqItem.id}/decision`, {
                                  method: 'POST',
                                  body: JSON.stringify({ action: 'reject', adminNote: decisionNotes[reqItem.id] || '' }),
                                });
                                onNotify(`AI order draft #${reqItem.id} rejected.`);
                                await Promise.all([onLoadOverview(true), onReloadAdmin(true)]);
                              } catch (err) {
                                onNotify(err instanceof Error ? err.message : 'Unable to reject AI order.');
                              } finally {
                                setDecisionBusyId(null);
                              }
                            }}
                            className="px-3 py-1.5 rounded-lg border border-rose-300 text-rose-600 font-semibold cursor-pointer"
                          >
                            Reject
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* 13 Admin AI Operations Modules */}
          <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 space-y-4">
            <h3 className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#1746A2] dark:text-blue-400" />
              <span>13 Admin AI Intelligence Modules</span>
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Select AI Module</label>
                <select
                  value={selectedModule}
                  onChange={(e) => setSelectedModule(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  {(aiOverview?.modules || []).map((m) => {
                    const modId = typeof m === 'string' ? m : m.id;
                    const modLabel =
                      typeof m === 'string'
                        ? m.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
                        : `${m.title} — ${m.description}`;
                    return (
                      <option key={modId} value={modId}>
                        {modLabel}
                      </option>
                    );
                  })}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Optional Focus / Prompt</label>
                <input
                  value={customPrompt}
                  onChange={(e) => setCustomPrompt(e.target.value)}
                  placeholder="e.g. Dhaka COD delays, manual payment conversion, low stock..."
                  className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
            </div>
            <button
              type="button"
              disabled={moduleBusy}
              onClick={async () => {
                setModuleBusy(true);
                try {
                  const res = await apiFetch<{ moduleName?: string; title?: string; summary?: string; output?: string; analysis?: string; modelUsed?: string }>(
                    '/admin/ai/run-module',
                    {
                      method: 'POST',
                      body: JSON.stringify({ moduleName: selectedModule, customPrompt }),
                    }
                  );
                  setModuleOutput({
                    moduleName: res.title || res.moduleName || selectedModule,
                    output: res.summary || res.output || res.analysis || JSON.stringify(res, null, 2),
                    modelUsed: res.modelUsed,
                  });
                  await onLoadOverview(true);
                } catch (err) {
                  onNotify(err instanceof Error ? err.message : 'Unable to execute AI module.');
                } finally {
                  setModuleBusy(false);
                }
              }}
              className="px-4 py-2 rounded-xl bg-[#1746A2] hover:bg-[#123985] text-white font-semibold cursor-pointer disabled:opacity-50"
            >
              {moduleBusy ? 'Running AI Module...' : 'Run AI Analysis'}
            </button>
            {moduleOutput && (
              <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700 space-y-2">
                <div className="flex items-center justify-between font-bold text-[#0B1F3A] dark:text-white">
                  <span>{moduleOutput.moduleName}</span>
                  {moduleOutput.modelUsed && <span className="text-[10px] font-mono text-[#667085]">{moduleOutput.modelUsed}</span>}
                </div>
                <div className="whitespace-pre-wrap leading-relaxed text-[#344054] dark:text-slate-200">{moduleOutput.output}</div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* B. AI CONFIGURATION (NO API KEY INPUT UI) */}
      {subTab === 'config' && aiOverview?.settings && (
        <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white">AI Configuration &amp; Modality Controls</h3>
              <p className="text-[#667085] dark:text-slate-400 mt-0.5">
                API keys are strictly managed via server environment variables (`GEMINI_API_KEY`) and never entered or exposed in the browser.
              </p>
            </div>
            <span
              className={`px-2.5 py-1 rounded-lg font-semibold ${
                aiOverview.geminiConfigured ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300' : 'bg-amber-50 text-amber-800'
              }`}
            >
              API Key: {aiOverview.geminiConfigured ? 'Configured on Server' : 'Fallback Mode (Not Set)'}
            </span>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {[
              { key: 'ai_assistant_enabled', label: 'AI Assistant Enabled', desc: 'Master customer chat widget switch' },
              { key: 'ai_text_enabled', label: 'Text Chat & Streaming', desc: 'Live multilingual SSE text responses' },
              { key: 'ai_voice_enabled', label: 'Voice Input & TTS', desc: 'Microphone transcribe & audio replies' },
              { key: 'ai_cache_enabled', label: 'Response Caching', desc: 'Cache repeated policy & FAQ answers' },
              { key: 'ai_voice_auto_read_default', label: 'Auto-Read Replies', desc: 'Default TTS playback on new messages' },
              { key: 'ai_auto_escalate_disputes', label: 'Auto-Escalate Disputes', desc: 'Flag fraud/dispute messages for humans' },
            ].map((item) => {
              const checked = Boolean(aiOverview.settings?.[item.key as keyof typeof aiOverview.settings]);
              return (
                <button
                  key={item.key}
                  type="button"
                  disabled={aiSettingsBusy}
                  onClick={() => onUpdateSettings({ [item.key]: !checked })}
                  className={`p-3.5 rounded-xl border text-left transition cursor-pointer ${
                    checked
                      ? 'border-[#1746A2]/40 bg-blue-50/50 dark:bg-blue-950/30 dark:border-blue-500/40'
                      : 'border-[#E4E7EC] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800/60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#101828] dark:text-white">{item.label}</span>
                    <span className={`px-2 py-0.5 rounded font-bold text-[10px] ${checked ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300' : 'bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-300'}`}>
                      {checked ? 'ON' : 'OFF'}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#667085] dark:text-slate-400 mt-1">{item.desc}</p>
                </button>
              );
            })}
          </div>

          <div className="grid sm:grid-cols-3 gap-3">
            <label className="space-y-1 block">
              <span className="text-[11px] font-semibold text-[#475467] dark:text-slate-300">Default Language</span>
              <select
                disabled={aiSettingsBusy}
                value={aiOverview.settings.ai_default_language || 'en'}
                onChange={(e) => onUpdateSettings({ ai_default_language: e.target.value })}
                className="w-full h-9 px-3 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800 font-medium"
              >
                <option value="en">English (en)</option>
                <option value="bn">বাংলা (bn)</option>
              </select>
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] font-semibold text-[#475467] dark:text-slate-300">Reasoning Mode</span>
              <select
                disabled={aiSettingsBusy}
                value={aiOverview.settings.ai_reasoning_mode || 'advanced'}
                onChange={(e) => onUpdateSettings({ ai_reasoning_mode: e.target.value })}
                className="w-full h-9 px-3 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800 font-medium"
              >
                <option value="advanced">Advanced (Grounded)</option>
                <option value="balanced">Balanced</option>
                <option value="fast">Fast (Deterministic First)</option>
              </select>
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] font-semibold text-[#475467] dark:text-slate-300">Response Tone</span>
              <select
                disabled={aiSettingsBusy}
                value={aiOverview.settings.ai_response_tone || 'friendly'}
                onChange={(e) => onUpdateSettings({ ai_response_tone: e.target.value })}
                className="w-full h-9 px-3 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800 font-medium"
              >
                <option value="friendly">Friendly &amp; Helpful</option>
                <option value="concise">Concise &amp; Direct</option>
                <option value="detailed">Detailed &amp; Advisory</option>
              </select>
            </label>
          </div>

          <div className="grid sm:grid-cols-2 gap-3 pt-2 border-t border-[#E4E7EC] dark:border-slate-800">
            <label className="space-y-1 block">
              <span className="text-[11px] font-semibold text-[#475467] dark:text-slate-300">Welcome Message (English)</span>
              <textarea
                rows={3}
                value={welcomeEn}
                onChange={(e) => setWelcomeEn(e.target.value)}
                placeholder="Welcome to NEXORA! Ask me in English, বাংলা, or Banglish..."
                className="w-full p-2.5 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] font-semibold text-[#475467] dark:text-slate-300">Welcome Message (বাংলা)</span>
              <textarea
                rows={3}
                value={welcomeBn}
                onChange={(e) => setWelcomeBn(e.target.value)}
                placeholder="স্বাগতম! আমি NEXORA AI সহায়তাকারী..."
                className="w-full p-2.5 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800"
              />
            </label>
          </div>
          <button
            type="button"
            disabled={aiSettingsBusy}
            onClick={() => onUpdateSettings({ ai_welcome_message_en: welcomeEn, ai_welcome_message_bn: welcomeBn })}
            className="px-4 py-2 rounded-xl bg-[#1746A2] hover:bg-[#123985] text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Save Welcome Messages</span>
          </button>
        </div>
      )}

      {/* C. KNOWLEDGE BASE CRUD (ADD / EDIT / TOGGLE / DELETE) */}
      {subTab === 'kb' && (
        <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 space-y-5">
          <h3 className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-[#1746A2] dark:text-blue-400" />
            <span>Bilingual AI Knowledge Base ({aiOverview?.knowledgeBase.length || 0} articles)</span>
          </h3>

          <form onSubmit={handleSaveKb} className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-slate-800/70 border border-[#E4E7EC] dark:border-slate-700 space-y-3">
            <div className="flex items-center justify-between">
              <p className="font-bold text-[#0B1F3A] dark:text-white">
                {editingKbId ? `Edit Article #${editingKbId}` : 'Add New Knowledge Article'}
              </p>
              {editingKbId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingKbId(null);
                    setKbTitle('');
                    setKbKeywords('');
                    setKbContent('');
                    setKbActive(true);
                  }}
                  className="text-[#667085] hover:text-[#101828] inline-flex items-center gap-1 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" /> Cancel Edit
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <input value={kbCategory} onChange={(e) => setKbCategory(e.target.value)} placeholder="Category" className="px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-900" />
              <select value={kbLang} onChange={(e) => setKbLang(e.target.value as 'en' | 'bn')} className="px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-900">
                <option value="en">English (en)</option>
                <option value="bn">বাংলা (bn)</option>
              </select>
              <input value={kbKeywords} onChange={(e) => setKbKeywords(e.target.value)} placeholder="Keywords (comma sep)" className="px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-900 sm:col-span-2" />
            </div>
            <input required value={kbTitle} onChange={(e) => setKbTitle(e.target.value)} placeholder="Article title *" className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-900" />
            <textarea required rows={3} value={kbContent} onChange={(e) => setKbContent(e.target.value)} placeholder="Accurate policy / answer content *" className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-900" />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={kbActive} onChange={(e) => setKbActive(e.target.checked)} className="rounded accent-[#1746A2]" />
                <span>Active (used by AI responses)</span>
              </label>
              <button
                type="submit"
                disabled={kbBusy}
                className="px-4 py-2 rounded-xl bg-[#0B1F3A] hover:bg-[#1746A2] text-white font-semibold cursor-pointer disabled:opacity-50"
              >
                {kbBusy ? 'Saving...' : editingKbId ? 'Update Article' : '+ Add Article'}
              </button>
            </div>
          </form>

          <div className="divide-y divide-[#E4E7EC] dark:divide-slate-800">
            {(aiOverview?.knowledgeBase || []).map((art) => (
              <div key={art.id} className="py-3 flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="font-bold text-[#0B1F3A] dark:text-white flex flex-wrap items-center gap-2">
                    <span>
                      [{art.language.toUpperCase()} · {art.category}] {art.title}
                    </span>
                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${Number(art.is_active) === 1 ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300' : 'bg-slate-200 text-slate-600'}`}>
                      {Number(art.is_active) === 1 ? 'ACTIVE' : 'DISABLED'}
                    </span>
                  </p>
                  <p className="text-[#475467] dark:text-slate-300 mt-1">{art.content}</p>
                  {art.keywords && <p className="text-[11px] text-[#667085] mt-0.5">Keywords: {art.keywords}</p>}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleStartEditKb(art)}
                    className="px-2.5 py-1 rounded-lg border border-[#D0D5DD] dark:border-slate-700 font-semibold inline-flex items-center gap-1 cursor-pointer hover:border-[#1746A2]"
                  >
                    <Edit3 className="w-3 h-3" /> Edit
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await apiFetch(`/admin/ai/knowledge-base/${art.id}`, { method: 'DELETE' });
                        onNotify('Article deleted.');
                        await onLoadOverview(true);
                      } catch (err) {
                        onNotify(err instanceof Error ? err.message : 'Unable to delete article.');
                      }
                    }}
                    className="px-2.5 py-1 rounded-lg border border-rose-200 text-rose-600 font-semibold inline-flex items-center gap-1 cursor-pointer hover:bg-rose-50"
                  >
                    <Trash2 className="w-3 h-3" /> Delete
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Marketplace FAQs Management (synced live with AI & storefront) */}
          <div className="pt-5 border-t border-[#E4E7EC] dark:border-slate-800 space-y-4">
            <h4 className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#1746A2] dark:text-blue-400" />
              <span>Marketplace FAQs ({aiOverview?.faqs?.length || 0} synced with AI)</span>
            </h4>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!faqQuestion.trim() || !faqAnswer.trim()) return;
                setFaqBusy(true);
                try {
                  if (editingFaqId) {
                    await apiFetch(`/admin/faqs/${editingFaqId}`, {
                      method: 'PUT',
                      body: JSON.stringify({ category: faqCategory.trim() || 'General', question: faqQuestion.trim(), answer: faqAnswer.trim(), isActive: faqActive }),
                    });
                    onNotify('FAQ updated & AI cache cleared.');
                  } else {
                    await apiFetch('/admin/faqs', {
                      method: 'POST',
                      body: JSON.stringify({ category: faqCategory.trim() || 'General', question: faqQuestion.trim(), answer: faqAnswer.trim(), isActive: faqActive }),
                    });
                    onNotify('FAQ created & AI cache cleared.');
                  }
                  setEditingFaqId(null);
                  setFaqQuestion('');
                  setFaqAnswer('');
                  setFaqActive(true);
                  await onLoadOverview(true);
                  onRefreshBootstrap();
                } catch (err) {
                  onNotify(err instanceof Error ? err.message : 'Unable to save FAQ.');
                } finally {
                  setFaqBusy(false);
                }
              }}
              className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-slate-800/70 border border-[#E4E7EC] dark:border-slate-700 space-y-3"
            >
              <div className="grid sm:grid-cols-3 gap-2">
                <input value={faqCategory} onChange={(e) => setFaqCategory(e.target.value)} placeholder="FAQ Category" className="px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-900" />
                <input required value={faqQuestion} onChange={(e) => setFaqQuestion(e.target.value)} placeholder="FAQ Question *" className="px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-900 sm:col-span-2" />
              </div>
              <textarea required rows={2} value={faqAnswer} onChange={(e) => setFaqAnswer(e.target.value)} placeholder="Verified FAQ Answer *" className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-900" />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={faqActive} onChange={(e) => setFaqActive(e.target.checked)} className="rounded accent-[#1746A2]" />
                  <span>Active</span>
                </label>
                <div className="flex items-center gap-2">
                  {editingFaqId && (
                    <button type="button" onClick={() => { setEditingFaqId(null); setFaqQuestion(''); setFaqAnswer(''); setFaqActive(true); }} className="px-3 py-1.5 rounded-lg border border-[#D0D5DD] font-semibold cursor-pointer">
                      Cancel
                    </button>
                  )}
                  <button type="submit" disabled={faqBusy} className="px-4 py-2 rounded-xl bg-[#1746A2] hover:bg-[#123985] text-white font-semibold cursor-pointer disabled:opacity-50">
                    {faqBusy ? 'Saving...' : editingFaqId ? 'Update FAQ' : '+ Add FAQ'}
                  </button>
                </div>
              </div>
            </form>
            <div className="divide-y divide-[#E4E7EC] dark:divide-slate-800">
              {(aiOverview?.faqs || []).map((f) => (
                <div key={f.id} className="py-2.5 flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-[#0B1F3A] dark:text-white">[{f.category}] {f.question}</p>
                    <p className="text-[#475467] dark:text-slate-300 mt-0.5">{f.answer}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingFaqId(f.id);
                        setFaqCategory(f.category || 'General');
                        setFaqQuestion(f.question);
                        setFaqAnswer(f.answer);
                        setFaqActive(Number(f.is_active) === 1);
                      }}
                      className="px-2.5 py-1 rounded-lg border border-[#D0D5DD] dark:border-slate-700 font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Edit3 className="w-3 h-3" /> Edit
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await apiFetch(`/admin/faqs/${f.id}`, { method: 'DELETE' });
                          onNotify('FAQ deleted.');
                          await onLoadOverview(true);
                          onRefreshBootstrap();
                        } catch (err) {
                          onNotify(err instanceof Error ? err.message : 'Unable to delete FAQ.');
                        }
                      }}
                      className="px-2.5 py-1 rounded-lg border border-rose-200 text-rose-600 font-semibold inline-flex items-center gap-1 cursor-pointer hover:bg-rose-50"
                    >
                      <Trash2 className="w-3 h-3" /> Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* D. CONVERSATION MANAGEMENT, TRANSCRIPT VIEWER & LIVE HUMAN REPLY */}
      {subTab === 'conversations' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-4 space-y-3">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-[#667085] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={convSearch}
                  onChange={(e) => setConvSearch(e.target.value)}
                  placeholder="Search customer, email, #ID..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800"
                />
              </div>
              <button
                type="button"
                onClick={loadConversations}
                className="px-2.5 py-1.5 rounded-lg border border-[#E4E7EC] dark:border-slate-700 font-semibold cursor-pointer"
              >
                Filter
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <select
                value={convAccountType}
                onChange={(e) => setConvAccountType(e.target.value as typeof convAccountType)}
                className="px-2.5 py-1.5 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                <option value="all">All Users</option>
                <option value="customer">Customer</option>
                <option value="seller">Seller</option>
                <option value="guest">Guest</option>
              </select>
              <select
                value={convFilter}
                onChange={(e) => setConvFilter(e.target.value as typeof convFilter)}
                className="px-2.5 py-1.5 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                <option value="all">All Threads</option>
                <option value="unanswered">Unanswered</option>
                <option value="escalated">Escalated</option>
                <option value="paused">AI Paused (Human)</option>
              </select>
              <select
                value={convLang}
                onChange={(e) => setConvLang(e.target.value as typeof convLang)}
                className="px-2.5 py-1.5 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                <option value="all">All Languages</option>
                <option value="en">English</option>
                <option value="bn">বাংলা</option>
                <option value="banglish">Banglish</option>
              </select>
            </div>

            {convLoading ? (
              <p className="text-[#667085] py-4">Loading conversations...</p>
            ) : convList.length === 0 ? (
              <p className="text-[#667085] py-4">No conversations match your filter.</p>
            ) : (
              <div className="space-y-2 max-h-[520px] overflow-y-auto pr-1">
                {convList.map((conv) => (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={() => loadTranscript(conv)}
                    className={`w-full text-left p-3 rounded-xl border transition cursor-pointer ${
                      activeConv?.id === conv.id
                        ? 'border-[#1746A2] bg-blue-50/70 dark:bg-blue-950/40'
                        : 'border-[#E4E7EC] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800/60 hover:border-[#1746A2]/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-[#0B1F3A] dark:text-white truncate">
                        #{conv.id} · {conv.customer_name || 'Guest'}
                      </span>
                      <span className="text-[10px] font-bold uppercase text-[#1746A2] dark:text-blue-300 shrink-0">
                        {conv.detected_lang_style || conv.language}
                      </span>
                    </div>
                    {conv.last_message && (
                      <p className="text-[11px] text-[#475467] dark:text-slate-300 line-clamp-1 mt-1">{conv.last_message}</p>
                    )}
                    <div className="flex flex-wrap items-center gap-1.5 mt-1.5 text-[10px] font-semibold">
                      <span
                        className={`px-1.5 py-0.5 rounded uppercase ${
                          conv.account_type === 'seller'
                            ? 'bg-purple-100 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300'
                            : conv.account_type === 'customer'
                              ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200'
                        }`}
                      >
                        {conv.account_type || (conv.mode === 'seller' ? 'seller' : 'guest')}
                      </span>
                      {conv.store_name && <span className="text-[#1746A2] dark:text-blue-300 truncate max-w-[120px]">{conv.store_name}</span>}
                      <span className="text-[#667085]">{conv.message_count} msgs</span>
                      <span className="text-[#667085] tabular-nums">{String(conv.updated_at || conv.created_at).slice(0, 16).replace('T', ' ')}</span>
                      {Number(conv.ai_paused) === 1 && <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">Human Active</span>}
                      {conv.escalated_ticket_id && <span className="px-1.5 py-0.5 rounded bg-blue-100 text-[#1746A2]">Ticket #{conv.escalated_ticket_id}</span>}
                      {Number(conv.unanswered_flag) === 1 && <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700">Unanswered</span>}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-4 flex flex-col min-h-[460px]">
            {!activeConv ? (
              <div className="flex-1 flex items-center justify-center text-[#667085]">
                Select a conversation on the left to inspect transcript and reply live.
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E4E7EC] dark:border-slate-800">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white">
                        Conversation #{activeConv.id} · {activeConv.customer_name || 'Guest User'}
                      </p>
                      <span className="px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-950/60 text-[#1746A2] dark:text-blue-300 text-[10px] font-bold uppercase">
                        {activeConv.account_type || activeConv.mode || 'customer'}
                      </span>
                      {activeConv.store_name && (
                        <span className="text-[11px] font-semibold text-purple-600 dark:text-purple-400">
                          Store: {activeConv.store_name}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-[#667085]">
                      {activeConv.customer_email || 'Guest Session'} · Lang: {(activeConv.detected_lang_style || activeConv.language).toUpperCase()} ·{' '}
                      {String(activeConv.updated_at || activeConv.created_at).slice(0, 16).replace('T', ' ')}
                      {activeConv.escalated_ticket_id ? ` · Ticket #${activeConv.escalated_ticket_id}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={escalatingBusy || Boolean(activeConv.escalated_ticket_id)}
                      onClick={() => handleEscalateConversation(activeConv)}
                      className="px-3 py-1.5 rounded-lg border border-amber-400/60 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {activeConv.escalated_ticket_id
                        ? `Ticket #${activeConv.escalated_ticket_id}`
                        : escalatingBusy
                          ? 'Escalating...'
                          : 'Escalate to Ticket'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleTogglePause(activeConv)}
                      className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer ${
                        activeConv.ai_paused ? 'bg-emerald-600 text-white hover:bg-emerald-700' : 'bg-[#1746A2] text-white hover:bg-[#123985]'
                      }`}
                    >
                      {activeConv.ai_paused ? 'Resume AI' : 'Pause AI'}
                    </button>
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto py-3 space-y-2.5 max-h-[400px]">
                  {transcriptLoading ? (
                    <p className="text-[#667085]">Loading transcript...</p>
                  ) : (
                    activeMessages.map((m) => {
                      const isUserSide = m.sender_role === 'customer' || m.sender_role === 'seller';
                      return (
                        <div
                          key={m.id}
                          className={`flex flex-col ${isUserSide ? 'items-start' : 'items-end'}`}
                        >
                          <span className="text-[10px] font-semibold uppercase text-[#667085] mb-0.5">
                            {m.sender_role === 'admin' ? `Human Agent (${m.model_used || 'Admin'})` : m.sender_role} ·{' '}
                            {String(m.created_at || '').slice(11, 16)}
                          </span>
                          <div
                            className={`max-w-[85%] rounded-xl px-3 py-2 whitespace-pre-wrap ${
                              isUserSide
                                ? 'bg-[#F7F8FA] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700'
                                : m.sender_role === 'admin'
                                  ? 'bg-emerald-600 text-white'
                                  : 'bg-[#1746A2] text-white'
                            }`}
                          >
                            {m.content}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                <form onSubmit={handleSendAgentReply} className="pt-3 border-t border-[#E4E7EC] dark:border-slate-800 flex gap-2">
                  <input
                    value={agentReply}
                    onChange={(e) => setAgentReply(e.target.value)}
                    placeholder="Type a live human agent reply (pushes immediately & pauses AI)..."
                    className="flex-1 px-3 py-2 rounded-xl border border-[#D0D5DD] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800"
                  />
                  <button
                    type="submit"
                    disabled={replyBusy || !agentReply.trim()}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{replyBusy ? 'Sending...' : 'Send Reply'}</span>
                  </button>
                </form>
              </>
            )}
          </div>
        </div>
      )}

      {/* E. HUMAN SUPPORT AGENTS & TICKET ASSIGNMENT */}
      {subTab === 'agents' && (
        <div className="space-y-5">
          <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 space-y-4">
            <h3 className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-[#1746A2] dark:text-blue-400" />
              <span>Support Agents Roster ({agents.length})</span>
            </h3>
            <form onSubmit={handleAddAgent} className="grid grid-cols-1 sm:grid-cols-5 gap-2">
              <input required value={newAgentName} onChange={(e) => setNewAgentName(e.target.value)} placeholder="Agent name *" className="px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800" />
              <input value={newAgentEmail} onChange={(e) => setNewAgentEmail(e.target.value)} placeholder="Email (optional)" className="px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800" />
              <input value={newAgentSpecialty} onChange={(e) => setNewAgentSpecialty(e.target.value)} placeholder="Specialty (Payments, Orders...)" className="px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800" />
              <select value={newAgentStatus} onChange={(e) => setNewAgentStatus(e.target.value as 'online' | 'busy' | 'offline')} className="px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-[#F7F8FA] dark:bg-slate-800">
                <option value="online">Online</option>
                <option value="busy">Busy</option>
                <option value="offline">Offline</option>
              </select>
              <button type="submit" className="px-4 py-2 rounded-lg bg-[#1746A2] hover:bg-[#123985] text-white font-semibold cursor-pointer">
                + Add Agent
              </button>
            </form>

            {agentLoading ? (
              <p className="text-[#667085]">Loading agents...</p>
            ) : agents.length === 0 ? (
              <p className="text-[#667085]">No dedicated support agents configured yet. Availability falls back to active admin accounts.</p>
            ) : (
              <div className="divide-y divide-[#E4E7EC] dark:divide-slate-800">
                {agents.map((ag) => (
                  <div key={ag.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="font-bold text-[#0B1F3A] dark:text-white">
                        {ag.display_name} <span className="font-normal text-[#667085]">· {ag.specialty}</span>
                      </p>
                      <p className="text-[11px] text-[#667085]">
                        {ag.email || 'No email'} · Active tickets: {ag.active_tickets ?? 0}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        value={ag.availability_status}
                        onChange={(e) => handleUpdateAgentStatus(ag.id, e.target.value as 'online' | 'busy' | 'offline')}
                        className="px-2.5 py-1.5 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold"
                      >
                        <option value="online">Online</option>
                        <option value="busy">Busy</option>
                        <option value="offline">Offline</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => handleDeleteAgent(ag.id)}
                        className="p-1.5 rounded-lg border border-rose-200 text-rose-600 cursor-pointer hover:bg-rose-50"
                        title="Remove agent"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 space-y-3">
            <h3 className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white">
              Escalated Support Tickets ({supportTickets.length})
            </h3>
            {supportTickets.length === 0 ? (
              <p className="text-[#667085]">No support tickets yet.</p>
            ) : (
              <div className="space-y-2.5 max-h-96 overflow-y-auto">
                {supportTickets.slice(0, 20).map((tk) => (
                  <div key={tk.id} className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-slate-800/70 border border-[#E4E7EC] dark:border-slate-700 flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="font-bold text-[#0B1F3A] dark:text-white truncate">
                        #{tk.id} · {tk.subject}
                      </p>
                      <p className="text-[11px] text-[#667085]">
                        {tk.customer_name} · {tk.category} · Status: {tk.status}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        disabled={ticketBusyId === tk.id}
                        defaultValue={(tk as unknown as { priority?: string }).priority || 'normal'}
                        onChange={(e) => handleAssignTicket(tk.id, { priority: e.target.value })}
                        className="px-2 py-1.5 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-900"
                      >
                        <option value="low">Low</option>
                        <option value="normal">Normal</option>
                        <option value="high">High</option>
                        <option value="urgent">Urgent</option>
                      </select>
                      <select
                        disabled={ticketBusyId === tk.id}
                        defaultValue={String((tk as unknown as { assigned_agent_id?: number | null }).assigned_agent_id || '')}
                        onChange={(e) => handleAssignTicket(tk.id, { agentId: e.target.value ? Number(e.target.value) : null })}
                        className="px-2 py-1.5 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-900"
                      >
                        <option value="">Unassigned</option>
                        {agents.map((ag) => (
                          <option key={ag.id} value={ag.id}>
                            {ag.display_name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* F. ANALYTICS */}
      {subTab === 'analytics' && aiAnalytics && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { label: 'Total Conversations', value: String(aiAnalytics.totalConversations ?? 0) },
              { label: 'AI-Resolved', value: String(aiAnalytics.aiResolvedCount ?? 0), accent: 'text-emerald-700 dark:text-emerald-400' },
              { label: 'Human Escalations', value: String(aiAnalytics.humanEscalationsCount ?? 0), accent: 'text-[#F97316]' },
              { label: 'Unanswered', value: String(aiAnalytics.unansweredCount ?? 0), accent: 'text-rose-600' },
              { label: 'Total AI Requests', value: aiAnalytics.totalRequests.toLocaleString() },
              { label: 'Avg Latency', value: `${aiAnalytics.avgLatencyMs} ms` },
              { label: 'Est. Cost (USD)', value: `$${aiAnalytics.estimatedCostUsd.toFixed(4)}`, accent: 'text-[#1746A2] dark:text-blue-400' },
              { label: 'CSAT / Ticket Rating', value: `${aiAnalytics.satisfactionRate !== null ? `${aiAnalytics.satisfactionRate}%` : '—'} · ${aiAnalytics.ratedTickets > 0 ? `${aiAnalytics.avgTicketRating}★` : '—'}` },
              { label: 'Tokens Used', value: aiAnalytics.totalTokens.toLocaleString() },
              { label: 'Cache Hit Rate', value: `${aiAnalytics.cacheHitRate}%` },
              { label: 'Injections Blocked', value: String(aiAnalytics.injectionBlockedCount ?? 0), accent: 'text-amber-700' },
              { label: 'Error Events', value: String(aiAnalytics.errorCount ?? 0), accent: 'text-rose-600' },
            ].map((stat) => (
              <div key={stat.label} className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800">
                <p className="text-[11px] text-[#667085]">{stat.label}</p>
                <p className={`font-display font-bold text-lg tabular-nums mt-0.5 ${stat.accent || 'text-[#0B1F3A] dark:text-white'}`}>
                  {stat.value}
                </p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 space-y-3">
              <h3 className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white">Most Common Customer Inquiries</h3>
              {(aiAnalytics.commonInquiries || aiAnalytics.topIntents || []).length === 0 ? (
                <p className="text-[#667085]">No inquiry telemetry recorded yet.</p>
              ) : (
                <div className="space-y-2">
                  {(aiAnalytics.commonInquiries || aiAnalytics.topIntents).map((item) => (
                    <div key={item.intent} className="flex items-center justify-between py-1.5 border-b border-[#E4E7EC] dark:border-slate-800 last:border-0">
                      <span className="font-medium capitalize text-[#344054] dark:text-slate-200">{item.intent.replace(/_/g, ' ')}</span>
                      <span className="font-bold tabular-nums text-[#1746A2] dark:text-blue-400">{item.cnt}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 space-y-3">
              <h3 className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white">Unanswered / Low-Confidence Responses</h3>
              {!aiAnalytics.unansweredQuestions || aiAnalytics.unansweredQuestions.length === 0 ? (
                <p className="text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" /> Zero unanswered AI responses flagged!
                </p>
              ) : (
                <div className="space-y-2 max-h-64 overflow-y-auto">
                  {aiAnalytics.unansweredQuestions.map((uq) => (
                    <div key={uq.id} className="p-2.5 rounded-xl bg-[#F7F8FA] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700">
                      <p className="text-[11px] font-semibold text-[#1746A2] dark:text-blue-400">Conv #{uq.conversation_id}</p>
                      <p className="text-[#344054] dark:text-slate-200 line-clamp-2 mt-0.5">{uq.content}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* G. SECURITY & LOGS */}
      {subTab === 'security' && (
        <div className="space-y-4">
          {secLoading ? (
            <p className="text-[#667085] p-4">Loading security &amp; audit logs...</p>
          ) : secLogs ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 space-y-2.5">
                <h3 className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white">Blocked Prompt-Injection Attempts ({secLogs.injectionAttempts.length})</h3>
                {secLogs.injectionAttempts.length === 0 ? (
                  <p className="text-emerald-700 dark:text-emerald-400">No prompt-injection attempts flagged.</p>
                ) : (
                  <div className="space-y-2 max-h-60 overflow-y-auto">
                    {secLogs.injectionAttempts.map((a) => (
                      <div key={a.id} className="p-2.5 rounded-lg bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800">
                        <p className="font-semibold text-amber-900 dark:text-amber-200">Conv #{a.conversation_id}</p>
                        <p className="text-[#344054] dark:text-slate-200 mt-0.5 line-clamp-2">{a.content}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 space-y-2.5">
                <h3 className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white">AI Error Monitor ({secLogs.errorLogs.length})</h3>
                {secLogs.errorLogs.length === 0 ? (
                  <p className="text-emerald-700 dark:text-emerald-400">No AI execution errors logged.</p>
                ) : (
                  <div className="space-y-2 max-h-60 overflow-y-auto">
                    {secLogs.errorLogs.map((er) => (
                      <div key={er.id} className="p-2.5 rounded-lg bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800">
                        <p className="font-semibold text-rose-800 dark:text-rose-200">
                          {er.channel} · {er.intent || 'general'} · {er.model_used}
                        </p>
                        <p className="text-[#344054] dark:text-slate-200 mt-0.5">{er.error_message}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 space-y-2.5">
                <h3 className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white">AI Settings Change History ({secLogs.settingsHistory.length})</h3>
                {secLogs.settingsHistory.length === 0 ? (
                  <p className="text-[#667085]">No AI settings modifications recorded yet.</p>
                ) : (
                  <div className="divide-y divide-[#E4E7EC] dark:divide-slate-800 max-h-60 overflow-y-auto">
                    {secLogs.settingsHistory.map((h) => (
                      <div key={h.id} className="py-2">
                        <p className="font-semibold text-[#0B1F3A] dark:text-white">{h.summary}</p>
                        <p className="text-[11px] text-[#667085]">{h.actor_name} · {h.created_at}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 space-y-2.5">
                <h3 className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white">AI &amp; Support Activity Audit ({secLogs.activityLogs.length})</h3>
                {secLogs.activityLogs.length === 0 ? (
                  <p className="text-[#667085]">No AI/Support activity events logged yet.</p>
                ) : (
                  <div className="divide-y divide-[#E4E7EC] dark:divide-slate-800 max-h-60 overflow-y-auto">
                    {secLogs.activityLogs.map((l) => (
                      <div key={l.id} className="py-2">
                        <p className="font-semibold text-[#0B1F3A] dark:text-white">
                          {l.action} <span className="font-normal text-[#667085]">by {l.actor_name}</span>
                        </p>
                        <p className="text-[11px] text-[#667085] truncate">{l.details || `${l.entity_type} #${l.entity_id}`}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
};
