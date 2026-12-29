export type ClientRealtimeEventType =
  | 'connected'
  | 'reconnected'
  | 'product:created'
  | 'product:updated'
  | 'product:deleted'
  | 'category:changed'
  | 'banner:changed'
  | 'settings:changed'
  | 'store:changed'
  | 'order:changed'
  | 'ai:message';

export interface ClientRealtimeMessage {
  type: ClientRealtimeEventType;
  payload?: Record<string, unknown>;
  timestamp: string;
}

type RealtimeListener = (msg: ClientRealtimeMessage) => void;

class NexoraRealtimeClient {
  private ws: WebSocket | null = null;
  private listeners = new Set<RealtimeListener>();
  private token: string | null = null;
  private watchedOrders = new Map<string, string>();
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pollingTimer: ReturnType<typeof setInterval> | null = null;
  private hasConnectedOnce = false;
  private browserListenersBound = false;
  private transportMode: 'unknown' | 'ws' | 'polling' = 'unknown';
  private connecting = false;

  private ensureBrowserListeners() {
    if (typeof window === 'undefined' || this.browserListenersBound) return;
    this.browserListenersBound = true;

    window.addEventListener('online', () => {
      if (this.transportMode === 'polling') {
        this.emitSyncSignal();
        return;
      }
      if (!this.ws || this.ws.readyState === WebSocket.CLOSED) {
        this.reconnectAttempts = 0;
        this.connect();
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.listeners.size > 0 && this.transportMode === 'polling') {
        this.emitSyncSignal();
      }
    });
  }

  private emitSyncSignal(isPollingTick = false) {
    this.dispatch({
      type: 'reconnected',
      payload: { mode: this.transportMode, ...(isPollingTick ? { polling: true } : {}) },
      timestamp: new Date().toISOString(),
    });
  }

  private startPollingMode() {
    this.transportMode = 'polling';
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (!this.hasConnectedOnce) {
      this.hasConnectedOnce = true;
      this.dispatch({
        type: 'connected',
        payload: { mode: 'polling' },
        timestamp: new Date().toISOString(),
      });
    }
    if (!this.pollingTimer) {
      this.pollingTimer = setInterval(() => {
        if (this.listeners.size === 0) return;
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
        this.emitSyncSignal(true);
      }, 60000);
    }
  }

  private async detectTransport(): Promise<'ws' | 'polling'> {
    if (this.transportMode !== 'unknown') {
      return this.transportMode;
    }
    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as { realtime?: string };
        if (data.realtime === 'polling') {
          this.transportMode = 'polling';
          return 'polling';
        }
      }
    } catch {
      // fall through to polling if health check cannot determine ws support
    }
    this.transportMode = 'ws';
    return 'ws';
  }

  public async connect(): Promise<void> {
    if (typeof window === 'undefined' || this.connecting) return;
    this.ensureBrowserListeners();

    if (this.transportMode === 'polling') {
      this.startPollingMode();
      return;
    }
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    this.connecting = true;
    try {
      const mode = await this.detectTransport();
      if (mode === 'polling') {
        this.startPollingMode();
        return;
      }

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsBase = `${proto}//${window.location.host}`;
      const url = `${wsBase}/ws`;

      const socket = new WebSocket(url);
      this.ws = socket;
      let opened = false;

      socket.onopen = () => {
        opened = true;
        const wasReconnect = this.hasConnectedOnce;
        this.hasConnectedOnce = true;
        this.reconnectAttempts = 0;

        if (this.token) {
          this.sendRaw({ type: 'auth', token: this.token });
        }
        for (const [orderNumber, phone] of this.watchedOrders.entries()) {
          this.sendRaw({ type: 'watch_order', orderNumber, phone });
        }

        if (wasReconnect) {
          this.emitSyncSignal();
        }
      };

      socket.onmessage = (event) => {
        try {
          const parsed = JSON.parse(String(event.data)) as ClientRealtimeMessage;
          if (parsed && parsed.type) {
            this.dispatch(parsed);
          }
        } catch {
          // ignore malformed messages
        }
      };

      socket.onclose = () => {
        if (this.ws === socket) {
          this.ws = null;
        }
        // If initial WebSocket handshake failed cleanly (e.g. serverless host without WS), fall back to polling
        if (!opened && !this.hasConnectedOnce) {
          this.startPollingMode();
          return;
        }
        if (this.listeners.size > 0) {
          this.scheduleReconnect();
        }
      };

      socket.onerror = () => {
        // onclose handles reconnect or polling fallback
      };
    } catch {
      this.startPollingMode();
    } finally {
      this.connecting = false;
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer || this.transportMode === 'polling') return;
    const delay = Math.min(15000, 1000 * Math.pow(2, this.reconnectAttempts));
    this.reconnectAttempts += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.listeners.size > 0) {
        void this.connect();
      }
    }, delay);
  }

  private sendRaw(data: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(data));
    }
  }

  private dispatch(msg: ClientRealtimeMessage): void {
    for (const listener of this.listeners) {
      try {
        listener(msg);
      } catch {
        // isolate subscriber errors
      }
    }
  }

  public updateAuth(token: string | null): void {
    this.token = token;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.sendRaw({ type: 'auth', token });
    }
  }

  public watchOrder(orderNumber: string, phone = ''): void {
    const cleanNum = orderNumber.trim().toUpperCase();
    if (!cleanNum) return;
    this.watchedOrders.set(cleanNum, phone.trim());
    void this.connect();
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.sendRaw({ type: 'watch_order', orderNumber: cleanNum, phone: phone.trim() });
    }
  }

  private deferredConnectTimer: ReturnType<typeof setTimeout> | null = null;

  private scheduleInitialConnect(): void {
    if (this.hasConnectedOnce || this.connecting || this.deferredConnectTimer) return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return;
    this.deferredConnectTimer = setTimeout(() => {
      this.deferredConnectTimer = null;
      const run = () => {
        if (this.listeners.size > 0) {
          void this.connect();
        }
      };
      if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
        (window as unknown as { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => void }).requestIdleCallback(run, {
          timeout: 1200,
        });
      } else {
        run();
      }
    }, 2600);
  }

  public subscribe(listener: RealtimeListener): () => void {
    this.listeners.add(listener);
    this.scheduleInitialConnect();
    return () => {
      this.listeners.delete(listener);
    };
  }
}

export const realtimeClient = new NexoraRealtimeClient();

