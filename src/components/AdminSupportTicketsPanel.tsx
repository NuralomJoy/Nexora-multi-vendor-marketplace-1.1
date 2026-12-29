import React, { useCallback, useEffect, useState } from 'react';
import {
  Eye,
  LifeBuoy,
  Loader2,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  X,
} from 'lucide-react';
import type { SupportTicket, SupportTicketMessage } from '../types.ts';
import { apiFetch, fetchAuthorizedBlobUrl } from '../lib/api.ts';

interface AdminTicketsResponse {
  tickets: SupportTicket[];
  stats: {
    total: number;
    open: number;
    inProgress: number;
    waitingCustomer: number;
    resolved: number;
    sellerTickets: number;
    customerTickets: number;
  };
}

export function AdminSupportTicketsPanel({
  onNotify,
  onReloadAdmin,
}: {
  onNotify: (msg: string) => void;
  onReloadAdmin?: (silent?: boolean) => Promise<void>;
}) {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<AdminTicketsResponse | null>(null);
  const [accountTypeFilter, setAccountTypeFilter] = useState<'all' | 'customer' | 'seller'>('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [query, setQuery] = useState('');

  const [activeTicket, setActiveTicket] = useState<SupportTicket | null>(null);
  const [messages, setMessages] = useState<SupportTicketMessage[]>([]);
  const [threadLoading, setThreadLoading] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [nextStatus, setNextStatus] = useState<SupportTicket['status']>('waiting_customer');
  const [nextPriority, setNextPriority] = useState<'low' | 'medium' | 'high' | 'urgent'>('medium');
  const [sending, setSending] = useState(false);
  const [previewModal, setPreviewModal] = useState<{ title: string; objectUrl: string; loading: boolean; error?: string } | null>(null);

  const loadTickets = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const qs = new URLSearchParams();
        if (accountTypeFilter !== 'all') qs.set('accountType', accountTypeFilter);
        if (statusFilter !== 'all') qs.set('status', statusFilter);
        if (categoryFilter !== 'all') qs.set('category', categoryFilter);
        if (priorityFilter !== 'all') qs.set('priority', priorityFilter);
        if (query.trim()) qs.set('q', query.trim());
        const res = await apiFetch<AdminTicketsResponse>(`/admin/support/tickets?${qs.toString()}`);
        setData(res);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Unable to load support tickets.');
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [accountTypeFilter, statusFilter, categoryFilter, priorityFilter, query, onNotify]
  );

  useEffect(() => {
    loadTickets(false);
  }, [loadTickets]);

  const openTicketThread = async (ticket: SupportTicket) => {
    setActiveTicket(ticket);
    setNextStatus(ticket.status);
    setNextPriority((ticket.priority as 'low' | 'medium' | 'high' | 'urgent') || 'medium');
    setReplyText('');
    setThreadLoading(true);
    try {
      const res = await apiFetch<{ ticket: SupportTicket; messages: SupportTicketMessage[] }>(
        `/support/tickets/${ticket.id}/messages`
      );
      setActiveTicket(res.ticket);
      setMessages(res.messages || []);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load ticket conversation.');
    } finally {
      setThreadLoading(false);
    }
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTicket) return;
    setSending(true);
    try {
      const res = await apiFetch<{ ticket: SupportTicket; messages: SupportTicketMessage[] }>(
        `/support/tickets/${activeTicket.id}/reply`,
        {
          method: 'POST',
          body: JSON.stringify({
            message: replyText.trim(),
            status: nextStatus,
            priority: nextPriority,
          }),
        }
      );
      setActiveTicket(res.ticket);
      setMessages(res.messages || []);
      setReplyText('');
      onNotify(`Ticket ${res.ticket.ticket_code || `#${res.ticket.id}`} updated.`);
      await loadTickets(true);
      if (onReloadAdmin) await onReloadAdmin(true);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update support ticket.');
    } finally {
      setSending(false);
    }
  };

  const handleOpenPreview = async (url: string, title: string) => {
    setPreviewModal({ title, objectUrl: '', loading: true });
    try {
      const { objectUrl } = await fetchAuthorizedBlobUrl(url);
      setPreviewModal({ title, objectUrl, loading: false });
    } catch (err) {
      setPreviewModal({
        title,
        objectUrl: '',
        loading: false,
        error: err instanceof Error ? err.message : 'Unable to load attachment.',
      });
    }
  };

  return (
    <div className="space-y-5 text-xs">
      <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display font-bold text-base text-[#0B1F3A] dark:text-white flex items-center gap-2">
            <LifeBuoy className="w-4 h-4 text-[#0755E9] dark:text-blue-400" />
            <span>Customer &amp; Seller Support Ticket Center</span>
          </h2>
          <p className="text-[#667085] dark:text-slate-400 mt-0.5">
            Manage threaded support conversations from Customers and Sellers, inspect screenshot proofs, and resolve escalations.
          </p>
        </div>
        <button
          type="button"
          onClick={() => loadTickets(false)}
          disabled={loading}
          className="px-3.5 py-2 rounded-xl border border-[#E4E7EC] dark:border-slate-700 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {data?.stats && (
        <div className="grid grid-cols-2 sm:grid-cols-6 gap-3">
          {[
            { label: 'Total', val: data.stats.total, cls: 'text-[#0B1F3A] dark:text-white' },
            { label: 'Open', val: data.stats.open, cls: 'text-amber-600 dark:text-amber-400' },
            { label: 'In Progress', val: data.stats.inProgress, cls: 'text-[#1746A2] dark:text-blue-400' },
            { label: 'Waiting User', val: data.stats.waitingCustomer, cls: 'text-sky-600 dark:text-sky-400' },
            { label: 'Customer', val: data.stats.customerTickets, cls: 'text-emerald-600 dark:text-emerald-400' },
            { label: 'Seller', val: data.stats.sellerTickets, cls: 'text-purple-600 dark:text-purple-400' },
          ].map((k) => (
            <div key={k.label} className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800">
              <p className="text-[11px] text-[#667085] dark:text-slate-400">{k.label}</p>
              <p className={`font-display font-bold text-xl mt-0.5 tabular-nums ${k.cls}`}>{k.val}</p>
            </div>
          ))}
        </div>
      )}

      {/* Filter Bar */}
      <div className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-5 gap-2.5">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search NX-TKT, user, subject..."
            className="w-full pl-8 pr-3 py-2 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800"
          />
        </div>
        <select
          value={accountTypeFilter}
          onChange={(e) => setAccountTypeFilter(e.target.value as 'all' | 'customer' | 'seller')}
          className="px-3 py-2 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800"
        >
          <option value="all">All Accounts</option>
          <option value="customer">Customer Tickets</option>
          <option value="seller">Seller Tickets</option>
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800"
        >
          <option value="all">All Statuses</option>
          <option value="open">Open</option>
          <option value="in_progress">In Progress</option>
          <option value="waiting_customer">Waiting Customer</option>
          <option value="resolved">Resolved</option>
          <option value="closed">Closed</option>
        </select>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="px-3 py-2 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800"
        >
          <option value="all">All Categories</option>
          <option value="Payment">Payment</option>
          <option value="Order">Order</option>
          <option value="Delivery">Delivery</option>
          <option value="Account">Account</option>
          <option value="Seller">Seller</option>
          <option value="Technical Issue">Technical Issue</option>
          <option value="Others">Others</option>
        </select>
        <select
          value={priorityFilter}
          onChange={(e) => setPriorityFilter(e.target.value)}
          className="px-3 py-2 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800"
        >
          <option value="all">All Priorities</option>
          <option value="urgent">Urgent</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>
      </div>

      {/* Master-detail layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-4 space-y-2.5">
          {loading ? (
            <div className="py-10 flex items-center justify-center gap-2 text-[#667085]">
              <Loader2 className="w-4 h-4 animate-spin text-[#0755E9]" />
              <span>Loading tickets...</span>
            </div>
          ) : !data || data.tickets.length === 0 ? (
            <p className="text-center text-[#667085] py-8">No support tickets match your filters.</p>
          ) : (
            <div className="space-y-2 max-h-[580px] overflow-y-auto pr-1">
              {data.tickets.map((tk) => (
                <button
                  key={tk.id}
                  type="button"
                  onClick={() => openTicketThread(tk)}
                  className={`w-full text-left p-3.5 rounded-xl border transition cursor-pointer space-y-1.5 ${
                    activeTicket?.id === tk.id
                      ? 'border-[#0755E9] bg-[#EFF6FF]/60 dark:bg-blue-950/40'
                      : 'border-[#E4E7EC] dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800/70 hover:border-[#0755E9]/40'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono font-bold text-[#0755E9] dark:text-blue-400">
                        {tk.ticket_code || `#${tk.id}`}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                          tk.account_type === 'seller'
                            ? 'bg-purple-100 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300'
                            : 'bg-blue-100 text-[#1746A2] dark:bg-blue-950/60 dark:text-blue-300'
                        }`}
                      >
                        {tk.account_type || 'customer'}
                      </span>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                        tk.status === 'resolved' || tk.status === 'closed'
                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : tk.status === 'waiting_customer'
                            ? 'bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300'
                            : 'bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                      }`}
                    >
                      {tk.status.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <p className="font-semibold text-[#0B1F3A] dark:text-white line-clamp-1">{tk.subject}</p>
                  <div className="flex items-center justify-between text-[11px] text-[#667085] dark:text-slate-400">
                    <span className="truncate">{tk.customer_name} · {tk.category}</span>
                    <span className="inline-flex items-center gap-1 shrink-0">
                      <MessageSquare className="w-3 h-3" />
                      <span>{tk.message_count ?? 1}</span>
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-800 rounded-2xl p-5 flex flex-col min-h-[540px]">
          {!activeTicket ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center text-[#667085] dark:text-slate-400 space-y-2">
              <MessageSquare className="w-8 h-8 text-[#0755E9]/40" />
              <p>Select a Customer or Seller support ticket on the left to inspect its full thread and reply.</p>
            </div>
          ) : (
            <>
              <div className="pb-3 border-b border-[#E4E7EC] dark:border-slate-800 flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-[#0755E9] dark:text-blue-400">
                      {activeTicket.ticket_code || `#${activeTicket.id}`}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-bold uppercase">
                      {activeTicket.account_type || 'customer'} · {activeTicket.category}
                    </span>
                    {activeTicket.source_channel === 'ai_escalation' && (
                      <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">
                        AI Escalation
                      </span>
                    )}
                  </div>
                  <h3 className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white mt-1">
                    {activeTicket.subject}
                  </h3>
                  <p className="text-[11px] text-[#667085] dark:text-slate-400">
                    {activeTicket.customer_name} · {activeTicket.customer_email || 'No email'} {activeTicket.customer_phone ? `· ${activeTicket.customer_phone}` : ''}
                  </p>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto py-3 space-y-2.5 max-h-[360px]">
                {threadLoading ? (
                  <div className="py-10 flex items-center justify-center gap-2 text-[#667085]">
                    <Loader2 className="w-4 h-4 animate-spin text-[#0755E9]" />
                    <span>Loading thread messages...</span>
                  </div>
                ) : (
                  messages.map((m) => {
                    const isStaff = m.sender_role === 'admin';
                    return (
                      <div
                        key={m.id}
                        className={`p-3 rounded-xl border ${
                          isStaff
                            ? 'bg-[#EAF2FF] dark:bg-blue-950/40 border-[#0755E9]/30 ml-6'
                            : 'bg-[#F8FAFC] dark:bg-slate-800 border-[#E4E7EC] dark:border-slate-700 mr-6'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className="font-bold text-[#0B1F3A] dark:text-white">
                            {m.sender_name}{' '}
                            <span className="text-[10px] uppercase text-[#0755E9] dark:text-blue-400">
                              ({m.sender_role})
                            </span>
                          </span>
                          <span className="text-[10px] text-[#667085] tabular-nums">
                            {String(m.created_at || '').slice(0, 16).replace('T', ' ')}
                          </span>
                        </div>
                        <p className="text-[#334155] dark:text-slate-200 whitespace-pre-wrap">{m.message}</p>
                        {m.attachment_url && (
                          <button
                            type="button"
                            onClick={() => handleOpenPreview(m.attachment_url!, `Attachment — ${activeTicket.ticket_code || activeTicket.id}`)}
                            className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-[#0755E9] hover:underline cursor-pointer"
                          >
                            <Eye className="w-3 h-3" />
                            <span>View Screenshot Attachment</span>
                          </button>
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              <form onSubmit={handleSendReply} className="pt-3 border-t border-[#E4E7EC] dark:border-slate-800 space-y-2.5">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-semibold mb-1">Ticket Status</label>
                    <select
                      value={nextStatus}
                      onChange={(e) => setNextStatus(e.target.value as SupportTicket['status'])}
                      className="w-full px-3 py-1.5 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800"
                    >
                      <option value="open">Open</option>
                      <option value="in_progress">In Progress</option>
                      <option value="waiting_customer">Waiting Customer</option>
                      <option value="resolved">Resolved</option>
                      <option value="closed">Closed</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold mb-1">Priority</label>
                    <select
                      value={nextPriority}
                      onChange={(e) => setNextPriority(e.target.value as 'low' | 'medium' | 'high' | 'urgent')}
                      className="w-full px-3 py-1.5 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800"
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                      <option value="urgent">Urgent</option>
                    </select>
                  </div>
                </div>
                <textarea
                  rows={3}
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  placeholder="Write official admin response (notifies customer/seller immediately)..."
                  className="w-full px-3 py-2 rounded-xl border border-[#E4E7EC] dark:border-slate-700 bg-white dark:bg-slate-800"
                />
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={sending}
                    className="px-4 py-2 rounded-xl bg-[#0755E9] hover:bg-[#0645C4] text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{sending ? 'Sending...' : replyText.trim() ? 'Send Reply & Save Status' : 'Update Ticket Status'}</span>
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>

      {previewModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          onClick={() => {
            if (previewModal.objectUrl) URL.revokeObjectURL(previewModal.objectUrl);
            setPreviewModal(null);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-slate-900 border border-[#E4E7EC] dark:border-slate-700 rounded-2xl max-w-lg w-full overflow-hidden shadow-2xl"
          >
            <div className="px-4 py-3 border-b border-[#E4E7EC] dark:border-slate-800 flex items-center justify-between">
              <h4 className="font-display font-bold text-sm text-[#0B1F3A] dark:text-white">{previewModal.title}</h4>
              <button
                type="button"
                onClick={() => {
                  if (previewModal.objectUrl) URL.revokeObjectURL(previewModal.objectUrl);
                  setPreviewModal(null);
                }}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 flex items-center justify-center min-h-[220px] bg-[#F7F9FD] dark:bg-slate-950">
              {previewModal.loading ? (
                <p className="text-xs text-[#667085]">Loading protected attachment...</p>
              ) : previewModal.error ? (
                <p className="text-xs text-rose-600">{previewModal.error}</p>
              ) : (
                <img src={previewModal.objectUrl} alt={previewModal.title} className="max-h-[70vh] w-auto rounded-lg border border-[#E4E7EC]" />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
