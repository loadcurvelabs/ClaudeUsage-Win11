import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildScenarioSessions,
  formatResetMoment,
  getPresetTokenProfile,
  getStatusFromPercent,
  MODEL_META,
  MODEL_ORDER,
  PLANS,
  SURFACE_META,
  THEMES,
  toLocalDateKey,
} from '../data/plans';
import {
  AlertSettings,
  BreakdownRow,
  ClaudeModel,
  ClaudeSurface,
  DailyActivityPoint,
  DataSource,
  DerivedUsageMetrics,
  ExtraUsage,
  IntensityPreset,
  LiveAccountUsage,
  ModelLimit,
  PaceForecast,
  PlanId,
  ScenarioId,
  ThemeId,
  TokenTelemetry,
  UsageCalibration,
  UsageHistoryPoint,
  UsageSession,
} from '../types/claude';
import type { ClaudeAccountUsageResult } from '../types/desktop';
import { aggregateTokenTelemetry, computeNextWeeklyReset } from '../lib/usageMath';
import { getAccountSyncStatus } from '../lib/accountStatus';
import {
  appendHistoryPoint,
  buildSampleHistory,
  computePace,
  FIVE_HOUR_PACE_WINDOW,
  sanitizeHistory,
  WEEKLY_PACE_WINDOW,
} from '../lib/pace';
import {
  AlertLedger,
  AlertReading,
  evaluateAlerts,
  sanitizeAlertLedger,
  sanitizeAlertSettings,
} from '../lib/alerts';

const STORAGE_KEY = 'win11_claude_usage_widget_v2';
// Written only by the sync leader window, so other windows never overwrite them.
const HISTORY_STORAGE_KEY = 'win11_claude_usage_history_v1';
const ALERT_LEDGER_STORAGE_KEY = 'win11_claude_usage_alert_ledger_v1';
// End of the manual refresh cooldown, shared by every window.
const REFRESH_COOLDOWN_STORAGE_KEY = 'win11_claude_usage_refresh_cooldown_v1';
const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export type SyncIntervalMinutes = 0 | 15 | 30 | 60;

const MANUAL_REFRESH_COOLDOWN_MS = 60_000;
const COARSE_CLOCK_MS = 15_000;

interface PersistedState {
  activePlan: PlanId;
  sessions: UsageSession[];
  weeklyResetAnchorDay: number; // 0-6 (Sun-Sat)
  weeklyResetHour: number; // 0-23
  widgetPosition: 'left' | 'right';
  syncIntervalMinutes: SyncIntervalMinutes;
  lastSyncedAt: number;
  theme: ThemeId;
  calibration: UsageCalibration | null;
  liveAccountUsage: LiveAccountUsage | null;
  /** True when a linked account lost its sign-in (cleared by reconnecting or disconnecting). */
  accountSignedOut: boolean;
  dataSource: DataSource;
  alertSettings: AlertSettings;
}

function isRunningInElectron(): boolean {
  return typeof window !== 'undefined' && Boolean(window.claudeWidgetDesktop?.isElectron);
}

/**
 * In the desktop app every window (taskbar widget, flyout, logger) runs this hook.
 * Only the taskbar widget window, which lives for the whole session, runs the
 * startup and scheduled syncs; the others pick up results through localStorage.
 */
function isSyncLeaderWindow(): boolean {
  if (!isRunningInElectron()) return true;
  return new URLSearchParams(window.location.search).get('mode') === 'widget';
}

function loadInitialState(): PersistedState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      if (
        parsed.activePlan &&
        (parsed.activePlan === 'pro' ||
          parsed.activePlan === 'max_5x' ||
          parsed.activePlan === 'max_20x') &&
        Array.isArray(parsed.sessions)
      ) {
        const validIntervals: SyncIntervalMinutes[] = [0, 15, 30, 60];
        const interval =
          typeof parsed.syncIntervalMinutes === 'number' &&
          validIntervals.includes(parsed.syncIntervalMinutes as SyncIntervalMinutes)
            ? (parsed.syncIntervalMinutes as SyncIntervalMinutes)
            : 15;
        const validThemes: ThemeId[] = ['obsidian', 'terminal', 'arctic', 'daylight'];
        const theme =
          typeof parsed.theme === 'string' && validThemes.includes(parsed.theme as ThemeId)
            ? (parsed.theme as ThemeId)
            : 'obsidian';
        const dataSource: DataSource =
          parsed.dataSource === 'claude-account' ||
          parsed.dataSource === 'local-logs' ||
          parsed.dataSource === 'manual' ||
          parsed.dataSource === 'sample'
            ? parsed.dataSource
            : 'manual';

        return {
          activePlan: parsed.activePlan,
          sessions: parsed.sessions,
          weeklyResetAnchorDay:
            typeof parsed.weeklyResetAnchorDay === 'number' ? parsed.weeklyResetAnchorDay : 4,
          weeklyResetHour: typeof parsed.weeklyResetHour === 'number' ? parsed.weeklyResetHour : 14,
          widgetPosition: parsed.widgetPosition === 'right' ? 'right' : 'left',
          syncIntervalMinutes: interval,
          lastSyncedAt:
            typeof parsed.lastSyncedAt === 'number' ? parsed.lastSyncedAt : Date.now() - 4 * 60_000,
          theme,
          calibration: parsed.calibration ?? null,
          liveAccountUsage: parsed.liveAccountUsage ?? null,
          accountSignedOut: parsed.accountSignedOut === true,
          dataSource,
          alertSettings: sanitizeAlertSettings(parsed.alertSettings),
        };
      }
    }
  } catch {
    // Ignore storage read errors and seed fresh defaults
  }

  // On native Windows 11 Electron desktop, start clean (0% until Claude account / local logs load)
  // rather than seeding fake demo sessions that inflate percentages.
  if (isRunningInElectron()) {
    return {
      activePlan: 'max_5x',
      sessions: [],
      weeklyResetAnchorDay: 4,
      weeklyResetHour: 14,
      widgetPosition: 'left',
      syncIntervalMinutes: 15,
      lastSyncedAt: Date.now(),
      theme: 'obsidian',
      calibration: null,
      liveAccountUsage: null,
      accountSignedOut: false,
      dataSource: 'local-logs',
      alertSettings: sanitizeAlertSettings(null),
    };
  }

  // In web preview mode, seed a realistic balanced sample workload
  return {
    activePlan: 'max_5x',
    sessions: buildScenarioSessions('balanced', 'max_5x'),
    weeklyResetAnchorDay: 4,
    weeklyResetHour: 14,
    widgetPosition: 'left',
    syncIntervalMinutes: 15,
    lastSyncedAt: Date.now() - 3 * 60_000,
    theme: 'obsidian',
    calibration: null,
    liveAccountUsage: null,
    accountSignedOut: false,
    dataSource: 'sample',
    alertSettings: sanitizeAlertSettings(null),
  };
}

function loadHistory(): UsageHistoryPoint[] {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    return raw ? sanitizeHistory(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

function loadAlertLedger(): AlertLedger {
  try {
    const raw = localStorage.getItem(ALERT_LEDGER_STORAGE_KEY);
    return raw ? sanitizeAlertLedger(JSON.parse(raw)) : {};
  } catch {
    return {};
  }
}

function loadRefreshCooldown(): number {
  try {
    const until = Number(localStorage.getItem(REFRESH_COOLDOWN_STORAGE_KEY));
    // A clock change must not leave the button locked for longer than one cooldown.
    return until > 0 && until <= Date.now() + MANUAL_REFRESH_COOLDOWN_MS ? until : 0;
  } catch {
    return 0;
  }
}

/** True while a live reading's reset time has not passed (and it is under 7 days old). */
function isFreshLiveWindow(resetAt: number | null, fetchedAt: number, now: number): boolean {
  return now - fetchedAt < SEVEN_DAYS_MS && (resetAt === null || now < resetAt);
}

export function useClaudeUsage() {
  const [state, setState] = useState<PersistedState>(loadInitialState);
  const [storedHistory, setStoredHistory] = useState<UsageHistoryPoint[]>(loadHistory);
  // Latest live reading, readable from async callbacks without re-creating them.
  const liveAccountUsageRef = useRef<LiveAccountUsage | null>(state.liveAccountUsage);
  liveAccountUsageRef.current = state.liveAccountUsage;
  // Coarse clock (15s + instant bump on state/sync mutations) drives derived metrics,
  // pace regression, and alerts so the always-on taskbar widget never recomputes every second.
  const [coarseNow, setCoarseNow] = useState<number>(() => Date.now());
  // Fine 1s clock is only needed in windows that display second-level countdowns (flyout, logger, web).
  const needsFineClock = !(isRunningInElectron() && isSyncLeaderWindow());
  const [fineNow, setFineNow] = useState<number>(() => Date.now());
  const now = needsFineClock ? fineNow : coarseNow;
  const [lastToast, setLastToast] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  // True while the main process is fetching usage for any window.
  const [isRemoteSyncing, setIsRemoteSyncing] = useState(false);
  const [isConnectingAccount, setIsConnectingAccount] = useState(false);
  const [refreshCooldownUntil, setRefreshCooldownUntil] = useState<number>(loadRefreshCooldown);
  const [refreshPulseKey, setRefreshPulseKey] = useState<number>(0);
  // The exact state object that came from localStorage, which needs no write-back. Compared by
  // identity, so a local change batched with a storage event is still saved.
  const storedStateRef = useRef<PersistedState | null>(null);
  const isFirstPersistRef = useRef(true);

  const triggerRefreshPulse = useCallback(() => {
    const current = Date.now();
    setCoarseNow(current);
    if (needsFineClock) setFineNow(current);
    setRefreshPulseKey((k) => k + 1);
  }, [needsFineClock]);

  const startRefreshCooldown = useCallback((until: number) => {
    setRefreshCooldownUntil(until);
    try {
      localStorage.setItem(REFRESH_COOLDOWN_STORAGE_KEY, String(until));
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const showToast = useCallback((message: string) => {
    setLastToast(message);
    window.setTimeout(() => {
      setLastToast((prev) => (prev === message ? null : prev));
    }, 3200);
  }, []);

  const applyAccountUsageResult = useCallback(
    (result: ClaudeAccountUsageResult, autoSwitchPlan = false) => {
      if (!result.ok || !result.method) return false;

      const live: LiveAccountUsage = {
        method: result.method,
        accountLabel: result.accountLabel || 'Claude Account',
        fiveHourPercent: result.fiveHourPercent ?? null,
        fiveHourResetAt: result.fiveHourResetAt ?? null,
        weeklyPercent: result.weeklyPercent ?? null,
        weeklyResetAt: result.weeklyResetAt ?? null,
        modelLimits: Array.isArray(result.modelLimits) ? result.modelLimits : [],
        extraUsage: result.extraUsage ?? null,
        fetchedAt: result.fetchedAt ?? Date.now(),
      };

      setState((prev) => ({
        ...prev,
        activePlan: autoSwitchPlan && result.detectedPlan ? result.detectedPlan : prev.activePlan,
        liveAccountUsage: live,
        accountSignedOut: false,
        calibration: null,
        lastSyncedAt: Date.now(),
        dataSource: 'claude-account',
      }));
      triggerRefreshPulse();
      return true;
    },
    [triggerRefreshPulse]
  );

  // Read real local Claude Code JSONL logs from disk when running in Electron (zero network pulls)
  const syncLocalLogs = useCallback(
    async (silent = false) => {
      const api = window.claudeWidgetDesktop;
      if (!api?.readLocalLogs) return false;
      try {
        const result = await api.readLocalLogs();
        if (result.rootFound) {
          setState((prev) => {
            // Preserve any manually entered sessions alongside real local Claude Code logs
            const manualSessions = prev.sessions.filter((s) => !s.id.startsWith('local-'));
            const merged = [...result.sessions, ...manualSessions].sort(
              (a, b) => b.timestamp - a.timestamp
            );
            return {
              ...prev,
              sessions: merged,
              lastSyncedAt: Date.now(),
              dataSource: prev.liveAccountUsage ? 'claude-account' : 'local-logs',
            };
          });
          triggerRefreshPulse();
          if (!silent) {
            showToast(
              result.sessions.length > 0
                ? `Synced ${result.sessions.length} local Claude Code entries (${result.filesScanned} files)`
                : 'No Claude Code logs in the last 7 days'
            );
          }
          return true;
        }
      } catch {
        // Ignore local disk read errors
      }
      return false;
    },
    [showToast, triggerRefreshPulse]
  );

  // Fetch exact official percentages from user's locally authorized Claude account (or local Claude Code OAuth)
  const syncAccountUsage = useCallback(
    async (silent = false) => {
      const api = window.claudeWidgetDesktop;
      if (!api?.fetchAccountUsage) return false;
      try {
        const res = await api.fetchAccountUsage();
        if (res.ok) {
          applyAccountUsageResult(res, false);
          if (!silent) {
            const label =
              res.method === 'claude-code-oauth' ? 'Claude Code OAuth' : res.accountLabel || 'Claude';
            showToast(`Synced live usage from ${label}`);
          }
          return true;
        }
        // Nothing was sent, so there is nothing to space out: allow a retry straight away.
        if (res.offline && !silent) startRefreshCooldown(0);
        if (res.signedOut) {
          // No route has a working sign-in: drop the last reading so it is not shown as live.
          const wasLinked = liveAccountUsageRef.current !== null;
          setState((prev) => {
            if (prev.liveAccountUsage === null && (prev.accountSignedOut || !wasLinked)) {
              return prev;
            }
            return {
              ...prev,
              liveAccountUsage: null,
              accountSignedOut: true,
              dataSource: prev.sessions.some((s) => s.id.startsWith('local-'))
                ? 'local-logs'
                : 'manual',
            };
          });
          if (wasLinked) triggerRefreshPulse();
          if (wasLinked || (!silent && res.reason !== 'not-signed-in')) {
            showToast('Signed out of Claude · click Connect Claude Account to reconnect');
          }
          return false;
        }
        if (!silent && res.reason === 'rate-limited') {
          const mins = Math.max(1, Math.ceil((res.retryAfterSec ?? 600) / 60));
          showToast(`Claude rate limit active · backing off for ~${mins}m`);
        } else if (!silent && (res.reason === 'schema-changed' || res.reason === 'invalid-payload')) {
          showToast('Claude changed its usage format · using local logs until the widget is updated');
        } else if (!silent && res.reason === 'network-error') {
          showToast('Could not reach Claude · check your connection');
        }
      } catch {
        // Ignore transient sync errors
      }
      return false;
    },
    [applyAccountUsageResult, showToast, startRefreshCooldown, triggerRefreshPulse]
  );

  const connectClaudeAccount = useCallback(async () => {
    const api = window.claudeWidgetDesktop;
    if (!api?.connectClaudeAccount) {
      showToast('Sign-in runs locally inside the Windows 11 desktop app (.exe)');
      return;
    }
    if (isConnectingAccount) return;
    setIsConnectingAccount(true);
    try {
      const res = await api.connectClaudeAccount();
      if (res.ok) {
        applyAccountUsageResult(res, true);
        void syncLocalLogs(true);
        showToast(`Connected to ${res.accountLabel || 'Claude Account'} · live % synced`);
      } else if (res.reason === 'rate-limited') {
        const mins = Math.max(1, Math.ceil((res.retryAfterSec ?? 600) / 60));
        showToast(`Connected, but Claude rate-limited usage check · retry in ~${mins}m`);
      } else if (res.reason === 'schema-changed' || res.reason === 'invalid-payload') {
        showToast('Signed in, but Claude changed its usage format · calibrate manually for now');
      } else if (res.reason !== 'cancelled' && res.reason !== 'already-open') {
        showToast('Could not verify Claude sign-in · try again or calibrate manually');
      }
    } finally {
      setIsConnectingAccount(false);
    }
  }, [applyAccountUsageResult, isConnectingAccount, showToast, syncLocalLogs]);

  const disconnectClaudeAccount = useCallback(async () => {
    const api = window.claudeWidgetDesktop;
    if (api?.disconnectClaudeAccount) {
      await api.disconnectClaudeAccount();
    }
    setState((prev) => ({
      ...prev,
      liveAccountUsage: null,
      accountSignedOut: false,
      dataSource: prev.sessions.some((s) => s.id.startsWith('local-')) ? 'local-logs' : 'manual',
    }));
    triggerRefreshPulse();
    showToast('Disconnected local Claude account session');
  }, [showToast, triggerRefreshPulse]);

  // On Electron startup, pull local Claude Code logs + authorized account usage once (sync leader only)
  useEffect(() => {
    if (isRunningInElectron() && isSyncLeaderWindow()) {
      void syncLocalLogs(true);
      void syncAccountUsage(true);
    }
  }, [syncAccountUsage, syncLocalLogs]);

  // Mirror the main process's "sync in progress" state so every window shows the spinner
  useEffect(() => {
    const api = window.claudeWidgetDesktop;
    if (!api?.onCommand) return;
    return api.onCommand(({ command, payload }) => {
      if (command === 'sync-state' && payload && typeof payload === 'object') {
        setIsRemoteSyncing(Boolean((payload as { syncing?: boolean }).syncing));
      }
    });
  }, []);

  // Coarse 15-second clock for derived metrics, pace forecasts, and reset alerts (zero data pulls).
  useEffect(() => {
    const id = window.setInterval(() => setCoarseNow(Date.now()), COARSE_CLOCK_MS);
    return () => window.clearInterval(id);
  }, []);

  // Fine 1-second clock ONLY in windows that render live countdowns/clocks, paused while hidden.
  useEffect(() => {
    if (!needsFineClock) return;
    let id: number | null = null;

    const start = () => {
      if (id !== null) return;
      id = window.setInterval(() => setFineNow(Date.now()), 1000);
    };
    const stop = () => {
      if (id === null) return;
      window.clearInterval(id);
      id = null;
    };
    const onVisibilityChange = () => {
      if (document.hidden) {
        stop();
      } else {
        const current = Date.now();
        setFineNow(current);
        setCoarseNow(current);
        start();
      }
    };

    if (!document.hidden) start();
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [needsFineClock]);

  // Conservative scheduled background sync (disabled when syncIntervalMinutes === 0)
  useEffect(() => {
    if (state.syncIntervalMinutes === 0 || !isSyncLeaderWindow()) return;
    const intervalMs = state.syncIntervalMinutes * 60_000;
    const id = window.setInterval(() => {
      if (isRunningInElectron()) {
        void syncLocalLogs(true);
        void syncAccountUsage(true);
      } else {
        setState((prev) => ({ ...prev, lastSyncedAt: Date.now() }));
        triggerRefreshPulse();
      }
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [state.syncIntervalMinutes, syncAccountUsage, syncLocalLogs, triggerRefreshPulse]);

  useEffect(() => {
    if (isFirstPersistRef.current) {
      isFirstPersistRef.current = false;
      try {
        if (localStorage.getItem(STORAGE_KEY) !== null) storedStateRef.current = state;
      } catch {
        // Ignore storage read errors
      }
    }
    if (state === storedStateRef.current) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors
    }
  }, [state]);

  // Keep Electron Widget, Tray Flyout, and Logger windows synchronized in real time
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === HISTORY_STORAGE_KEY) {
        setStoredHistory(loadHistory());
        return;
      }
      if (e.key === REFRESH_COOLDOWN_STORAGE_KEY) {
        setRefreshCooldownUntil(loadRefreshCooldown());
        return;
      }
      if (e.key !== STORAGE_KEY || !e.newValue) return;
      const loaded = loadInitialState();
      storedStateRef.current = loaded;
      setCoarseNow(Date.now());
      setState(loaded);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const setActivePlan = useCallback(
    (planId: PlanId) => {
      setState((prev) => ({ ...prev, activePlan: planId }));
      triggerRefreshPulse();
      showToast(`Switched plan to ${PLANS[planId].name}`);
    },
    [showToast, triggerRefreshPulse]
  );

  const setWidgetPosition = useCallback((widgetPosition: 'left' | 'right') => {
    setState((prev) => ({ ...prev, widgetPosition }));
  }, []);

  const setTheme = useCallback(
    (theme: ThemeId) => {
      setState((prev) => ({ ...prev, theme }));
      showToast(`Applied ${THEMES[theme].name} theme`);
    },
    [showToast]
  );

  const setSyncIntervalMinutes = useCallback(
    (syncIntervalMinutes: SyncIntervalMinutes) => {
      setState((prev) => ({ ...prev, syncIntervalMinutes }));
      showToast(
        syncIntervalMinutes === 0
          ? 'Usage sync set to Manual only (zero background pulls)'
          : `Auto-sync set to every ${syncIntervalMinutes} min (rate-limit safe)`
      );
    },
    [showToast]
  );

  const setCalibration = useCallback(
    (weeklyPercent: number | null, fiveHourPercent: number | null) => {
      const clamp = (v: number | null) =>
        v === null || Number.isNaN(v) ? null : Math.min(100, Math.max(0, v));
      const cleanWeekly = clamp(weeklyPercent);
      const cleanFiveHour = clamp(fiveHourPercent);

      if (cleanWeekly === null && cleanFiveHour === null) {
        setState((prev) => ({ ...prev, calibration: null }));
        triggerRefreshPulse();
        showToast('Cleared GUI calibration');
        return;
      }

      setState((prev) => ({
        ...prev,
        calibration: {
          weeklyPercent: cleanWeekly,
          fiveHourPercent: cleanFiveHour,
          calibratedAt: Date.now(),
        },
      }));
      triggerRefreshPulse();
      showToast('Calibrated widget to match your Claude GUI %');
    },
    [showToast, triggerRefreshPulse]
  );

  const clearCalibration = useCallback(() => {
    setState((prev) => ({ ...prev, calibration: null }));
    triggerRefreshPulse();
    showToast('Reset to raw token-estimated %');
  }, [showToast, triggerRefreshPulse]);

  const manualSync = useCallback(() => {
    const current = Date.now();
    if (isSyncing) return;
    if (current < refreshCooldownUntil) {
      const waitSec = Math.ceil((refreshCooldownUntil - current) / 1000);
      showToast(`Rate-limit guard active · wait ${waitSec}s before next pull`);
      return;
    }

    setIsSyncing(true);
    startRefreshCooldown(current + MANUAL_REFRESH_COOLDOWN_MS);
    if (isRunningInElectron()) {
      // The main process keeps the spinner visible and coalesces requests across windows.
      void (async () => {
        try {
          const syncedAccount = await syncAccountUsage(false);
          await syncLocalLogs(syncedAccount);
        } finally {
          setIsSyncing(false);
        }
      })();
      return;
    }
    window.setTimeout(() => {
      setState((prev) => ({ ...prev, lastSyncedAt: Date.now() }));
      setIsSyncing(false);
      triggerRefreshPulse();
      showToast('Usage snapshot refreshed (60s cooldown active)');
    }, 850);
  }, [isSyncing, refreshCooldownUntil, showToast, startRefreshCooldown, syncAccountUsage, syncLocalLogs, triggerRefreshPulse]);

  const cooldownRemainingSec = Math.max(0, Math.ceil((refreshCooldownUntil - now) / 1000));
  const nextAutoSyncAt =
    state.syncIntervalMinutes > 0
      ? state.lastSyncedAt + state.syncIntervalMinutes * 60_000
      : null;

  const logSession = useCallback(
    (entry: Omit<UsageSession, 'id' | 'timestamp'> & { timestamp?: number }) => {
      const created: UsageSession = {
        ...entry,
        id: `sess-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: entry.timestamp ?? Date.now(),
      };
      setState((prev) => ({
        ...prev,
        sessions: [created, ...prev.sessions],
        dataSource: prev.dataSource === 'sample' ? 'manual' : prev.dataSource,
      }));
      triggerRefreshPulse();
      showToast(`Logged ${MODEL_META[entry.model].shortLabel} session`);
    },
    [showToast, triggerRefreshPulse]
  );

  const quickLog = useCallback(
    (model: ClaudeModel, surface: ClaudeSurface, intensity: IntensityPreset = 'standard') => {
      const planScale =
        state.activePlan === 'pro' ? 1 : state.activePlan === 'max_5x' ? 4.2 : 12;
      const base = getPresetTokenProfile(model, surface, intensity);
      const note =
        surface === 'code'
          ? `Quick Claude Code turn (${MODEL_META[model].shortLabel})`
          : `Quick ${MODEL_META[model].shortLabel} turn on ${SURFACE_META[surface].shortLabel}`;

      logSession({
        model,
        surface,
        inputTokens: Math.round(base.inputTokens * planScale),
        outputTokens: Math.round(base.outputTokens * planScale),
        cacheReadTokens: Math.round(base.cacheReadTokens * planScale),
        cacheWriteTokens: Math.round(base.cacheWriteTokens * planScale),
        note,
      });
    },
    [logSession, state.activePlan]
  );

  const deleteSession = useCallback(
    (id: string) => {
      setState((prev) => ({
        ...prev,
        sessions: prev.sessions.filter((s) => s.id !== id),
      }));
      triggerRefreshPulse();
      showToast('Session entry removed');
    },
    [showToast, triggerRefreshPulse]
  );

  const clearAllSessions = useCallback(() => {
    setState((prev) => ({
      ...prev,
      sessions: [],
      calibration: null,
      dataSource: prev.liveAccountUsage ? 'claude-account' : 'manual',
    }));
    triggerRefreshPulse();
    showToast('Cleared all logged sessions');
  }, [showToast, triggerRefreshPulse]);

  const applyScenario = useCallback(
    (scenario: ScenarioId) => {
      setState((prev) => ({
        ...prev,
        sessions: buildScenarioSessions(scenario, prev.activePlan),
        calibration: null,
        liveAccountUsage: null,
        accountSignedOut: false,
        dataSource: 'sample',
      }));
      triggerRefreshPulse();
      const labels: Record<ScenarioId, string> = {
        balanced: 'Balanced Developer Day',
        light_morning: 'Light Morning',
        code_sprint: 'Heavy Claude Code Sprint',
        near_limit: 'Near Limit Stress Test',
      };
      showToast(`Loaded "${labels[scenario]}" scenario`);
    },
    [showToast, triggerRefreshPulse]
  );

  const resetFiveHourWindow = useCallback(() => {
    const cutoff = Date.now() - FIVE_HOURS_MS;
    setState((prev) => ({
      ...prev,
      sessions: prev.sessions.filter((s) => s.timestamp < cutoff),
      calibration: prev.calibration
        ? { ...prev.calibration, fiveHourPercent: null }
        : null,
    }));
    triggerRefreshPulse();
    showToast('Cleared sessions inside the active 5-hour window');
  }, [showToast, triggerRefreshPulse]);

  const metrics: DerivedUsageMetrics = useMemo(() => {
    const plan = PLANS[state.activePlan];
    const fiveHourCutoff = coarseNow - FIVE_HOURS_MS;
    const weeklyCutoff = coarseNow - SEVEN_DAYS_MS;

    const weeklySessions = state.sessions.filter((s) => s.timestamp >= weeklyCutoff);
    const fiveHourSessions = plan.hasFiveHourGate
      ? state.sessions.filter((s) => s.timestamp >= fiveHourCutoff)
      : [];

    const todayStart = new Date(coarseNow);
    todayStart.setHours(0, 0, 0, 0);
    const todaySessions = state.sessions.filter((s) => s.timestamp >= todayStart.getTime());

    const weeklyTokens = aggregateTokenTelemetry(weeklySessions, plan.weeklyBudgetUnits);
    const todayTokens = aggregateTokenTelemetry(todaySessions, plan.weeklyBudgetUnits);

    let weeklyPercent = Math.min(
      100,
      (weeklyTokens.effectiveUnits / plan.weeklyBudgetUnits) * 100
    );

    const live = state.liveAccountUsage;
    const hasFreshLiveWeekly =
      live !== null &&
      live.weeklyPercent !== null &&
      coarseNow - live.fetchedAt < SEVEN_DAYS_MS &&
      (!live.weeklyResetAt || coarseNow < live.weeklyResetAt);

    if (hasFreshLiveWeekly && live && live.weeklyPercent !== null) {
      weeklyPercent = live.weeklyPercent;
    }

    // Apply manual GUI weekly calibration baseline ONLY if set after live sync (or when no live sync)
    if (
      state.calibration &&
      state.calibration.weeklyPercent !== null &&
      coarseNow - state.calibration.calibratedAt < SEVEN_DAYS_MS &&
      (!live || state.calibration.calibratedAt > live.fetchedAt)
    ) {
      const postCalSessions = weeklySessions.filter(
        (s) => s.timestamp > state.calibration!.calibratedAt
      );
      const postCalAgg = aggregateTokenTelemetry(postCalSessions, plan.weeklyBudgetUnits);
      const postCalDelta = (postCalAgg.effectiveUnits / plan.weeklyBudgetUnits) * 100;
      weeklyPercent = Math.min(100, state.calibration.weeklyPercent + postCalDelta);
    }

    let fiveHourTokens: TokenTelemetry | null = null;
    let fiveHourPercent: number | null = null;
    let fiveHourResetAt: number | null = null;
    let fiveHourStatusLevel = null;
    let fiveHourStatusLabel = null;

    if (plan.hasFiveHourGate && plan.fiveHourBudgetUnits !== null) {
      fiveHourTokens = aggregateTokenTelemetry(fiveHourSessions, plan.fiveHourBudgetUnits);
      fiveHourPercent = Math.min(
        100,
        (fiveHourTokens.effectiveUnits / plan.fiveHourBudgetUnits) * 100
      );

      const hasFreshLiveFiveHour =
        live !== null &&
        live.fiveHourPercent !== null &&
        coarseNow - live.fetchedAt < FIVE_HOURS_MS &&
        (!live.fiveHourResetAt || coarseNow < live.fiveHourResetAt);

      if (hasFreshLiveFiveHour && live && live.fiveHourPercent !== null) {
        fiveHourPercent = live.fiveHourPercent;
      }

      // Apply user's Claude GUI 5h calibration baseline if set after live sync
      if (
        state.calibration &&
        state.calibration.fiveHourPercent !== null &&
        coarseNow - state.calibration.calibratedAt < FIVE_HOURS_MS &&
        (!live || state.calibration.calibratedAt > live.fetchedAt)
      ) {
        const postCal5h = fiveHourSessions.filter(
          (s) => s.timestamp > state.calibration!.calibratedAt
        );
        const postCal5hAgg = aggregateTokenTelemetry(postCal5h, plan.fiveHourBudgetUnits);
        const delta5h = (postCal5hAgg.effectiveUnits / plan.fiveHourBudgetUnits) * 100;
        fiveHourPercent = Math.min(100, state.calibration.fiveHourPercent + delta5h);
      }

      const fiveHourStatus = getStatusFromPercent(fiveHourPercent);
      fiveHourStatusLevel = fiveHourStatus.level;
      fiveHourStatusLabel = fiveHourStatus.label;

      if (hasFreshLiveFiveHour && live && live.fiveHourResetAt) {
        fiveHourResetAt = live.fiveHourResetAt;
      } else if (fiveHourSessions.length > 0) {
        const oldestInWindow = Math.min(...fiveHourSessions.map((s) => s.timestamp));
        fiveHourResetAt = oldestInWindow + FIVE_HOURS_MS;
      } else if (
        state.calibration &&
        state.calibration.fiveHourPercent !== null &&
        state.calibration.fiveHourPercent > 0 &&
        coarseNow - state.calibration.calibratedAt < FIVE_HOURS_MS
      ) {
        fiveHourResetAt = state.calibration.calibratedAt + FIVE_HOURS_MS;
      } else {
        fiveHourResetAt = null;
      }
    }

    const weeklyResetAt =
      hasFreshLiveWeekly && live && live.weeklyResetAt
        ? live.weeklyResetAt
        : computeNextWeeklyReset(coarseNow, state.weeklyResetAnchorDay, state.weeklyResetHour);

    const weeklyStatus = getStatusFromPercent(weeklyPercent);

    // Determine primary taskbar display metric:
    // - Max 20x (Ultra): Strictly Weekly % + Daily token usage (no 5h gate exists)
    // - Pro & Max 5x: Active 5h session % (unless Weekly >=70% & higher) + 5h token usage
    let primaryTaskbarPercent = weeklyPercent;
    let primaryTaskbarWindowLabel = `Weekly · ${plan.shortName}`;
    let primaryStatusLevel = weeklyStatus.level;
    let primaryStatusLabel = weeklyStatus.label;
    const taskbarTokenCount =
      plan.hasFiveHourGate && fiveHourTokens
        ? fiveHourTokens.totalTokens
        : todayTokens.totalTokens;
    const taskbarTokenWindowLabel = plan.hasFiveHourGate ? '5h' : 'daily';

    if (plan.hasFiveHourGate && fiveHourPercent !== null) {
      if (weeklyPercent > fiveHourPercent && weeklyPercent >= 70) {
        primaryTaskbarPercent = weeklyPercent;
        primaryTaskbarWindowLabel = `Weekly · ${plan.shortName}`;
        primaryStatusLevel = weeklyStatus.level;
        primaryStatusLabel = weeklyStatus.label;
      } else {
        primaryTaskbarPercent = fiveHourPercent;
        primaryTaskbarWindowLabel = `5h · ${plan.shortName}`;
        primaryStatusLevel = fiveHourStatusLevel ?? 'nominal';
        primaryStatusLabel = fiveHourStatusLabel ?? 'On pace';
      }
    }

    // Breakdown by model (weekly pool)
    const totalWeeklyUnits = weeklyTokens.effectiveUnits;
    const modelBreakdown: BreakdownRow[] = MODEL_ORDER.map((m) => {
      const matching = weeklySessions.filter((s) => s.model === m);
      const agg = aggregateTokenTelemetry(matching, plan.weeklyBudgetUnits);
      return {
        key: m,
        label: MODEL_META[m].shortLabel,
        sharePercent: totalWeeklyUnits > 0 ? (agg.effectiveUnits / totalWeeklyUnits) * 100 : 0,
        effectiveUnits: agg.effectiveUnits,
        totalTokens: agg.totalTokens,
        cacheReadTokens: agg.cacheReadTokens,
        sessionsCount: matching.length,
      };
    });

    // Breakdown by surface (weekly pool)
    const surfaceOrder: ClaudeSurface[] = ['code', 'desktop', 'web'];
    const surfaceBreakdown: BreakdownRow[] = surfaceOrder.map((surf) => {
      const matching = weeklySessions.filter((s) => s.surface === surf);
      const agg = aggregateTokenTelemetry(matching, plan.weeklyBudgetUnits);
      return {
        key: surf,
        label: SURFACE_META[surf].label,
        sharePercent: totalWeeklyUnits > 0 ? (agg.effectiveUnits / totalWeeklyUnits) * 100 : 0,
        effectiveUnits: agg.effectiveUnits,
        totalTokens: agg.totalTokens,
        cacheReadTokens: agg.cacheReadTokens,
        sessionsCount: matching.length,
      };
    });

    // 7-day daily history (oldest -> today, strictly in local timezone)
    const dailyHistory: DailyActivityPoint[] = [];
    const todayDate = new Date(coarseNow);
    todayDate.setHours(0, 0, 0, 0);

    for (let offset = 6; offset >= 0; offset--) {
      const dayStart = new Date(todayDate);
      dayStart.setDate(todayDate.getDate() - offset);
      const startMs = dayStart.getTime();
      const endMs = startMs + 24 * 60 * 60 * 1000;

      const daySessions = state.sessions.filter(
        (s) => s.timestamp >= startMs && s.timestamp < endMs
      );
      const agg = aggregateTokenTelemetry(daySessions, plan.weeklyBudgetUnits);
      const dateKey = toLocalDateKey(dayStart);
      const dayLabel = dayStart.toLocaleDateString(undefined, { weekday: 'short' });

      dailyHistory.push({
        dateKey,
        dayLabel,
        isToday: offset === 0,
        weeklyQuotaPercent: (agg.effectiveUnits / plan.weeklyBudgetUnits) * 100,
        totalTokens: agg.totalTokens,
        cacheReadTokens: agg.cacheReadTokens,
        sessionsCount: daySessions.length,
      });
    }

    // Every limit the account reports beyond 5h and weekly (live readings only).
    const modelLimits: ModelLimit[] =
      live && Array.isArray(live.modelLimits)
        ? live.modelLimits.filter(
            (l) => l.percent !== null && isFreshLiveWindow(l.resetAt, live.fetchedAt, coarseNow)
          )
        : [];
    const extraUsage: ExtraUsage | null =
      live && live.extraUsage && coarseNow - live.fetchedAt < SEVEN_DAYS_MS ? live.extraUsage : null;

    // Usage history: stored readings, or a generated sample in the browser preview.
    const history =
      state.dataSource === 'sample' && !isRunningInElectron()
        ? buildSampleHistory(coarseNow, {
            fiveHour: fiveHourPercent,
            fiveHourResetAt,
            weekly: weeklyPercent,
            weeklyResetAt,
          })
        : storedHistory;

    const fiveHourPace =
      fiveHourPercent !== null
        ? computePace(
            fiveHourPercent,
            fiveHourResetAt,
            coarseNow,
            FIVE_HOUR_PACE_WINDOW,
            history
              .filter((p) => p.fiveHour !== null)
              .map((p) => ({ t: p.t, v: p.fiveHour as number }))
          )
        : null;
    const weeklyPace = computePace(
      weeklyPercent,
      weeklyResetAt,
      coarseNow,
      WEEKLY_PACE_WINDOW,
      history.map((p) => ({ t: p.t, v: p.weekly }))
    );

    // "On pace" for a nominal limit now reflects the real pace against even use.
    const withPace = (
      level: string | null,
      label: string | null,
      pace: PaceForecast | null
    ): string | null => {
      if (level !== 'nominal' || !pace) return label;
      if (pace.state === 'idle') return 'Not started';
      if (pace.state === 'under') return 'Under pace';
      if (pace.state === 'over') return 'Over pace';
      return 'On pace';
    };
    const fiveHourLabelWithPace = withPace(fiveHourStatusLevel, fiveHourStatusLabel, fiveHourPace);
    const weeklyLabelWithPace =
      withPace(weeklyStatus.level, weeklyStatus.label, weeklyPace) ?? weeklyStatus.label;
    primaryStatusLabel = primaryTaskbarWindowLabel.startsWith('5h')
      ? (fiveHourLabelWithPace ?? primaryStatusLabel)
      : weeklyLabelWithPace;

    return {
      plan,
      fiveHourPercent,
      weeklyPercent,
      primaryTaskbarPercent,
      primaryTaskbarWindowLabel,
      taskbarTokenCount,
      taskbarTokenWindowLabel,
      primaryStatusLevel,
      primaryStatusLabel,
      fiveHourStatusLevel,
      fiveHourStatusLabel: fiveHourLabelWithPace,
      weeklyStatusLevel: weeklyStatus.level,
      weeklyStatusLabel: weeklyLabelWithPace,
      fiveHourTokens,
      todayTokens,
      weeklyTokens,
      fiveHourResetAt,
      weeklyResetAt,
      fiveHourSessionCount: fiveHourSessions.length,
      weeklySessionCount: weeklySessions.length,
      modelBreakdown,
      surfaceBreakdown,
      dailyHistory,
      fiveHourPace,
      weeklyPace,
      modelLimits,
      extraUsage,
      history,
    };
  }, [
    coarseNow,
    storedHistory,
    state.dataSource,
    state.activePlan,
    state.calibration,
    state.liveAccountUsage,
    state.sessions,
    state.weeklyResetAnchorDay,
    state.weeklyResetHour,
  ]);

  // Latest metrics for effects that should not re-run on every clock tick.
  const metricsRef = useRef(metrics);
  metricsRef.current = metrics;

  // Record one reading per sync for pace and the history chart (sync leader only).
  const lastRecordedSyncRef = useRef(0);
  const liveFetchedAt = state.liveAccountUsage?.fetchedAt ?? 0;
  useEffect(() => {
    if (!isSyncLeaderWindow() || state.dataSource === 'sample') return;
    const syncAt = Math.max(state.lastSyncedAt, liveFetchedAt);
    const current = Date.now();
    if (syncAt <= lastRecordedSyncRef.current || current - syncAt > 2 * 60_000) return;
    lastRecordedSyncRef.current = syncAt;

    const m = metricsRef.current;
    const live = state.liveAccountUsage;
    const point: UsageHistoryPoint = {
      t: current,
      fiveHour: m.plan.hasFiveHourGate ? m.fiveHourPercent : null,
      fiveHourResetAt: m.plan.hasFiveHourGate ? m.fiveHourResetAt : null,
      weekly: m.weeklyPercent,
      weeklyResetAt: m.weeklyResetAt,
      live: live !== null && current - live.fetchedAt < 2 * 60_000,
    };
    const next = appendHistoryPoint(loadHistory(), point);
    try {
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
    setStoredHistory(next);
  }, [state.lastSyncedAt, liveFetchedAt, state.dataSource, state.liveAccountUsage]);

  // Usage alerts: compare readings with thresholds (sync leader only, desktop app only).
  const alertLedgerRef = useRef<AlertLedger | null>(null);
  const alertLedgerJsonRef = useRef<string>('');
  useEffect(() => {
    const api = window.claudeWidgetDesktop;
    if (!api?.showNotification || !isSyncLeaderWindow() || state.dataSource === 'sample') return;
    if (alertLedgerRef.current === null) {
      alertLedgerRef.current = loadAlertLedger();
      alertLedgerJsonRef.current = JSON.stringify(alertLedgerRef.current);
    }

    const readings: AlertReading[] = [];
    if (metrics.plan.hasFiveHourGate) {
      readings.push({
        id: '5h',
        label: '5-hour limit',
        percent: metrics.fiveHourPercent,
        resetAt: metrics.fiveHourResetAt,
      });
    }
    readings.push({
      id: 'weekly',
      label: 'weekly limit',
      percent: metrics.weeklyPercent,
      resetAt: metrics.weeklyResetAt,
    });
    for (const limit of metrics.modelLimits) {
      readings.push({
        id: limit.key,
        label: `${limit.label} weekly limit`,
        percent: limit.percent,
        resetAt: limit.resetAt,
      });
    }
    if (metrics.extraUsage && metrics.extraUsage.percent !== null) {
      readings.push({
        id: 'extra',
        label: 'Extra Usage',
        percent: metrics.extraUsage.percent,
        resetAt: null,
      });
    }

    const { ledger, notifications } = evaluateAlerts(
      alertLedgerRef.current,
      readings,
      state.alertSettings,
      coarseNow,
      (resetAt) => formatResetMoment(resetAt, coarseNow)
    );
    const serialized = JSON.stringify(ledger);
    if (serialized !== alertLedgerJsonRef.current) {
      alertLedgerRef.current = ledger;
      alertLedgerJsonRef.current = serialized;
      try {
        localStorage.setItem(ALERT_LEDGER_STORAGE_KEY, serialized);
      } catch {
        // Ignore storage quota errors
      }
    }
    for (const n of notifications) {
      api.showNotification({ title: n.title, body: n.body });
    }
  }, [metrics, coarseNow, state.alertSettings, state.dataSource]);

  const setAlertSettings = useCallback((patch: Partial<AlertSettings>) => {
    setState((prev) => ({
      ...prev,
      alertSettings: sanitizeAlertSettings({ ...prev.alertSettings, ...patch }),
    }));
  }, []);

  const sendTestNotification = useCallback(() => {
    const api = window.claudeWidgetDesktop;
    if (!api?.showNotification) {
      showToast('Notifications appear in the Windows desktop app (.exe)');
      return;
    }
    api.showNotification({
      title: 'Claude usage alerts are on',
      body: 'This is how a usage alert will look.',
    });
  }, [showToast]);

  return {
    activePlan: state.activePlan,
    sessions: state.sessions,
    widgetPosition: state.widgetPosition,
    theme: state.theme,
    calibration: state.calibration,
    liveAccountUsage: state.liveAccountUsage,
    accountSignedOut: state.accountSignedOut,
    accountSyncStatus: getAccountSyncStatus(
      state.liveAccountUsage,
      state.accountSignedOut,
      coarseNow,
      state.syncIntervalMinutes
    ),
    dataSource: state.dataSource,
    alertSettings: state.alertSettings,
    setAlertSettings,
    sendTestNotification,
    syncIntervalMinutes: state.syncIntervalMinutes,
    lastSyncedAt: state.lastSyncedAt,
    isSyncing: isSyncing || isRemoteSyncing,
    isConnectingAccount,
    refreshPulseKey,
    cooldownRemainingSec,
    nextAutoSyncAt,
    now,
    metrics,
    lastToast,
    setActivePlan,
    setWidgetPosition,
    setTheme,
    setCalibration,
    clearCalibration,
    syncLocalLogs,
    connectClaudeAccount,
    disconnectClaudeAccount,
    applyAccountUsageResult,
    setSyncIntervalMinutes,
    manualSync,
    logSession,
    quickLog,
    deleteSession,
    clearAllSessions,
    applyScenario,
    resetFiveHourWindow,
  };
}
