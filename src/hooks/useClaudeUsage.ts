import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  buildScenarioSessions,
  computeSessionUnits,
  getPresetTokenProfile,
  getStatusFromPercent,
  MODEL_META,
  PLANS,
  SURFACE_META,
  THEMES,
} from '../data/plans';
import {
  BreakdownRow,
  ClaudeModel,
  ClaudeSurface,
  DailyActivityPoint,
  DerivedUsageMetrics,
  IntensityPreset,
  PlanId,
  ScenarioId,
  ThemeId,
  TokenTelemetry,
  UsageSession,
} from '../types/claude';

const STORAGE_KEY = 'win11_claude_usage_widget_v1';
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
        };
      }
    }
  } catch {
    // Ignore storage read errors and seed fresh defaults
  }

  return {
    activePlan: 'max_5x',
    sessions: buildScenarioSessions('balanced', 'max_5x'),
    weeklyResetAnchorDay: 4, // Thursday 14:00
    weeklyResetHour: 14,
    widgetPosition: 'left',
    syncIntervalMinutes: 15,
    lastSyncedAt: Date.now() - 3 * 60_000,
    theme: 'obsidian',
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
  const [refreshCooldownUntil, setRefreshCooldownUntil] = useState<number>(0);
  const [refreshPulseKey, setRefreshPulseKey] = useState<number>(0);

  const triggerRefreshPulse = useCallback(() => {
    setRefreshPulseKey((k) => k + 1);
  }, []);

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
      setState((prev) => ({ ...prev, lastSyncedAt: Date.now() }));
      setRefreshPulseKey((k) => k + 1);
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [state.syncIntervalMinutes]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors
    }
  }, [state]);

  const showToast = useCallback((message: string) => {
    setLastToast(message);
    window.setTimeout(() => {
      setLastToast((prev) => (prev === message ? null : prev));
    }, 2800);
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
      setState((prev) => ({ ...prev, lastSyncedAt: Date.now() }));
      setIsSyncing(false);
      triggerRefreshPulse();
      showToast('Usage snapshot refreshed (60s cooldown active)');
    }, 850);
  }, [isSyncing, refreshCooldownUntil, showToast, triggerRefreshPulse]);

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
    setState((prev) => ({ ...prev, sessions: [] }));
    triggerRefreshPulse();
    showToast('Cleared all logged sessions');
  }, [showToast, triggerRefreshPulse]);

  const applyScenario = useCallback(
    (scenario: ScenarioId) => {
      setState((prev) => ({
        ...prev,
        sessions: buildScenarioSessions(scenario, prev.activePlan),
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
    const weeklyPercent = Math.min(
      100,
      (weeklyTokens.effectiveUnits / plan.weeklyBudgetUnits) * 100
    );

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
      const fiveHourStatus = getStatusFromPercent(fiveHourPercent);
      fiveHourStatusLevel = fiveHourStatus.level;
      fiveHourStatusLabel = fiveHourStatus.label;

      if (fiveHourSessions.length > 0) {
        const oldestInWindow = Math.min(...fiveHourSessions.map((s) => s.timestamp));
        fiveHourResetAt = oldestInWindow + FIVE_HOURS_MS;
      } else {
        fiveHourResetAt = null;
      }
    }

    const weeklyResetAt = computeNextWeeklyReset(
      now,
      state.weeklyResetAnchorDay,
      state.weeklyResetHour
    );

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
    const modelOrder: ClaudeModel[] = ['opus', 'sonnet', 'haiku'];
    const modelBreakdown: BreakdownRow[] = modelOrder.map((m) => {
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

    // 7-day daily history (oldest -> today)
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
      const dateKey = dayStart.toISOString().slice(0, 10);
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

    // Projected days remaining based on active days average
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
  }, [now, state.activePlan, state.sessions, state.weeklyResetAnchorDay, state.weeklyResetHour]);

  return {
    activePlan: state.activePlan,
    sessions: state.sessions,
    widgetPosition: state.widgetPosition,
    theme: state.theme,
    syncIntervalMinutes: state.syncIntervalMinutes,
    lastSyncedAt: state.lastSyncedAt,
    isSyncing,
    refreshPulseKey,
    cooldownRemainingSec,
    nextAutoSyncAt,
    now,
    metrics,
    lastToast,
    setActivePlan,
    setWidgetPosition,
    setTheme,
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
