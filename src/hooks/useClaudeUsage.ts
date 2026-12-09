import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  buildScenarioSessions,
  computeSessionUnits,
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
  BreakdownRow,
  ClaudeModel,
  ClaudeSurface,
  DailyActivityPoint,
  DataSource,
  DerivedUsageMetrics,
  IntensityPreset,
  LiveAccountUsage,
  PlanId,
  ScenarioId,
  ThemeId,
  TokenTelemetry,
  UsageCalibration,
  UsageSession,
} from '../types/claude';
import type { ClaudeAccountUsageResult } from '../types/desktop';

const STORAGE_KEY = 'win11_claude_usage_widget_v2';
const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export type SyncIntervalMinutes = 0 | 15 | 30 | 60;

const MANUAL_REFRESH_COOLDOWN_MS = 60_000;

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
  dataSource: DataSource;
}

function isRunningInElectron(): boolean {
  return typeof window !== 'undefined' && Boolean(window.claudeWidgetDesktop?.isElectron);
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
          dataSource,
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
      dataSource: 'local-logs',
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
    dataSource: 'sample',
  };
}

function aggregateTokenTelemetry(
  sessions: UsageSession[],
  budgetUnits: number
): TokenTelemetry {
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  let effectiveUnits = 0;
  let estimatedUnitsSavedByCache = 0;

  for (const s of sessions) {
    inputTokens += s.inputTokens;
    outputTokens += s.outputTokens;
    cacheReadTokens += s.cacheReadTokens;
    cacheWriteTokens += s.cacheWriteTokens;
    const { effectiveUnits: u, savedUnits } = computeSessionUnits(s);
    effectiveUnits += u;
    estimatedUnitsSavedByCache += savedUnits;
  }

  const totalTokens = inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens;
  const cachedTotalTokens = cacheReadTokens + cacheWriteTokens;
  const promptInputPool = inputTokens + cacheReadTokens + cacheWriteTokens;
  const cacheHitRate = promptInputPool > 0 ? (cacheReadTokens / promptInputPool) * 100 : 0;
  const quotaSavedPercent =
    budgetUnits > 0 ? (estimatedUnitsSavedByCache / budgetUnits) * 100 : 0;

  return {
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    totalTokens,
    cachedTotalTokens,
    cacheHitRate,
    effectiveUnits,
    estimatedUnitsSavedByCache,
    quotaSavedPercent,
  };
}

function computeNextWeeklyReset(nowMs: number, anchorDay: number, anchorHour: number): number {
  const d = new Date(nowMs);
  const candidate = new Date(d);
  candidate.setHours(anchorHour, 0, 0, 0);

  const currentDay = candidate.getDay();
  let daysUntil = (anchorDay - currentDay + 7) % 7;
  if (daysUntil === 0 && candidate.getTime() <= nowMs) {
    daysUntil = 7;
  }
  candidate.setDate(candidate.getDate() + daysUntil);
  return candidate.getTime();
}

export function useClaudeUsage() {
  const [state, setState] = useState<PersistedState>(loadInitialState);
  const [now, setNow] = useState<number>(() => Date.now());
  const [lastToast, setLastToast] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isConnectingAccount, setIsConnectingAccount] = useState(false);
  const [refreshCooldownUntil, setRefreshCooldownUntil] = useState<number>(0);
  const [refreshPulseKey, setRefreshPulseKey] = useState<number>(0);

  const triggerRefreshPulse = useCallback(() => {
    setRefreshPulseKey((k) => k + 1);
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
        fetchedAt: result.fetchedAt ?? Date.now(),
      };

      setState((prev) => ({
        ...prev,
        activePlan: autoSwitchPlan && result.detectedPlan ? result.detectedPlan : prev.activePlan,
        liveAccountUsage: live,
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
        if (!silent && res.reason === 'rate-limited') {
          const mins = Math.max(1, Math.ceil((res.retryAfterSec ?? 600) / 60));
          showToast(`Claude rate limit active · backing off for ~${mins}m`);
        } else if (!silent && (res.reason === 'auth-expired' || res.reason === 'oauth-expired')) {
          showToast('Claude session expired · click Connect Claude Account to re-authorize');
        }
      } catch {
        // Ignore transient sync errors
      }
      return false;
    },
    [applyAccountUsageResult, showToast]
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
      dataSource: prev.sessions.some((s) => s.id.startsWith('local-')) ? 'local-logs' : 'manual',
    }));
    triggerRefreshPulse();
    showToast('Disconnected local Claude account session');
  }, [showToast, triggerRefreshPulse]);

  // On Electron startup, automatically pull real local Claude Code logs + authorized account usage once
  useEffect(() => {
    if (isRunningInElectron()) {
      void syncLocalLogs(true);
      void syncAccountUsage(true);
    }
  }, [syncAccountUsage, syncLocalLogs]);

  // Local 1-second clock ONLY updates local UI countdowns & Windows taskbar clock (zero data pulls)
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Conservative scheduled background sync (disabled when syncIntervalMinutes === 0)
  useEffect(() => {
    if (state.syncIntervalMinutes === 0) return;
    const intervalMs = state.syncIntervalMinutes * 60_000;
    const id = window.setInterval(() => {
      if (isRunningInElectron()) {
        void syncLocalLogs(true);
        void syncAccountUsage(true);
      } else {
        setState((prev) => ({ ...prev, lastSyncedAt: Date.now() }));
        setRefreshPulseKey((k) => k + 1);
      }
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [state.syncIntervalMinutes, syncAccountUsage, syncLocalLogs]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors
    }
  }, [state]);

  // Keep Electron Widget, Tray Flyout, and Logger windows synchronized in real time
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== STORAGE_KEY || !e.newValue) return;
      setState(loadInitialState());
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
    setRefreshCooldownUntil(current + MANUAL_REFRESH_COOLDOWN_MS);
    window.setTimeout(() => {
      if (isRunningInElectron()) {
        void (async () => {
          const syncedAccount = await syncAccountUsage(false);
          await syncLocalLogs(syncedAccount);
          setIsSyncing(false);
        })();
      } else {
        setState((prev) => ({ ...prev, lastSyncedAt: Date.now() }));
        setIsSyncing(false);
        triggerRefreshPulse();
        showToast('Usage snapshot refreshed (60s cooldown active)');
      }
    }, 850);
  }, [isSyncing, refreshCooldownUntil, showToast, syncAccountUsage, syncLocalLogs, triggerRefreshPulse]);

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
    const fiveHourCutoff = now - FIVE_HOURS_MS;
    const weeklyCutoff = now - SEVEN_DAYS_MS;

    const weeklySessions = state.sessions.filter((s) => s.timestamp >= weeklyCutoff);
    const fiveHourSessions = plan.hasFiveHourGate
      ? state.sessions.filter((s) => s.timestamp >= fiveHourCutoff)
      : [];

    const todayStart = new Date(now);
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
      now - live.fetchedAt < SEVEN_DAYS_MS &&
      (!live.weeklyResetAt || now < live.weeklyResetAt);

    if (hasFreshLiveWeekly && live && live.weeklyPercent !== null) {
      weeklyPercent = live.weeklyPercent;
    }

    // Apply manual GUI weekly calibration baseline ONLY if set after live sync (or when no live sync)
    if (
      state.calibration &&
      state.calibration.weeklyPercent !== null &&
      now - state.calibration.calibratedAt < SEVEN_DAYS_MS &&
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
        now - live.fetchedAt < FIVE_HOURS_MS &&
        (!live.fiveHourResetAt || now < live.fiveHourResetAt);

      if (hasFreshLiveFiveHour && live && live.fiveHourPercent !== null) {
        fiveHourPercent = live.fiveHourPercent;
      }

      // Apply user's Claude GUI 5h calibration baseline if set after live sync
      if (
        state.calibration &&
        state.calibration.fiveHourPercent !== null &&
        now - state.calibration.calibratedAt < FIVE_HOURS_MS &&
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
        now - state.calibration.calibratedAt < FIVE_HOURS_MS
      ) {
        fiveHourResetAt = state.calibration.calibratedAt + FIVE_HOURS_MS;
      } else {
        fiveHourResetAt = null;
      }
    }

    const weeklyResetAt =
      hasFreshLiveWeekly && live && live.weeklyResetAt
        ? live.weeklyResetAt
        : computeNextWeeklyReset(now, state.weeklyResetAnchorDay, state.weeklyResetHour);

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
    const todayDate = new Date(now);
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

    const activeDays = Math.max(
      1,
      dailyHistory.filter((d) => d.sessionsCount > 0).length
    );
    const avgDailyPercent = weeklyPercent / activeDays;
    const remainingPercent = Math.max(0, 100 - weeklyPercent);
    const projectedDaysRemaining =
      avgDailyPercent > 0.5 ? remainingPercent / avgDailyPercent : null;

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
      fiveHourStatusLabel,
      weeklyStatusLevel: weeklyStatus.level,
      weeklyStatusLabel: weeklyStatus.label,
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
      projectedDaysRemaining,
    };
  }, [
    now,
    state.activePlan,
    state.calibration,
    state.liveAccountUsage,
    state.sessions,
    state.weeklyResetAnchorDay,
    state.weeklyResetHour,
  ]);

  return {
    activePlan: state.activePlan,
    sessions: state.sessions,
    widgetPosition: state.widgetPosition,
    theme: state.theme,
    calibration: state.calibration,
    liveAccountUsage: state.liveAccountUsage,
    dataSource: state.dataSource,
    syncIntervalMinutes: state.syncIntervalMinutes,
    lastSyncedAt: state.lastSyncedAt,
    isSyncing,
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
