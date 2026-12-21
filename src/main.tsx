import { createRoot } from 'react-dom/client';
import App from './App.tsx';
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

createRoot(document.getElementById('root')!).render(<App />);
