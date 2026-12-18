import { computeSessionUnits } from '../data/plans';
import type { TokenTelemetry, UsageSession } from '../types/claude';

/**
 * Pure usage maths shared by the useClaudeUsage hook. Kept free of React so it
 * can be unit tested directly.
 */
export function aggregateTokenTelemetry(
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

export function computeNextWeeklyReset(nowMs: number, anchorDay: number, anchorHour: number): number {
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

