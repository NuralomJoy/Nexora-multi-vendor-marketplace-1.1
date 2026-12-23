import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  Database,
  Gauge,
  RefreshCw,
  Server,
  ShieldCheck,
  Smartphone,
  Zap,
} from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import type { AppLanguage } from '../lib/i18n.ts';

export interface PerformanceSnapshotPayload {
  uptimeSec: number;
  capturedAt: string;
  environment?: {
    dbDialect?: string;
    compression?: string;
    nodeVersion?: string;
  };
  api: {
    totalRequests: number;
    failedRequests: number;
    avgLatencyMs: number;
    p95LatencyMs: number;
    maxLatencyMs: number;
  };
  database: {
    totalQueries: number;
    failedQueries: number;
    slowQueriesCount: number;
    avgQueryMs: number;
    p95QueryMs: number;
    slowQueries: Array<{
      fingerprint: string;
      count: number;
      avgMs: number;
      maxMs: number;
    }>;
  };
  ai: {
    totalTurns: number;
    cacheHits: number;
    cacheHitRatePct: number;
    failedTurns: number;
    avgFirstTokenMs: number;
    p95FirstTokenMs: number;
    avgTotalMs: number;
    p95TotalMs: number;
    avgTokensPerTurn: number;
  };
  aiHistorical24h?: {
    turns: number;
    cacheHits: number;
    avgLatencyMs: number;
    avgTokens: number;
  } | null;
  webVitals: {
    sampleCount: number;
    fcpMs: number;
    lcpMs: number;
    lcpP75Ms: number;
    ttfbMs: number;
    inpMs: number;
    inpP75Ms: number;
    cls: number;
    pageLoadMs: number;
    networkBreakdown: Record<string, number>;
  };
  slowEndpoints: Array<{
    method: string;
    path: string;
    count: number;
    errors: number;
    avgMs: number;
    p95Ms: number;
    maxMs: number;
  }>;
}

function vitalRatingTone(metric: 'fcp' | 'lcp' | 'inp' | 'cls' | 'ttfb', val: number): string {
  if (!val) return 'text-slate-300';
  if (metric === 'fcp') return val <= 1800 ? 'text-emerald-400' : val <= 3000 ? 'text-amber-300' : 'text-rose-400';
  if (metric === 'lcp') return val <= 2500 ? 'text-emerald-400' : val <= 4000 ? 'text-amber-300' : 'text-rose-400';
  if (metric === 'inp') return val <= 200 ? 'text-emerald-400' : val <= 500 ? 'text-amber-300' : 'text-rose-400';
  if (metric === 'cls') return val <= 0.1 ? 'text-emerald-400' : val <= 0.25 ? 'text-amber-300' : 'text-rose-400';
  return val <= 800 ? 'text-emerald-400' : val <= 1800 ? 'text-amber-300' : 'text-rose-400';
}

export const AdminPerformanceMonitor: React.FC<{
  lang?: AppLanguage;
  onNotify?: (msg: string) => void;
}> = ({ lang = 'en', onNotify }) => {
  const isBn = lang === 'bn';
  const [snapshot, setSnapshot] = useState<PerformanceSnapshotPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadSnapshot = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const res = await apiFetch<PerformanceSnapshotPayload>('/admin/performance');
        setSnapshot(res);
      } catch (err) {
        onNotify?.(err instanceof Error ? err.message : 'Failed to load performance telemetry.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [onNotify]
  );

  useEffect(() => {
    loadSnapshot(false).catch(() => {});
  }, [loadSnapshot]);

  if (loading && !snapshot) {
    return (
      <div className="space-y-4">
        <div className="nx-admin-card p-6 h-24 animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="nx-admin-card p-5 h-32 animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  const s = snapshot;
  const netEntries = Object.entries(s?.webVitals.networkBreakdown || {});

  return (
    <div className="space-y-5 text-slate-100">
      {/* Top Control Header */}
      <div className="nx-admin-card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Activity className="w-5 h-5 text-[#00C8FF]" />
            <h2 className="font-display font-bold text-lg text-white">
              {isBn ? 'রিয়েল-টাইম পারফরম্যান্স মনিটরিং' : 'Performance Monitoring'}
            </h2>
          </div>
          <p className="text-xs text-slate-300">
            {isBn
              ? 'API ল্যাটেন্সি, AI প্রথম-টোকেন গতি, ডাটাবেস কোয়েরি এবং হোমপেজ Web Vitals লাইভ পর্যবেক্ষণ।'
              : 'Live API response times, AI first-token latency, database query performance, and mobile Web Vitals.'}
          </p>
          {s?.environment && (
            <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px] text-slate-400 font-mono">
              <span>DB: {String(s.environment.dbDialect || 'sqlite').toUpperCase()}</span>
              <span>HTTP: {String(s.environment.compression || 'gzip').toUpperCase()}</span>
              <span>Uptime: {Math.floor((s.uptimeSec || 0) / 60)}m {(s.uptimeSec || 0) % 60}s</span>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => loadSnapshot(true)}
          disabled={refreshing}
          className="px-4 py-2 rounded-xl bg-[#0866FF] hover:bg-[#0752D0] text-white text-xs font-semibold inline-flex items-center gap-2 self-start sm:self-auto cursor-pointer disabled:opacity-60 transition-colors"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          <span>{refreshing ? (isBn ? 'রিফ্রেশ হচ্ছে...' : 'Refreshing...') : isBn ? 'ডেটা রিফ্রেশ করুন' : 'Refresh Metrics'}</span>
        </button>
      </div>

      {/* 4 Core KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="nx-admin-card p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="font-semibold">{isBn ? 'গড় API ল্যাটেন্সি' : 'API Latency'}</span>
            <Server className="w-4 h-4 text-[#00C8FF]" />
          </div>
          <p className="font-display font-extrabold text-2xl text-white tabular-nums">
            {s?.api.avgLatencyMs ?? 0} <span className="text-xs font-semibold text-slate-400">ms</span>
          </p>
          <div className="flex items-center justify-between text-[11px] text-slate-300 tabular-nums pt-1 border-t border-white/10">
            <span>P95: {s?.api.p95LatencyMs ?? 0}ms</span>
            <span>Max: {s?.api.maxLatencyMs ?? 0}ms</span>
          </div>
          <p className="text-[11px] text-slate-400 tabular-nums">
            {s?.api.totalRequests ?? 0} req · {s?.api.failedRequests ?? 0} 5xx errors
          </p>
        </div>

        <div className="nx-admin-card p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="font-semibold">{isBn ? 'AI স্পিড ইঞ্জিন' : 'AI Speed Engine'}</span>
            <Bot className="w-4 h-4 text-emerald-400" />
          </div>
          <p className="font-display font-extrabold text-2xl text-white tabular-nums">
            {s?.ai.avgFirstTokenMs ?? 0} <span className="text-xs font-semibold text-slate-400">ms TTFT</span>
          </p>
          <div className="flex items-center justify-between text-[11px] text-slate-300 tabular-nums pt-1 border-t border-white/10">
            <span>Avg Total: {s?.ai.avgTotalMs ?? 0}ms</span>
            <span>Cache: {s?.ai.cacheHitRatePct ?? 0}%</span>
          </div>
          <p className="text-[11px] text-slate-400 tabular-nums">
            {s?.ai.totalTurns ?? 0} turns · {s?.ai.avgTokensPerTurn ?? 0} tok/turn
          </p>
        </div>

        <div className="nx-admin-card p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="font-semibold">{isBn ? 'ডাটাবেস কোয়েরি' : 'Database Latency'}</span>
            <Database className="w-4 h-4 text-violet-400" />
          </div>
          <p className="font-display font-extrabold text-2xl text-white tabular-nums">
            {s?.database.avgQueryMs ?? 0} <span className="text-xs font-semibold text-slate-400">ms</span>
          </p>
          <div className="flex items-center justify-between text-[11px] text-slate-300 tabular-nums pt-1 border-t border-white/10">
            <span>P95: {s?.database.p95QueryMs ?? 0}ms</span>
            <span className={s && s.database.slowQueriesCount > 0 ? 'text-amber-300' : 'text-emerald-400'}>
              Slow: {s?.database.slowQueriesCount ?? 0}
            </span>
          </div>
          <p className="text-[11px] text-slate-400 tabular-nums">
            {s?.database.totalQueries ?? 0} queries · {s?.database.failedQueries ?? 0} failed
          </p>
        </div>

        <div className="nx-admin-card p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="font-semibold">{isBn ? 'হোমপেজ লোড (LCP)' : 'Homepage LCP'}</span>
            <Zap className="w-4 h-4 text-amber-400" />
          </div>
          <p className={`font-display font-extrabold text-2xl tabular-nums ${vitalRatingTone('lcp', s?.webVitals.lcpMs || 0)}`}>
            {s?.webVitals.lcpMs ?? 0} <span className="text-xs font-semibold text-slate-400">ms</span>
          </p>
          <div className="flex items-center justify-between text-[11px] text-slate-300 tabular-nums pt-1 border-t border-white/10">
            <span>FCP: {s?.webVitals.fcpMs ?? 0}ms</span>
            <span>CLS: {s?.webVitals.cls ?? 0}</span>
          </div>
          <p className="text-[11px] text-slate-400 tabular-nums">
            {s?.webVitals.sampleCount ?? 0} browser sessions sampled
          </p>
        </div>
      </div>

      {/* Real Browser Web Vitals + 24h Historical AI Telemetry */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="nx-admin-card p-5 lg:col-span-2 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display font-bold text-sm text-white flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-[#00C8FF]" />
              <span>{isBn ? 'হোমপেজ ও মোবাইল Core Web Vitals' : 'Homepage & Android Mobile Web Vitals'}</span>
            </h3>
            <span className="text-[11px] text-slate-400 tabular-nums">
              {s?.webVitals.sampleCount ?? 0} samples
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3">
            {[
              { label: 'TTFB', val: s?.webVitals.ttfbMs ?? 0, unit: 'ms', cls: vitalRatingTone('ttfb', s?.webVitals.ttfbMs || 0) },
              { label: 'FCP', val: s?.webVitals.fcpMs ?? 0, unit: 'ms', cls: vitalRatingTone('fcp', s?.webVitals.fcpMs || 0) },
              { label: 'LCP (Avg)', val: s?.webVitals.lcpMs ?? 0, unit: 'ms', cls: vitalRatingTone('lcp', s?.webVitals.lcpMs || 0) },
              { label: 'LCP (P75)', val: s?.webVitals.lcpP75Ms ?? 0, unit: 'ms', cls: vitalRatingTone('lcp', s?.webVitals.lcpP75Ms || 0) },
              { label: 'INP (P75)', val: s?.webVitals.inpP75Ms ?? 0, unit: 'ms', cls: vitalRatingTone('inp', s?.webVitals.inpP75Ms || 0) },
              { label: 'CLS', val: s?.webVitals.cls ?? 0, unit: '', cls: vitalRatingTone('cls', s?.webVitals.cls || 0) },
            ].map((item) => (
              <div key={item.label} className="p-3 rounded-xl bg-white/5 border border-white/10 space-y-1">
                <p className="text-[11px] text-slate-400 font-medium">{item.label}</p>
                <p className={`font-display font-bold text-base tabular-nums ${item.cls}`}>
                  {item.val}
                  {item.unit ? <span className="text-[10px] font-normal text-slate-400 ml-0.5">{item.unit}</span> : null}
                </p>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/10 text-xs text-slate-300">
            <span className="tabular-nums">
              Avg Full Load: <strong className="text-white">{s?.webVitals.pageLoadMs ?? 0}ms</strong>
            </span>
            {netEntries.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="text-slate-400">Network mix:</span>
                {netEntries.map(([net, count]) => (
                  <span key={net} className="px-2 py-0.5 rounded bg-white/5 border border-white/10 font-mono uppercase">
                    {net}: {count}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="nx-admin-card p-5 space-y-3">
          <h3 className="font-display font-bold text-sm text-white flex items-center gap-2">
            <Gauge className="w-4 h-4 text-emerald-400" />
            <span>{isBn ? '২৪ ঘণ্টার AI ও ফেইল স্ট্যাটাস' : '24h AI & Reliability Health'}</span>
          </h3>
          <div className="space-y-2.5 text-xs">
            <div className="flex items-center justify-between py-1.5 border-b border-white/10">
              <span className="text-slate-300">24h Persistent AI Turns</span>
              <span className="font-mono font-bold text-white tabular-nums">{s?.aiHistorical24h?.turns ?? 0}</span>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-white/10">
              <span className="text-slate-300">24h Cache Hits</span>
              <span className="font-mono font-bold text-emerald-400 tabular-nums">{s?.aiHistorical24h?.cacheHits ?? 0}</span>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-white/10">
              <span className="text-slate-300">24h Avg Total Latency</span>
              <span className="font-mono font-bold text-white tabular-nums">{s?.aiHistorical24h?.avgLatencyMs ?? 0}ms</span>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-white/10">
              <span className="text-slate-300">Live P95 First-Token</span>
              <span className="font-mono font-bold text-[#00C8FF] tabular-nums">{s?.ai.p95FirstTokenMs ?? 0}ms</span>
            </div>
            <div className="flex items-center justify-between py-1.5">
              <span className="text-slate-300">Failed AI / 5xx API Requests</span>
              <span className="font-mono font-bold text-rose-400 tabular-nums">
                {s?.ai.failedTurns ?? 0} / {s?.api.failedRequests ?? 0}
              </span>
            </div>
          </div>
          <p className="text-[11px] text-slate-400 flex items-center gap-1.5 pt-1">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span>Anonymized timings only — zero API keys or customer PII logged.</span>
          </p>
        </div>
      </div>

      {/* Slow API Endpoints + Slow Queries */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="nx-admin-card p-5 space-y-3">
          <h3 className="font-display font-bold text-sm text-white flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400" />
            <span>{isBn ? 'ধীরগতির API এন্ডপয়েন্ট (P95 অনুযায়ী)' : 'Slowest API Endpoints (by P95)'}</span>
          </h3>
          {!s?.slowEndpoints || s.slowEndpoints.length === 0 ? (
            <p className="text-xs text-slate-400 py-4">No endpoint timing samples recorded in the current worker window yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/10 text-[11px] text-slate-400">
                    <th className="py-2 pr-2 font-semibold">Endpoint</th>
                    <th className="py-2 px-2 font-semibold text-right">Hits</th>
                    <th className="py-2 px-2 font-semibold text-right">Avg</th>
                    <th className="py-2 px-2 font-semibold text-right">P95</th>
                    <th className="py-2 pl-2 font-semibold text-right">Err</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10 tabular-nums">
                  {s.slowEndpoints.map((ep) => (
                    <tr key={`${ep.method}-${ep.path}`}>
                      <td className="py-2 pr-2 font-mono text-[11px] text-slate-200 max-w-[240px] truncate">
                        <span className="text-[#00C8FF] font-semibold mr-1.5">{ep.method}</span>
                        {ep.path}
                      </td>
                      <td className="py-2 px-2 text-right text-slate-300">{ep.count}</td>
                      <td className="py-2 px-2 text-right text-slate-300">{ep.avgMs}ms</td>
                      <td className={`py-2 px-2 text-right font-semibold ${ep.p95Ms > 250 ? 'text-amber-300' : 'text-emerald-400'}`}>
                        {ep.p95Ms}ms
                      </td>
                      <td className={`py-2 pl-2 text-right ${ep.errors > 0 ? 'text-rose-400 font-semibold' : 'text-slate-400'}`}>
                        {ep.errors}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="nx-admin-card p-5 space-y-3">
          <h3 className="font-display font-bold text-sm text-white flex items-center gap-2">
            <Database className="w-4 h-4 text-violet-400" />
            <span>{isBn ? 'স্লো ডাটাবেস কোয়েরি (>= 25ms)' : 'Slow Database Queries (>= 25ms)'}</span>
          </h3>
          {!s?.database.slowQueries || s.database.slowQueries.length === 0 ? (
            <p className="text-xs text-emerald-300 py-4">
              {isBn
                ? 'সব ডাটাবেস কোয়েরি ২৫ মিলিসেকেন্ডের নিচে সম্পন্ন হচ্ছে।'
                : 'Healthy: zero database queries exceeded the 25ms threshold in this window.'}
            </p>
          ) : (
            <div className="space-y-2">
              {s.database.slowQueries.map((q) => (
                <div key={q.fingerprint} className="p-3 rounded-xl bg-white/5 border border-white/10 space-y-1">
                  <p className="font-mono text-[11px] text-slate-200 break-all">{q.fingerprint}</p>
                  <div className="flex items-center gap-4 text-[11px] text-slate-400 tabular-nums">
                    <span>Hits: {q.count}</span>
                    <span>Avg: {q.avgMs}ms</span>
                    <span className="text-amber-300">Max: {q.maxMs}ms</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
