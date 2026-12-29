import React, { useCallback, useEffect, useState } from 'react';
import {
  Award,
  CheckCircle2,
  Gift,
  History,
  Loader2,
  Lock,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Trophy,
} from 'lucide-react';
import type {
  MysteryBoxReward,
  SellerMysteryBoxClaim,
  SellerRankHistoryEntry,
  SellerRankTier,
  SellerRankingSummary,
} from '../types.ts';
import { apiFetch, formatBDT } from '../lib/api.ts';
import type { AppLanguage } from '../lib/i18n.ts';

interface SellerRankingResponse {
  summary: SellerRankingSummary;
  tiers: SellerRankTier[];
  rankHistory: SellerRankHistoryEntry[];
  rewards: MysteryBoxReward[];
  claims: SellerMysteryBoxClaim[];
}

export function SellerRankRewardsPanel({ lang = 'en' }: { lang?: AppLanguage }) {
  const isBn = lang === 'bn';
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [data, setData] = useState<SellerRankingResponse | null>(null);
  const [claimingId, setClaimingId] = useState<number | null>(null);
  const [claimNotes, setClaimNotes] = useState<Record<number, string>>({});

  const loadRanking = useCallback(async () => {
    setError('');
    try {
      const res = await apiFetch<SellerRankingResponse>('/seller/ranking-rewards');
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Seller Ranking & Mystery Box rewards.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadRanking();
  }, [loadRanking]);

  const handleClaim = async (rewardId: number) => {
    setError('');
    setToast('');
    setClaimingId(rewardId);
    try {
      await apiFetch(`/seller/mystery-box/${rewardId}/claim`, {
        method: 'POST',
        body: JSON.stringify({ note: claimNotes[rewardId] || '' }),
      });
      setToast(
        isBn
          ? 'মিস্ট্রি বক্স রিওয়ার্ড সফলভাবে ক্লেইম করা হয়েছে! অ্যাডমিন ডেলিভারি নিশ্চিত করবেন।'
          : 'Mystery Box reward claimed successfully! Admin will approve and dispatch your gift.'
      );
      await loadRanking();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not claim Mystery Box reward.');
    } finally {
      setClaimingId(null);
    }
  };

  if (loading) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-10 flex items-center justify-center gap-2 text-xs text-[#64748B]">
        <Loader2 className="w-4 h-4 animate-spin text-[#0755E9]" />
        <span>Calculating verified seller rank & rewards...</span>
      </div>
    );
  }

  if (!data?.summary) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-6 text-xs text-rose-600">
        {error || 'Seller ranking summary unavailable.'}
      </div>
    );
  }

  const { summary, tiers, rewards, rankHistory } = data;
  const activeTier = tiers.find((t) => t.rank === summary.currentRank) || tiers[0];

  return (
    <div className="space-y-6">
      {/* Rank Hero Banner */}
      <div className="rounded-2xl bg-gradient-to-r from-[#071B42] via-[#0B2E6B] to-[#1746A2] text-white p-6 space-y-5 shadow-md">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className="w-14 h-14 rounded-2xl bg-amber-400/20 border border-amber-300/40 text-amber-300 flex items-center justify-center shrink-0">
              <Trophy className="w-7 h-7" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-full bg-white/15 border border-white/20 text-[11px] font-bold uppercase tracking-wider">
                  {isBn ? 'ভেরিফায়েড সেলার র‍্যাংক' : 'Verified Seller Tier'}
                </span>
                <span className="text-[11px] text-blue-200">{summary.storeName}</span>
              </div>
              <h2 className="font-display font-extrabold text-2xl sm:text-3xl mt-1">{summary.currentRank}</h2>
              <p className="text-xs text-blue-100/90 mt-1">
                {summary.nextRank
                  ? isBn
                    ? `পরবর্তী র‍্যাংক (${summary.nextRank.rank}) পেতে আরও ${formatBDT(summary.remainingSalesBdt)} বিক্রয় ও ${summary.remainingOrders}টি ডেলিভারি অর্ডার প্রয়োজন।`
                    : `${formatBDT(summary.remainingSalesBdt)} more verified sales & ${summary.remainingOrders} more delivered orders to reach ${summary.nextRank.rank}.`
                  : isBn
                    ? 'আপনি NEXORA-এর সর্বোচ্চ Diamond Seller পর্যায়ে পৌঁছেছেন!'
                    : 'You have reached NEXORA top Diamond Seller tier!'}
              </p>
            </div>
          </div>

          <div className="text-left sm:text-right bg-white/10 border border-white/15 rounded-xl px-4 py-3">
            <p className="text-[11px] text-blue-200">{isBn ? 'ভেরিফায়েড ডেলিভারি বিক্রয়' : 'Verified Delivered Sales'}</p>
            <p className="font-display font-extrabold text-2xl tabular-nums">{formatBDT(summary.completedSalesBdt)}</p>
            <p className="text-[11px] text-emerald-300 font-semibold tabular-nums">
              {summary.successfulOrders} {isBn ? 'টি সফল অর্ডার' : 'successful orders'}
            </p>
          </div>
        </div>

        {/* Progress Bar */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-blue-100 font-semibold">
              {summary.nextRank ? `Progress toward ${summary.nextRank.rank}` : 'Top Tier Achieved'}
            </span>
            <span className="font-bold tabular-nums">{summary.progressPercent}%</span>
          </div>
          <div className="h-2.5 w-full rounded-full bg-white/15 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-amber-300 to-emerald-400 transition-all duration-500"
              style={{ width: `${Math.max(4, summary.progressPercent)}%` }}
            />
          </div>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs">
          {error}
        </div>
      )}
      {toast && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      {/* Transparent Verified Metrics Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
        {[
          { label: 'Verified Sales', val: formatBDT(summary.completedSalesBdt), note: 'Delivered & paid only' },
          { label: 'Successful Orders', val: String(summary.successfulOrders), note: 'Non-cancelled/returned' },
          {
            label: 'Excluded Orders',
            val: String(summary.cancelledOrders + summary.returnedOrders + summary.fraudExcludedOrders),
            note: `${summary.cancelledOrders} cancel · ${summary.returnedOrders} ret · ${summary.fraudExcludedOrders} fraud`,
          },
          { label: 'Approved Products', val: String(summary.approvedProducts), note: 'Live catalog' },
          { label: 'Store Rating', val: `${summary.avgRating.toFixed(2)} ★`, note: `${summary.reviewCount} reviews` },
          { label: 'Cancellation Rate', val: `${summary.cancellationRate}%`, note: 'Target < 5%' },
          { label: 'Delivery Perf.', val: `${summary.deliveryPerformanceRate}%`, note: `Response: ${summary.responseRate}%` },
        ].map((kpi) => (
          <div
            key={kpi.label}
            className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-3.5"
          >
            <p className="text-[11px] text-[#64748B] dark:text-slate-400">{kpi.label}</p>
            <p className="font-display font-bold text-lg text-[#071B42] dark:text-white mt-1 tabular-nums">
              {kpi.val}
            </p>
            <p className="text-[10px] text-[#64748B] dark:text-slate-400 mt-0.5 truncate">{kpi.note}</p>
          </div>
        ))}
      </div>

      {/* Mystery Box Rewards Section */}
      <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display font-bold text-base text-[#071B42] dark:text-white flex items-center gap-2">
              <Gift className="w-5 h-5 text-[#0755E9]" />
              <span>{isBn ? 'মিস্ট্রি বক্স ও সেলার পুরস্কারসমূহ' : 'Mystery Box Rewards & Milestone Gifts'}</span>
            </h3>
            <p className="text-xs text-[#64748B] dark:text-slate-400 mt-0.5">
              {isBn
                ? 'বিক্রয় মাইলফলক অর্জন করলে অথবা অ্যাডমিন সরাসরি গিফট পাঠালে এখান থেকে ক্লেইম করতে পারবেন।'
                : 'Unlock boxes automatically via verified sales milestones or receive direct special gifts assigned by NEXORA Admin.'}
            </p>
          </div>
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
            <ShieldCheck className="w-4 h-4" />
            <span>Anti-Duplicate Protected</span>
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {rewards.map((rw) => {
            const st = rw.claim_status || 'locked';
            const isEligible = st === 'eligible';
            const isClaimed = st === 'claimed' || st === 'approved' || st === 'distributed';
            const isAdminGift = rw.claim_details?.assignment_source === 'admin_direct' || rw.trigger_type === 'manual_gift';
            return (
              <div
                key={rw.id}
                className={`rounded-2xl border p-4 flex flex-col justify-between gap-4 ${
                  isEligible
                    ? 'border-[#0755E9] bg-[#EFF6FF]/60 dark:bg-slate-800/80'
                    : isClaimed
                      ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20'
                      : 'border-[#E4E7EC] dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800/40'
                }`}
              >
                <div className="flex items-start gap-3.5">
                  <div className="w-16 h-16 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE5F5] dark:border-slate-700 overflow-hidden flex items-center justify-center shrink-0">
                    {rw.image_url ? (
                      <img src={rw.image_url} alt={rw.title} loading="lazy" className="w-full h-full object-cover" />
                    ) : (
                      <Gift className="w-7 h-7 text-[#0755E9]" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-display font-bold text-sm text-[#071B42] dark:text-white">{rw.title}</span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          st === 'distributed' || st === 'approved'
                            ? 'bg-emerald-100 text-emerald-800'
                            : st === 'claimed'
                              ? 'bg-blue-100 text-blue-800'
                              : isEligible
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {st}
                      </span>
                    </div>
                    <p className="text-xs text-[#475467] dark:text-slate-300">{rw.description}</p>
                    <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] text-[#64748B] dark:text-slate-400">
                      {isAdminGift && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-purple-100 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 font-semibold">
                          <Sparkles className="w-3 h-3" />
                          <span>Admin Direct Gift</span>
                        </span>
                      )}
                      {rw.min_sales_bdt > 0 && <span>Min Sales: {formatBDT(rw.min_sales_bdt)}</span>}
                      {rw.min_orders_count > 0 && <span>Min Orders: {rw.min_orders_count}</span>}
                      {rw.required_rank && <span>Rank: {rw.required_rank}</span>}
                    </div>
                  </div>
                </div>

                {isEligible ? (
                  <div className="space-y-2 pt-2 border-t border-[#DCE5F5] dark:border-slate-700">
                    <input
                      value={claimNotes[rw.id] || ''}
                      onChange={(e) => setClaimNotes((prev) => ({ ...prev, [rw.id]: e.target.value }))}
                      placeholder="Optional delivery contact / address note for this reward..."
                      className="w-full px-3 min-h-[36px] rounded-lg border border-[#DCE5F5] dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                    />
                    <button
                      type="button"
                      disabled={claimingId === rw.id}
                      onClick={() => handleClaim(rw.id)}
                      className="w-full min-h-[38px] rounded-xl bg-[#0755E9] hover:bg-[#0645C4] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      {claimingId === rw.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Gift className="w-3.5 h-3.5" />}
                      <span>{isBn ? 'মিস্ট্রি বক্স ক্লেইম করুন' : 'Claim Mystery Box Reward'}</span>
                    </button>
                  </div>
                ) : isClaimed ? (
                  <div className="text-xs text-emerald-700 dark:text-emerald-400 font-semibold flex items-center justify-between pt-2 border-t border-emerald-200 dark:border-emerald-800/50">
                    <span className="inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>
                        {st === 'distributed'
                          ? 'Gift Distributed!'
                          : st === 'approved'
                            ? 'Approved — Dispatching Soon'
                            : 'Claim Submitted — Awaiting Admin Dispatch'}
                      </span>
                    </span>
                    {rw.claim_details?.admin_note && (
                      <span className="text-[11px] text-[#475467] dark:text-slate-300">{rw.claim_details.admin_note}</span>
                    )}
                  </div>
                ) : (
                  <div className="text-[11px] text-[#64748B] dark:text-slate-400 flex items-center gap-1.5 pt-2 border-t border-[#E4E7EC] dark:border-slate-700">
                    <Lock className="w-3.5 h-3.5 shrink-0" />
                    <span>Complete required verified sales & orders milestone to unlock this Mystery Box.</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* 5-Tier Seller Rank Roadmap */}
      <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
        <h3 className="font-display font-bold text-base text-[#071B42] dark:text-white flex items-center gap-2">
          <Award className="w-5 h-5 text-[#0755E9]" />
          <span>{isBn ? 'সেলার র‍্যাংকিং লেভেলসমূহ' : 'NEXORA 5-Tier Seller Rank Ladder'}</span>
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {tiers.map((tier) => {
            const unlocked = tier.level <= activeTier.level;
            const isCurrent = tier.rank === activeTier.rank;
            return (
              <div
                key={tier.rank}
                className={`rounded-2xl border p-4 space-y-2 ${
                  isCurrent
                    ? 'border-[#0755E9] bg-[#EAF2FF] dark:bg-slate-800 ring-1 ring-[#0755E9]/30'
                    : unlocked
                      ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20'
                      : 'border-[#E4E7EC] dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800/40 opacity-85'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10px] font-bold uppercase text-[#64748B]">Tier {tier.level}</span>
                  {isCurrent && (
                    <span className="px-2 py-0.5 rounded bg-[#0755E9] text-white text-[10px] font-bold">Current</span>
                  )}
                </div>
                <p className="font-display font-bold text-sm text-[#071B42] dark:text-white">{tier.rank}</p>
                <div className="text-[11px] text-[#475467] dark:text-slate-300 space-y-0.5 tabular-nums">
                  <p>Sales: ≥ {formatBDT(tier.minSalesBdt)}</p>
                  <p>Orders: ≥ {tier.minOrders}</p>
                  <p>Rating: ≥ {tier.minRating} ★</p>
                  <p>Max Cancel: ≤ {tier.maxCancellationRate}%</p>
                </div>
                <ul className="pt-2 border-t border-black/5 dark:border-white/10 space-y-1 text-[10px] text-[#334155] dark:text-slate-300">
                  {tier.perks.map((p, i) => (
                    <li key={i} className="flex items-start gap-1">
                      <TrendingUp className="w-3 h-3 text-[#0755E9] shrink-0 mt-0.5" />
                      <span>{p}</span>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      </div>

      {/* Rank History */}
      {rankHistory.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 space-y-3">
          <h3 className="font-display font-bold text-sm text-[#071B42] dark:text-white flex items-center gap-2">
            <History className="w-4 h-4 text-[#0755E9]" />
            <span>Rank Progression History</span>
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#F8FAFC] dark:bg-slate-800 text-[#64748B] border-b border-[#E4E7EC] dark:border-slate-700">
                <tr>
                  <th className="p-2.5">Date</th>
                  <th className="p-2.5">Transition</th>
                  <th className="p-2.5 text-right">Verified Sales</th>
                  <th className="p-2.5 text-right">Orders</th>
                  <th className="p-2.5">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E7EC] dark:divide-slate-800">
                {rankHistory.map((h) => (
                  <tr key={h.id}>
                    <td className="p-2.5 text-[#64748B] tabular-nums">{String(h.created_at || '').slice(0, 10)}</td>
                    <td className="p-2.5 font-semibold text-[#071B42] dark:text-white">
                      {h.previous_rank} → <span className="text-[#0755E9]">{h.new_rank}</span>
                    </td>
                    <td className="p-2.5 text-right tabular-nums">{formatBDT(h.completed_sales_amount)}</td>
                    <td className="p-2.5 text-right tabular-nums">{h.successful_orders_count}</td>
                    <td className="p-2.5 text-[#475467] dark:text-slate-300">{h.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

export default SellerRankRewardsPanel;
