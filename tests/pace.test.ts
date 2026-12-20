import { describe, expect, it } from 'vitest';
import {
  appendHistoryPoint,
  buildSampleHistory,
  computePace,
  FIVE_HOUR_PACE_WINDOW,
  FIVE_HOURS_MS,
  HISTORY_MAX_AGE_MS,
  linearSlope,
  sanitizeHistory,
  SEVEN_DAYS_MS,
  WEEKLY_PACE_WINDOW,
} from '../src/lib/pace';
import type { UsageHistoryPoint } from '../src/types/claude';

const NOW = Date.parse('2026-12-18T12:00:00Z');
const MIN = 60_000;
const HOUR = 60 * MIN;

describe('linearSlope', () => {
  it('fits a straight line', () => {
    expect(linearSlope([{ t: 0, v: 0 }, { t: 10, v: 5 }, { t: 20, v: 10 }])).toBeCloseTo(0.5);
  });
  it('needs two points', () => {
    expect(linearSlope([{ t: 0, v: 1 }])).toBeNull();
  });
});

describe('computePace', () => {
  const resetAt = NOW + 2.5 * HOUR; // halfway through the 5h window

  it('reports even-use position and pace state', () => {
    const on = computePace(50, resetAt, NOW, FIVE_HOUR_PACE_WINDOW);
    expect(on?.expectedPercent).toBeCloseTo(50);
    expect(on?.state).toBe('on');
    expect(computePace(20, resetAt, NOW, FIVE_HOUR_PACE_WINDOW)?.state).toBe('under');
    expect(computePace(80, resetAt, NOW, FIVE_HOUR_PACE_WINDOW)?.state).toBe('over');
    expect(computePace(0, resetAt, NOW, FIVE_HOUR_PACE_WINDOW)?.state).toBe('idle');
  });

  it('uses the average since the window started without history', () => {
    // 80% in 2.5h -> 32%/h -> 20% left takes 37.5 min, before reset.
    const pace = computePace(80, resetAt, NOW, FIVE_HOUR_PACE_WINDOW);
    expect(pace?.limitAt).toBeCloseTo(NOW + 37.5 * MIN, -3);
    // 40% in 2.5h lasts past the reset.
    expect(computePace(40, resetAt, NOW, FIVE_HOUR_PACE_WINDOW)?.limitAt).toBeNull();
  });

  it('uses the recent rate when recent readings span long enough', () => {
    // Flat for the last 40 minutes: no burn, lasts to reset despite a high average.
    const recent = [
      { t: NOW - 40 * MIN, v: 80 },
      { t: NOW - 20 * MIN, v: 80 },
    ];
    expect(computePace(80, resetAt, NOW, FIVE_HOUR_PACE_WINDOW, recent)?.limitAt).toBeNull();

    // Rising 10% per 30 min recently -> 20% left in 60 min.
    const rising = [
      { t: NOW - 60 * MIN, v: 60 },
      { t: NOW - 30 * MIN, v: 70 },
    ];
    expect(computePace(80, resetAt, NOW, FIVE_HOUR_PACE_WINDOW, rising)?.limitAt).toBeCloseTo(NOW + 60 * MIN, -3);
  });

  it('ignores readings from before the window started', () => {
    const recent = [{ t: resetAt - FIVE_HOURS_MS - 10 * MIN, v: 99 }];
    const pace = computePace(10, resetAt, NOW, FIVE_HOUR_PACE_WINDOW, recent);
    expect(pace?.limitAt).toBeNull();
  });

  it('returns null without a future reset and now when at 100%', () => {
    expect(computePace(50, null, NOW, WEEKLY_PACE_WINDOW)).toBeNull();
    expect(computePace(50, NOW - 1, NOW, WEEKLY_PACE_WINDOW)).toBeNull();
    expect(computePace(100, NOW + HOUR, NOW, WEEKLY_PACE_WINDOW)?.limitAt).toBe(NOW);
  });
});

function point(t: number, weekly: number, live = true): UsageHistoryPoint {
  return { t, fiveHour: null, fiveHourResetAt: null, weekly, weeklyResetAt: NOW + SEVEN_DAYS_MS, live };
}

describe('appendHistoryPoint', () => {
  it('adds spaced readings and replaces close ones', () => {
    let h = appendHistoryPoint([], point(NOW, 10));
    h = appendHistoryPoint(h, point(NOW + 15 * MIN, 12));
    h = appendHistoryPoint(h, point(NOW + 16 * MIN, 13));
    expect(h.map((p) => p.weekly)).toEqual([10, 13]);
  });

  it('keeps a nearby live reading over an estimate', () => {
    const h = appendHistoryPoint([point(NOW, 10, true)], point(NOW + MIN, 50, false));
    expect(h).toEqual([point(NOW, 10, true)]);
  });

  it('drops readings older than 30 days', () => {
    const h = appendHistoryPoint([point(NOW - HISTORY_MAX_AGE_MS - MIN, 1)], point(NOW, 2));
    expect(h.map((p) => p.weekly)).toEqual([2]);
  });
});

describe('sanitizeHistory', () => {
  it('drops malformed points and sorts', () => {
    expect(sanitizeHistory([point(NOW + MIN * 10, 2), { t: 'x' }, null, point(NOW, 1)]).map((p) => p.weekly)).toEqual([1, 2]);
    expect(sanitizeHistory('nope')).toEqual([]);
  });
});

describe('buildSampleHistory', () => {
  it('builds 30 days of valid points ending near the current value', () => {
    const h = buildSampleHistory(NOW, {
      fiveHour: 40,
      fiveHourResetAt: NOW + 2 * HOUR,
      weekly: 55,
      weeklyResetAt: NOW + 3 * 24 * HOUR,
    });
    expect(h.length).toBeGreaterThan(1000);
    expect(h.every((p) => p.weekly >= 0 && p.weekly <= 100)).toBe(true);
    expect(Math.abs(h[h.length - 1].weekly - 55)).toBeLessThan(5);
  });
});
