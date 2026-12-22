import { describe, expect, it } from 'vitest';
import { buildModelBreakdown, compareVersions, getCurrentVersions, getMostUsedModel, modelLabel } from '../src/lib/models';
import type { ClaudeModel, UsageSession } from '../src/types/claude';

function session(model: ClaudeModel, modelVersion: string | null | undefined, inputTokens = 100): UsageSession {
  return {
    id: `${model}-${modelVersion}-${inputTokens}`,
    timestamp: 0,
    model,
    modelVersion,
    surface: 'code',
    inputTokens,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    note: '',
  };
}

function breakdown(sessions: UsageSession[]) {
  return buildModelBreakdown(sessions, 1_000, getCurrentVersions(sessions));
}

describe('model versions', () => {
  it('compares versions numerically', () => {
    expect(compareVersions('5.10', '5.9')).toBeGreaterThan(0);
    expect(compareVersions('6', '5.6')).toBeGreaterThan(0);
    expect(compareVersions('5', '5.0')).toBe(0);
  });

  it('labels a model without a version by its family name', () => {
    expect(modelLabel('opus', '5.6')).toBe('Opus 5.6');
    expect(modelLabel('opus', null)).toBe('Opus');
  });

  it('offers the built-in versions, or a newer one seen in the sessions', () => {
    expect(getCurrentVersions([session('opus', '5.5')])).toEqual({
      fable: '5.2',
      opus: '5.6',
      sonnet: '5.6',
      haiku: '5.5',
    });
    expect(getCurrentVersions([session('opus', '6.1')]).opus).toBe('6.1');
  });
});

describe('buildModelBreakdown', () => {
  it('shows current versions when there is no usage', () => {
    expect(breakdown([]).map((r) => r.label)).toEqual(['Fable 5.2', 'Opus 5.6', 'Sonnet 5.6', 'Haiku 5.5']);
  });

  it('gives each version its own row, newest first, and shares add up', () => {
    const rows = breakdown([
      session('opus', '5.5', 300),
      session('opus', undefined, 50),
      session('opus', '5.6', 100),
      session('opus', '5.6', 50),
    ]);
    const opus = rows.filter((r) => r.key.startsWith('opus:'));
    expect(opus.map((r) => [r.label, r.totalTokens])).toEqual([
      ['Opus 5.6', 150],
      ['Opus 5.5', 300],
      ['Opus', 50],
    ]);
    expect(rows.reduce((sum, r) => sum + r.sharePercent, 0)).toBeCloseTo(100);
  });
});

describe('getMostUsedModel', () => {
  it('picks the version with the largest share', () => {
    const rows = breakdown([session('fable', '5.2', 40), session('opus', '5.5', 300), session('opus', '5.6', 100)]);
    expect(getMostUsedModel(rows)?.label).toBe('Opus 5.5');
  });

  it('goes by usage weight, as By Model does, not raw tokens', () => {
    const rows = breakdown([session('sonnet', '5.6', 150), session('fable', '5.2', 100)]);
    expect(getMostUsedModel(rows)?.label).toBe('Fable 5.2');
  });

  it('returns null when nothing has been used', () => {
    expect(getMostUsedModel(breakdown([]))).toBeNull();
  });
});
