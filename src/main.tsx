import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { writeCachedBootstrap } from './lib/api.ts';
import './index.css';

// Eager bootstrap preload in external module bundle (complies with strict script-src 'self' CSP)
try {
  const pathName = window.location.pathname;
  if (
    pathName === '/' ||
    pathName.startsWith('/catalog') ||
    pathName.startsWith('/products') ||
    pathName.startsWith('/category') ||
    pathName.startsWith('/product') ||
    pathName.startsWith('/store')
  ) {
    (window as unknown as { __NEXORA_BOOT__?: Promise<unknown> }).__NEXORA_BOOT__ = fetch('/api/bootstrap?includeProducts=1')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && typeof data === 'object') {
          writeCachedBootstrap(data);
        }
        const heroUrl = data?.banners?.[0]?.image_url;
        if (
          typeof heroUrl === 'string' &&
          heroUrl &&
          ((heroUrl.startsWith('/') && !heroUrl.startsWith('//')) ||
            heroUrl.startsWith('https://') ||
            heroUrl.startsWith('http://')) &&
          !document.querySelector('link[data-lcp-preload]')
        ) {
          const link = document.createElement('link');
          link.rel = 'preload';
          link.as = 'image';
          link.href = heroUrl;
          link.setAttribute('fetchpriority', 'high');
          link.setAttribute('data-lcp-preload', '1');
          document.head.appendChild(link);
        }
        return data;
      })
      .catch(() => null);
  }
} catch {
  // Ignore non-browser or restricted storage environments
}

// Non-blocking anonymous Core Web Vitals telemetry (FCP, LCP, CLS, INP, TTFB)
try {
  if (typeof window !== 'undefined' && 'PerformanceObserver' in window) {
    const vitals: {
      fcpMs?: number;
      lcpMs?: number;
      ttfbMs?: number;
      inpMs?: number;
      cls: number;
      pageLoadMs?: number;
      effectiveType?: string;
    } = { cls: 0 };

    let sent = false;
    const conn = (navigator as unknown as { connection?: { effectiveType?: string } }).connection;
    if (conn?.effectiveType) vitals.effectiveType = conn.effectiveType;

    try {
      const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
      if (nav) {
        if (nav.responseStart > 0) vitals.ttfbMs = Math.round(nav.responseStart * 10) / 10;
        if (nav.loadEventEnd > 0) vitals.pageLoadMs = Math.round(nav.loadEventEnd * 10) / 10;
      }
    } catch {
      // ignore navigation timing unavailable
    }

    const observe = (type: string, cb: (list: PerformanceObserverEntryList) => void) => {
      try {
        const po = new PerformanceObserver(cb);
        po.observe({ type, buffered: true } as PerformanceObserverInit);
        return po;
      } catch {
        return null;
      }
    };

    observe('paint', (list) => {
      for (const e of list.getEntries()) {
        if (e.name === 'first-contentful-paint') vitals.fcpMs = Math.round(e.startTime * 10) / 10;
      }
    });
    observe('largest-contentful-paint', (list) => {
      const entries = list.getEntries();
      const last = entries[entries.length - 1];
      if (last) vitals.lcpMs = Math.round(last.startTime * 10) / 10;
    });
    observe('layout-shift', (list) => {
      for (const entry of list.getEntries() as Array<PerformanceEntry & { hadRecentInput?: boolean; value?: number }>) {
        if (!entry.hadRecentInput && typeof entry.value === 'number') {
          vitals.cls = Math.round((vitals.cls + entry.value) * 1000) / 1000;
        }
      }
    });
    observe('event', (list) => {
      for (const entry of list.getEntries() as Array<PerformanceEntry & { duration?: number; interactionId?: number }>) {
        if (entry.interactionId && typeof entry.duration === 'number') {
          vitals.inpMs = Math.max(vitals.inpMs || 0, Math.round(entry.duration));
        }
      }
    });

    const flushVitals = () => {
      if (sent) return;
      if (vitals.fcpMs === undefined && vitals.lcpMs === undefined && vitals.ttfbMs === undefined) return;
      try {
        const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
        if (nav && nav.loadEventEnd > 0 && vitals.pageLoadMs === undefined) {
          vitals.pageLoadMs = Math.round(nav.loadEventEnd * 10) / 10;
        }
      } catch {
        // ignore
      }
      sent = true;
      const body = JSON.stringify(vitals);
      if (navigator.sendBeacon) {
        const blob = new Blob([body], { type: 'application/json' });
        navigator.sendBeacon('/api/perf/vitals', blob);
      } else {
        fetch('/api/perf/vitals', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
          keepalive: true,
        }).catch(() => {});
      }
    };

    window.addEventListener('pagehide', flushVitals, { once: true });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flushVitals();
    });
    setTimeout(flushVitals, 5000);
  }
} catch {
  // Ignore non-browser environments
}

createRoot(document.getElementById('root')!).render(<App />);
