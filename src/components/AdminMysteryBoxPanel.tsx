import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Edit3,
  Gift,
  ImagePlus,
  Loader2,
  PackageCheck,
  PlusCircle,
  RefreshCw,
  Send,
  Trash2,
  Trophy,
  XCircle,
} from 'lucide-react';
import type {
  MysteryBoxReward,
  SellerMysteryBoxClaim,
  SellerRankTier,
  SellerRankingSummary,
  Store,
} from '../types.ts';
import { apiFetch, formatBDT, getAuthToken } from '../lib/api.ts';

interface AdminMysteryBoxData {
  rewards: MysteryBoxReward[];
  claims: SellerMysteryBoxClaim[];
  rankings: SellerRankingSummary[];
  tiers: SellerRankTier[];
}

export function AdminMysteryBoxPanel({
  stores,
  onNotify,
}: {
  stores: Store[];
  onNotify: (msg: string) => void;
}) {
  const [subTab, setSubTab] = useState<'leaderboard' | 'rewards' | 'claims'>('leaderboard');
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<AdminMysteryBoxData | null>(null);

  // Reward CRUD form state
  const [editingId, setEditingId] = useState<number | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [uploadingImg, setUploadingImg] = useState(false);
  const [triggerType, setTriggerType] = useState<'sales_milestone' | 'orders_milestone' | 'rank_tier' | 'manual_gift'>('sales_milestone');
  const [minSalesBdt, setMinSalesBdt] = useState('50000');
  const [minOrdersCount, setMinOrdersCount] = useState('10');
  const [requiredRank, setRequiredRank] = useState('Bronze Seller');
  const [isActive, setIsActive] = useState(true);
  const [savingReward, setSavingReward] = useState(false);

  // Direct assign gift state
  const [assignRewardId, setAssignRewardId] = useState('');
  const [assignStoreId, setAssignStoreId] = useState('');
  const [assignNote, setAssignNote] = useState('');
  const [assignBusy, setAssignBusy] = useState(false);

  // Claim action state
  const [claimBusyId, setClaimBusyId] = useState<number | null>(null);
  const [claimNotes, setClaimNotes] = useState<Record<number, string>>({});

  const loadData = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const res = await apiFetch<AdminMysteryBoxData>('/admin/mystery-box');
        setData(res);
        if (res.rewards.length > 0 && !assignRewardId) {
          setAssignRewardId(String(res.rewards[0].id));
        }
        if (stores.length > 0 && !assignStoreId) {
          setAssignStoreId(String(stores[0].id));
        }
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Unable to load Seller Ranking & Mystery Box data.');
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [assignRewardId, assignStoreId, stores, onNotify]
  );

  useEffect(() => {
    loadData(false);
  }, [loadData]);

  const handleUploadImage = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      onNotify('Please choose a valid PNG, JPG, WebP, or AVIF image.');
      return;
    }
    setUploadingImg(true);
    try {
      const form = new FormData();
      form.append('image', file);
      const token = getAuthToken();
      const resp = await fetch('/api/admin/mystery-box/upload-image', {
        method: 'POST',
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: form,
      });
      const json = (await resp.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!resp.ok || !json.url) throw new Error(json.error || 'Image upload failed.');
      setImageUrl(json.url);
      onNotify('Mystery box image uploaded.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Image upload failed.');
    } finally {
      setUploadingImg(false);
    }
  };

  const resetRewardForm = () => {
    setEditingId(null);
    setTitle('');
    setDescription('');
    setImageUrl('');
    setTriggerType('sales_milestone');
    setMinSalesBdt('50000');
    setMinOrdersCount('10');
    setRequiredRank('Bronze Seller');
    setIsActive(true);
  };

  const handleSaveReward = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setSavingReward(true);
    try {
      const payload = {
        title: title.trim(),
        description: description.trim(),
        imageUrl: imageUrl.trim(),
        triggerType,
        minSalesBdt: Number(minSalesBdt) || 0,
        minOrdersCount: Number(minOrdersCount) || 0,
        requiredRank,
        isActive,
      };
      if (editingId) {
        await apiFetch(`/admin/mystery-box/rewards/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        onNotify(`Updated Mystery Box reward #${editingId}.`);
      } else {
        await apiFetch('/admin/mystery-box/rewards', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onNotify('Created new Mystery Box reward.');
      }
      resetRewardForm();
      await loadData(true);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save reward.');
    } finally {
      setSavingReward(false);
    }
  };

  const handleDirectAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignRewardId || !assignStoreId) return;
    setAssignBusy(true);
    try {
      await apiFetch('/admin/mystery-box/assign', {
        method: 'POST',
        body: JSON.stringify({
          rewardId: Number(assignRewardId),
          storeId: Number(assignStoreId),
          adminNote: assignNote.trim(),
        }),
      });
      setAssignNote('');
      onNotify('Mystery Box gift assigned to seller and notification sent.');
      await loadData(true);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to assign gift.');
    } finally {
      setAssignBusy(false);
    }
  };

  const handleUpdateClaim = async (claimId: number, status: 'approved' | 'distributed' | 'rejected') => {
    setClaimBusyId(claimId);
    try {
      await apiFetch(`/admin/mystery-box/claims/${claimId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status, adminNote: claimNotes[claimId] || '' }),
      });
      onNotify(`Claim #${claimId} marked ${status}.`);
      await loadData(true);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update claim status.');
    } finally {
      setClaimBusyId(null);
    }
  };

  return (
    <div className="space-y-5 text-xs">
      <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-display font-bold text-base text-[#0B1F3A] dark:text-white flex items-center gap-2">
            <Trophy className="w-4 h-4 text-amber-500" />
            <span>Seller Ranking Leaderboard &amp; Mystery Box Rewards</span>
          </h3>
          <p className="text-[#667085] dark:text-slate-400 mt-0.5">
            Automatic verified-sales rankings (Bronze to Diamond Seller), milestone Mystery Boxes, and direct gift distribution.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-[#F8FAFC] dark:bg-slate-800 border border-[#E4E7EC] dark:border-slate-700">
            {[
              { id: 'leaderboard' as const, label: 'Rank Leaderboard' },
              { id: 'rewards' as const, label: `Mystery Boxes (${data?.rewards.length || 0})` },
              { id: 'claims' as const, label: `Claims & Assign (${data?.claims.length || 0})` },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer ${
                  subTab === t.id ? 'bg-[#0755E9] text-white' : 'text-[#475467] dark:text-slate-300'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => loadData(false)}
            className="px-3 py-2 rounded-xl border border-[#E4E7EC] dark:border-slate-700 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Recalculate</span>
          </button>
        </div>
      </div>

      {loading ? (
        <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-8 flex items-center justify-center gap-2 text-[#667085]">
          <Loader2 className="w-4 h-4 animate-spin text-[#0755E9]" />
          <span>Recalculating verified seller rankings...</span>
        </div>
      ) : subTab === 'leaderboard' ? (
        <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-[#F8FAFC] dark:bg-slate-800 border-b border-[#E4E7EC] dark:border-slate-700 text-[#667085] dark:text-slate-400">
              <tr>
                <th className="p-3.5">#</th>
                <th className="p-3.5">Store</th>
                <th className="p-3.5">Rank Tier</th>
                <th className="p-3.5 text-right">Verified Sales</th>
                <th className="p-3.5 text-right">Delivered Orders</th>
                <th className="p-3.5 text-right">Rating</th>
                <th className="p-3.5 text-right">Completion</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E7EC] dark:divide-slate-800">
              {(data?.rankings || []).map((rk, i) => (
                <tr key={rk.storeId} className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/40">
                  <td className="p-3.5 font-mono font-bold text-[#667085]">{i + 1}</td>
                  <td className="p-3.5 font-semibold text-[#101828] dark:text-white">{rk.storeName}</td>
                  <td className="p-3.5">
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300 font-bold">
                      <Trophy className="w-3 h-3" />
                      <span>{rk.currentRank}</span>
                    </span>
                  </td>
                  <td className="p-3.5 text-right font-bold tabular-nums text-[#0755E9] dark:text-blue-400">
                    {formatBDT(rk.completedSalesBdt)}
                  </td>
                  <td className="p-3.5 text-right tabular-nums">{rk.successfulOrders}</td>
                  <td className="p-3.5 text-right tabular-nums">{Number(rk.avgRating || 0).toFixed(1)}★</td>
                  <td className="p-3.5 text-right tabular-nums">{Number(rk.deliveryPerformanceRate || 0)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : subTab === 'rewards' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <form onSubmit={handleSaveReward} className="lg:col-span-5 bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white flex items-center gap-1.5">
                <PlusCircle className="w-4 h-4 text-[#0755E9]" />
                <span>{editingId ? `Edit Mystery Box #${editingId}` : 'Create Mystery Box Reward'}</span>
              </h4>
              {editingId && (
                <button type="button" onClick={resetRewardForm} className="text-xs text-[#667085] hover:underline cursor-pointer">
                  Cancel Edit
                </button>
              )}
            </div>
            <div>
              <label className="block font-medium mb-1">Reward Title *</label>
              <input required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Gold Seller Cashback & Promo Pack" className="w-full px-3 py-2 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800" />
            </div>
            <div>
              <label className="block font-medium mb-1">Gift Description</label>
              <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Explain what the Mystery Box unlocks..." className="w-full px-3 py-2 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800" />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block font-medium mb-1">Unlock Trigger</label>
                <select value={triggerType} onChange={(e) => setTriggerType(e.target.value as typeof triggerType)} className="w-full px-3 py-2 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800">
                  <option value="sales_milestone">Sales Milestone</option>
                  <option value="orders_milestone">Orders Milestone</option>
                  <option value="rank_tier">Rank Tier</option>
                  <option value="manual_gift">Manual Gift Only</option>
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Required Rank</label>
                <select value={requiredRank} onChange={(e) => setRequiredRank(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800">
                  <option value="">Any Rank</option>
                  {(data?.tiers || []).map((t) => (
                    <option key={t.rank} value={t.rank}>{t.rank}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block font-medium mb-1">Min Verified Sales (৳)</label>
                <input type="number" min={0} value={minSalesBdt} onChange={(e) => setMinSalesBdt(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800" />
              </div>
              <div>
                <label className="block font-medium mb-1">Min Delivered Orders</label>
                <input type="number" min={0} value={minOrdersCount} onChange={(e) => setMinOrdersCount(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800" />
              </div>
            </div>
            <div>
              <label className="block font-medium mb-1">Reward Image</label>
              <div className="flex items-center gap-2">
                <input value={imageUrl} onChange={(e) => setImageUrl(e.target.value)} placeholder="Image URL or upload" className="flex-1 px-3 py-2 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800" />
                <label className="px-3 py-2 rounded-xl border border-dashed border-[#0755E9]/50 text-[#0755E9] font-semibold inline-flex items-center gap-1 cursor-pointer">
                  <ImagePlus className="w-3.5 h-3.5" />
                  <span>{uploadingImg ? '...' : 'Upload'}</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/avif"
                    className="sr-only"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (f) handleUploadImage(f);
                    }}
                  />
                </label>
              </div>
            </div>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
              <span>Active &amp; visible to sellers</span>
            </label>
            <button type="submit" disabled={savingReward || uploadingImg} className="w-full py-2.5 rounded-xl bg-[#0755E9] hover:bg-[#0645C4] text-white font-semibold cursor-pointer disabled:opacity-50">
              {savingReward ? 'Saving...' : editingId ? 'Update Mystery Box' : 'Create Mystery Box'}
            </button>
          </form>

          <div className="lg:col-span-7 space-y-3">
            {(data?.rewards || []).map((rw) => (
              <div key={rw.id} className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  {rw.image_url ? (
                    <img src={rw.image_url} alt={rw.title} loading="lazy" className="w-12 h-12 rounded-xl object-cover border border-[#E4E7EC] shrink-0" />
                  ) : (
                    <div className="w-12 h-12 rounded-xl bg-amber-50 dark:bg-amber-950/50 text-amber-600 flex items-center justify-center shrink-0">
                      <Gift className="w-5 h-5" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="font-bold text-[#0B1F3A] dark:text-white">
                      {rw.title}{' '}
                      <span className={`ml-1 px-1.5 py-0.5 rounded text-[10px] ${Number(rw.is_active) === 1 ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>
                        {Number(rw.is_active) === 1 ? 'Active' : 'Hidden'}
                      </span>
                    </p>
                    <p className="text-[#667085] dark:text-slate-400 mt-0.5">{rw.description}</p>
                    <p className="text-[11px] text-[#0755E9] dark:text-blue-400 mt-1 tabular-nums">
                      Trigger: {rw.trigger_type} · Min Sales: {formatBDT(rw.min_sales_bdt)} · Min Orders: {rw.min_orders_count} {rw.required_rank ? `· Rank: ${rw.required_rank}` : ''}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(rw.id);
                      setTitle(rw.title);
                      setDescription(rw.description);
                      setImageUrl(rw.image_url || '');
                      setTriggerType(rw.trigger_type);
                      setMinSalesBdt(String(rw.min_sales_bdt));
                      setMinOrdersCount(String(rw.min_orders_count));
                      setRequiredRank(rw.required_rank || '');
                      setIsActive(Number(rw.is_active) === 1);
                    }}
                    className="px-2.5 py-1.5 rounded-lg border border-[#E4E7EC] dark:border-slate-700 font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Edit3 className="w-3 h-3" /> Edit
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await apiFetch(`/admin/mystery-box/rewards/${rw.id}`, { method: 'DELETE' });
                        onNotify('Mystery Box reward deleted.');
                        await loadData(true);
                      } catch (err) {
                        onNotify(err instanceof Error ? err.message : 'Unable to delete reward.');
                      }
                    }}
                    className="px-2.5 py-1.5 rounded-lg border border-rose-200 text-rose-600 font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Direct assign gift to seller */}
          <form onSubmit={handleDirectAssign} className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
            <div>
              <label className="block font-medium mb-1">Mystery Box Gift</label>
              <select value={assignRewardId} onChange={(e) => setAssignRewardId(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800">
                {(data?.rewards || []).map((r) => (
                  <option key={r.id} value={r.id}>{r.title}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium mb-1">Target Seller Store</label>
              <select value={assignStoreId} onChange={(e) => setAssignStoreId(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800">
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>{s.name} ({s.seller_rank || 'Bronze Seller'})</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium mb-1">Admin Gift Note (Optional)</label>
              <input value={assignNote} onChange={(e) => setAssignNote(e.target.value)} placeholder="Special appreciation gift..." className="w-full px-3 py-2 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800" />
            </div>
            <button type="submit" disabled={assignBusy || !assignRewardId || !assignStoreId} className="py-2 px-4 rounded-xl bg-[#0755E9] text-white font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50">
              <Send className="w-3.5 h-3.5" />
              <span>{assignBusy ? 'Assigning...' : 'Assign Gift to Seller'}</span>
            </button>
          </form>

          {/* Claims table */}
          <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl overflow-x-auto">
            {!data || data.claims.length === 0 ? (
              <p className="p-8 text-center text-[#667085]">No Mystery Box claims or assignments recorded yet.</p>
            ) : (
              <table className="w-full text-xs text-left">
                <thead className="bg-[#F8FAFC] dark:bg-slate-800 border-b border-[#E4E7EC] dark:border-slate-700 text-[#667085] dark:text-slate-400">
                  <tr>
                    <th className="p-3.5">Seller / Store</th>
                    <th className="p-3.5">Mystery Box</th>
                    <th className="p-3.5">Delivery / Claim Details</th>
                    <th className="p-3.5">Status</th>
                    <th className="p-3.5 text-right">Fulfillment Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E7EC] dark:divide-slate-800">
                  {data.claims.map((c) => (
                    <tr key={c.id}>
                      <td className="p-3.5">
                        <p className="font-semibold text-[#101828] dark:text-white">{c.store_name}</p>
                        <p className="text-[11px] text-[#667085]">{c.seller_name} · {c.seller_rank}</p>
                      </td>
                      <td className="p-3.5">
                        <p className="font-semibold text-[#0755E9] dark:text-blue-400">{c.reward_title}</p>
                        <p className="text-[10px] uppercase text-[#667085]">{c.assignment_source.replace(/_/g, ' ')}</p>
                      </td>
                      <td className="p-3.5 space-y-1">
                        {c.delivery_details && <p className="text-[#475467] dark:text-slate-300">Seller Note: {c.delivery_details}</p>}
                        <input
                          value={claimNotes[c.id] ?? c.admin_note ?? ''}
                          onChange={(e) => setClaimNotes((prev) => ({ ...prev, [c.id]: e.target.value }))}
                          placeholder="Tracking / courier / voucher note..."
                          className="w-full min-w-[160px] px-2.5 py-1 rounded-lg border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px]"
                        />
                      </td>
                      <td className="p-3.5">
                        <span className="px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/60 text-[#0755E9] dark:text-blue-300 text-[10px] font-bold uppercase">
                          {c.status}
                        </span>
                      </td>
                      <td className="p-3.5 text-right whitespace-nowrap space-x-1">
                        <button
                          type="button"
                          disabled={claimBusyId === c.id}
                          onClick={() => handleUpdateClaim(c.id, 'approved')}
                          className="px-2.5 py-1 rounded-lg bg-[#0755E9] text-white font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-3 h-3" /> Approve
                        </button>
                        <button
                          type="button"
                          disabled={claimBusyId === c.id}
                          onClick={() => handleUpdateClaim(c.id, 'distributed')}
                          className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <PackageCheck className="w-3 h-3" /> Distributed
                        </button>
                        <button
                          type="button"
                          disabled={claimBusyId === c.id}
                          onClick={() => handleUpdateClaim(c.id, 'rejected')}
                          className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <XCircle className="w-3 h-3" /> Reject
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
