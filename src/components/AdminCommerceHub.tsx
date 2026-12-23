import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  Globe,
  Image as ImageIcon,
  Inbox,
  KeyRound,
  LayoutDashboard,
  MessageSquare,
  Mic,
  Package,
  RefreshCw,
  Send,
  Settings,
  Shield,
  Sparkles,
  Tag,
  Trash2,
  Truck,
  Zap,
} from 'lucide-react';
import { apiFetch, getAuthToken } from '../lib/api.ts';
import {
  type InvoiceSnapshot,
  type ParcelStickerData,
  PrintableInvoiceModal,
  PrintableStickerModal,
} from './CommercePrintDocuments';
import { ProductVisual } from './ProductVisual';

type HubSection =
  | 'overview'
  | 'inbox'
  | 'ai_assistant'
  | 'website_chat'
  | 'facebook'
  | 'instagram'
  | 'whatsapp'
  | 'product_sync'
  | 'order_book'
  | 'invoices'
  | 'stickers'
  | 'couriers'
  | 'multimodal'
  | 'automation'
  | 'logs'
  | 'ai_settings'
  | 'security';

interface AdminCommerceHubProps {
  onNavigateTab?: (tab: string) => void;
  onNotify?: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

const HUB_NAV: Array<{ id: HubSection; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'inbox', label: 'Unified Inbox', icon: Inbox },
  { id: 'ai_assistant', label: 'AI Assistant', icon: Bot },
  { id: 'website_chat', label: 'Website Chat', icon: MessageSquare },
  { id: 'facebook', label: 'Facebook Integration', icon: Globe },
  { id: 'instagram', label: 'Instagram Integration', icon: Globe },
  { id: 'whatsapp', label: 'WhatsApp Integration', icon: MessageSquare },
  { id: 'product_sync', label: 'Product Auto-Sync', icon: RefreshCw },
  { id: 'order_book', label: 'Order Book', icon: Package },
  { id: 'invoices', label: 'Invoice Manager', icon: FileText },
  { id: 'stickers', label: 'Parcel Stickers', icon: Tag },
  { id: 'couriers', label: 'Courier Center (6)', icon: Truck },
  { id: 'multimodal', label: 'Image & Voice AI', icon: ImageIcon },
  { id: 'automation', label: 'Automation Rules', icon: Zap },
  { id: 'logs', label: 'Integration Logs', icon: Activity },
  { id: 'ai_settings', label: 'AI Settings', icon: Settings },
  { id: 'security', label: 'Security & Perms', icon: Shield },
];

const STATUS_BADGE: Record<string, string> = {
  connected: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800',
  live_api: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800',
  configured_unverified: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800',
  configuration_required: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800',
  error: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800',
};

function fmtStatus(s: string): string {
  return String(s || 'configuration_required')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function bdt(v: unknown): string {
  return `৳${Math.round(Number(v || 0)).toLocaleString('en-BD')}`;
}

export const AdminCommerceHub: React.FC<AdminCommerceHubProps> = ({ onNavigateTab, onNotify }) => {
  const [section, setSection] = useState<HubSection>('overview');
  const [loading, setLoading] = useState(false);
  const [banner, setBanner] = useState<{ text: string; tone: 'success' | 'error' | 'info' } | null>(null);

  const [overview, setOverview] = useState<Record<string, any> | null>(null);
  const [inboxList, setInboxList] = useState<any[]>([]);
  const [inboxAgents, setInboxAgents] = useState<any[]>([]);
  const [inboxFilter, setInboxFilter] = useState({ channel: 'all', status: 'all', q: '' });
  const [activeConv, setActiveConv] = useState<any | null>(null);
  const [activeMessages, setActiveMessages] = useState<any[]>([]);
  const [replyText, setReplyText] = useState('');

  const [orders, setOrders] = useState<any[]>([]);
  const [orderStores, setOrderStores] = useState<any[]>([]);
  const [orderFilters, setOrderFilters] = useState({ q: '', status: 'all', paymentStatus: 'all', storeId: '', from: '', to: '' });
  const [noteDrafts, setNoteDrafts] = useState<Record<number, string>>({});

  const [invoices, setInvoices] = useState<any[]>([]);
  const [stickers, setStickers] = useState<ParcelStickerData[]>([]);
  const [printInvoice, setPrintInvoice] = useState<InvoiceSnapshot | null>(null);
  const [printSticker, setPrintSticker] = useState<ParcelStickerData | null>(null);

  const [courierData, setCourierData] = useState<{ accounts: any[]; analytics: any[]; shipments: any[]; specs: Record<string, any> } | null>(null);
  const [courierDrafts, setCourierDrafts] = useState<Record<string, Record<string, string>>>({});
  const [bookOrderId, setBookOrderId] = useState('');
  const [bookCourierCode, setBookCourierCode] = useState('steadfast');

  const [channelDrafts, setChannelDrafts] = useState<Record<string, { accountId: string; accountName: string; accessToken: string }>>({});
  const [importData, setImportData] = useState<{ jobs: any[]; logs: any[] }>({ jobs: [], logs: [] });
  const [pageForm, setPageForm] = useState({ platform: 'facebook', pageName: '', pageUrl: '', externalPageId: '' });

  const [aiTestQuery, setAiTestQuery] = useState('1000 টাকার মধ্যে ভালো একটা শার্ট দেখাও');
  const [aiTestLang, setAiTestLang] = useState<'en' | 'bn'>('bn');
  const [aiTestResult, setAiTestResult] = useState<any | null>(null);

  const [imgNote, setImgNote] = useState('');
  const [imgResult, setImgResult] = useState<any | null>(null);
  const [voiceResult, setVoiceResult] = useState<any | null>(null);

  const [rules, setRules] = useState<any[]>([]);
  const [newRule, setNewRule] = useState({ name: '', keywords: '', action_type: 'escalate_human', channel: 'all' });

  const [logs, setLogs] = useState<any[]>([]);
  const [logCat, setLogCat] = useState('all');

  const [aiSettings, setAiSettings] = useState<any | null>(null);
  const [securityInfo, setSecurityInfo] = useState<any | null>(null);

  const flash = useCallback(
    (text: string, tone: 'success' | 'error' | 'info' = 'info') => {
      setBanner({ text, tone });
      onNotify?.(text, tone);
    },
    [onNotify]
  );

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<Record<string, any>>('/admin/commerce/overview');
      setOverview(data);
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to load Commerce Hub overview.', 'error');
    } finally {
      setLoading(false);
    }
  }, [flash]);

  const loadInbox = useCallback(async () => {
    const qs = new URLSearchParams();
    if (inboxFilter.channel !== 'all') qs.set('channel', inboxFilter.channel);
    if (inboxFilter.status !== 'all') qs.set('status', inboxFilter.status);
    if (inboxFilter.q.trim()) qs.set('q', inboxFilter.q.trim());
    const data = await apiFetch<{ conversations: any[]; agents: any[] }>(`/admin/commerce/inbox?${qs.toString()}`);
    setInboxList(data.conversations || []);
    setInboxAgents(data.agents || []);
  }, [inboxFilter]);

  const loadOrders = useCallback(async () => {
    const qs = new URLSearchParams();
    if (orderFilters.q.trim()) qs.set('q', orderFilters.q.trim());
    if (orderFilters.status !== 'all') qs.set('status', orderFilters.status);
    if (orderFilters.paymentStatus !== 'all') qs.set('paymentStatus', orderFilters.paymentStatus);
    if (orderFilters.storeId) qs.set('storeId', orderFilters.storeId);
    if (orderFilters.from) qs.set('from', orderFilters.from);
    if (orderFilters.to) qs.set('to', orderFilters.to);
    const data = await apiFetch<{ orders: any[]; stores: any[] }>(`/admin/commerce/orders?${qs.toString()}`);
    setOrders(data.orders || []);
    setOrderStores(data.stores || []);
    const notes: Record<number, string> = {};
    for (const o of data.orders || []) notes[o.id] = String(o.internal_admin_note || '');
    setNoteDrafts(notes);
  }, [orderFilters]);

  const loadInvoices = useCallback(async () => {
    const data = await apiFetch<{ invoices: any[] }>('/admin/commerce/invoices');
    setInvoices(data.invoices || []);
  }, []);

  const loadStickers = useCallback(async () => {
    const data = await apiFetch<{ stickers: ParcelStickerData[] }>('/admin/commerce/stickers');
    setStickers(data.stickers || []);
  }, []);

  const loadCouriers = useCallback(async () => {
    const data = await apiFetch<{ accounts: any[]; analytics: any[]; shipments: any[]; specs: Record<string, any> }>('/admin/commerce/couriers');
    setCourierData(data);
  }, []);

  const loadImportJobs = useCallback(async () => {
    const data = await apiFetch<{ jobs: any[]; logs: any[] }>('/admin/commerce/import-jobs');
    setImportData(data);
  }, []);

  const loadRules = useCallback(async () => {
    const data = await apiFetch<{ rules: any[] }>('/admin/commerce/automation-rules');
    setRules(data.rules || []);
  }, []);

  const loadLogs = useCallback(async () => {
    const data = await apiFetch<{ logs: any[] }>(`/admin/commerce/integration-logs?category=${encodeURIComponent(logCat)}`);
    setLogs(data.logs || []);
  }, [logCat]);

  const loadAiSettings = useCallback(async () => {
    const data = await apiFetch<{ settings: any }>('/admin/commerce/ai-settings');
    setAiSettings(data.settings);
  }, []);

  const loadSecurity = useCallback(async () => {
    const data = await apiFetch<any>('/admin/commerce/security-summary');
    setSecurityInfo(data);
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (section === 'inbox') loadInbox().catch((e) => flash(e.message, 'error'));
    else if (section === 'order_book') loadOrders().catch((e) => flash(e.message, 'error'));
    else if (section === 'invoices') {
      loadInvoices().catch((e) => flash(e.message, 'error'));
      loadOrders().catch(() => {});
    } else if (section === 'stickers') loadStickers().catch((e) => flash(e.message, 'error'));
    else if (section === 'couriers') {
      loadCouriers().catch((e) => flash(e.message, 'error'));
      loadOrders().catch(() => {});
    } else if (section === 'product_sync') loadImportJobs().catch((e) => flash(e.message, 'error'));
    else if (section === 'automation') loadRules().catch((e) => flash(e.message, 'error'));
    else if (section === 'logs') loadLogs().catch((e) => flash(e.message, 'error'));
    else if (section === 'ai_settings') loadAiSettings().catch((e) => flash(e.message, 'error'));
    else if (section === 'security') loadSecurity().catch((e) => flash(e.message, 'error'));
    else if (section === 'facebook' || section === 'instagram' || section === 'whatsapp' || section === 'website_chat') {
      loadOverview().catch(() => {});
    }
  }, [section, loadInbox, loadOrders, loadInvoices, loadStickers, loadCouriers, loadImportJobs, loadRules, loadLogs, loadAiSettings, loadSecurity, loadOverview, flash]);

  const cardCls = 'rounded-2xl border border-[#E4E7EC] dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs';
  const inputCls =
    'w-full px-3 py-2.5 rounded-xl border border-[#D0D5DD] dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-[#101828] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]';
  const btnPrimary =
    'px-3.5 py-2 rounded-xl bg-[#1746A2] hover:bg-[#2563EB] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors';
  const btnGhost =
    'px-3 py-2 rounded-xl border border-[#D0D5DD] dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-[#344054] dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors';

  const openConversation = async (id: number) => {
    try {
      const data = await apiFetch<{ conversation: any; messages: any[] }>(`/admin/commerce/inbox/${id}/messages`);
      setActiveConv(data.conversation);
      setActiveMessages(data.messages || []);
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Unable to open conversation.', 'error');
    }
  };

  const sendInboxReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConv || !replyText.trim()) return;
    try {
      const token = getAuthToken();
      const res = await fetch(`/api/admin/commerce/inbox/${activeConv.id}/reply`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        credentials: 'include',
        body: JSON.stringify({ text: replyText.trim() }),
      });
      const data = await res.json();
      setReplyText('');
      if (data.message) setActiveMessages((prev) => [...prev, data.message]);
      if (res.ok) {
        flash('Reply sent and saved to conversation history.', 'success');
      } else {
        flash(data.error || 'Channel not configured — saved locally as unsent.', 'info');
      }
      loadInbox();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Reply failed.', 'error');
    }
  };

  const updateChannelConfig = async (channelKey: string) => {
    const draft = channelDrafts[channelKey] || { accountId: '', accountName: '', accessToken: '' };
    try {
      await apiFetch(`/admin/commerce/channels/${channelKey}`, {
        method: 'PUT',
        body: JSON.stringify(draft),
      });
      setChannelDrafts((prev) => ({ ...prev, [channelKey]: { ...draft, accessToken: '' } }));
      flash(`Saved ${channelKey} configuration securely on the server.`, 'success');
      loadOverview();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to save channel.', 'error');
    }
  };

  const verifyChannel = async (channelKey: string) => {
    try {
      const res = await apiFetch<{ ok: boolean; message: string }>(`/admin/commerce/channels/${channelKey}/verify`, {
        method: 'POST',
      });
      flash(res.message, res.ok ? 'success' : 'error');
      loadOverview();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Verification failed.', 'error');
      loadOverview();
    }
  };

  const generateInvoice = async (orderId: number) => {
    try {
      const res = await apiFetch<{ invoice: { snapshot: InvoiceSnapshot } }>(`/admin/commerce/orders/${orderId}/invoice`, {
        method: 'POST',
      });
      setPrintInvoice(res.invoice.snapshot);
      flash('Invoice generated and stored permanently.', 'success');
      loadInvoices();
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Invoice generation failed.', 'error');
    }
  };

  const renderChannelConfigCards = (filterPlatform: string) => {
    const list = (overview?.channels || []).filter((c: any) => c.platform === filterPlatform);
    return (
      <div className="space-y-4">
        <div className={`${cardCls} p-4 bg-amber-50/70 dark:bg-amber-950/20 border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5`}>
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <strong>Honest Meta API Requirement:</strong> Official Meta Graph API access requires your authorized Page/Account ID and Page Access Token. NEXORA never fakes connected accounts or simulated message deliveries.
            <div className="mt-1 font-mono text-[11px]">Webhook URL: {window.location.origin}/api/webhooks/commerce/meta</div>
          </div>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {list.map((ch: any) => {
            const draft = channelDrafts[ch.channel_key] || { accountId: ch.account_id || '', accountName: ch.account_name || '', accessToken: '' };
            return (
              <div key={ch.channel_key} className={`${cardCls} p-5 space-y-3`}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-bold text-sm text-[#0B1F3A] dark:text-white">{ch.display_name}</h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">Permissions: {(ch.permissions || []).join(', ')}</p>
                  </div>
                  <span className={`px-2.5 py-0.5 rounded-md border text-[11px] font-semibold whitespace-nowrap ${STATUS_BADGE[ch.status] || STATUS_BADGE.configuration_required}`}>
                    {fmtStatus(ch.status)}
                  </span>
                </div>
                {ch.token_hint && (
                  <div className="text-[11px] font-mono text-emerald-700 dark:text-emerald-300">Saved Token: {ch.token_hint}</div>
                )}
                {ch.last_error && (
                  <div className="text-[11px] text-rose-600 dark:text-rose-400">{ch.last_error}</div>
                )}
                <div className="space-y-2.5">
                  <input
                    className={inputCls}
                    placeholder={filterPlatform === 'whatsapp' ? 'WhatsApp Phone Number ID' : 'Official Page / IG Account ID'}
                    value={draft.accountId}
                    onChange={(e) => setChannelDrafts((p) => ({ ...p, [ch.channel_key]: { ...draft, accountId: e.target.value } }))}
                  />
                  <input
                    className={inputCls}
                    placeholder="Display Name (optional)"
                    value={draft.accountName}
                    onChange={(e) => setChannelDrafts((p) => ({ ...p, [ch.channel_key]: { ...draft, accountName: e.target.value } }))}
                  />
                  <input
                    type="password"
                    className={inputCls}
                    placeholder="Authorized Meta Access Token (stored encrypted server-side)"
                    value={draft.accessToken}
                    onChange={(e) => setChannelDrafts((p) => ({ ...p, [ch.channel_key]: { ...draft, accessToken: e.target.value } }))}
                  />
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button type="button" onClick={() => updateChannelConfig(ch.channel_key)} className={btnPrimary}>
                    Save Encrypted
                  </button>
                  <button type="button" onClick={() => verifyChannel(ch.channel_key)} className={btnGhost}>
                    Verify Connection
                  </button>
                  {ch.channel_key !== 'website_chat' && (
                    <button
                      type="button"
                      onClick={async () => {
                        await apiFetch(`/admin/commerce/channels/${ch.channel_key}`, {
                          method: 'PUT',
                          body: JSON.stringify({ disconnect: true }),
                        });
                        flash(`Disconnected ${ch.display_name}.`, 'info');
                        loadOverview();
                      }}
                      className="px-3 py-2 rounded-xl border border-rose-200 text-rose-600 text-xs font-semibold cursor-pointer hover:bg-rose-50"
                    >
                      Disconnect
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const handleImageFileChange = async (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const res = await apiFetch<{ analysis: any }>('/ai/image-search', {
          method: 'POST',
          body: JSON.stringify({
            imageBase64: String(reader.result || ''),
            mimeType: file.type || 'image/jpeg',
            note: imgNote,
          }),
        });
        setImgResult(res.analysis);
        flash(`Found ${res.analysis.matchedProducts?.length || 0} matching live catalog product(s).`, 'success');
      } catch (err) {
        flash(err instanceof Error ? err.message : 'Image search failed.', 'error');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleVoiceFileChange = async (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const res = await apiFetch<any>('/ai/voice-chat', {
          method: 'POST',
          body: JSON.stringify({
            audioBase64: String(reader.result || ''),
            mimeType: file.type || 'audio/webm',
            languageHint: aiTestLang,
          }),
        });
        setVoiceResult(res);
        flash('Voice message transcribed and matched against live database.', 'success');
      } catch (err) {
        flash(err instanceof Error ? err.message : 'Voice processing failed.', 'error');
      }
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className={`${cardCls} p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-gradient-to-r from-[#0B1F3A] to-[#1746A2] text-white border-0`}>
        <div>
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-amber-300" />
            <h1 className="font-display font-extrabold text-lg sm:text-xl tracking-tight">
              NEXORA AI COMMERCE HUB
            </h1>
          </div>
          <p className="text-xs text-blue-100 mt-1">
            Unified AI Inbox · 6 Sales Channels · Live Order Book · A4 Invoices & Stickers · 6 Bangladesh Couriers · Vision & Voice AI
          </p>
        </div>
        <button
          type="button"
          onClick={loadOverview}
          className="px-3.5 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Hub
        </button>
      </div>

      {banner && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs font-semibold flex items-center justify-between gap-2 ${
            banner.tone === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-200'
              : banner.tone === 'error'
                ? 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/40 dark:border-rose-800 dark:text-rose-200'
                : 'bg-blue-50 border-blue-200 text-blue-800 dark:bg-blue-950/40 dark:border-blue-800 dark:text-blue-200'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} className="underline text-[11px] cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {/* Mobile-friendly horizontal 17-section nav */}
      <div className="flex gap-1.5 overflow-x-auto pb-2 scrollbar-thin">
        {HUB_NAV.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSection(item.id)}
              className={`px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap inline-flex items-center gap-1.5 border cursor-pointer transition-colors shrink-0 ${
                active
                  ? 'bg-[#1746A2] text-white border-[#1746A2] shadow-xs'
                  : 'bg-white dark:bg-slate-900 text-[#344054] dark:text-slate-300 border-[#E4E7EC] dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* 1. OVERVIEW */}
      {section === 'overview' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              { label: 'Channels Connected', val: `${overview?.metrics?.connectedChannels ?? 0} / ${overview?.metrics?.totalChannels ?? 6}`, sub: 'Real verified connections' },
              { label: 'Couriers Configured', val: `${overview?.metrics?.configuredCouriers ?? 0} / ${overview?.metrics?.totalCouriers ?? 6}`, sub: 'BD official APIs' },
              { label: 'Unified Inbox Active', val: String(overview?.metrics?.inboxActive ?? 0), sub: `${overview?.metrics?.inboxUrgent ?? 0} urgent · ${overview?.metrics?.inboxUnread ?? 0} unread` },
              { label: 'Orders in Book', val: String(overview?.metrics?.ordersTotal ?? 0), sub: `${overview?.metrics?.invoicesTotal ?? 0} invoices issued` },
            ].map((k) => (
              <div key={k.label} className={`${cardCls} p-4`}>
                <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">{k.label}</div>
                <div className="text-2xl font-extrabold text-[#0B1F3A] dark:text-white mt-1 tabular-nums">{k.val}</div>
                <div className="text-[11px] text-slate-500 mt-0.5">{k.sub}</div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className={`${cardCls} p-4 space-y-3`}>
              <div className="flex items-center justify-between">
                <h2 className="font-bold text-sm text-[#0B1F3A] dark:text-white">6 Sales Channel Status</h2>
                <button type="button" onClick={() => setSection('inbox')} className="text-xs text-[#1746A2] font-semibold cursor-pointer">Open Inbox</button>
              </div>
              <div className="space-y-2">
                {(overview?.channels || []).map((ch: any) => (
                  <div key={ch.channel_key} className="flex items-center justify-between text-xs py-1.5 border-b border-slate-100 dark:border-slate-800 last:border-0">
                    <span className="font-medium text-[#101828] dark:text-slate-200">{ch.display_name}</span>
                    <span className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${STATUS_BADGE[ch.status] || STATUS_BADGE.configuration_required}`}>
                      {fmtStatus(ch.status)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className={`${cardCls} p-4 space-y-3`}>
              <div className="flex items-center justify-between">
                <h2 className="font-bold text-sm text-[#0B1F3A] dark:text-white">6 Bangladesh Courier Status</h2>
                <button type="button" onClick={() => setSection('couriers')} className="text-xs text-[#1746A2] font-semibold cursor-pointer">Configure</button>
              </div>
              <div className="space-y-2">
                {(overview?.couriers || []).map((c: any) => (
                  <div key={c.courier_code} className="flex items-center justify-between text-xs py-1.5 border-b border-slate-100 dark:border-slate-800 last:border-0">
                    <span className="font-medium text-[#101828] dark:text-slate-200">{c.display_name}</span>
                    <span className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${STATUS_BADGE[c.mode] || STATUS_BADGE.configuration_required}`}>
                      {fmtStatus(c.mode)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className={`${cardCls} p-4 space-y-2`}>
            <h2 className="font-bold text-sm text-[#0B1F3A] dark:text-white">Recent Integration Activity</h2>
            {(overview?.recentLogs || []).length === 0 ? (
              <p className="text-xs text-slate-500">No integration events recorded yet.</p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {(overview?.recentLogs || []).slice(0, 6).map((l: any) => (
                  <div key={l.id} className="py-2 text-xs flex flex-wrap justify-between gap-2">
                    <span className="text-[#101828] dark:text-slate-200">
                      <strong className="uppercase text-[10px] text-[#1746A2] mr-1.5">{l.provider}</strong>
                      {l.message}
                    </span>
                    <span className="text-[11px] text-slate-400 font-mono">{l.created_at}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 2. UNIFIED INBOX */}
      {section === 'inbox' && (
        <div className="space-y-4">
          <div className={`${cardCls} p-3 flex flex-wrap gap-2 items-center`}>
            <input
              className={`${inputCls} sm:w-56`}
              placeholder="Search customer, phone, message..."
              value={inboxFilter.q}
              onChange={(e) => setInboxFilter((p) => ({ ...p, q: e.target.value }))}
            />
            <select className={`${inputCls} sm:w-44`} value={inboxFilter.channel} onChange={(e) => setInboxFilter((p) => ({ ...p, channel: e.target.value }))}>
              <option value="all">All 6 Channels</option>
              <option value="website_chat">Website Live Chat</option>
              <option value="facebook_messenger">Facebook Messenger</option>
              <option value="facebook_comments">Facebook Comments</option>
              <option value="instagram_dm">Instagram DM</option>
              <option value="instagram_comments">Instagram Comments</option>
              <option value="whatsapp_business">WhatsApp Business</option>
            </select>
            <select className={`${inputCls} sm:w-36`} value={inboxFilter.status} onChange={(e) => setInboxFilter((p) => ({ ...p, status: e.target.value }))}>
              <option value="all">All Statuses</option>
              <option value="open">Open</option>
              <option value="pending">Pending</option>
              <option value="urgent">Urgent</option>
              <option value="resolved">Resolved</option>
            </select>
            <button type="button" onClick={() => loadInbox()} className={btnGhost}>Filter</button>
            <button
              type="button"
              onClick={async () => {
                const res = await apiFetch<{ synced: number }>('/admin/commerce/inbox/sync-website-chat', { method: 'POST' });
                flash(`Synced ${res.synced} Website Live Chat threads into Unified Inbox.`, 'success');
                loadInbox();
              }}
              className={btnPrimary}
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Sync Website Chat
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 min-h-[420px]">
            <div className={`${cardCls} divide-y divide-slate-100 dark:divide-slate-800 max-h-[540px] overflow-y-auto`}>
              {inboxList.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  No conversations yet. Click <strong>Sync Website Chat</strong> to pull live customer chats or connect Meta channels.
                </div>
              ) : (
                inboxList.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => openConversation(c.id)}
                    className={`w-full text-left p-3.5 hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer transition-colors ${activeConv?.id === c.id ? 'bg-blue-50/60 dark:bg-blue-950/30' : ''}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-xs text-[#0B1F3A] dark:text-white truncate">{c.customer_name}</span>
                      <span className="text-[10px] font-semibold uppercase text-[#1746A2]">{String(c.channel).replace(/_/g, ' ')}</span>
                    </div>
                    <p className="text-[11px] text-slate-500 truncate mt-1">{c.last_message_preview}</p>
                    <div className="flex items-center justify-between mt-1.5 text-[10px]">
                      <span className="font-semibold uppercase text-amber-700 dark:text-amber-300">{c.status}</span>
                      <span className="text-slate-400">{c.ai_enabled ? 'AI Active' : 'Human Takeover'}</span>
                    </div>
                  </button>
                ))
              )}
            </div>

            <div className={`${cardCls} lg:col-span-2 flex flex-col max-h-[540px]`}>
              {!activeConv ? (
                <div className="p-8 text-center text-xs text-slate-500 my-auto">Select a conversation to view history, take over from AI, or reply.</div>
              ) : (
                <>
                  <div className="p-3.5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-sm text-[#0B1F3A] dark:text-white">{activeConv.customer_name}</div>
                      <div className="text-[11px] text-slate-500">{activeConv.channel} · {activeConv.customer_phone || 'No phone on record'}</div>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <select
                        className="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] bg-white dark:bg-slate-950"
                        value={activeConv.status}
                        onChange={async (e) => {
                          const res = await apiFetch<{ conversation: any }>(`/admin/commerce/inbox/${activeConv.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ status: e.target.value }),
                          });
                          setActiveConv(res.conversation);
                          loadInbox();
                        }}
                      >
                        <option value="open">Open</option>
                        <option value="pending">Pending</option>
                        <option value="urgent">Urgent</option>
                        <option value="resolved">Resolved</option>
                      </select>
                      <select
                        className="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] bg-white dark:bg-slate-950"
                        value={activeConv.assigned_agent_id || ''}
                        onChange={async (e) => {
                          const res = await apiFetch<{ conversation: any }>(`/admin/commerce/inbox/${activeConv.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ assignedAgentId: e.target.value ? Number(e.target.value) : null }),
                          });
                          setActiveConv(res.conversation);
                          loadInbox();
                        }}
                      >
                        <option value="">Unassigned</option>
                        {inboxAgents.map((a) => (
                          <option key={a.id} value={a.id}>{a.display_name}</option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={async () => {
                          const nextAi = !activeConv.ai_enabled;
                          const res = await apiFetch<{ conversation: any }>(`/admin/commerce/inbox/${activeConv.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ aiEnabled: nextAi }),
                          });
                          setActiveConv(res.conversation);
                          flash(nextAi ? 'AI auto-reply resumed.' : 'Human takeover active — AI paused.', 'info');
                        }}
                        className={btnGhost}
                      >
                        {activeConv.ai_enabled ? 'Take Over' : 'Resume AI'}
                      </button>
                    </div>
                  </div>
                  <div className="flex-1 overflow-y-auto p-4 space-y-2.5 bg-slate-50/60 dark:bg-slate-950/40">
                    {activeMessages.map((m) => (
                      <div key={m.id} className={`flex flex-col ${m.sender_type === 'customer' ? 'items-start' : 'items-end'}`}>
                        <div
                          className={`max-w-[82%] rounded-2xl px-3.5 py-2 text-xs whitespace-pre-wrap ${
                            m.sender_type === 'customer'
                              ? 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[#101828] dark:text-white'
                              : m.sender_type === 'ai'
                                ? 'bg-[#1746A2] text-white'
                                : 'bg-emerald-600 text-white'
                          }`}
                        >
                          <div className="text-[10px] opacity-75 font-semibold mb-0.5 uppercase">{m.sender_type} · {m.delivery_status}</div>
                          {m.body}
                          {m.error_message && <div className="text-[10px] mt-1 text-amber-200">{m.error_message}</div>}
                        </div>
                      </div>
                    ))}
                  </div>
                  <form onSubmit={sendInboxReply} className="p-3 border-t border-slate-100 dark:border-slate-800 flex gap-2">
                    <input className={inputCls} placeholder="Reply as human agent..." value={replyText} onChange={(e) => setReplyText(e.target.value)} />
                    <button type="submit" className={btnPrimary}><Send className="w-3.5 h-3.5" />Send</button>
                  </form>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 3. AI ASSISTANT TESTER */}
      {section === 'ai_assistant' && (
        <div className={`${cardCls} p-5 space-y-4`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-bold text-base text-[#0B1F3A] dark:text-white">Live Database-Grounded AI Assistant Tester</h2>
              <p className="text-xs text-slate-500">Test Bangla, Banglish & English queries directly against real NEXORA products, prices, sellers & stock.</p>
            </div>
            <select className={`${inputCls} w-32`} value={aiTestLang} onChange={(e) => setAiTestLang(e.target.value as 'en' | 'bn')}>
              <option value="bn">Bangla / Banglish</option>
              <option value="en">English</option>
            </select>
          </div>
          <div className="flex gap-2">
            <input className={inputCls} value={aiTestQuery} onChange={(e) => setAiTestQuery(e.target.value)} placeholder='Try: "1000 টাকার মধ্যে ভালো একটা শার্ট দেখাও"' />
            <button
              type="button"
              onClick={async () => {
                try {
                  const res = await apiFetch<{ result: any }>('/admin/commerce/ai-test', {
                    method: 'POST',
                    body: JSON.stringify({ message: aiTestQuery, language: aiTestLang }),
                  });
                  setAiTestResult(res.result);
                } catch (err) {
                  flash(err instanceof Error ? err.message : 'AI test failed.', 'error');
                }
              }}
              className={btnPrimary}
            >
              <Sparkles className="w-3.5 h-3.5" />Ask AI
            </button>
          </div>
          {aiTestResult && (
            <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="rounded-xl bg-blue-50 dark:bg-blue-950/30 p-3.5 text-xs text-[#0B1F3A] dark:text-blue-100 whitespace-pre-wrap">
                {aiTestResult.reply}
              </div>
              {Array.isArray(aiTestResult.cards) && aiTestResult.cards.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {aiTestResult.cards.map((p: any) => (
                    <div key={p.id} className="rounded-xl border border-slate-200 dark:border-slate-700 p-2.5 flex gap-2.5 items-center">
                      <div className="w-12 h-12 rounded-lg overflow-hidden shrink-0 bg-slate-100">
                        <ProductVisual imageUrl={p.image_url} title={p.name} categorySlug={p.category_slug} className="w-full h-full object-cover" />
                      </div>
                      <div className="min-w-0 text-xs">
                        <div className="font-bold truncate">{p.name}</div>
                        <div className="text-[#1746A2] font-bold">{bdt(p.effective_price || p.selling_price)}</div>
                        <div className="text-[10px] text-slate-500">Stock: {p.stock_qty} · {p.store_name}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 4. WEBSITE CHAT */}
      {section === 'website_chat' && (
        <div className={`${cardCls} p-5 space-y-3`}>
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-bold text-base text-[#0B1F3A] dark:text-white">NEXORA Website Live Chat & In-Chat Ordering</h2>
              <p className="text-xs text-slate-500">Status: Connected live to the storefront, real inventory re-check, and COD / manual payment order drafts.</p>
            </div>
            <span className={`px-2.5 py-1 rounded-md border text-xs font-semibold ${STATUS_BADGE.connected}`}>Connected</span>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setSection('inbox')} className={btnPrimary}>Open in Unified Inbox</button>
            <button type="button" onClick={() => onNavigateTab?.('ai_pro')} className={btnGhost}>
              Open AI Control Center <ExternalLink className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* 5–7. META CHANNELS */}
      {section === 'facebook' && renderChannelConfigCards('facebook')}
      {section === 'instagram' && renderChannelConfigCards('instagram')}
      {section === 'whatsapp' && renderChannelConfigCards('whatsapp')}

      {/* 8. PRODUCT AUTO-SYNC */}
      {section === 'product_sync' && (
        <div className="space-y-4">
          <div className={`${cardCls} p-4 flex flex-wrap gap-2 items-center justify-between`}>
            <div>
              <h2 className="font-bold text-sm text-[#0B1F3A] dark:text-white">Facebook & Catalog Product Sync Center</h2>
              <p className="text-xs text-slate-500">Use zero-budget Manual Import from your Android phone, or authorized Meta Graph API sync when credentials are set.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => onNavigateTab?.('facebook_import')} className={btnPrimary}>Manual FB Import Center</button>
              <button type="button" onClick={() => onNavigateTab?.('facebook_sync')} className={btnGhost}>Meta Auto-Sync Panel</button>
            </div>
          </div>

          <div className={`${cardCls} p-4 space-y-3`}>
            <h3 className="font-bold text-xs uppercase tracking-wide text-slate-500">Register Authorized Social Page</h3>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <select className={inputCls} value={pageForm.platform} onChange={(e) => setPageForm((p) => ({ ...p, platform: e.target.value }))}>
                <option value="facebook">Facebook Page</option>
                <option value="instagram">Instagram Business</option>
              </select>
              <input className={inputCls} placeholder="Page Name" value={pageForm.pageName} onChange={(e) => setPageForm((p) => ({ ...p, pageName: e.target.value }))} />
              <input className={inputCls} placeholder="External Page ID" value={pageForm.externalPageId} onChange={(e) => setPageForm((p) => ({ ...p, externalPageId: e.target.value }))} />
              <input className={inputCls} placeholder="https://facebook.com/..." value={pageForm.pageUrl} onChange={(e) => setPageForm((p) => ({ ...p, pageUrl: e.target.value }))} />
            </div>
            <button
              type="button"
              onClick={async () => {
                try {
                  await apiFetch('/admin/commerce/import-jobs/social-page', { method: 'POST', body: JSON.stringify(pageForm) });
                  setPageForm({ platform: 'facebook', pageName: '', pageUrl: '', externalPageId: '' });
                  flash('Page registered (awaiting authorized Meta token before live sync).', 'success');
                  loadOverview();
                } catch (err) {
                  flash(err instanceof Error ? err.message : 'Failed to register page.', 'error');
                }
              }}
              className={btnPrimary}
            >
              Register Page
            </button>
          </div>

          <div className={`${cardCls} p-4 space-y-2`}>
            <h3 className="font-bold text-xs uppercase tracking-wide text-slate-500">Import Jobs History ({importData.jobs.length})</h3>
            {importData.jobs.length === 0 ? (
              <p className="text-xs text-slate-500">No automated sync jobs recorded yet.</p>
            ) : (
              importData.jobs.map((j: any) => (
                <div key={j.id} className="text-xs flex justify-between py-2 border-b border-slate-100 dark:border-slate-800 last:border-0">
                  <span>{j.page_name || j.source_type} — {j.imported_count} imported, {j.duplicate_count} skipped</span>
                  <span className="font-semibold uppercase text-[10px]">{j.status}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* 9. CENTRAL DIGITAL ORDER BOOK */}
      {section === 'order_book' && (
        <div className="space-y-4">
          <div className={`${cardCls} p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2`}>
            <input className={inputCls} placeholder="Order ID, name, phone..." value={orderFilters.q} onChange={(e) => setOrderFilters((p) => ({ ...p, q: e.target.value }))} />
            <select className={inputCls} value={orderFilters.status} onChange={(e) => setOrderFilters((p) => ({ ...p, status: e.target.value }))}>
              <option value="all">All Order Status</option>
              <option value="pending">Pending</option>
              <option value="confirmed">Confirmed</option>
              <option value="processing">Processing</option>
              <option value="shipped">Shipped</option>
              <option value="delivered">Delivered</option>
              <option value="cancelled">Cancelled</option>
            </select>
            <select className={inputCls} value={orderFilters.paymentStatus} onChange={(e) => setOrderFilters((p) => ({ ...p, paymentStatus: e.target.value }))}>
              <option value="all">All Payments</option>
              <option value="pending">Pending</option>
              <option value="under_review">Under Review</option>
              <option value="verified">Verified</option>
              <option value="rejected">Rejected</option>
            </select>
            <select className={inputCls} value={orderFilters.storeId} onChange={(e) => setOrderFilters((p) => ({ ...p, storeId: e.target.value }))}>
              <option value="">All Sellers</option>
              {orderStores.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
            <button type="button" onClick={() => loadOrders()} className={btnPrimary}>Apply Filters</button>
            <button
              type="button"
              onClick={async () => {
                try {
                  const token = getAuthToken();
                  const resp = await fetch('/api/admin/commerce/orders/export', {
                    headers: token ? { Authorization: `Bearer ${token}` } : {},
                    credentials: 'include',
                  });
                  if (!resp.ok) throw new Error('Export failed.');
                  const blob = await resp.blob();
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `nexora-order-book-${new Date().toISOString().slice(0, 10)}.csv`;
                  a.click();
                  URL.revokeObjectURL(url);
                  flash('Order Book CSV downloaded.', 'success');
                } catch (err) {
                  flash(err instanceof Error ? err.message : 'Export failed.', 'error');
                }
              }}
              className={`${btnGhost} justify-center`}
            >
              <Download className="w-3.5 h-3.5" />Export CSV
            </button>
          </div>

          <div className="space-y-3">
            {orders.length === 0 ? (
              <div className={`${cardCls} p-6 text-center text-xs text-slate-500`}>No orders match the current filters.</div>
            ) : (
              orders.map((o) => (
                <div key={o.id} className={`${cardCls} p-4 space-y-2.5`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-mono font-bold text-sm text-[#1746A2]">{o.order_number}</span>
                      <span className="mx-2 text-slate-300">·</span>
                      <span className="font-bold text-xs text-[#0B1F3A] dark:text-white">{o.customer_name}</span>
                      <span className="ml-2 font-mono text-[11px] text-slate-500">{o.phone}</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5 items-center text-[11px]">
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 font-semibold uppercase">{o.order_status}</span>
                      <span className="px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-semibold uppercase">{o.payment_method}: {o.payment_status}</span>
                      <span className="font-extrabold text-sm tabular-nums text-[#0B1F3A] dark:text-white ml-1">{bdt(o.total_amount)}</span>
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-400">
                    {o.full_address}, {o.upazila}, {o.district}, {o.division} · Courier: <strong>{o.courier_name || 'Unassigned'}</strong> {o.tracking_number ? `(${o.tracking_number})` : ''}
                  </div>
                  <div className="flex flex-wrap gap-2 items-center pt-1">
                    <input
                      className={`${inputCls} flex-1 min-w-[180px]`}
                      placeholder="Internal admin note..."
                      value={noteDrafts[o.id] ?? ''}
                      onChange={(e) => setNoteDrafts((p) => ({ ...p, [o.id]: e.target.value }))}
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        await apiFetch(`/admin/commerce/orders/${o.id}/notes`, {
                          method: 'PUT',
                          body: JSON.stringify({ note: noteDrafts[o.id] || '' }),
                        });
                        flash(`Saved internal note for ${o.order_number}.`, 'success');
                      }}
                      className={btnGhost}
                    >
                      Save Note
                    </button>
                    <button type="button" onClick={() => generateInvoice(o.id)} className={btnPrimary}>
                      <FileText className="w-3.5 h-3.5" />{o.invoice_number ? 'View Invoice' : 'Invoice'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setPrintSticker({
                          orderId: o.id,
                          orderNumber: o.order_number,
                          courierName: o.courier_name || 'Not Assigned',
                          trackingNumber: o.tracking_number || o.order_number,
                          consignmentId: o.active_consignment_id || '',
                          senderName: 'NEXORA Bangladesh Marketplace',
                          senderAddress: 'Dhaka, Bangladesh',
                          receiverName: o.customer_name,
                          receiverPhone: o.phone,
                          receiverAddress: [o.full_address, o.upazila, o.district, o.division].filter(Boolean).join(', '),
                          codAmount: o.payment_method === 'cod' && o.payment_status !== 'verified' ? Number(o.total_amount || 0) : 0,
                          paymentMethod: o.payment_method,
                          orderStatus: o.order_status,
                          createdAt: o.created_at,
                        })
                      }
                      className={btnGhost}
                    >
                      <Tag className="w-3.5 h-3.5" />Sticker
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* 10. INVOICE MANAGER */}
      {section === 'invoices' && (
        <div className="space-y-4">
          <div className={`${cardCls} p-4`}>
            <h2 className="font-bold text-sm text-[#0B1F3A] dark:text-white mb-2">Issued Invoices ({invoices.length})</h2>
            {invoices.length === 0 ? (
              <p className="text-xs text-slate-500">No invoices generated yet. Open Order Book to generate permanent A4 invoices for any order.</p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {invoices.map((inv) => (
                  <div key={inv.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <span className="font-mono font-bold text-[#1746A2]">{inv.invoice_number}</span>
                      <span className="mx-2 text-slate-300">·</span>
                      <span>Order {inv.order_number}</span>
                      <span className="ml-2 text-slate-500">Downloads: {inv.download_count}</span>
                    </div>
                    <button type="button" onClick={() => setPrintInvoice(inv.snapshot)} className={btnPrimary}>
                      <FileText className="w-3.5 h-3.5" />Print / PDF
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 11. PARCEL STICKER MANAGER */}
      {section === 'stickers' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {stickers.length === 0 ? (
            <div className={`${cardCls} p-6 text-xs text-slate-500 sm:col-span-2 lg:col-span-3 text-center`}>No active parcels ready for sticker printing.</div>
          ) : (
            stickers.map((st) => (
              <div key={st.orderId} className={`${cardCls} p-4 space-y-2`}>
                <div className="flex justify-between items-center text-xs">
                  <span className="font-mono font-bold text-[#1746A2]">{st.orderNumber}</span>
                  <span className="font-semibold text-slate-500">{st.courierName}</span>
                </div>
                <div className="text-xs font-bold text-[#0B1F3A] dark:text-white">{st.receiverName} · {st.receiverPhone}</div>
                <div className="text-[11px] text-slate-500 line-clamp-2">{st.receiverAddress}</div>
                <div className="flex items-center justify-between pt-1">
                  <span className="text-xs font-bold">{st.codAmount > 0 ? `COD ${bdt(st.codAmount)}` : 'PREPAID'}</span>
                  <button type="button" onClick={() => setPrintSticker(st)} className={btnPrimary}>
                    <Tag className="w-3.5 h-3.5" />Print Sticker
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* 12. 6 BANGLADESH COURIER CENTER */}
      {section === 'couriers' && (
        <div className="space-y-4">
          <div className={`${cardCls} p-4 flex flex-wrap gap-2 items-end`}>
            <div className="flex-1 min-w-[160px]">
              <label className="text-[11px] font-semibold text-slate-500 block mb-1">Book Parcel for Order</label>
              <select className={inputCls} value={bookOrderId} onChange={(e) => setBookOrderId(e.target.value)}>
                <option value="">Select Order...</option>
                {orders.map((o) => (
                  <option key={o.id} value={o.id}>{o.order_number} — {o.customer_name} ({bdt(o.total_amount)})</option>
                ))}
              </select>
            </div>
            <div className="w-48">
              <label className="text-[11px] font-semibold text-slate-500 block mb-1">Courier Provider</label>
              <select className={inputCls} value={bookCourierCode} onChange={(e) => setBookCourierCode(e.target.value)}>
                <option value="auto">Auto (Configured Priority)</option>
                {(courierData?.accounts || []).map((a) => (
                  <option key={a.courier_code} value={a.courier_code}>{a.display_name}</option>
                ))}
              </select>
            </div>
            <button
              type="button"
              disabled={!bookOrderId}
              onClick={async () => {
                try {
                  const res = await apiFetch<any>(`/admin/commerce/orders/${bookOrderId}/book-courier`, {
                    method: 'POST',
                    body: JSON.stringify({ courierCode: bookCourierCode }),
                  });
                  flash(`Booked parcel! Consignment: ${res.consignmentId}`, 'success');
                  loadCouriers();
                } catch (err) {
                  flash(err instanceof Error ? err.message : 'Courier booking blocked.', 'error');
                }
              }}
              className={btnPrimary}
            >
              <Truck className="w-3.5 h-3.5" />Book Parcel
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {(courierData?.accounts || []).map((acct) => {
              const fields: Array<{ key: string; label: string; secret: boolean; placeholder: string }> = acct.spec?.requiredFields || [];
              const draft = courierDrafts[acct.courier_code] || {};
              return (
                <div key={acct.courier_code} className={`${cardCls} p-4 space-y-3`}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="font-bold text-sm text-[#0B1F3A] dark:text-white">{acct.display_name}</h3>
                      <p className="text-[11px] text-slate-500 mt-0.5">{acct.spec?.docsNote}</p>
                    </div>
                    <span className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold whitespace-nowrap ${STATUS_BADGE[acct.mode] || STATUS_BADGE.configuration_required}`}>
                      {fmtStatus(acct.mode)}
                    </span>
                  </div>
                  {acct.credential_hint && (
                    <div className="text-[11px] font-mono text-emerald-700 dark:text-emerald-300">Saved: {acct.credential_hint}</div>
                  )}
                  {acct.last_test_message && (
                    <div className={`text-[11px] ${acct.last_test_status === 'connected' ? 'text-emerald-600' : 'text-amber-700 dark:text-amber-300'}`}>
                      {acct.last_test_message}
                    </div>
                  )}
                  <div className="space-y-2">
                    {fields.map((f) => (
                      <input
                        key={f.key}
                        type={f.secret ? 'password' : 'text'}
                        className={inputCls}
                        placeholder={f.label}
                        value={draft[f.key] || ''}
                        onChange={(e) => setCourierDrafts((p) => ({ ...p, [acct.courier_code]: { ...draft, [f.key]: e.target.value } }))}
                      />
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await apiFetch(`/admin/commerce/couriers/${acct.courier_code}`, {
                            method: 'PUT',
                            body: JSON.stringify({ credentials: draft }),
                          });
                          setCourierDrafts((p) => ({ ...p, [acct.courier_code]: {} }));
                          flash(`${acct.display_name} credentials encrypted & saved.`, 'success');
                          loadCouriers();
                        } catch (err) {
                          flash(err instanceof Error ? err.message : 'Save failed.', 'error');
                        }
                      }}
                      className={btnPrimary}
                    >
                      Save Credentials
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const res = await apiFetch<{ ok: boolean; message: string }>(`/admin/commerce/couriers/${acct.courier_code}/test`, { method: 'POST' });
                          flash(res.message, res.ok ? 'success' : 'error');
                        } catch (err) {
                          flash(err instanceof Error ? err.message : 'Test failed.', 'error');
                        }
                        loadCouriers();
                      }}
                      className={btnGhost}
                    >
                      Test Connection
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 13. IMAGE & VOICE AI */}
      {section === 'multimodal' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className={`${cardCls} p-5 space-y-3`}>
            <h2 className="font-bold text-sm text-[#0B1F3A] dark:text-white flex items-center gap-2">
              <ImageIcon className="w-4 h-4 text-[#1746A2]" />AI Image Product Search
            </h2>
            <p className="text-xs text-slate-500">Upload a customer product photo to identify visual traits and search matching in-stock NEXORA products. Never claims exact match without DB proof.</p>
            <input className={inputCls} placeholder="Optional customer note (e.g., under 1500 BDT, black)..." value={imgNote} onChange={(e) => setImgNote(e.target.value)} />
            <label className={`${btnPrimary} inline-flex cursor-pointer`}>
              <ImageIcon className="w-3.5 h-3.5" />Upload Product Image
              <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => handleImageFileChange(e.target.files?.[0])} />
            </label>
            {imgResult && (
              <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                <p className="font-semibold">{imgResult.summary}</p>
                <p className="text-slate-500">Detected: {imgResult.productType || 'Unknown'} · Colors: {(imgResult.dominantColors || []).join(', ') || '—'}</p>
                <p className="text-amber-700 dark:text-amber-300 text-[11px]">{imgResult.clarifyingQuestion}</p>
                {(imgResult.matchedProducts || []).map((p: any) => (
                  <div key={p.id} className="rounded-lg border border-slate-200 dark:border-slate-700 p-2 flex justify-between items-center">
                    <span className="font-semibold">{p.name} ({p.store_name})</span>
                    <span className="font-bold text-[#1746A2]">{bdt(p.effective_price)} · {p.stock_qty} left</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className={`${cardCls} p-5 space-y-3`}>
            <h2 className="font-bold text-sm text-[#0B1F3A] dark:text-white flex items-center gap-2">
              <Mic className="w-4 h-4 text-[#1746A2]" />AI Voice Message Understanding
            </h2>
            <p className="text-xs text-slate-500">Upload an audio clip (Bangla, Banglish, or English). NEXORA transcribes via Gemini speech-to-text and replies from live catalog inventory.</p>
            <label className={`${btnPrimary} inline-flex cursor-pointer`}>
              <Mic className="w-3.5 h-3.5" />Upload Audio Message
              <input type="file" accept="audio/*" className="hidden" onChange={(e) => handleVoiceFileChange(e.target.files?.[0])} />
            </label>
            {voiceResult && (
              <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                <div><strong>Transcript ({voiceResult.detectedLanguage}):</strong> {voiceResult.transcript}</div>
                <div className="rounded-xl bg-blue-50 dark:bg-blue-950/30 p-3 whitespace-pre-wrap">{voiceResult.reply}</div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 14. AUTOMATION RULES */}
      {section === 'automation' && (
        <div className="space-y-4">
          <div className={`${cardCls} p-4 grid grid-cols-1 sm:grid-cols-4 gap-2`}>
            <input className={inputCls} placeholder="Rule name" value={newRule.name} onChange={(e) => setNewRule((p) => ({ ...p, name: e.target.value }))} />
            <input className={inputCls} placeholder="Keywords (comma separated)" value={newRule.keywords} onChange={(e) => setNewRule((p) => ({ ...p, keywords: e.target.value }))} />
            <select className={inputCls} value={newRule.action_type} onChange={(e) => setNewRule((p) => ({ ...p, action_type: e.target.value }))}>
              <option value="escalate_human">Escalate to Human</option>
              <option value="add_tag">Add Tag</option>
              <option value="recommend_courier">Recommend Courier</option>
            </select>
            <button
              type="button"
              onClick={async () => {
                if (!newRule.name.trim()) return;
                await apiFetch('/admin/commerce/automation-rules', {
                  method: 'POST',
                  body: JSON.stringify({
                    name: newRule.name,
                    trigger_type: 'message_received',
                    channel: newRule.channel,
                    condition: { keywords: newRule.keywords.split(',').map((s) => s.trim()).filter(Boolean) },
                    action_type: newRule.action_type,
                    action: newRule.action_type === 'escalate_human' ? { setStatus: 'urgent', priority: 'urgent', pauseAi: true } : { tag: 'auto-flagged' },
                  }),
                });
                setNewRule({ name: '', keywords: '', action_type: 'escalate_human', channel: 'all' });
                flash('Automation rule created and persisted.', 'success');
                loadRules();
              }}
              className={btnPrimary}
            >
              Add Rule
            </button>
          </div>
          <div className={`${cardCls} divide-y divide-slate-100 dark:divide-slate-800`}>
            {rules.map((r) => (
              <div key={r.id} className="p-4 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <div className="font-bold text-[#0B1F3A] dark:text-white">{r.name}</div>
                  <div className="text-[11px] text-slate-500">{r.description || `${r.trigger_type} → ${r.action_type}`} · Triggered {r.hit_count}x</div>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      await apiFetch(`/admin/commerce/automation-rules/${r.id}`, {
                        method: 'PATCH',
                        body: JSON.stringify({ is_active: !r.is_active }),
                      });
                      loadRules();
                    }}
                    className={btnGhost}
                  >
                    {r.is_active ? 'Active' : 'Paused'}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await apiFetch(`/admin/commerce/automation-rules/${r.id}`, { method: 'DELETE' });
                      loadRules();
                    }}
                    className="p-2 rounded-xl border border-rose-200 text-rose-600 cursor-pointer hover:bg-rose-50"
                    aria-label="Delete rule"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 15. INTEGRATION LOGS */}
      {section === 'logs' && (
        <div className={`${cardCls} p-4 space-y-3`}>
          <div className="flex flex-wrap gap-2 items-center justify-between">
            <h2 className="font-bold text-sm text-[#0B1F3A] dark:text-white">Integration & Audit Logs (Secrets Redacted)</h2>
            <select className={`${inputCls} w-40`} value={logCat} onChange={(e) => setLogCat(e.target.value)}>
              <option value="all">All Categories</option>
              <option value="channel">Channels</option>
              <option value="webhook">Webhooks</option>
              <option value="courier">Couriers</option>
              <option value="ai">AI</option>
              <option value="import">Imports</option>
              <option value="invoice">Invoices</option>
              <option value="security">Security</option>
            </select>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[460px] overflow-y-auto">
            {logs.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">No logs found for this filter.</p>
            ) : (
              logs.map((l) => (
                <div key={l.id} className="py-2 text-xs flex flex-wrap justify-between gap-2">
                  <div>
                    <span className="font-mono uppercase text-[10px] font-bold text-[#1746A2] mr-2">[{l.category}/{l.provider}]</span>
                    <span>{l.message}</span>
                  </div>
                  <span className="text-[11px] font-mono text-slate-400">{l.created_at}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* 16. AI SETTINGS */}
      {section === 'ai_settings' && aiSettings && (
        <div className={`${cardCls} p-5 space-y-4`}>
          <h2 className="font-bold text-base text-[#0B1F3A] dark:text-white">Persisted AI & Commerce Automation Settings</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            {[
              { key: 'auto_reply_website', label: 'Auto-Reply: Website Chat' },
              { key: 'auto_reply_messenger', label: 'Auto-Reply: Facebook Messenger' },
              { key: 'auto_reply_comments', label: 'Auto-Reply: Page Comments' },
              { key: 'auto_reply_instagram', label: 'Auto-Reply: Instagram DM' },
              { key: 'auto_reply_whatsapp', label: 'Auto-Reply: WhatsApp Business' },
              { key: 'image_understanding_enabled', label: 'AI Image Product Search' },
              { key: 'voice_understanding_enabled', label: 'AI Voice Transcription' },
              { key: 'allow_chat_ordering', label: 'In-Chat Order Drafting' },
              { key: 'never_invent_prices', label: 'Strict No-Invented-Prices Guard' },
            ].map((item) => (
              <label key={item.key} className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(aiSettings[item.key])}
                  onChange={(e) => setAiSettings((p: any) => ({ ...p, [item.key]: e.target.checked ? 1 : 0 }))}
                  className="rounded"
                />
                <span className="font-semibold text-[#101828] dark:text-slate-200">{item.label}</span>
              </label>
            ))}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="text-[11px] font-semibold text-slate-500 block mb-1">Default Language</label>
              <select className={inputCls} value={aiSettings.default_language} onChange={(e) => setAiSettings((p: any) => ({ ...p, default_language: e.target.value }))}>
                <option value="auto">Auto (Bangla / Banglish / EN)</option>
                <option value="en">English</option>
                <option value="bn">Bangla</option>
                <option value="banglish">Banglish</option>
              </select>
            </div>
            <div>
              <label className="text-[11px] font-semibold text-slate-500 block mb-1">Courier Dispatch Mode</label>
              <select className={inputCls} value={aiSettings.auto_courier_mode} onChange={(e) => setAiSettings((p: any) => ({ ...p, auto_courier_mode: e.target.value }))}>
                <option value="manual">Manual Selection</option>
                <option value="auto_priority">Auto Select by Priority</option>
              </select>
            </div>
            <div>
              <label className="text-[11px] font-semibold text-slate-500 block mb-1">Default Courier</label>
              <select className={inputCls} value={aiSettings.default_courier_code} onChange={(e) => setAiSettings((p: any) => ({ ...p, default_courier_code: e.target.value }))}>
                {['steadfast', 'pathao', 'redx', 'paperfly', 'carrybee', 'ecourier'].map((c) => (
                  <option key={c} value={c}>{c.toUpperCase()}</option>
                ))}
              </select>
            </div>
          </div>
          <button
            type="button"
            onClick={async () => {
              await apiFetch('/admin/commerce/ai-settings', { method: 'PUT', body: JSON.stringify(aiSettings) });
              flash('AI Commerce Hub settings saved permanently to database.', 'success');
            }}
            className={btnPrimary}
          >
            Save Settings Permanently
          </button>
        </div>
      )}

      {/* 17. SECURITY & PERMISSIONS */}
      {section === 'security' && securityInfo && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {Object.entries(securityInfo.envReadiness || {}).map(([k, v]) => (
              <div key={k} className={`${cardCls} p-3.5 text-xs flex items-center justify-between gap-2`}>
                <span className="font-semibold capitalize">{k.replace(/Configured$/, '').replace(/([A-Z])/g, ' $1')}</span>
                {v ? <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" /> : <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />}
              </div>
            ))}
          </div>
          <div className={`${cardCls} p-5 space-y-2`}>
            <h2 className="font-bold text-sm text-[#0B1F3A] dark:text-white flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[#1746A2]" />Verified Security Safeguards
            </h2>
            <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300 list-disc pl-5">
              {(securityInfo.safeguards || []).map((s: string) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {printInvoice && <PrintableInvoiceModal invoice={printInvoice} onClose={() => setPrintInvoice(null)} />}
      {printSticker && <PrintableStickerModal sticker={printSticker} onClose={() => setPrintSticker(null)} />}
    </div>
  );
};
