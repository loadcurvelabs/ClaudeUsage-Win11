import {
  ClaudeModel,
  ClaudeSurface,
  IntensityPreset,
  PlanConfig,
  PlanId,
  ScenarioId,
  StatusLevel,
  ThemeConfig,
  ThemeId,
  UsageSession,
} from '../types/claude';

export const THEMES: Record<ThemeId, ThemeConfig> = {
  obsidian: {
    id: 'obsidian',
    name: 'Fluent Obsidian',
    shortName: 'Obsidian',
    summary: 'Windows 11 dark acrylic · Claude copper',
    swatchBg: '#0E1015',
    swatchSurface: '#1E2026',
    swatchAccent: '#D97757',
  },
  terminal: {
    id: 'terminal',
    name: 'Claude Terminal',
    shortName: 'Terminal',
    summary: 'Jet black CLI chrome · sharp corners',
    swatchBg: '#07090B',
    swatchSurface: '#121519',
    swatchAccent: '#E89B54',
  },
  arctic: {
    id: 'arctic',
    name: 'Arctic Mica',
    shortName: 'Arctic',
    summary: 'Midnight sapphire glass · ice blue',
    swatchBg: '#0A1222',
    swatchSurface: '#132038',
    swatchAccent: '#38BDF8',
  },
  daylight: {
    id: 'daylight',
    name: 'Warm Daylight',
    shortName: 'Daylight',
    summary: 'Windows 11 frosted light · deep ink',
    swatchBg: '#E7EBF2',
    swatchSurface: '#F8F9FB',
    swatchAccent: '#C25E3E',
  },
};

export const THEME_ORDER: ThemeId[] = ['obsidian', 'terminal', 'arctic', 'daylight'];

export const PLANS: Record<PlanId, PlanConfig> = {
  pro: {
    id: 'pro',
    name: 'Claude Pro',
    shortName: 'Pro',
    priceLabel: '$20/mo',
    capacitySummary: '1x · 5h + Weekly',
    hasFiveHourGate: true,
    fiveHourBudgetUnits: 1_200_000,
    weeklyBudgetUnits: 9_000_000,
  },
  max_5x: {
    id: 'max_5x',
    name: 'Claude Max 5x',
    shortName: 'Max 5x',
    priceLabel: '$100/mo',
    capacitySummary: '5x · 5h + Weekly',
    hasFiveHourGate: true,
    fiveHourBudgetUnits: 6_000_000,
    weeklyBudgetUnits: 45_000_000,
  },
  max_20x: {
    id: 'max_20x',
    name: 'Claude Max 20x (Ultra)',
    shortName: 'Max 20x',
    priceLabel: '$200/mo',
    capacitySummary: 'No 5h cap · Weekly',
    hasFiveHourGate: false,
    fiveHourBudgetUnits: null,
    weeklyBudgetUnits: 180_000_000,
  },
};

export const PLAN_ORDER: PlanId[] = ['pro', 'max_5x', 'max_20x'];

export const MODEL_ORDER: ClaudeModel[] = ['fable', 'opus', 'sonnet', 'haiku'];

export const MODEL_META: Record<
  ClaudeModel,
  { label: string; shortLabel: string; multiplier: number }
> = {
  fable: { label: 'Claude Fable 5.2', shortLabel: 'Fable 5.2', multiplier: 4.0 },
  opus: { label: 'Claude Opus 5.5', shortLabel: 'Opus 5.5', multiplier: 2.0 },
  sonnet: { label: 'Claude Sonnet 5.5', shortLabel: 'Sonnet 5.5', multiplier: 1.0 },
  haiku: { label: 'Claude Haiku 5.5', shortLabel: 'Haiku 5.5', multiplier: 0.15 },
};

export const SURFACE_META: Record<ClaudeSurface, { label: string; shortLabel: string }> = {
  code: { label: 'Claude Code', shortLabel: 'Claude Code' },
  desktop: { label: 'Claude Desktop', shortLabel: 'Desktop' },
  web: { label: 'Claude.ai Web', shortLabel: 'Claude.ai' },
};

export function computeSessionUnits(session: {
  model: ClaudeModel;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}): { effectiveUnits: number; savedUnits: number } {
  const mult = MODEL_META[session.model]?.multiplier ?? 1.0;
  const effectiveUnits =
    (session.inputTokens * 1.0 +
      session.outputTokens * 5.0 +
      session.cacheWriteTokens * 1.25 +
      session.cacheReadTokens * 0.1) *
    mult;

  const uncachedEquivalent =
    ((session.inputTokens + session.cacheReadTokens + session.cacheWriteTokens) * 1.0 +
      session.outputTokens * 5.0) *
    mult;

  return {
    effectiveUnits,
    savedUnits: Math.max(0, uncachedEquivalent - effectiveUnits),
  };
}

export function getPresetTokenProfile(
  model: ClaudeModel,
  surface: ClaudeSurface,
  intensity: IntensityPreset
): {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
} {
  const scale = intensity === 'light' ? 0.45 : intensity === 'heavy' ? 2.3 : 1.0;

  if (surface === 'code') {
    return {
      inputTokens: Math.round(14_500 * scale),
      outputTokens: Math.round(6_400 * scale),
      cacheReadTokens: Math.round(215_000 * scale),
      cacheWriteTokens: Math.round(28_000 * scale),
    };
  }

  if (model === 'fable') {
    return {
      inputTokens: Math.round(18_500 * scale),
      outputTokens: Math.round(11_200 * scale),
      cacheReadTokens: Math.round(110_000 * scale),
      cacheWriteTokens: Math.round(24_000 * scale),
    };
  }

  if (model === 'opus') {
    return {
      inputTokens: Math.round(16_000 * scale),
      outputTokens: Math.round(7_800 * scale),
      cacheReadTokens: Math.round(92_000 * scale),
      cacheWriteTokens: Math.round(18_500 * scale),
    };
  }

  if (model === 'haiku') {
    return {
      inputTokens: Math.round(9_200 * scale),
      outputTokens: Math.round(3_600 * scale),
      cacheReadTokens: Math.round(48_000 * scale),
      cacheWriteTokens: Math.round(6_500 * scale),
    };
  }

  return {
    inputTokens: Math.round(18_000 * scale),
    outputTokens: Math.round(8_200 * scale),
    cacheReadTokens: Math.round(115_000 * scale),
    cacheWriteTokens: Math.round(19_000 * scale),
  };
}

export function getStatusFromPercent(percent: number): {
  level: StatusLevel;
  label: string;
} {
  if (percent >= 90) {
    return { level: 'critical', label: percent >= 100 ? 'Limit reached' : 'Near limit' };
  }
  if (percent >= 70) {
    return { level: 'warning', label: 'High usage' };
  }
  return { level: 'nominal', label: 'On pace' };
}

export function formatTokens(count: number): string {
  if (count >= 1_000_000_000) {
    return `${(count / 1_000_000_000).toFixed(2)}B`;
  }
  if (count >= 1_000_000) {
    return `${(count / 1_000_000).toFixed(2)}M`;
  }
  if (count >= 10_000) {
    return `${(count / 1_000).toFixed(1)}K`;
  }
  if (count >= 1_000) {
    return `${(count / 1_000).toFixed(2)}K`;
  }
  return Math.round(count).toLocaleString();
}

export function formatPercent(value: number): string {
  if (value <= 0) return '0%';
  if (value < 1) return '<1%';
  return `${Math.min(100, Math.round(value))}%`;
}

export function formatCountdown(msRemaining: number): string {
  if (msRemaining <= 0) return '0m 00s';
  const totalSec = Math.floor(msRemaining / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;

  if (days > 0) {
    return `${days}d ${hours}h ${String(mins).padStart(2, '0')}m`;
  }
  if (hours > 0) {
    return `${hours}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
  }
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

/**
 * Formats a timestamp strictly in the user's local OS clock format & timezone.
 */
export function formatLocalClock(timestamp: number): string {
  return new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(timestamp));
}

export function formatResetSchedule(timestamp: number): string {
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(new Date(timestamp));
}

export function formatSessionTime(timestamp: number): string {
  const now = Date.now();
  const diffMin = Math.floor((now - timestamp) / 60_000);
  const localClock = formatLocalClock(timestamp);

  if (diffMin < 1) return `Just now · ${localClock}`;
  if (diffMin < 60) return `${diffMin}m ago · ${localClock}`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago · ${localClock}`;
  const day = new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(new Date(timestamp));
  return `${day} · ${localClock}`;
}

export function toLocalDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function buildScenarioSessions(scenario: ScenarioId, planId: PlanId): UsageSession[] {
  const now = Date.now();
  const H = 3_600_000;
  const D = 24 * H;
  const planScale = planId === 'pro' ? 1 : planId === 'max_5x' ? 4.8 : 16;

  const s = (
    id: string,
    offsetMs: number,
    model: ClaudeModel,
    surface: ClaudeSurface,
    input: number,
    output: number,
    cacheRead: number,
    cacheWrite: number,
    note: string
  ): UsageSession => ({
    id,
    timestamp: now - offsetMs,
    model,
    surface,
    inputTokens: Math.round(input * planScale),
    outputTokens: Math.round(output * planScale),
    cacheReadTokens: Math.round(cacheRead * planScale),
    cacheWriteTokens: Math.round(cacheWrite * planScale),
    note,
  });

  if (scenario === 'light_morning') {
    return [
      s('lm-1', 0.6 * H, 'sonnet', 'code', 11_000, 4_800, 145_000, 18_000, 'PR diff review & unit test patch'),
      s('lm-2', 2.1 * H, 'haiku', 'desktop', 8_500, 3_100, 36_000, 5_500, 'Quick release notes summary'),
      s('lm-3', 1.2 * D, 'sonnet', 'web', 16_000, 7_200, 94_000, 14_000, 'SQL query optimization'),
      s('lm-4', 2.4 * D, 'opus', 'desktop', 12_000, 5_600, 62_000, 12_000, 'System architecture outline'),
      s('lm-5', 4.1 * D, 'sonnet', 'code', 14_000, 6_000, 185_000, 22_000, 'Component state refactor'),
    ];
  }

  if (scenario === 'code_sprint') {
    return [
      s('cs-1', 0.35 * H, 'opus', 'code', 22_000, 13_200, 680_000, 52_000, 'Claude Code multi-file migration'),
      s('cs-2', 1.4 * H, 'fable', 'code', 14_000, 9_200, 390_000, 34_000, 'Deep concurrency root-cause audit'),
      s('cs-3', 2.8 * H, 'sonnet', 'code', 18_500, 10_400, 510_000, 31_000, 'API integration test suite'),
      s('cs-4', 0.8 * D, 'opus', 'desktop', 22_000, 12_000, 290_000, 34_000, 'Distributed cache RFC draft'),
      s('cs-5', 1.6 * D, 'sonnet', 'code', 28_000, 15_500, 790_000, 64_000, 'Database schema & indexing pass'),
      s('cs-6', 2.9 * D, 'sonnet', 'code', 21_000, 11_000, 520_000, 41_000, 'Frontend design token cleanup'),
      s('cs-7', 4.2 * D, 'haiku', 'web', 16_000, 6_400, 95_000, 11_000, 'Log regex extraction helpers'),
      s('cs-8', 5.3 * D, 'opus', 'code', 24_000, 13_400, 410_000, 45_000, 'Auth token rotation flow'),
    ];
  }

  if (scenario === 'near_limit') {
    return [
      s('nl-1', 0.25 * H, 'fable', 'code', 26_000, 16_500, 540_000, 54_000, 'Full compiler pipeline rewrite'),
      s('nl-2', 1.2 * H, 'opus', 'desktop', 26_000, 16_800, 320_000, 42_000, 'Deep security threat modeling'),
      s('nl-3', 2.6 * H, 'sonnet', 'code', 29_000, 18_000, 620_000, 48_000, 'End-to-end fixture generation'),
      s('nl-4', 0.9 * D, 'opus', 'code', 36_000, 22_000, 740_000, 64_000, 'Monorepo build graph optimization'),
      s('nl-5', 1.8 * D, 'fable', 'web', 24_000, 16_000, 420_000, 48_000, 'Quarterly technical roadmap'),
      s('nl-6', 3.1 * D, 'sonnet', 'code', 42_000, 26_000, 910_000, 75_000, 'Telemetry ingestion service'),
      s('nl-7', 4.5 * D, 'opus', 'code', 31_000, 18_500, 520_000, 49_000, 'Query planner benchmarking'),
      s('nl-8', 5.8 * D, 'sonnet', 'desktop', 28_000, 15_000, 360_000, 35_000, 'Incident postmortem synthesis'),
    ];
  }

  // Default balanced realistic developer workload featuring latest 5.5 & 5.2 models
  return [
    s('bal-1', 0.45 * H, 'opus', 'code', 17_500, 9_800, 420_000, 34_000, 'Claude Code widget layout & hooks'),
    s('bal-2', 1.9 * H, 'sonnet', 'desktop', 16_200, 8_400, 210_000, 21_000, 'Prompt cache weighting design'),
    s('bal-3', 3.4 * H, 'haiku', 'web', 10_800, 4_200, 64_000, 8_200, 'TypeScript utility helpers'),
    s('bal-4', 0.9 * D, 'fable', 'code', 12_000, 7_600, 340_000, 32_000, 'Concurrency & rate-limit proofs'),
    s('bal-5', 1.8 * D, 'opus', 'web', 16_500, 9_600, 210_000, 26_000, 'Data retention policy review'),
    s('bal-6', 2.7 * D, 'sonnet', 'desktop', 18_400, 8_900, 275_000, 29_000, 'Dashboard accessibility audit'),
    s('bal-7', 4.1 * D, 'sonnet', 'code', 24_000, 13_200, 610_000, 48_000, 'Playwright visual test harness'),
    s('bal-8', 5.2 * D, 'haiku', 'web', 12_000, 4_800, 72_000, 9_400, 'Release changelog drafting'),
  ];
}

/** "at 3:40 PM" when within a day, otherwise "Thu 2:00 PM". */
export function formatResetMoment(timestamp: number, now: number = Date.now()): string {
  if (timestamp - now < 24 * 60 * 60 * 1000) {
    return `at ${formatLocalClock(timestamp)}`;
  }
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(timestamp));
}

/** Formats minor units (cents) of a currency, e.g. 1250 USD -> "$12.50". */
export function formatCredits(minorUnits: number, currency: string): string {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(minorUnits / 100);
  } catch {
    return `${(minorUnits / 100).toFixed(2)} ${currency}`;
  }
}
