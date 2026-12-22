import { MODEL_META, MODEL_ORDER } from '../data/plans';
import type { BreakdownRow, ClaudeModel, UsageSession } from '../types/claude';
import { aggregateTokenTelemetry } from './usageMath';

/** Compares dotted versions numerically, so "5.10" is newer than "5.9". */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** "Opus 5.6", or just "Opus" when the version is not known. */
export function modelLabel(model: ClaudeModel, version?: string | null): string {
  const { name } = MODEL_META[model];
  return version ? `${name} ${version}` : name;
}

/**
 * The version to offer for new entries in each family: the built-in one, or a
 * newer one when it already appears in the user's own sessions.
 */
export function getCurrentVersions(sessions: UsageSession[]): Record<ClaudeModel, string> {
  const current = Object.fromEntries(
    MODEL_ORDER.map((m) => [m, MODEL_META[m].version])
  ) as Record<ClaudeModel, string>;
  for (const s of sessions) {
    if (s.modelVersion && s.model in current && compareVersions(s.modelVersion, current[s.model]) > 0) {
      current[s.model] = s.modelVersion;
    }
  }
  return current;
}

/** The breakdown row with the largest share of usage, or null when there is none. */
export function getMostUsedModel(rows: BreakdownRow[]): BreakdownRow | null {
  let top: BreakdownRow | null = null;
  for (const row of rows) {
    if (row.sharePercent > (top?.sharePercent ?? 0)) top = row;
  }
  return top;
}

/**
 * One row per model version used, newest first within each family. Families
 * with no usage keep a single empty row showing the current version.
 */
export function buildModelBreakdown(
  sessions: UsageSession[],
  budgetUnits: number,
  currentVersions: Record<ClaudeModel, string>
): BreakdownRow[] {
  const totalUnits = aggregateTokenTelemetry(sessions, budgetUnits).effectiveUnits;

  return MODEL_ORDER.flatMap((model) => {
    const byVersion = new Map<string, UsageSession[]>();
    for (const s of sessions) {
      if (s.model !== model) continue;
      const version = s.modelVersion ?? '';
      const group = byVersion.get(version);
      if (group) group.push(s);
      else byVersion.set(version, [s]);
    }
    if (byVersion.size === 0) byVersion.set(currentVersions[model], []);

    return [...byVersion.entries()]
      .sort(([a], [b]) => (a && b ? compareVersions(b, a) : Number(!a) - Number(!b)))
      .map(([version, matching]) => {
        const agg = aggregateTokenTelemetry(matching, budgetUnits);
        return {
          key: `${model}:${version}`,
          label: modelLabel(model, version),
          sharePercent: totalUnits > 0 ? (agg.effectiveUnits / totalUnits) * 100 : 0,
          effectiveUnits: agg.effectiveUnits,
          totalTokens: agg.totalTokens,
          cacheReadTokens: agg.cacheReadTokens,
          sessionsCount: matching.length,
        };
      });
  });
}
