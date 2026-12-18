import { describe, expect, it } from 'vitest';
import { formatCountdown, formatPercent, formatTokens, getStatusFromPercent, toLocalDateKey } from '../src/data/plans';
import { aggregateTokenTelemetry, computeNextWeeklyReset } from '../src/lib/usageMath';
import type { UsageSession } from '../src/types/claude';

function session(partial: Partial<UsageSession>): UsageSession {
  return {
    id: 's',
    timestamp: 0,
    model: 'sonnet',
    surface: 'code',
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    ...partial,
  } as UsageSession;
}

describe('computeNextWeeklyReset (local time)', () => {
  // 2026-12-18 is a Friday (day 5).
  const friNoon = new Date(2026, 11, 18, 12, 0, 0).getTime();

  it('returns later today when the anchor hour has not passed', () => {
    expect(computeNextWeeklyReset(friNoon, 5, 14)).toBe(new Date(2026, 11, 18, 14).getTime());
  });

  it('rolls to next week when the anchor time has passed today', () => {
    expect(computeNextWeeklyReset(friNoon, 5, 9)).toBe(new Date(2026, 11, 25, 9).getTime());
  });

  it('rolls to next week at exactly the anchor time', () => {
    const exact = new Date(2026, 11, 18, 14).getTime();
    expect(computeNextWeeklyReset(exact, 5, 14)).toBe(new Date(2026, 11, 25, 14).getTime());
  });

  it('finds the next matching weekday', () => {
    // Thursday 14:00 -> 2026-12-24
    expect(computeNextWeeklyReset(friNoon, 4, 14)).toBe(new Date(2026, 11, 24, 14).getTime());
    // Sunday 0:00 -> 2026-12-20
    expect(computeNextWeeklyReset(friNoon, 0, 0)).toBe(new Date(2026, 11, 20, 0).getTime());
  });

  it('crosses month and year boundaries', () => {
    const dec31 = new Date(2026, 11, 31, 23, 0).getTime(); // Thursday
    expect(computeNextWeeklyReset(dec31, 1, 8)).toBe(new Date(2027, 0, 4, 8).getTime());
  });
});

describe('aggregateTokenTelemetry', () => {
  it('returns zeros for no sessions', () => {
    const t = aggregateTokenTelemetry([], 1000);
    expect(t.totalTokens).toBe(0);
    expect(t.cacheHitRate).toBe(0);
    expect(t.quotaSavedPercent).toBe(0);
  });

  it('sums tokens and computes cache hit rate', () => {
    const t = aggregateTokenTelemetry(
      [
        session({ inputTokens: 100, outputTokens: 50, cacheReadTokens: 800, cacheWriteTokens: 100 }),
        session({ inputTokens: 0, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 }),
      ],
      10_000
    );
    expect(t.inputTokens).toBe(100);
    expect(t.outputTokens).toBe(60);
    expect(t.totalTokens).toBe(1060);
    expect(t.cachedTotalTokens).toBe(900);
    expect(t.cacheHitRate).toBeCloseTo(80);
    expect(t.estimatedUnitsSavedByCache).toBeGreaterThan(0);
    expect(t.quotaSavedPercent).toBeCloseTo((t.estimatedUnitsSavedByCache / 10_000) * 100);
  });

  it('guards against a zero budget', () => {
    expect(aggregateTokenTelemetry([session({ cacheReadTokens: 10 })], 0).quotaSavedPercent).toBe(0);
  });
});

describe('formatters', () => {
  it('formatCountdown', () => {
    expect(formatCountdown(0)).toBe('0m 00s');
    expect(formatCountdown(-5)).toBe('0m 00s');
    expect(formatCountdown(65_000)).toBe('1m 05s');
    expect(formatCountdown((2 * 3600 + 5 * 60 + 9) * 1000)).toBe('2h 05m 09s');
    expect(formatCountdown((3 * 86400 + 4 * 3600 + 7 * 60) * 1000)).toBe('3d 4h 07m');
  });

  it('formatPercent', () => {
    expect(formatPercent(0)).toBe('0%');
    expect(formatPercent(0.4)).toBe('<1%');
    expect(formatPercent(49.6)).toBe('50%');
    expect(formatPercent(130)).toBe('100%');
  });

  it('formatTokens', () => {
    expect(formatTokens(999)).toBe('999');
    expect(formatTokens(1_234)).toBe('1.23K');
    expect(formatTokens(12_345)).toBe('12.3K');
    expect(formatTokens(2_500_000)).toBe('2.50M');
    expect(formatTokens(3_000_000_000)).toBe('3.00B');
  });

  it('getStatusFromPercent', () => {
    expect(getStatusFromPercent(10).level).toBe('nominal');
    expect(getStatusFromPercent(70).level).toBe('warning');
    expect(getStatusFromPercent(95)).toEqual({ level: 'critical', label: 'Near limit' });
    expect(getStatusFromPercent(100).label).toBe('Limit reached');
  });

  it('toLocalDateKey', () => {
    expect(toLocalDateKey(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
  });
});
