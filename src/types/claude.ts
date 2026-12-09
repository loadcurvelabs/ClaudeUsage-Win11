export type PlanId = 'pro' | 'max_5x' | 'max_20x';

export type ClaudeModel = 'fable' | 'opus' | 'sonnet' | 'haiku';

export type ClaudeSurface = 'web' | 'desktop' | 'code';

export type IntensityPreset = 'light' | 'standard' | 'heavy';

export type StatusLevel = 'nominal' | 'warning' | 'critical';

export type ScenarioId = 'balanced' | 'light_morning' | 'code_sprint' | 'near_limit';

export type ThemeId = 'obsidian' | 'terminal' | 'arctic' | 'daylight';

export type DataSource = 'claude-account' | 'local-logs' | 'manual' | 'sample';

export interface LiveAccountUsage {
  method: 'claude-session' | 'claude-code-oauth';
  accountLabel: string;
  fiveHourPercent: number | null;
  fiveHourResetAt: number | null;
  weeklyPercent: number | null;
  weeklyResetAt: number | null;
  fetchedAt: number;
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
  surfaceBreakdown: BreakdownRow[];
  dailyHistory: DailyActivityPoint[];
  projectedDaysRemaining: number | null;
}
