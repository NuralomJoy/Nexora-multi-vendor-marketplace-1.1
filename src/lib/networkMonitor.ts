export type NetworkStatus = 'healthy' | 'error' | 'restoring';

export type NetworkErrorReason =
  | 'offline'
  | 'server_unavailable'
  | 'database_unavailable'
  | 'timeout'
  | 'unstable';

export type RecoveryStep =
  | 'idle'
  | 'checking_internet'
  | 'reconnecting_server'
  | 'restoring_experience'
  | 'connected';

export interface NetworkMonitorState {
  status: NetworkStatus;
  reason: NetworkErrorReason | null;
  step: RecoveryStep;
  /** Strictly tied to verified checkpoints: 0 = offline/error, 33 = online, 67 = server reachable, 100 = healthy + restored */
  progress: number;
  internetOk: boolean;
  serverOk: boolean;
  restoredOk: boolean;
  isChecking: boolean;
  autoPaused: boolean;
  retryAttempt: number;
  maxAutoRetries: number;
  manualFeedback: string;
  lastErrorAt: number | null;
  lastRestoredAt: number | null;
}

const MAX_AUTO_RETRIES = 6;
const BACKOFF_SCHEDULE_MS = [3_000, 5_000, 8_000, 12_000, 18_000, 25_000];
const HEALTH_PROBE_TIMEOUT_MS = 7_000;
const RESTORE_HOLD_MS = 750;
const IGNORED_PATH_PREFIXES = ['/api/perf/vitals'];

type StateListener = (state: NetworkMonitorState) => void;
type RecoveryCallback = () => Promise<void> | void;

const INITIAL_STATE: NetworkMonitorState = {
  status: 'healthy',
  reason: null,
  step: 'idle',
  progress: 100,
  internetOk: true,
  serverOk: true,
  restoredOk: true,
  isChecking: false,
  autoPaused: false,
  retryAttempt: 0,
  maxAutoRetries: MAX_AUTO_RETRIES,
  manualFeedback: '',
  lastErrorAt: null,
  lastRestoredAt: null,
};

function isBrowser(): boolean {
  return typeof window !== 'undefined' && typeof navigator !== 'undefined';
}

function getNavigatorOnline(): boolean {
  if (!isBrowser()) return true;
  return navigator.onLine !== false;
}

class NexoraNetworkMonitor {
  private state: NetworkMonitorState = { ...INITIAL_STATE };
  private listeners = new Set<StateListener>();
  private recoveryCallbacks = new Set<RecoveryCallback>();
  private bound = false;
  private inflightProbe: Promise<boolean> | null = null;
  private inflightVerify: Promise<void> | null = null;
  private autoRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private restoreHideTimer: ReturnType<typeof setTimeout> | null = null;
  private verifyDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private consecutiveApiFailures = 0;

  // Bindable listener references so we can clean up if ever needed
  private handleBrowserOffline = () => {
    this.clearTimers();
    this.consecutiveApiFailures += 1;
    this.setState({
      status: 'error',
      reason: 'offline',
      step: 'checking_internet',
      progress: 0,
      internetOk: false,
      serverOk: false,
      restoredOk: false,
      isChecking: false,
      autoPaused: false,
      retryAttempt: 0,
      manualFeedback: '',
      lastErrorAt: Date.now(),
    });
    this.scheduleAutoRetry(2_500);
  };

  private handleBrowserOnline = () => {
    if (this.state.status === 'error') {
      this.setState({
        internetOk: true,
        step: 'reconnecting_server',
        progress: 33,
        autoPaused: false,
        retryAttempt: 0,
        manualFeedback: '',
      });
      void this.retryNow(false);
    }
  };

  private handleVisibilityChange = () => {
    if (typeof document === 'undefined') return;
    if (document.visibilityState === 'visible' && this.state.status === 'error') {
      this.setState({ autoPaused: false });
      void this.retryNow(false);
    } else if (document.visibilityState === 'hidden' && this.autoRetryTimer) {
      clearTimeout(this.autoRetryTimer);
      this.autoRetryTimer = null;
    }
  };

  private handleConnectionChange = () => {
    // Only act when recovering from an actual error; never interrupt healthy browsing.
    if (this.state.status === 'error' && getNavigatorOnline()) {
      this.setState({ autoPaused: false });
      void this.retryNow(false);
    }
  };

  public start(): () => void {
    if (!isBrowser()) return () => {};
    if (!this.bound) {
      this.bound = true;
      window.addEventListener('offline', this.handleBrowserOffline);
      window.addEventListener('online', this.handleBrowserOnline);
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
      const navConn = (navigator as unknown as { connection?: EventTarget }).connection;
      if (navConn && typeof navConn.addEventListener === 'function') {
        navConn.addEventListener('change', this.handleConnectionChange);
      }

      if (!getNavigatorOnline()) {
        this.handleBrowserOffline();
      }
    }

    return () => {
      // Keep singleton alive only when subscribers remain
      if (this.listeners.size === 0 && this.bound) {
        this.bound = false;
        this.clearTimers();
        window.removeEventListener('offline', this.handleBrowserOffline);
        window.removeEventListener('online', this.handleBrowserOnline);
        document.removeEventListener('visibilitychange', this.handleVisibilityChange);
        const navConn = (navigator as unknown as { connection?: EventTarget }).connection;
        if (navConn && typeof navConn.removeEventListener === 'function') {
          navConn.removeEventListener('change', this.handleConnectionChange);
        }
      }
    };
  }

  public getSnapshot = (): NetworkMonitorState => this.state;

  public subscribe = (listener: StateListener): (() => void) => {
    this.listeners.add(listener);
    if (!this.bound) this.start();
    return () => {
      this.listeners.delete(listener);
    };
  };

  public registerRecoveryCallback(cb: RecoveryCallback): () => void {
    this.recoveryCallbacks.add(cb);
    return () => {
      this.recoveryCallbacks.delete(cb);
    };
  }

  private setState(patch: Partial<NetworkMonitorState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) {
      try {
        listener(this.state);
      } catch {
        // isolate subscriber errors
      }
    }
  }

  private clearTimers(): void {
    if (this.autoRetryTimer) {
      clearTimeout(this.autoRetryTimer);
      this.autoRetryTimer = null;
    }
    if (this.restoreHideTimer) {
      clearTimeout(this.restoreHideTimer);
      this.restoreHideTimer = null;
    }
    if (this.verifyDebounceTimer) {
      clearTimeout(this.verifyDebounceTimer);
      this.verifyDebounceTimer = null;
    }
  }

  private shouldIgnorePath(path: string): boolean {
    const clean = String(path || '');
    return IGNORED_PATH_PREFIXES.some((prefix) => clean.startsWith(prefix));
  }

  public reportRequestSuccess(path: string): void {
    if (this.shouldIgnorePath(path)) return;
    this.consecutiveApiFailures = 0;

    // If a non-health API call succeeds while in error state, confirm health quickly and restore.
    if (this.state.status === 'error' && path !== '/api/health' && !this.inflightProbe) {
      void this.retryNow(false);
    }
  }

  public reportRequestFailure(
    path: string,
    info: { code: 'TIMEOUT' | 'ABORTED' | 'NETWORK' | 'HTTP'; status?: number }
  ): void {
    if (!isBrowser()) return;
    if (this.shouldIgnorePath(path)) return;
    if (info.code === 'ABORTED') return;
    if (path === '/api/health') return; // handled by probe itself

    const isNetworkLike =
      info.code === 'NETWORK' ||
      info.code === 'TIMEOUT' ||
      info.status === 502 ||
      info.status === 503 ||
      info.status === 504;

    if (!isNetworkLike) return;

    this.consecutiveApiFailures += 1;

    if (!getNavigatorOnline()) {
      this.enterErrorState('offline', false);
      return;
    }

    const mappedReason: NetworkErrorReason =
      info.code === 'TIMEOUT'
        ? 'timeout'
        : info.status === 503
          ? 'database_unavailable'
          : info.status === 502 || info.status === 504
            ? 'server_unavailable'
            : this.consecutiveApiFailures >= 2
              ? 'unstable'
              : 'server_unavailable';

    if (this.state.status === 'restoring' && this.inflightProbe) {
      return;
    }

    // Already showing error screen: keep it active without stacking duplicate probes
    if (this.state.status === 'error') {
      if (!this.inflightProbe && !this.autoRetryTimer && !this.state.autoPaused) {
        this.scheduleAutoRetry();
      }
      return;
    }

    // Verify with a real /api/health probe before interrupting the user with the full-screen overlay.
    // This eliminates false positives from single transient blips or unrelated app errors.
    if (this.verifyDebounceTimer || this.inflightVerify) return;
    this.verifyDebounceTimer = setTimeout(() => {
      this.verifyDebounceTimer = null;
      this.inflightVerify = this.verifyBackendHealth(mappedReason).finally(() => {
        this.inflightVerify = null;
      });
    }, 350);
  }

  private enterErrorState(reason: NetworkErrorReason, isManual: boolean): void {
    const online = getNavigatorOnline();
    if (this.restoreHideTimer) {
      clearTimeout(this.restoreHideTimer);
      this.restoreHideTimer = null;
    }
    this.setState({
      status: 'error',
      reason: online ? reason : 'offline',
      step: online ? 'reconnecting_server' : 'checking_internet',
      progress: online ? 33 : 0,
      internetOk: online,
      serverOk: false,
      restoredOk: false,
      isChecking: false,
      manualFeedback: isManual
        ? 'Your connection is still unavailable. Please check your internet and try again.'
        : this.state.manualFeedback,
      lastErrorAt: Date.now(),
    });
  }

  private async runHealthProbe(): Promise<{
    online: boolean;
    serverReachable: boolean;
    dbOk: boolean;
    reason: NetworkErrorReason | null;
  }> {
    if (!getNavigatorOnline()) {
      return { online: false, serverReachable: false, dbOk: false, reason: 'offline' };
    }

    const ctrl = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, HEALTH_PROBE_TIMEOUT_MS);

    try {
      const res = await fetch('/api/health', {
        method: 'GET',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
        signal: ctrl.signal,
      });

      if (res.ok) {
        const body = (await res.json().catch(() => ({ ok: true }))) as { ok?: boolean };
        if (body.ok === false) {
          return { online: true, serverReachable: true, dbOk: false, reason: 'database_unavailable' };
        }
        return { online: true, serverReachable: true, dbOk: true, reason: null };
      }

      if (res.status === 503) {
        return { online: true, serverReachable: true, dbOk: false, reason: 'database_unavailable' };
      }
      if (res.status === 502 || res.status === 504) {
        return { online: true, serverReachable: false, dbOk: false, reason: 'server_unavailable' };
      }
      // Other HTTP statuses mean the server itself responded (avoid false-positive network screen)
      return { online: true, serverReachable: true, dbOk: true, reason: null };
    } catch {
      if (!getNavigatorOnline()) {
        return { online: false, serverReachable: false, dbOk: false, reason: 'offline' };
      }
      return {
        online: true,
        serverReachable: false,
        dbOk: false,
        reason: timedOut ? 'timeout' : 'server_unavailable',
      };
    } finally {
      clearTimeout(timer);
    }
  }

  private async verifyBackendHealth(fallbackReason: NetworkErrorReason): Promise<void> {
    const result = await this.runHealthProbe();
    if (result.online && result.serverReachable && result.dbOk) {
      // Backend & DB are actually healthy; do not flash the network error overlay.
      return;
    }
    this.enterErrorState(result.reason || fallbackReason, false);
    this.scheduleAutoRetry();
  }

  private scheduleAutoRetry(explicitDelayMs?: number): void {
    if (this.autoRetryTimer) {
      clearTimeout(this.autoRetryTimer);
      this.autoRetryTimer = null;
    }
    if (!isBrowser()) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

    if (this.state.retryAttempt >= MAX_AUTO_RETRIES) {
      this.setState({ autoPaused: true });
      return;
    }

    const delay =
      explicitDelayMs ??
      BACKOFF_SCHEDULE_MS[Math.min(this.state.retryAttempt, BACKOFF_SCHEDULE_MS.length - 1)];

    this.autoRetryTimer = setTimeout(() => {
      this.autoRetryTimer = null;
      if (this.state.status === 'error') {
        void this.retryNow(false);
      }
    }, delay);
  }

  public retryNow(isManual = true): Promise<boolean> {
    if (this.inflightProbe) {
      return this.inflightProbe;
    }
    if (this.autoRetryTimer) {
      clearTimeout(this.autoRetryTimer);
      this.autoRetryTimer = null;
    }

    const nextAttempt = isManual ? 0 : this.state.retryAttempt + 1;
    const initialOnline = getNavigatorOnline();

    this.setState({
      isChecking: true,
      autoPaused: false,
      retryAttempt: nextAttempt,
      internetOk: initialOnline,
      step: initialOnline ? 'reconnecting_server' : 'checking_internet',
      progress: initialOnline ? 33 : 0,
      manualFeedback: isManual ? '' : this.state.manualFeedback,
    });

    const probePromise = (async (): Promise<boolean> => {
      try {
        const result = await this.runHealthProbe();

        if (!result.online) {
          this.enterErrorState('offline', isManual);
          this.scheduleAutoRetry();
          return false;
        }

        if (!result.serverReachable) {
          this.enterErrorState(result.reason || 'server_unavailable', isManual);
          this.scheduleAutoRetry();
          return false;
        }

        if (!result.dbOk) {
          // Server is reachable (67%), waiting on database / Supabase connectivity
          this.setState({
            status: 'error',
            reason: 'database_unavailable',
            step: 'reconnecting_server',
            progress: 67,
            internetOk: true,
            serverOk: true,
            restoredOk: false,
            isChecking: false,
            manualFeedback: isManual
              ? 'Your connection is still unavailable. Please check your internet and try again.'
              : this.state.manualFeedback,
            lastErrorAt: Date.now(),
          });
          this.scheduleAutoRetry();
          return false;
        }

        // Verified healthy: transition to restoring phase at 67% while safe GET refreshes run
        this.consecutiveApiFailures = 0;
        this.setState({
          status: 'restoring',
          reason: null,
          step: 'restoring_experience',
          progress: 67,
          internetOk: true,
          serverOk: true,
          restoredOk: false,
          isChecking: true,
          manualFeedback: '',
        });

        await Promise.allSettled(
          Array.from(this.recoveryCallbacks).map((cb) => Promise.resolve().then(() => cb()))
        );

        // Verified 100% restored
        this.setState({
          status: 'restoring',
          reason: null,
          step: 'connected',
          progress: 100,
          internetOk: true,
          serverOk: true,
          restoredOk: true,
          isChecking: false,
          autoPaused: false,
          retryAttempt: 0,
          manualFeedback: '',
          lastRestoredAt: Date.now(),
        });

        this.restoreHideTimer = setTimeout(() => {
          this.restoreHideTimer = null;
          this.setState({
            status: 'healthy',
            step: 'idle',
            progress: 100,
          });
        }, RESTORE_HOLD_MS);

        return true;
      } finally {
        this.inflightProbe = null;
      }
    })();

    this.inflightProbe = probePromise;
    return probePromise;
  }
}

export const networkMonitor = new NexoraNetworkMonitor();
