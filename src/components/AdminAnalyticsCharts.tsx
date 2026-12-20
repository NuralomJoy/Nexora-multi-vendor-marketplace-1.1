import React, { useMemo, useState } from 'react';
import { formatBDT } from '../lib/api.ts';
import type { AdminAnalyticsResponse } from '../types.ts';

const SPARK_GRADIENTS: Record<'blue' | 'emerald' | 'purple' | 'orange', { top: string; bottom: string }> = {
  blue: { top: '#38BDF8', bottom: '#0066FF' },
  emerald: { top: '#34D399', bottom: '#059669' },
  purple: { top: '#C084FC', bottom: '#7C3AED' },
  orange: { top: '#FBBF24', bottom: '#EA580C' },
};

export function KpiSparkBars({
  values,
  accent,
}: {
  values: number[];
  accent: 'blue' | 'emerald' | 'purple' | 'orange';
}) {
  const safeValues = values.length > 0 ? values.slice(-6) : [0, 0, 0, 0, 0, 0];
  const max = Math.max(...safeValues, 0);
  const { top, bottom } = SPARK_GRADIENTS[accent];

  return (
    <div className="flex items-end gap-1.5 h-10 shrink-0" aria-hidden="true">
      {safeValues.map((val, idx) => {
        const pct = max > 0 ? Math.max(18, Math.round((val / max) * 100)) : 16 + ((idx % 3) * 8);
        const opacity = max > 0 ? 0.55 + ((idx + 1) / safeValues.length) * 0.45 : 0.3;
        return (
          <div
            key={idx}
            className="w-2 rounded-t-sm transition-all duration-300"
            style={{
              height: `${pct}%`,
              opacity,
              background: `linear-gradient(180deg, ${top} 0%, ${bottom} 100%)`,
            }}
          />
        );
      })}
    </div>
  );
}

function buildSmoothPath(points: Array<{ x: number; y: number }>): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  let d = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    const tension = 0.22;
    const cp1x = p1.x + (p2.x - p0.x) * tension;
    const cp1y = p1.y + (p2.y - p0.y) * tension;
    const cp2x = p2.x - (p3.x - p1.x) * tension;
    const cp2y = p2.y - (p3.y - p1.y) * tension;
    d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  return d;
}

function formatCompactBDT(val: number): string {
  if (val >= 1000000) return `${(val / 1000000).toFixed(1)}M`;
  if (val >= 1000) return `${Math.round(val / 1000)}k`;
  return String(Math.round(val));
}

export function SalesOverviewLineChart({
  series,
  loading = false,
  isBn = false,
}: {
  series: AdminAnalyticsResponse['series'];
  loading?: boolean;
  isBn?: boolean;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const width = 760;
  const height = 248;
  const pad = { top: 20, right: 20, bottom: 34, left: 54 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const {
    salesPoints,
    ordersPoints,
    salesPath,
    salesArea,
    ordersPath,
    yTicks,
    xLabels,
    peakSales,
    peakIndex,
  } = useMemo(() => {
    const safeSeries = series.length > 0 ? series : [{ key: 'empty', label: 'No data', sales: 0, orders: 0 }];
    const rawMaxSales = Math.max(...safeSeries.map((s) => s.sales), 0);
    const rawMaxOrders = Math.max(...safeSeries.map((s) => s.orders), 0);
    const maxSales = rawMaxSales > 0 ? Math.ceil((rawMaxSales * 1.15) / 100) * 100 : 1000;
    const maxOrders = rawMaxOrders > 0 ? rawMaxOrders * 1.25 : 10;

    const count = safeSeries.length;
    const stepX = count > 1 ? plotW / (count - 1) : 0;

    const sPts = safeSeries.map((pt, i) => {
      const x = count === 1 ? pad.left + plotW / 2 : pad.left + i * stepX;
      const y = pad.top + plotH - (pt.sales / maxSales) * plotH;
      return { x, y, item: pt };
    });

    const oPts = safeSeries.map((pt, i) => {
      const x = count === 1 ? pad.left + plotW / 2 : pad.left + i * stepX;
      const y = pad.top + plotH - (pt.orders / maxOrders) * (plotH * 0.85);
      return { x, y, item: pt };
    });

    const sPath = buildSmoothPath(sPts);
    const oPath = buildSmoothPath(oPts);
    const firstX = sPts[0]?.x ?? pad.left;
    const lastX = sPts[sPts.length - 1]?.x ?? pad.left + plotW;
    const baseY = pad.top + plotH;
    const sArea = sPath ? `${sPath} L ${lastX.toFixed(2)} ${baseY} L ${firstX.toFixed(2)} ${baseY} Z` : '';

    const ticks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => ({
      y: pad.top + plotH - ratio * plotH,
      label: ratio === 0 ? '0' : formatCompactBDT(maxSales * ratio),
    }));

    const maxLabels = 8;
    const labelStep = Math.max(1, Math.ceil(safeSeries.length / maxLabels));
    const xLbls = sPts
      .map((pt, i) => ({ x: pt.x, label: pt.item.label, show: i % labelStep === 0 || i === sPts.length - 1 }))
      .filter((l) => l.show);

    let pIdx = 0;
    let pVal = -1;
    safeSeries.forEach((s, idx) => {
      if (s.sales >= pVal) {
        pVal = s.sales;
        pIdx = idx;
      }
    });

    return {
      salesPoints: sPts,
      ordersPoints: oPts,
      salesPath: sPath,
      salesArea: sArea,
      ordersPath: oPath,
      yTicks: ticks,
      xLabels: xLbls,
      peakSales: rawMaxSales,
      peakIndex: pIdx,
    };
  }, [series, plotW, plotH, pad.left, pad.top]);

  const activeIdx = hoverIdx !== null && series[hoverIdx] ? hoverIdx : peakIndex;
  const activePoint = series[activeIdx];
  const activeSvgSales = salesPoints[activeIdx];
  const activeSvgOrder = ordersPoints[activeIdx];

  return (
    <div className="relative w-full select-none">
      {loading && (
        <div className="absolute inset-0 z-10 flex items-center justify-center rounded-xl bg-[#050D25]/45 backdrop-blur-xs">
          <div className="h-6 w-6 rounded-full border-2 border-[#0066FF] border-t-transparent animate-spin" />
        </div>
      )}

      {/* Floating Peak / Active Callout Pill */}
      {activePoint && (
        <div className="flex items-center justify-end mb-1.5">
          <div className="inline-flex items-center gap-2 rounded-lg bg-[#050D25]/90 border border-[#00D1FF]/30 px-2.5 py-1 text-[11px] font-bold text-white shadow-[0_0_20px_rgba(0,102,255,0.22)] tabular-nums">
            <span className="text-[#38BDF8]">{activePoint.label}</span>
            <span className="text-white/30">·</span>
            <span>{formatBDT(hoverIdx !== null ? activePoint.sales : peakSales)}</span>
            <span className="text-[#C084FC] font-semibold">
              ({activePoint.orders} {isBn ? 'অর্ডার' : activePoint.orders === 1 ? 'order' : 'orders'})
            </span>
          </div>
        </div>
      )}

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-[230px] sm:h-[250px] overflow-visible"
        role="img"
        aria-label="Sales and orders trend chart"
      >
        <defs>
          <linearGradient id="nxSalesLineGrad" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#00D1FF" />
            <stop offset="55%" stopColor="#0EA5E9" />
            <stop offset="100%" stopColor="#3B82F6" />
          </linearGradient>
          <linearGradient id="nxSalesAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#00A3FF" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#0066FF" stopOpacity="0.01" />
          </linearGradient>
          <linearGradient id="nxOrdersLineGrad" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#818CF8" />
            <stop offset="50%" stopColor="#A855F7" />
            <stop offset="100%" stopColor="#C084FC" />
          </linearGradient>
          <filter id="nxNeonGlow" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="3" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Horizontal dashed grid */}
        {yTicks.map((t, i) => (
          <g key={i}>
            <line
              x1={pad.left}
              y1={t.y}
              x2={width - pad.right}
              y2={t.y}
              stroke="rgba(148, 163, 184, 0.14)"
              strokeDasharray="3 4"
            />
            <text
              x={pad.left - 10}
              y={t.y + 4}
              textAnchor="end"
              className="fill-slate-400 text-[11px] font-medium tabular-nums"
            >
              {t.label}
            </text>
          </g>
        ))}

        {/* Sales Area Fill */}
        {salesArea && <path d={salesArea} fill="url(#nxSalesAreaGrad)" />}

        {/* Orders Purple Curve */}
        {ordersPath && (
          <path
            d={ordersPath}
            fill="none"
            stroke="url(#nxOrdersLineGrad)"
            strokeWidth={2.4}
            strokeLinecap="round"
            filter="url(#nxNeonGlow)"
          />
        )}

        {/* Sales Cyan/Blue Curve */}
        {salesPath && (
          <path
            d={salesPath}
            fill="none"
            stroke="url(#nxSalesLineGrad)"
            strokeWidth={3}
            strokeLinecap="round"
            filter="url(#nxNeonGlow)"
          />
        )}

        {/* Active Vertical Guide Line */}
        {activeSvgSales && (
          <line
            x1={activeSvgSales.x}
            y1={pad.top}
            x2={activeSvgSales.x}
            y2={pad.top + plotH}
            stroke="rgba(56, 189, 248, 0.35)"
            strokeDasharray="4 4"
          />
        )}

        {/* Dots */}
        {ordersPoints.map((pt, i) => {
          const isHot = i === activeIdx;
          return (
            <circle
              key={`o-${i}`}
              cx={pt.x}
              cy={pt.y}
              r={isHot ? 5 : 2.8}
              fill={isHot ? '#E9D5FF' : '#A855F7'}
              stroke="#0B1739"
              strokeWidth={isHot ? 2 : 1.2}
            />
          );
        })}

        {salesPoints.map((pt, i) => {
          const isHot = i === activeIdx;
          return (
            <circle
              key={`s-${i}`}
              cx={pt.x}
              cy={pt.y}
              r={isHot ? 5.5 : 3.2}
              fill={isHot ? '#FFFFFF' : '#38BDF8'}
              stroke="#0066FF"
              strokeWidth={isHot ? 2.5 : 1.5}
            />
          );
        })}

        {/* Active Highlight Ring */}
        {activeSvgOrder && (
          <circle cx={activeSvgOrder.x} cy={activeSvgOrder.y} r={8} fill="rgba(168,85,247,0.18)" />
        )}
        {activeSvgSales && (
          <circle cx={activeSvgSales.x} cy={activeSvgSales.y} r={9} fill="rgba(56,189,248,0.22)" />
        )}

        {/* X Axis Labels */}
        {xLabels.map((l, i) => (
          <text
            key={i}
            x={l.x}
            y={height - 8}
            textAnchor="middle"
            className="fill-slate-400 text-[11px] font-medium"
          >
            {l.label}
          </text>
        ))}

        {/* Invisible Hover Hit Zones */}
        {salesPoints.map((pt, i) => {
          const sliceW = salesPoints.length > 1 ? plotW / salesPoints.length : plotW;
          return (
            <rect
              key={`hit-${i}`}
              x={Math.max(pad.left, pt.x - sliceW / 2)}
              y={pad.top}
              width={sliceW}
              height={plotH}
              fill="transparent"
              className="cursor-crosshair"
              onMouseEnter={() => setHoverIdx(i)}
              onMouseLeave={() => setHoverIdx(null)}
              onClick={() => setHoverIdx(i)}
            />
          );
        })}
      </svg>
    </div>
  );
}

const DONUT_COLORS = ['#0EA5E9', '#EC4899', '#10B981', '#F59E0B', '#8B5CF6'];

export function TopCategoriesDonutChart({
  categories,
  scope,
  isBn = false,
  onSelectCategory,
}: {
  categories: AdminAnalyticsResponse['topCategories'];
  scope: 'period' | 'all_time';
  isBn?: boolean;
  onSelectCategory?: (categoryId: number | null) => void;
}) {
  const [activeIdx, setActiveIdx] = useState<number>(0);

  const safeActiveIdx = activeIdx < categories.length ? activeIdx : 0;
  const activeCat = categories[safeActiveIdx];

  const radius = 56;
  const circumference = 2 * Math.PI * radius;

  const segments = useMemo(() => {
    let offset = 0;
    return categories.map((cat, idx) => {
      const length = (Math.max(0, cat.sharePct) / 100) * circumference;
      const seg = {
        ...cat,
        color: DONUT_COLORS[idx % DONUT_COLORS.length],
        dashArray: `${Math.max(0, length - 1.5)} ${circumference}`,
        dashOffset: -offset,
      };
      offset += length;
      return seg;
    });
  }, [categories, circumference]);

  if (categories.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-10 text-center text-xs text-slate-400">
        <div className="w-28 h-28 rounded-full border-[14px] border-white/10 flex items-center justify-center mb-3">
          <span className="font-display font-bold text-base text-slate-300">0%</span>
        </div>
        <p>{isBn ? 'এখনও কোনো ক্যাটাগরি বিক্রয় রেকর্ড নেই।' : 'No category sales recorded yet.'}</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col sm:flex-row lg:flex-col xl:flex-row items-center gap-5">
      <div className="relative w-36 h-36 shrink-0 flex items-center justify-center">
        <svg viewBox="0 0 148 148" className="w-full h-full -rotate-90" role="img" aria-label="Top categories breakdown">
          <circle
            cx="74"
            cy="74"
            r={radius}
            fill="none"
            stroke="rgba(255,255,255,0.06)"
            strokeWidth="22"
          />
          {segments.map((seg, idx) => {
            const isHovered = idx === safeActiveIdx;
            return (
              <circle
                key={`${seg.name}-${idx}`}
                cx="74"
                cy="74"
                r={radius}
                fill="none"
                stroke={seg.color}
                strokeWidth={isHovered ? 25 : 22}
                strokeDasharray={seg.dashArray}
                strokeDashoffset={seg.dashOffset}
                className="transition-all duration-300 cursor-pointer"
                style={{
                  filter: isHovered ? `drop-shadow(0 0 8px ${seg.color})` : undefined,
                  opacity: activeIdx !== null && !isHovered ? 0.85 : 1,
                }}
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => {
                  setActiveIdx(idx);
                  if (onSelectCategory && seg.categoryId) onSelectCategory(seg.categoryId);
                }}
              />
            );
          })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none text-center px-3">
          <span className="font-display font-extrabold text-xl text-white tabular-nums leading-none">
            {activeCat ? `${activeCat.sharePct}%` : '0%'}
          </span>
          <span className="text-[11px] text-slate-300 mt-1 truncate max-w-[82px]">
            {activeCat?.name || ''}
          </span>
        </div>
      </div>

      <div className="flex-1 w-full space-y-2.5">
        {segments.map((seg, idx) => {
          const isHovered = idx === safeActiveIdx;
          return (
            <button
              key={`${seg.name}-legend-${idx}`}
              type="button"
              onMouseEnter={() => setActiveIdx(idx)}
              onClick={() => {
                setActiveIdx(idx);
                if (onSelectCategory && seg.categoryId) onSelectCategory(seg.categoryId);
              }}
              className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                isHovered ? 'bg-white/10 text-white' : 'text-slate-300 hover:bg-white/5'
              }`}
            >
              <span className="flex items-center gap-2 min-w-0">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: seg.color, boxShadow: `0 0 8px ${seg.color}` }}
                />
                <span className="truncate font-medium">{seg.name}</span>
              </span>
              <span className="font-bold tabular-nums shrink-0 text-white">{seg.sharePct}%</span>
            </button>
          );
        })}
        <p className="text-[10px] text-slate-400 pt-1">
          {scope === 'period'
            ? (isBn ? 'নির্বাচিত সময়কালের বিক্রয় অংশ' : 'Share by category revenue (selected range)')
            : (isBn ? 'সামগ্রিক মার্কেটপ্লেস বিক্রয় অংশ' : 'Overall marketplace category share')}
        </p>
      </div>
    </div>
  );
}
