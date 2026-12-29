import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Crown,
  Eye,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import type { PremiumPaymentRequest } from '../types.ts';
import { apiFetch, fetchAuthorizedBlobUrl, formatBDT } from '../lib/api.ts';

interface AdminPremiumResponse {
  requests: PremiumPaymentRequest[];
  stats: {
    total: number;
    pending: number;
    approved: number;
    rejected: number;
    approvedRevenueBdt: number;
  };
}

export function AdminPremiumPaymentsPanel({
  onNotify,
  onReloadAdmin,
}: {
  onNotify: (msg: string) => void;
  onReloadAdmin?: (silent?: boolean) => Promise<void>;
}) {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<AdminPremiumResponse | null>(null);
  const [statusFilter, setStatusFilter] = useState('all');
  const [roleFilter, setRoleFilter] = useState('all');
  const [methodFilter, setMethodFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);
  const [rejectModal, setRejectModal] = useState<{ req: PremiumPaymentRequest; reason: string } | null>(null);
  const [receiptModal, setReceiptModal] = useState<{ title: string; objectUrl: string; loading: boolean; error?: string } | null>(null);

  const loadRequests = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const qs = new URLSearchParams();
        if (statusFilter !== 'all') qs.set('status', statusFilter);
        if (roleFilter !== 'all') qs.set('userRole', roleFilter);
        if (methodFilter !== 'all') qs.set('method', methodFilter);
        if (query.trim()) qs.set('q', query.trim());
        const res = await apiFetch<AdminPremiumResponse>(`/admin/premium/requests?${qs.toString()}`);
        setData(res);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Unable to load premium membership payments.');
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [statusFilter, roleFilter, methodFilter, query, onNotify]
  );

  useEffect(() => {
    loadRequests(false);
  }, [loadRequests]);

  const handleOpenScreenshot = async (url: string, title: string) => {
    setReceiptModal({ title, objectUrl: '', loading: true });
    try {
      const { objectUrl } = await fetchAuthorizedBlobUrl(url);
      setReceiptModal({ title, objectUrl, loading: false });
    } catch (err) {
      setReceiptModal({
        title,
        objectUrl: '',
        loading: false,
        error: err instanceof Error ? err.message : 'Unable to load screenshot.',
      });
    }
  };

  const handleApprove = async (reqItem: PremiumPaymentRequest) => {
    setBusyId(reqItem.id);
    try {
      await apiFetch(`/admin/premium/requests/${reqItem.id}/approve`, { method: 'POST' });
      onNotify(`Approved ${reqItem.request_code} and activated ${reqItem.plan_name} for ${reqItem.user_name || 'user'}.`);
      await loadRequests(true);
      if (onReloadAdmin) await onReloadAdmin(true);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to approve premium payment.');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectModal) return;
    const reason = rejectModal.reason.trim();
    if (reason.length < 4) {
      onNotify('Please provide a clear rejection reason (minimum 4 characters).');
      return;
    }
    setBusyId(rejectModal.req.id);
    try {
      await apiFetch(`/admin/premium/requests/${rejectModal.req.id}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      });
      onNotify(`Rejected ${rejectModal.req.request_code} and notified applicant.`);
      setRejectModal(null);
      await loadRequests(true);
      if (onReloadAdmin) await onReloadAdmin(true);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to reject premium payment.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5 text-xs">
      <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-display font-bold text-base text-[#0B1F3A] dark:text-white flex items-center gap-2">
            <Crown className="w-4 h-4 text-[#0755E9] dark:text-blue-400" />
            <span>Premium Membership Payment Verification Queue</span>
          </h3>
          <p className="text-[#667085] dark:text-slate-400 mt-0.5">
            Verify Customer &amp; Seller bKash, Nagad, and Rocket TrxIDs before activating NEXORA Premium badges &amp; expiry dates.
          </p>
        </div>
        <button
          type="button"
          onClick={() => loadRequests(false)}
          disabled={loading}
          className="px-3.5 py-2 rounded-xl border border-[#E4E7EC] dark:border-slate-700 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {data?.stats && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800">
            <p className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">Pending Review</p>
            <p className="font-display font-bold text-xl text-[#0B1F3A] dark:text-white mt-1 tabular-nums">{data.stats.pending}</p>
          </div>
          <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800">
            <p className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">Approved</p>
            <p className="font-display font-bold text-xl text-[#0B1F3A] dark:text-white mt-1 tabular-nums">{data.stats.approved}</p>
          </div>
          <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800">
            <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">Rejected</p>
            <p className="font-display font-bold text-xl text-[#0B1F3A] dark:text-white mt-1 tabular-nums">{data.stats.rejected}</p>
          </div>
          <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800">
            <p className="text-[11px] font-semibold text-[#1746A2] dark:text-blue-400">Verified Revenue</p>
            <p className="font-display font-bold text-xl text-[#0B1F3A] dark:text-white mt-1 tabular-nums">
              {formatBDT(data.stats.approvedRevenueBdt)}
            </p>
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-4 gap-2.5">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search Code, TrxID, phone, user..."
            className="w-full pl-8 pr-3 py-2 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800"
        >
          <option value="all">All Statuses</option>
          <option value="pending">Pending</option>
          <option value="approved">Approved</option>
          <option value="rejected">Rejected</option>
        </select>
        <select
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value)}
          className="px-3 py-2 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800"
        >
          <option value="all">All Roles (Customer &amp; Seller)</option>
          <option value="customer">Customer</option>
          <option value="seller">Seller</option>
        </select>
        <select
          value={methodFilter}
          onChange={(e) => setMethodFilter(e.target.value)}
          className="px-3 py-2 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800"
        >
          <option value="all">All Methods</option>
          <option value="bkash">bKash</option>
          <option value="nagad">Nagad</option>
          <option value="rocket">Rocket</option>
        </select>
      </div>

      {/* Table */}
      <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl overflow-x-auto">
        {loading ? (
          <div className="p-8 flex items-center justify-center gap-2 text-[#667085]">
            <Loader2 className="w-4 h-4 animate-spin text-[#0755E9]" />
            <span>Loading premium payment requests...</span>
          </div>
        ) : !data || data.requests.length === 0 ? (
          <div className="p-8 text-center text-[#667085] dark:text-slate-400">
            No premium membership payment requests match your filters.
          </div>
        ) : (
          <table className="w-full text-xs text-left">
            <thead className="bg-[#F8FAFC] dark:bg-slate-800 border-b border-[#E4E7EC] dark:border-slate-700 text-[#667085] dark:text-slate-400">
              <tr>
                <th className="p-3.5">Request / Date</th>
                <th className="p-3.5">Account</th>
                <th className="p-3.5">Plan</th>
                <th className="p-3.5">Payment / TrxID</th>
                <th className="p-3.5">Status</th>
                <th className="p-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E7EC] dark:divide-slate-800">
              {data.requests.map((r) => (
                <tr key={r.id} className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/40">
                  <td className="p-3.5">
                    <p className="font-mono font-bold text-[#1746A2] dark:text-blue-400">{r.request_code}</p>
                    <p className="text-[11px] text-[#667085] tabular-nums">{String(r.created_at || '').slice(0, 16).replace('T', ' ')}</p>
                  </td>
                  <td className="p-3.5">
                    <p className="font-semibold text-[#101828] dark:text-white">
                      {r.user_name}{' '}
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] uppercase font-bold">
                        {r.user_role}
                      </span>
                    </p>
                    <p className="text-[11px] text-[#667085]">{r.store_name ? `${r.store_name} · ` : ''}{r.user_email}</p>
                  </td>
                  <td className="p-3.5">
                    <p className="font-semibold text-[#101828] dark:text-white">{r.plan_name}</p>
                    <p className="font-bold text-[#0755E9] dark:text-blue-400 tabular-nums">{formatBDT(r.amount_bdt)}</p>
                  </td>
                  <td className="p-3.5">
                    <p className="font-bold uppercase">{r.payment_method} · <span className="font-mono">{r.trx_id}</span></p>
                    <p className="text-[11px] text-[#667085] font-mono">Sender: {r.sender_number}</p>
                    {r.screenshot_url && (
                      <button
                        type="button"
                        onClick={() => handleOpenScreenshot(r.screenshot_url!, `Premium Proof — ${r.request_code}`)}
                        className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-[#0755E9] hover:underline cursor-pointer"
                      >
                        <Eye className="w-3 h-3" />
                        <span>View Screenshot</span>
                      </button>
                    )}
                  </td>
                  <td className="p-3.5">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                        r.status === 'approved'
                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : r.status === 'rejected'
                            ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                            : 'bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                      }`}
                    >
                      {r.status}
                    </span>
                    {r.rejection_reason && <p className="text-[11px] text-rose-600 mt-1">{r.rejection_reason}</p>}
                    {r.expires_at && r.status === 'approved' && (
                      <p className="text-[11px] text-emerald-700 dark:text-emerald-400 mt-0.5">Exp: {r.expires_at.slice(0, 10)}</p>
                    )}
                  </td>
                  <td className="p-3.5 text-right whitespace-nowrap space-x-1.5">
                    {r.status === 'pending' ? (
                      <>
                        <button
                          type="button"
                          disabled={busyId === r.id}
                          onClick={() => handleApprove(r)}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Approve</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyId === r.id}
                          onClick={() => setRejectModal({ req: r, reason: '' })}
                          className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Reject</span>
                        </button>
                      </>
                    ) : (
                      <span className="text-[11px] text-[#667085] inline-flex items-center gap-1">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>{r.reviewed_by || 'Reviewed'}</span>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Reject Reason Modal */}
      {rejectModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          onClick={() => setRejectModal(null)}
        >
          <form
            onSubmit={handleConfirmReject}
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 rounded-2xl max-w-md w-full p-5 space-y-3 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h4 className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white">
                Reject Premium Payment ({rejectModal.req.request_code})
              </h4>
              <button type="button" onClick={() => setRejectModal(null)} className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#667085] dark:text-slate-400">
              Applicant: <strong>{rejectModal.req.user_name}</strong> · TrxID: <span className="font-mono">{rejectModal.req.trx_id}</span>
            </p>
            <textarea
              required
              minLength={4}
              rows={3}
              value={rejectModal.reason}
              onChange={(e) => setRejectModal({ ...rejectModal, reason: e.target.value })}
              placeholder="Explain why this payment was rejected (e.g., TrxID mismatch, wrong amount)..."
              className="w-full px-3 py-2 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRejectModal(null)} className="px-3.5 py-2 rounded-xl border border-[#E4E7EC] dark:border-slate-700 text-xs font-semibold cursor-pointer">
                Cancel
              </button>
              <button type="submit" disabled={busyId === rejectModal.req.id} className="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-semibold cursor-pointer disabled:opacity-50">
                {busyId === rejectModal.req.id ? 'Rejecting...' : 'Confirm Reject'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Screenshot Preview Modal */}
      {receiptModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          onClick={() => {
            if (receiptModal.objectUrl) URL.revokeObjectURL(receiptModal.objectUrl);
            setReceiptModal(null);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 rounded-2xl max-w-lg w-full overflow-hidden shadow-2xl"
          >
            <div className="px-4 py-3 border-b border-[#E4E7EC] dark:border-slate-800 flex items-center justify-between">
              <h4 className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white">{receiptModal.title}</h4>
              <button
                type="button"
                onClick={() => {
                  if (receiptModal.objectUrl) URL.revokeObjectURL(receiptModal.objectUrl);
                  setReceiptModal(null);
                }}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 flex items-center justify-center min-h-[220px] bg-[#F7F9FD] dark:bg-slate-950">
              {receiptModal.loading ? (
                <p className="text-xs text-[#667085]">Loading protected screenshot...</p>
              ) : receiptModal.error ? (
                <p className="text-xs text-rose-600">{receiptModal.error}</p>
              ) : (
                <img src={receiptModal.objectUrl} alt={receiptModal.title} className="max-h-[70vh] w-auto rounded-lg border border-[#E4E7EC]" />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
