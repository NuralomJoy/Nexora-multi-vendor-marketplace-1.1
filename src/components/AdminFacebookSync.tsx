import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Image as ImageIcon,
  Link2,
  PackageCheck,
  Pencil,
  RefreshCw,
  RotateCcw,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Unplug,
  X,
  XCircle,
} from 'lucide-react';
import type {
  Category,
  FacebookSyncItem,
  FacebookSyncOverview,
  Store,
} from '../types.ts';
import { apiFetch, formatBDT } from '../lib/api.ts';

interface AdminFacebookSyncProps {
  categories: Category[];
  stores: Store[];
  isBn?: boolean;
  onNotify: (message: string) => void;
  onProductPublished: () => void;
  onPendingCountChange?: (pendingCount: number) => void;
}

type SyncFilterTab = 'pending' | 'approved' | 'rejected' | 'failed' | 'logs';

export function AdminFacebookSync({
  categories,
  stores,
  isBn = false,
  onNotify,
  onProductPublished,
  onPendingCountChange,
}: AdminFacebookSyncProps) {
  const [overview, setOverview] = useState<FacebookSyncOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [filterTab, setFilterTab] = useState<SyncFilterTab>('pending');

  // Connection form state (access token is kept strictly ephemeral in memory and cleared immediately on submit)
  const [showConnectForm, setShowConnectForm] = useState(false);
  const [pageIdInput, setPageIdInput] = useState('');
  const [pageTokenInput, setPageTokenInput] = useState('');
  const [defaultStoreInput, setDefaultStoreInput] = useState<string>('');
  const [autoSyncOnConnect, setAutoSyncOnConnect] = useState(true);

  // Review & Edit Modal state
  const [editingItem, setEditingItem] = useState<FacebookSyncItem | null>(null);
  const [draftName, setDraftName] = useState('');
  const [draftDesc, setDraftDesc] = useState('');
  const [draftPrice, setDraftPrice] = useState('');
  const [draftCategoryId, setDraftCategoryId] = useState('');
  const [draftBrand, setDraftBrand] = useState('');
  const [draftStock, setDraftStock] = useState('');
  const [draftStoreId, setDraftStoreId] = useState('');
  const [draftImages, setDraftImages] = useState<string[]>([]);
  const [rejectReason, setRejectReason] = useState('');

  const activeStores = useMemo(
    () => stores.filter((s) => s.status === 'active'),
    [stores]
  );

  const visibleCategories = useMemo(
    () => categories.filter((c) => c.is_visible !== 0),
    [categories]
  );

  const loadOverview = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const data = await apiFetch<FacebookSyncOverview>('/admin/facebook/overview');
      setOverview(data);
      onPendingCountChange?.(data.counts.pending);
      if (data.connection?.default_store_id && !defaultStoreInput) {
        setDefaultStoreInput(String(data.connection.default_store_id));
      }
    } catch (err) {
      if (!silent) {
        onNotify(err instanceof Error ? err.message : 'Failed to load Facebook sync overview.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [defaultStoreInput, onNotify, onPendingCountChange]);

  useEffect(() => {
    loadOverview(false);
  }, []);

  const webhookCallbackUrl = useMemo(() => {
    const path = overview?.webhookConfig.callbackPath || '/api/webhooks/facebook';
    if (typeof window !== 'undefined' && window.location?.origin) {
      return `${window.location.origin}${path}`;
    }
    return path;
  }, [overview?.webhookConfig.callbackPath]);

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    const token = pageTokenInput.trim();
    if (!token) {
      onNotify('Enter your Meta Page Access Token to connect.');
      return;
    }
    setBusyAction('connect');
    try {
      const res = await apiFetch<{ ok: boolean; connection: NonNullable<FacebookSyncOverview['connection']> }>(
        '/admin/facebook/connect',
        {
          method: 'POST',
          body: JSON.stringify({
            pageId: pageIdInput.trim() || undefined,
            pageAccessToken: token,
            defaultStoreId: defaultStoreInput ? Number(defaultStoreInput) : null,
            autoSyncEnabled: autoSyncOnConnect,
          }),
        }
      );
      setPageTokenInput('');
      setPageIdInput('');
      setShowConnectForm(false);
      onNotify(`Connected Facebook Page "${res.connection.page_name}".`);
      await loadOverview(true);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to connect Facebook Page.');
    } finally {
      setPageTokenInput('');
      setBusyAction(null);
    }
  };

  const handleDisconnect = async () => {
    setBusyAction('disconnect');
    try {
      await apiFetch('/admin/facebook/disconnect', { method: 'POST' });
      onNotify('Facebook Page disconnected and token cleared securely.');
      await loadOverview(true);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to disconnect Page.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleAutoSync = async (nextEnabled: boolean) => {
    setBusyAction('settings');
    try {
      await apiFetch('/admin/facebook/settings', {
        method: 'PATCH',
        body: JSON.stringify({ autoSyncEnabled: nextEnabled }),
      });
      onNotify(nextEnabled ? 'Automatic Facebook Webhook Sync enabled.' : 'Automatic Facebook Sync paused.');
      await loadOverview(true);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update automatic sync setting.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDefaultStoreChange = async (storeIdStr: string) => {
    setDefaultStoreInput(storeIdStr);
    if (!overview?.connection || overview.connection.status === 'disconnected') return;
    setBusyAction('settings');
    try {
      await apiFetch('/admin/facebook/settings', {
        method: 'PATCH',
        body: JSON.stringify({ defaultStoreId: storeIdStr ? Number(storeIdStr) : null }),
      });
      onNotify('Default target storefront updated.');
      await loadOverview(true);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update target store.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSyncNow = async () => {
    setBusyAction('sync');
    try {
      const res = await apiFetch<{
        ok: boolean;
        detected: number;
        created: number;
        skipped: number;
        failed: number;
      }>('/admin/facebook/sync-now', {
        method: 'POST',
        body: JSON.stringify({ limit: 15 }),
      });
      onNotify(
        `Sync complete: ${res.detected} posts checked, ${res.created} new added to Pending, ${res.skipped} already synced${res.failed > 0 ? `, ${res.failed} failed` : ''}.`
      );
      await loadOverview(true);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Facebook Page sync failed.');
      await loadOverview(true);
    } finally {
      setBusyAction(null);
    }
  };

  const openEditor = (item: FacebookSyncItem) => {
    setEditingItem(item);
    setDraftName(item.extracted_name || '');
    setDraftDesc(item.extracted_description || item.post_message || '');
    setDraftPrice(item.extracted_price_bdt !== null ? String(item.extracted_price_bdt) : '');
    setDraftCategoryId(item.extracted_category_id ? String(item.extracted_category_id) : '');
    setDraftBrand(item.extracted_brand || '');
    setDraftStock(item.extracted_stock_qty !== null ? String(item.extracted_stock_qty) : '');
    setDraftStoreId(
      overview?.connection?.default_store_id
        ? String(overview.connection.default_store_id)
        : activeStores[0]
          ? String(activeStores[0].id)
          : ''
    );
    setDraftImages([...(item.post_images || [])]);
    setRejectReason('');
  };

  const handleSaveDraft = async () => {
    if (!editingItem) return;
    setBusyAction(`save-${editingItem.id}`);
    try {
      await apiFetch(`/admin/facebook/items/${editingItem.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          extracted_name: draftName.trim(),
          extracted_description: draftDesc.trim(),
          extracted_price_bdt: draftPrice.trim() ? Number(draftPrice) : null,
          extracted_category_id: draftCategoryId ? Number(draftCategoryId) : null,
          extracted_brand: draftBrand.trim(),
          extracted_stock_qty: draftStock.trim() !== '' ? Number(draftStock) : null,
          post_images: draftImages,
        }),
      });
      onNotify('Draft changes saved.');
      setEditingItem(null);
      await loadOverview(true);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save draft.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleApproveAndPublish = async (item: FacebookSyncItem, fromModal = false) => {
    const priceNum = fromModal ? Number(draftPrice) : Number(item.extracted_price_bdt);
    const catId = fromModal ? Number(draftCategoryId) : Number(item.extracted_category_id);
    if (!Number.isFinite(priceNum) || priceNum <= 0 || !catId) {
      openEditor(item);
      onNotify(
        !Number.isFinite(priceNum) || priceNum <= 0
          ? 'Enter the exact BDT selling price before approving & publishing.'
          : 'Select a marketplace category before approving & publishing.'
      );
      return;
    }

    setBusyAction(`approve-${item.id}`);
    try {
      const payload = fromModal
        ? {
            storeId: draftStoreId ? Number(draftStoreId) : null,
            overrides: {
              extracted_name: draftName.trim(),
              extracted_description: draftDesc.trim(),
              extracted_price_bdt: Math.round(priceNum),
              extracted_category_id: catId,
              extracted_brand: draftBrand.trim(),
              extracted_stock_qty: draftStock.trim() !== '' ? Math.floor(Number(draftStock)) : null,
              post_images: draftImages,
            },
          }
        : {
            storeId: overview?.connection?.default_store_id || null,
          };

      const res = await apiFetch<{ ok: boolean; product: { id: number; name: string } }>(
        `/admin/facebook/items/${item.id}/approve`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      );
      onNotify(`Published "${res.product.name}" live on NEXORA!`);
      setEditingItem(null);
      await loadOverview(true);
      onProductPublished();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Approval failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleReject = async (itemId: number, reason?: string) => {
    setBusyAction(`reject-${itemId}`);
    try {
      await apiFetch(`/admin/facebook/items/${itemId}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason: (reason || 'Rejected by admin').trim() }),
      });
      onNotify('Facebook sync item moved to Rejected.');
      setEditingItem(null);
      await loadOverview(true);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to reject item.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRetryOne = async (itemId: number) => {
    setBusyAction(`retry-${itemId}`);
    try {
      const res = await apiFetch<{ ok: boolean; recovered: boolean }>(`/admin/facebook/items/${itemId}/retry`, {
        method: 'POST',
      });
      onNotify(
        res.recovered
          ? 'Sync recovered and moved to Pending review!'
          : 'Retry attempted; post is still incomplete or unavailable.'
      );
      await loadOverview(true);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Retry failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRetryAllFailed = async () => {
    setBusyAction('retry-all');
    try {
      const res = await apiFetch<{ attempted: number; recovered: number; stillFailed: number }>(
        '/admin/facebook/retry-failed',
        { method: 'POST' }
      );
      onNotify(`Retried ${res.attempted} failed item(s): ${res.recovered} recovered, ${res.stillFailed} still failed.`);
      await loadOverview(true);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Bulk retry failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const copyWebhookUrl = async () => {
    try {
      await navigator.clipboard.writeText(webhookCallbackUrl);
      onNotify('Webhook callback URL copied.');
    } catch {
      onNotify(webhookCallbackUrl);
    }
  };

  const conn = overview?.connection || null;
  const counts = overview?.counts || { pending: 0, approved: 0, rejected: 0, failed: 0, total: 0 };
  const isConnected = conn?.status === 'connected';
  const isTokenAlert = conn?.status === 'token_expired' || conn?.status === 'revoked';

  const visibleItems = useMemo(() => {
    if (!overview || filterTab === 'logs') return [];
    return overview.items.filter((i) => i.status === filterTab);
  }, [overview, filterTab]);

  if (loading && !overview) {
    return (
      <div className="space-y-4">
        <div className="h-36 rounded-2xl bg-[#0B1739]/70 border border-white/10 animate-pulse" />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="h-48 rounded-2xl bg-[#0B1739]/70 border border-white/10 animate-pulse" />
          <div className="h-48 rounded-2xl bg-[#0B1739]/70 border border-white/10 animate-pulse" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Status & Control Card */}
      <div className="nx-admin-card rounded-2xl border border-white/10 p-5 sm:p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-4 min-w-0">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#1877F2] to-[#0052CC] flex items-center justify-center text-white shadow-[0_10px_28px_rgba(24,119,242,0.45)] shrink-0 overflow-hidden">
              {conn?.page_picture_url ? (
                <img src={conn.page_picture_url} alt={conn.page_name} className="w-full h-full object-cover" />
              ) : (
                <Share2 className="w-6 h-6" />
              )}
            </div>
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display font-bold text-lg text-white truncate">
                  {conn && conn.status !== 'disconnected'
                    ? conn.page_name
                    : isBn
                      ? 'ফেসবুক পেজ সংযোগ করুন'
                      : 'Facebook Page Integration'}
                </h2>
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                    isConnected
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
                      : isTokenAlert
                        ? 'bg-rose-500/20 text-rose-300 border border-rose-400/30'
                        : 'bg-slate-500/20 text-slate-300 border border-white/15'
                  }`}
                >
                  {isConnected ? (
                    <>
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>Connected</span>
                    </>
                  ) : conn?.status === 'token_expired' ? (
                    <>
                      <ShieldAlert className="w-3.5 h-3.5" />
                      <span>Token Expired</span>
                    </>
                  ) : conn?.status === 'revoked' ? (
                    <>
                      <ShieldAlert className="w-3.5 h-3.5" />
                      <span>Token Revoked</span>
                    </>
                  ) : (
                    <span>Disconnected</span>
                  )}
                </span>
                {conn?.webhook_subscribed && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#0066FF]/20 text-[#38BDF8] border border-[#38BDF8]/30">
                    Webhook Subscribed
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400">
                {conn && conn.status !== 'disconnected'
                  ? `Page ID: ${conn.page_id} · ${conn.page_category || 'Marketplace Page'}${conn.last_synced_at ? ` · Last sync: ${conn.last_synced_at}` : ''}`
                  : 'Connect your official Meta Facebook Page via Graph API v21.0 to auto-detect new product posts into pending review.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {conn && conn.status !== 'disconnected' && (
              <label className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-white/[0.04] border border-white/10 text-xs font-semibold text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(conn.auto_sync_enabled)}
                  disabled={busyAction !== null}
                  onChange={(e) => handleToggleAutoSync(e.target.checked)}
                  className="accent-[#00A3FF] w-4 h-4 rounded cursor-pointer"
                />
                <span>Automatic Sync: {conn.auto_sync_enabled ? 'ON' : 'OFF'}</span>
              </label>
            )}

            <button
              type="button"
              disabled={!conn || conn.status === 'disconnected' || busyAction !== null}
              onClick={handleSyncNow}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-gradient-to-r from-[#0066FF] to-[#2563EB] hover:brightness-110 disabled:opacity-45 text-white text-xs font-bold shadow-[0_8px_22px_rgba(0,102,255,0.35)] cursor-pointer transition-all"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'sync' ? 'animate-spin' : ''}`} />
              <span>{busyAction === 'sync' ? 'Syncing Feed...' : 'Sync Now'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowConnectForm((v) => !v)}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white/[0.06] hover:bg-white/10 border border-white/10 text-slate-100 text-xs font-semibold cursor-pointer"
            >
              <Link2 className="w-3.5 h-3.5 text-[#38BDF8]" />
              <span>{conn && conn.status !== 'disconnected' ? 'Reconnect / Token' : 'Connect Page'}</span>
            </button>

            {conn && conn.status !== 'disconnected' && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={handleDisconnect}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/25 text-rose-300 text-xs font-semibold cursor-pointer"
              >
                <Unplug className="w-3.5 h-3.5" />
                <span>Disconnect</span>
              </button>
            )}
          </div>
        </div>

        {/* Expired / Revoked Token Warning */}
        {isTokenAlert && (
          <div className="rounded-xl p-3.5 bg-rose-500/15 border border-rose-400/35 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-xs text-rose-200">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Facebook Access Token Needs Renewal</p>
                <p className="text-rose-300/90 mt-0.5">
                  {conn?.last_error || 'Your Meta Page Access Token expired or was revoked. Generate a fresh Page token in Meta Business Suite and reconnect.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowConnectForm(true)}
              className="px-3 py-1.5 rounded-lg bg-rose-500 text-white text-xs font-bold shrink-0 cursor-pointer"
            >
              Update Token
            </button>
          </div>
        )}

        {/* Default Target Store + Webhook Readiness Strip */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 pt-2 border-t border-white/10 text-xs">
          <div className="lg:col-span-5 flex flex-col sm:flex-row sm:items-center gap-2">
            <span className="text-slate-400 font-semibold shrink-0">Target Storefront:</span>
            <select
              value={defaultStoreInput}
              onChange={(e) => handleDefaultStoreChange(e.target.value)}
              className="flex-1 px-3 py-2 rounded-xl bg-[#050D25] border border-white/15 text-white text-xs focus:outline-none focus:border-[#00A3FF]"
            >
              <option value="">First Active Store / Official Store</option>
              {activeStores.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.name} ({st.division})
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-7 flex flex-wrap items-center gap-2 justify-between bg-[#050D25]/80 border border-white/10 rounded-xl px-3 py-2">
            <div className="min-w-0 flex items-center gap-2">
              <span className="text-slate-400 shrink-0">Webhook URL:</span>
              <code className="text-[11px] text-[#38BDF8] truncate">{webhookCallbackUrl}</code>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-500/20 text-slate-300">
                Webhook Optional
              </span>
              <button
                type="button"
                onClick={copyWebhookUrl}
                className="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-slate-300 cursor-pointer"
                title="Copy webhook callback URL"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Connect Form */}
        {(showConnectForm || !conn || conn.status === 'disconnected') && (
          <form onSubmit={handleConnect} className="rounded-2xl bg-[#050D25]/90 border border-[#00A3FF]/30 p-4 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Bot className="w-4 h-4 text-[#38BDF8]" />
                <h3 className="text-xs font-bold text-white uppercase tracking-wider">
                  Connect Official Meta Page (Graph API v21.0)
                </h3>
              </div>
              {conn && conn.status !== 'disconnected' && (
                <button
                  type="button"
                  onClick={() => setShowConnectForm(false)}
                  className="text-xs text-slate-400 hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                  Facebook Page ID <span className="text-slate-500">(optional if Page token used)</span>
                </label>
                <input
                  type="text"
                  value={pageIdInput}
                  onChange={(e) => setPageIdInput(e.target.value)}
                  placeholder="Auto-detect via /me or enter Page ID"
                  className="w-full px-3 py-2 rounded-xl bg-[#0B1739] border border-white/15 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#00A3FF]"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                  Meta Page Access Token <span className="text-emerald-400">(Encrypted AES-256-GCM at rest, never exposed)</span>
                </label>
                <input
                  type="password"
                  autoComplete="off"
                  required
                  value={pageTokenInput}
                  onChange={(e) => setPageTokenInput(e.target.value)}
                  placeholder="Paste long-lived Page Access Token with pages_read_engagement..."
                  className="w-full px-3 py-2 rounded-xl bg-[#0B1739] border border-white/15 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#00A3FF]"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoSyncOnConnect}
                  onChange={(e) => setAutoSyncOnConnect(e.target.checked)}
                  className="accent-[#00A3FF]"
                />
                <span>Enable automatic sync when new feed webhooks arrive</span>
              </label>
              <button
                type="submit"
                disabled={busyAction === 'connect'}
                className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#0066FF] to-[#00A3FF] hover:brightness-110 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                {busyAction === 'connect' ? 'Verifying with Meta...' : 'Verify & Connect Page'}
              </button>
            </div>
          </form>
        )}
      </div>

      {/* KPI / Status Filter Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'pending', label: 'Pending Products', count: counts.pending, tone: 'amber' },
              { id: 'approved', label: 'Approved Products', count: counts.approved, tone: 'emerald' },
              { id: 'rejected', label: 'Rejected Products', count: counts.rejected, tone: 'slate' },
              { id: 'failed', label: 'Failed Sync History', count: counts.failed, tone: 'rose' },
              { id: 'logs', label: 'Sync Logs', count: overview?.logs.length || 0, tone: 'blue' },
            ] as const
          ).map((t) => {
            const active = filterTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setFilterTab(t.id)}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer border ${
                  active
                    ? 'bg-[#0066FF] text-white border-[#38BDF8]/40 shadow-[0_6px_20px_rgba(0,102,255,0.35)]'
                    : 'bg-[#0B1739]/80 text-slate-300 border-white/10 hover:bg-white/10'
                }`}
              >
                <span>{t.label}</span>
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] tabular-nums ${
                    active ? 'bg-white/20 text-white' : 'bg-white/10 text-slate-300'
                  }`}
                >
                  {t.count}
                </span>
              </button>
            );
          })}
        </div>

        {filterTab === 'failed' && counts.failed > 0 && (
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={handleRetryAllFailed}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/30 text-amber-200 text-xs font-bold cursor-pointer"
          >
            <RotateCcw className={`w-3.5 h-3.5 ${busyAction === 'retry-all' ? 'animate-spin' : ''}`} />
            <span>Retry All Failed</span>
          </button>
        )}
      </div>

      {/* Sync Logs View */}
      {filterTab === 'logs' ? (
        <div className="nx-admin-card rounded-2xl border border-white/10 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-white/[0.04] text-slate-400 uppercase text-[10px] tracking-wider">
                <tr>
                  <th className="px-4 py-3">Time (UTC)</th>
                  <th className="px-4 py-3">Trigger</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Counts</th>
                  <th className="px-4 py-3">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {(overview?.logs || []).map((log) => (
                  <tr key={log.id} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-3 text-slate-400 tabular-nums whitespace-nowrap">{log.created_at}</td>
                    <td className="px-4 py-3 font-semibold text-slate-200 capitalize">{log.trigger_source}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          log.status === 'success'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : log.status === 'failed'
                              ? 'bg-rose-500/20 text-rose-300'
                              : log.status === 'partial'
                                ? 'bg-amber-500/20 text-amber-300'
                                : 'bg-slate-500/20 text-slate-300'
                        }`}
                      >
                        {log.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-300 tabular-nums whitespace-nowrap">
                      +{log.items_created} / skip {log.items_skipped} / err {log.items_failed}
                    </td>
                    <td className="px-4 py-3 text-slate-300">
                      <p>{log.raw_summary || log.fb_post_id || '—'}</p>
                      {log.error_message && <p className="text-rose-400 text-[11px] mt-0.5">{log.error_message}</p>}
                    </td>
                  </tr>
                ))}
                {(overview?.logs || []).length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center text-slate-400">
                      No Facebook sync events recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="nx-admin-card rounded-2xl border border-white/10 p-10 text-center space-y-2">
          <Share2 className="w-8 h-8 text-slate-500 mx-auto" />
          <p className="text-sm font-bold text-white">No {filterTab} Facebook posts</p>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            {filterTab === 'pending'
              ? 'New posts published to your connected Facebook Page appear here automatically via webhook or when you click Sync Now.'
              : 'Synced items matching this status will appear here.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {visibleItems.map((item) => {
            const thumb = item.post_images[0] || '';
            const priceMissing = item.extracted_price_bdt === null;
            const catMissing = !item.extracted_category_id;
            return (
              <div
                key={item.id}
                className="nx-admin-card rounded-2xl border border-white/10 p-4 sm:p-5 flex flex-col justify-between gap-4"
              >
                <div className="flex flex-col sm:flex-row gap-4">
                  {/* Product Post Image Preview */}
                  <div className="w-full sm:w-28 h-40 sm:h-28 rounded-xl bg-[#050D25] border border-white/10 overflow-hidden shrink-0 flex items-center justify-center relative">
                    {thumb ? (
                      <img
                        src={thumb}
                        alt={item.extracted_name || 'Facebook post media'}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <ImageIcon className="w-7 h-7 text-slate-600" />
                    )}
                    {item.post_images.length > 1 && (
                      <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/75 text-white text-[10px] font-bold">
                        +{item.post_images.length - 1}
                      </span>
                    )}
                  </div>

                  {/* Extracted Summary */}
                  <div className="flex-1 min-w-0 space-y-2">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <h3 className="font-display font-bold text-sm text-white leading-snug">
                        {item.extracted_name || '(Untitled Facebook Post)'}
                      </h3>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#0066FF]/20 text-[#38BDF8] border border-[#38BDF8]/25">
                          <Sparkles className="w-2.5 h-2.5" />
                          <span>{item.ai_confidence}</span>
                        </span>
                        {item.fb_post_url && (
                          <a
                            href={item.fb_post_url}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="p-1 rounded-lg bg-white/5 hover:bg-white/15 text-slate-300"
                            title="View original Facebook post"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        )}
                      </div>
                    </div>

                    <p className="text-xs text-slate-400 line-clamp-2 whitespace-pre-line">
                      {item.post_message || 'No text caption found on this Facebook post.'}
                    </p>

                    <div className="flex flex-wrap gap-2 pt-1 text-[11px]">
                      <span
                        className={`px-2 py-0.5 rounded-lg font-bold tabular-nums ${
                          priceMissing
                            ? 'bg-amber-500/20 text-amber-300 border border-amber-400/30'
                            : 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/25'
                        }`}
                      >
                        {priceMissing ? 'Price: Not found in post' : formatBDT(item.extracted_price_bdt!)}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-lg font-semibold ${
                          catMissing
                            ? 'bg-amber-500/20 text-amber-300 border border-amber-400/30'
                            : 'bg-white/10 text-slate-200'
                        }`}
                      >
                        {item.extracted_category_name || 'Category: Select before publish'}
                      </span>
                      {item.extracted_brand && (
                        <span className="px-2 py-0.5 rounded-lg bg-white/10 text-slate-200">
                          Brand: {item.extracted_brand}
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded-lg bg-white/5 text-slate-300">
                        Stock:{' '}
                        {item.extracted_stock_qty !== null ? `${item.extracted_stock_qty} pcs` : 'Not specified'}
                      </span>
                    </div>

                    {item.status === 'failed' && item.last_error && (
                      <p className="text-[11px] text-rose-300 bg-rose-500/15 border border-rose-400/25 rounded-lg px-2.5 py-1.5">
                        {item.last_error} (retries: {item.retry_count})
                      </p>
                    )}

                    {item.status === 'rejected' && item.rejection_reason && (
                      <p className="text-[11px] text-slate-300 bg-white/5 rounded-lg px-2.5 py-1">
                        Reason: {item.rejection_reason}
                      </p>
                    )}
                  </div>
                </div>

                {/* Card Actions */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-white/10 text-xs">
                  <span className="text-[11px] text-slate-500 inline-flex items-center gap-1 tabular-nums">
                    <Clock className="w-3 h-3" />
                    <span>{item.post_created_time || item.created_at}</span>
                  </span>

                  <div className="flex flex-wrap items-center gap-2">
                    {item.status === 'pending' && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditor(item)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/10 border border-white/10 text-slate-200 font-semibold cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          <span>Review &amp; Edit</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => handleReject(item.id)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/25 text-rose-300 font-semibold cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Reject</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => handleApproveAndPublish(item, false)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>{priceMissing || catMissing ? 'Complete & Publish' : 'Approve & Publish'}</span>
                        </button>
                      </>
                    )}

                    {item.status === 'approved' && (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 font-semibold">
                        <PackageCheck className="w-3.5 h-3.5" />
                        <span>Live Product #{item.published_product_id}</span>
                      </span>
                    )}

                    {item.status === 'rejected' && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditor(item)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/10 border border-white/10 text-slate-200 font-semibold cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          <span>Edit &amp; Approve</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => handleRetryOne(item.id)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0066FF]/20 hover:bg-[#0066FF]/30 text-[#38BDF8] font-semibold cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Re-sync Post</span>
                        </button>
                      </>
                    )}

                    {item.status === 'failed' && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditor(item)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/10 border border-white/10 text-slate-200 font-semibold cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          <span>Manual Fix</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => handleRetryOne(item.id)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-amber-500 text-slate-950 font-bold cursor-pointer"
                        >
                          <RotateCcw className={`w-3.5 h-3.5 ${busyAction === `retry-${item.id}` ? 'animate-spin' : ''}`} />
                          <span>Retry Sync</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Review & Edit Before Approval Modal */}
      {editingItem && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="nx-admin-card border border-white/15 rounded-2xl max-w-2xl w-full overflow-hidden my-auto">
            <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
              <div>
                <h3 className="font-display font-bold text-base text-white">Review &amp; Edit Extracted Product</h3>
                <p className="text-[11px] text-slate-400">
                  Post {editingItem.fb_post_id} · Extractor: {editingItem.ai_model_used || 'parser'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingItem(null)}
                className="p-1.5 rounded-lg hover:bg-white/10 text-slate-300 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs max-h-[75vh] overflow-y-auto">
              <div className="rounded-xl bg-[#050D25] border border-white/10 p-3 space-y-1">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Original Facebook Caption</p>
                <p className="text-slate-200 whitespace-pre-line">{editingItem.post_message || '—'}</p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">Product Name *</label>
                  <input
                    type="text"
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-[#050D25] border border-white/15 text-white focus:outline-none focus:border-[#00A3FF]"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Selling Price (BDT ৳) *
                  </label>
                  <input
                    type="number"
                    min="1"
                    value={draftPrice}
                    onChange={(e) => setDraftPrice(e.target.value)}
                    placeholder="Enter exact BDT price"
                    className="w-full px-3 py-2 rounded-xl bg-[#050D25] border border-white/15 text-white focus:outline-none focus:border-[#00A3FF]"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">Marketplace Category *</label>
                  <select
                    value={draftCategoryId}
                    onChange={(e) => setDraftCategoryId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-[#050D25] border border-white/15 text-white focus:outline-none focus:border-[#00A3FF]"
                  >
                    <option value="">Select Category</option>
                    {visibleCategories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">Brand</label>
                  <input
                    type="text"
                    value={draftBrand}
                    onChange={(e) => setDraftBrand(e.target.value)}
                    placeholder="e.g. Generic or Brand Name"
                    className="w-full px-3 py-2 rounded-xl bg-[#050D25] border border-white/15 text-white focus:outline-none focus:border-[#00A3FF]"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Stock Quantity <span className="text-slate-500">(blank if unspecified)</span>
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={draftStock}
                    onChange={(e) => setDraftStock(e.target.value)}
                    placeholder="Optional"
                    className="w-full px-3 py-2 rounded-xl bg-[#050D25] border border-white/15 text-white focus:outline-none focus:border-[#00A3FF]"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">Publish to Store *</label>
                  <select
                    value={draftStoreId}
                    onChange={(e) => setDraftStoreId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-[#050D25] border border-white/15 text-white focus:outline-none focus:border-[#00A3FF]"
                  >
                    {activeStores.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.name} ({st.division})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">Product Description</label>
                  <textarea
                    rows={4}
                    value={draftDesc}
                    onChange={(e) => setDraftDesc(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-[#050D25] border border-white/15 text-white focus:outline-none focus:border-[#00A3FF]"
                  />
                </div>

                {draftImages.length > 0 && (
                  <div className="sm:col-span-2 space-y-2">
                    <label className="block text-[11px] font-semibold text-slate-300">Extracted Images</label>
                    <div className="flex flex-wrap gap-2">
                      {draftImages.map((imgUrl, idx) => (
                        <div key={imgUrl} className="relative w-16 h-16 rounded-xl overflow-hidden border border-white/15 group">
                          <img src={imgUrl} alt={`Extracted ${idx + 1}`} className="w-full h-full object-cover" />
                          <button
                            type="button"
                            onClick={() => setDraftImages((prev) => prev.filter((_, i) => i !== idx))}
                            className="absolute inset-0 bg-black/65 opacity-0 group-hover:opacity-100 flex items-center justify-center text-rose-300 transition-opacity cursor-pointer"
                            title="Remove image"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">Rejection Note (if rejecting)</label>
                  <input
                    type="text"
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    placeholder="Optional reason when rejecting post..."
                    className="w-full px-3 py-2 rounded-xl bg-[#050D25] border border-white/15 text-white focus:outline-none focus:border-rose-400"
                  />
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-white/10 bg-[#050D25]/80 flex flex-wrap items-center justify-between gap-2 text-xs">
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => handleReject(editingItem.id, rejectReason)}
                className="px-3.5 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/25 text-rose-300 font-semibold cursor-pointer"
              >
                Reject Post
              </button>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={handleSaveDraft}
                  className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white font-semibold cursor-pointer"
                >
                  Save Draft
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => handleApproveAndPublish(editingItem, true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Approve &amp; Publish</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
