export type PlanId = 'pro' | 'max_5x' | 'max_20x';

export type ClaudeModel = 'fable' | 'opus' | 'sonnet' | 'haiku';

export type ClaudeSurface = 'web' | 'desktop' | 'code';

export type IntensityPreset = 'light' | 'standard' | 'heavy';

export type StatusLevel = 'nominal' | 'warning' | 'critical';

export type ScenarioId = 'balanced' | 'light_morning' | 'code_sprint' | 'near_limit';

export type ThemeId = 'obsidian' | 'terminal' | 'arctic' | 'daylight';

export type DataSource = 'claude-account' | 'local-logs' | 'manual' | 'sample';

/** A per-model weekly cap reported by Claude (e.g. Opus, Sonnet). */
export interface ModelLimit {
  key: string;
  label: string;
  percent: number | null;
  resetAt: number | null;
}

/** Paid Extra Usage. Credit amounts are minor units (cents) of `currency`. */
export interface ExtraUsage {
  usedCredits: number;
  monthlyLimit: number | null;
  currency: string;
  percent: number | null;
  outOfCredits: boolean;
}

export interface LiveAccountUsage {
  method: 'claude-session' | 'claude-code-oauth';
  accountLabel: string;
  fiveHourPercent: number | null;
  fiveHourResetAt: number | null;
  weeklyPercent: number | null;
  weeklyResetAt: number | null;
  /** Per-model weekly caps; empty when the account reports none. */
  modelLimits?: ModelLimit[];
  /** Extra Usage spend; null when it is off or not reported. */
  extraUsage?: ExtraUsage | null;
  fetchedAt: number;
}

export type PaceState = 'idle' | 'under' | 'on' | 'over';

export interface PaceForecast {
  /** Where even use across the window would put usage right now (0-100). */
  expectedPercent: number;
  state: PaceState;
  /** Estimated time the limit is reached, or null when it lasts until reset. */
  limitAt: number | null;
}

/** One stored usage reading, used for pace and the history chart. */
export interface UsageHistoryPoint {
  t: number;
  fiveHour: number | null;
  fiveHourResetAt: number | null;
  weekly: number;
  weeklyResetAt: number;
  /** True when the reading came from the Claude account (not an estimate). */
  live: boolean;
}

export interface AlertSettings {
  enabled: boolean;
  /** Percent levels that trigger a notification, ascending. */
  thresholds: number[];
  /** Notify when a limit that reached the first threshold resets. */
  notifyOnReset: boolean;
}

export interface UsageCalibration {
  weeklyPercent: number | null;
  fiveHourPercent: number | null;
  calibratedAt: number;
}

export interface ThemeConfig {
  id: ThemeId;
  name: string;
  shortName: string;
  summary: string;
  swatchBg: string;
  swatchSurface: string;
  swatchAccent: string;
}

export interface PlanConfig {
  id: PlanId;
  name: string;
  shortName: string;
  priceLabel: string;
  capacitySummary: string;
  hasFiveHourGate: boolean;
  fiveHourBudgetUnits: number | null;
  weeklyBudgetUnits: number;
}

export interface UsageSession {
  id: string;
  timestamp: number;
  model: ClaudeModel;
  /** e.g. "5.6"; missing or null when the source did not say. */
  modelVersion?: string | null;
  surface: ClaudeSurface;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  note: string;
}

export interface TokenTelemetry {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  totalTokens: number;
  cachedTotalTokens: number;
  cacheHitRate: number;
  effectiveUnits: number;
  estimatedUnitsSavedByCache: number;
  quotaSavedPercent: number;
}

export interface BreakdownRow {
  key: string;
  label: string;
  sharePercent: number;
  effectiveUnits: number;
  totalTokens: number;
  cacheReadTokens: number;
  sessionsCount: number;
}

export interface DailyActivityPoint {
  dateKey: string;
  dayLabel: string;
  isToday: boolean;
  weeklyQuotaPercent: number;
  totalTokens: number;
  cacheReadTokens: number;
  sessionsCount: number;
}

export interface DerivedUsageMetrics {
  plan: PlanConfig;
  fiveHourPercent: number | null;
  weeklyPercent: number;
  primaryTaskbarPercent: number;
  primaryTaskbarWindowLabel: string;
  taskbarTokenCount: number;
  taskbarTokenWindowLabel: string;
  primaryStatusLevel: StatusLevel;
  primaryStatusLabel: string;
  fiveHourStatusLevel: StatusLevel | null;
  fiveHourStatusLabel: string | null;
  weeklyStatusLevel: StatusLevel;
  weeklyStatusLabel: string;
  fiveHourTokens: TokenTelemetry | null;
  todayTokens: TokenTelemetry;
  weeklyTokens: TokenTelemetry;
  fiveHourResetAt: number | null;
  weeklyResetAt: number;
  fiveHourSessionCount: number;
  weeklySessionCount: number;
  modelBreakdown: BreakdownRow[];
  /** Version offered for new entries in each model family. */
  currentVersions: Record<ClaudeModel, string>;
  surfaceBreakdown: BreakdownRow[];
  dailyHistory: DailyActivityPoint[];
  fiveHourPace: PaceForecast | null;
  weeklyPace: PaceForecast | null;
  modelLimits: ModelLimit[];
  extraUsage: ExtraUsage | null;
  /** Stored readings for the history chart, oldest first. */
  history: UsageHistoryPoint[];
}
