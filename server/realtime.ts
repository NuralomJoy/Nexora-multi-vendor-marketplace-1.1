import type http from 'http';
import { WebSocket, WebSocketServer } from 'ws';
import { db } from './db.ts';
import { loadUserById, parseCookies, SESSION_COOKIE_NAME, verifyToken, type AuthUser } from './auth.ts';

export type RealtimeEventType =
  | 'connected'
  | 'product:created'
  | 'product:updated'
  | 'product:deleted'
  | 'category:changed'
  | 'banner:changed'
  | 'settings:changed'
  | 'store:changed'
  | 'order:changed'
  | 'ai:message';

export interface RealtimeMessage {
  type: RealtimeEventType;
  payload?: Record<string, unknown>;
  timestamp: string;
}

interface ClientMeta {
  ws: WebSocket;
  user: AuthUser | null;
  watchedOrders: Set<string>;
  isAlive: boolean;
  msgCount: number;
  windowStart: number;
}

const clients = new Set<ClientMeta>();
let wss: WebSocketServer | null = null;

function safeSend(ws: WebSocket, data: RealtimeMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(data));
  }
}

export function initRealtimeServer(server: http.Server): void {
  if (wss) return;
  wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });

  wss.on('connection', async (ws, req) => {
    let initialUser: AuthUser | null = null;
    try {
      const url = new URL(req.url || '/ws', 'http://localhost');
      const queryToken = url.searchParams.get('token')?.trim();
      const cookies = parseCookies(req.headers.cookie);
      const cookieToken = cookies[SESSION_COOKIE_NAME];
      const token = queryToken || cookieToken;
      if (token) {
        const payload = await verifyToken(token);
        if (payload) {
          initialUser = await loadUserById(payload.uid, payload.tv ?? 1);
        }
      }
    } catch {
      // ignore malformed URL
    }

    const meta: ClientMeta = {
      ws,
      user: initialUser,
      watchedOrders: new Set(),
      isAlive: true,
      msgCount: 0,
      windowStart: Date.now(),
    };
    clients.add(meta);

    safeSend(ws, {
      type: 'connected',
      payload: { authenticated: Boolean(initialUser), role: initialUser?.role || null },
      timestamp: new Date().toISOString(),
    });

    ws.on('pong', () => {
      meta.isAlive = true;
    });

    ws.on('message', async (raw) => {
      const now = Date.now();
      if (now - meta.windowStart > 10_000) {
        meta.windowStart = now;
        meta.msgCount = 0;
      }
      meta.msgCount += 1;
      if (meta.msgCount > 30) {
        return;
      }

      try {
        const msg = JSON.parse(String(raw)) as {
          type?: string;
          token?: string | null;
          orderNumber?: string;
          phone?: string;
        };

        if (msg.type === 'auth') {
          if (!msg.token) {
            meta.user = null;
            return;
          }
          const payload = await verifyToken(String(msg.token).trim());
          meta.user = payload ? await loadUserById(payload.uid, payload.tv ?? 1) : null;
          return;
        }

        if (msg.type === 'watch_order' && msg.orderNumber && meta.watchedOrders.size < 25) {
          const orderNum = String(msg.orderNumber).trim().toUpperCase();
          const order = await db.get<{ id: number; customer_id: number | null; phone: string }>(
            'SELECT id, customer_id, phone FROM orders WHERE UPPER(order_number) = ?',
            orderNum
          );
          if (!order) return;

          const isOwner = meta.user && (meta.user.role === 'admin' || meta.user.id === order.customer_id);
          const cleanInputPhone = String(msg.phone || '').replace(/\D/g, '');
          const cleanOrderPhone = String(order.phone || '').replace(/\D/g, '');
          const matchLen = cleanInputPhone.length >= 10 ? 10 : Math.min(cleanInputPhone.length, 8);
          const phoneMatches =
            cleanInputPhone.length >= 6 &&
            cleanOrderPhone.length >= matchLen &&
            cleanOrderPhone.endsWith(cleanInputPhone.slice(-matchLen));

          if (isOwner || phoneMatches) {
            meta.watchedOrders.add(orderNum);
          }
        }
      } catch {
        // ignore invalid client frames
      }
    });

    ws.on('close', () => {
      clients.delete(meta);
    });

    ws.on('error', () => {
      clients.delete(meta);
    });
  });

  const heartbeat = setInterval(() => {
    for (const meta of clients) {
      if (!meta.isAlive) {
        meta.ws.terminate();
        clients.delete(meta);
        continue;
      }
      meta.isAlive = false;
      if (meta.ws.readyState === WebSocket.OPEN) {
        meta.ws.ping();
      }
    }
  }, 25000);
  heartbeat.unref();
}

export function broadcastPublicEvent(type: Exclude<RealtimeEventType, 'connected' | 'order:changed' | 'ai:message'>, payload: Record<string, unknown> = {}): void {
  const message: RealtimeMessage = {
    type,
    payload,
    timestamp: new Date().toISOString(),
  };
  for (const meta of clients) {
    safeSend(meta.ws, message);
  }
}

export function broadcastProductEvent(
  type: 'product:created' | 'product:updated' | 'product:deleted',
  payload: Record<string, unknown>,
  options?: { status?: string; storeId?: number }
): void {
  const message: RealtimeMessage = {
    type,
    payload,
    timestamp: new Date().toISOString(),
  };

  const isPendingOnly = type === 'product:created' && options?.status && options.status !== 'approved';

  for (const meta of clients) {
    if (isPendingOnly) {
      const isAdmin = meta.user?.role === 'admin';
      const isOwningSeller = meta.user?.role === 'seller' && options?.storeId && meta.user.storeId === options.storeId;
      if (!isAdmin && !isOwningSeller) continue;
    }
    safeSend(meta.ws, message);
  }
}

export function broadcastOrderChange(details: {
  orderId: number;
  orderNumber: string;
  orderStatus: string;
  paymentStatus: string;
  customerId: number | null;
  storeIds: number[];
}): void {
  const message: RealtimeMessage = {
    type: 'order:changed',
    payload: {
      orderId: details.orderId,
      orderNumber: details.orderNumber,
      orderStatus: details.orderStatus,
      paymentStatus: details.paymentStatus,
    },
    timestamp: new Date().toISOString(),
  };

  const upperNum = details.orderNumber.toUpperCase();
  const storeSet = new Set(details.storeIds);

  for (const meta of clients) {
    const isAdmin = meta.user?.role === 'admin';
    const isCustomer = Boolean(meta.user && details.customerId && meta.user.id === details.customerId);
    const isSeller = Boolean(meta.user?.role === 'seller' && meta.user.storeId && storeSet.has(meta.user.storeId));
    const isWatcher = meta.watchedOrders.has(upperNum);

    if (isAdmin || isCustomer || isSeller || isWatcher) {
      safeSend(meta.ws, message);
    }
  }
}

export function broadcastAiMessage(details: {
  conversationId: number;
  customerId: number | null;
  message: Record<string, unknown>;
  aiPaused?: boolean;
}): void {
  const message: RealtimeMessage = {
    type: 'ai:message',
    payload: {
      conversationId: details.conversationId,
      message: details.message,
      ...(details.aiPaused !== undefined ? { aiPaused: details.aiPaused } : {}),
    },
    timestamp: new Date().toISOString(),
  };
  for (const meta of clients) {
    const isAdmin = meta.user?.role === 'admin';
    const isCustomer = Boolean(meta.user && details.customerId && meta.user.id === details.customerId);
    if (isAdmin || isCustomer) {
      safeSend(meta.ws, message);
    }
  }
}
