import { describe, expect, it } from 'vitest';
import core from '../electron/usage-core.cjs';

const { normalizeUsageResponse, readModelLimits, readExtraUsage } = core;

const NOW = Date.parse('2026-12-18T12:00:00Z');

describe('readModelLimits', () => {
  it('reads seven_day_<model> windows and skips empty or non-model ones', () => {
    const limits = readModelLimits({
      five_hour: { utilization: 10, resets_at: '2026-12-18T14:00:00Z' },
      seven_day: { utilization: 40, resets_at: '2026-12-20T14:00:00Z' },
      seven_day_opus: { utilization: 62, resets_at: '2026-12-20T14:00:00Z' },
      seven_day_sonnet: { utilization: null, resets_at: null },
      seven_day_oauth_apps: { utilization: 5, resets_at: '2026-12-20T14:00:00Z' },
      seven_day_overage_included: { utilization: 8, resets_at: '2026-12-20T14:00:00Z' },
      seven_day_new_model: { utilization: 3, resets_at: '2026-12-20T14:00:00Z' },
    });
    expect(limits).toEqual([
      { key: 'model:opus', label: 'Opus', percent: 62, resetAt: Date.parse('2026-12-20T14:00:00Z') },
      { key: 'model:new model', label: 'New Model', percent: 3, resetAt: Date.parse('2026-12-20T14:00:00Z') },
    ]);
  });

  it('prefers weekly_scoped entries from a limits array', () => {
    const limits = readModelLimits({
      seven_day_opus: { utilization: 1, resets_at: '2026-12-20T14:00:00Z' },
      limits: [
        { kind: 'weekly_all', percent: 40, resets_at: '2026-12-20T14:00:00Z' },
        {
          kind: 'weekly_scoped',
          percent: 77,
          resets_at: '2026-12-20T14:00:00Z',
          scope: { model: { display_name: 'Fable' } },
        },
      ],
    });
    expect(limits).toHaveLength(1);
    expect(limits[0]).toMatchObject({ key: 'model:fable', label: 'Fable', percent: 77 });
  });

  it('keeps a 0% window that has a reset time', () => {
    const limits = readModelLimits({ seven_day_sonnet: { utilization: 0, resets_at: '2026-12-20T14:00:00Z' } });
    expect(limits).toEqual([
      { key: 'model:sonnet', label: 'Sonnet', percent: 0, resetAt: Date.parse('2026-12-20T14:00:00Z') },
    ]);
  });
});

describe('readExtraUsage', () => {
  it('reads spend and monthly cap in cents', () => {
    expect(
      readExtraUsage({ extra_usage: { is_enabled: true, monthly_limit: 5000, used_credits: 1250, utilization: 25 } })
    ).toEqual({ usedCredits: 1250, monthlyLimit: 5000, currency: 'USD', percent: 25, outOfCredits: false });
  });

  it('returns null when Extra Usage is off or missing', () => {
    expect(readExtraUsage({ extra_usage: { is_enabled: false, monthly_limit: 5000, used_credits: 0 } })).toBeNull();
    expect(readExtraUsage({ extra_usage: null })).toBeNull();
    expect(readExtraUsage({})).toBeNull();
  });

  it('handles no cap, a currency and out-of-credits', () => {
    expect(
      readExtraUsage({ extra_usage: { is_enabled: true, monthly_limit: null, used_credits: 300, currency: 'gbp', out_of_credits: true } })
    ).toEqual({ usedCredits: 300, monthlyLimit: null, currency: 'GBP', percent: null, outOfCredits: true });
  });
});

describe('normalizeUsageResponse with extra limits', () => {
  it('includes model limits and extra usage', () => {
    const res = normalizeUsageResponse(
      {
        five_hour: { utilization: 10, resets_at: '2026-12-18T14:00:00Z' },
        seven_day: { utilization: 40, resets_at: '2026-12-20T14:00:00Z' },
        seven_day_opus: { utilization: 62, resets_at: '2026-12-20T14:00:00Z' },
        extra_usage: { is_enabled: true, monthly_limit: 2000, used_credits: 500 },
      },
      'claude-session',
      'Org',
      null,
      NOW
    );
    expect(res.ok).toBe(true);
    expect(res.modelLimits).toHaveLength(1);
    expect(res.extraUsage).toMatchObject({ percent: 25 });
  });

  it('returns empty extras for the basic shape', () => {
    const res = normalizeUsageResponse(
      { five_hour: { utilization: 10, resets_at: null }, seven_day: { utilization: 40, resets_at: null } },
      'claude-session',
      'Org',
      null,
      NOW
    );
    expect(res.modelLimits).toEqual([]);
    expect(res.extraUsage).toBeNull();
  });
});
