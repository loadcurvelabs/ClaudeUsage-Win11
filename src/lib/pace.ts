import type { PaceForecast, PaceState, UsageHistoryPoint } from '../types/claude';

/**
 * Pure pace and history helpers. They only use readings the app already has,
 * so pace and forecasts never cause extra requests to Claude.
 */

export const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;
export const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
export const HISTORY_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const HISTORY_MAX_POINTS = 3000;
/** Readings closer together than this replace the previous point instead of adding one. */
export const HISTORY_MIN_SPACING_MS = 5 * 60 * 1000;

/** How far usage can be from even use before it counts as under or over pace. */
const PACE_TOLERANCE_PERCENT = 5;

export interface PaceWindow {
  windowMs: number;
  /** Only readings this recent are used for the current burn rate. */
  lookbackMs: number;
  /** The recent readings must span at least this long to be trusted. */
  minSpanMs: number;
}

export const FIVE_HOUR_PACE_WINDOW: PaceWindow = {
  windowMs: FIVE_HOURS_MS,
  lookbackMs: 90 * 60 * 1000,
  minSpanMs: 20 * 60 * 1000,
};

export const WEEKLY_PACE_WINDOW: PaceWindow = {
  windowMs: SEVEN_DAYS_MS,
  lookbackMs: 24 * 60 * 60 * 1000,
  minSpanMs: 3 * 60 * 60 * 1000,
};

/** Least-squares slope in percent per millisecond, or null with too few points. */
export function linearSlope(points: Array<{ t: number; v: number }>): number | null {
  if (points.length < 2) return null;
  const n = points.length;
  let sumT = 0;
  let sumV = 0;
  for (const p of points) {
    sumT += p.t;
    sumV += p.v;
  }
  const meanT = sumT / n;
  const meanV = sumV / n;
  let num = 0;
  let den = 0;
  for (const p of points) {
    num += (p.t - meanT) * (p.v - meanV);
    den += (p.t - meanT) ** 2;
  }
  return den > 0 ? num / den : null;
}

/**
 * Works out how a limit is tracking against even use across its window and
 * when it would run out at the current rate.
 *
 * `recent` holds earlier readings of this limit (any order). The burn rate comes
 * from the recent readings when they span long enough, otherwise from the
 * average since the window started.
 */
export function computePace(
  percent: number,
  resetAt: number | null,
  now: number,
  window: PaceWindow,
  recent: Array<{ t: number; v: number }> = []
): PaceForecast | null {
  if (resetAt === null || !Number.isFinite(resetAt) || resetAt <= now) return null;
  const windowStart = resetAt - window.windowMs;
  const elapsed = Math.min(window.windowMs, Math.max(0, now - windowStart));
  const expectedPercent = (elapsed / window.windowMs) * 100;

  if (percent < 1) {
    return { expectedPercent, state: 'idle', limitAt: null };
  }

  const delta = percent - expectedPercent;
  const state: PaceState =
    delta > PACE_TOLERANCE_PERCENT ? 'over' : delta < -PACE_TOLERANCE_PERCENT ? 'under' : 'on';

  if (percent >= 100) {
    return { expectedPercent, state, limitAt: now };
  }

  const cutoff = Math.max(windowStart, now - window.lookbackMs);
  const points = recent
    .filter((p) => p.t >= cutoff && p.t < now && Number.isFinite(p.v))
    .concat({ t: now, v: percent })
    .sort((a, b) => a.t - b.t);

  let rate: number | null = null;
  if (points.length >= 2 && points[points.length - 1].t - points[0].t >= window.minSpanMs) {
    rate = linearSlope(points);
  } else if (elapsed > 0) {
    rate = percent / elapsed;
  }

  if (rate === null || rate <= 0) {
    return { expectedPercent, state, limitAt: null };
  }
  const limitAt = now + (100 - percent) / rate;
  return { expectedPercent, state, limitAt: limitAt < resetAt ? limitAt : null };
}

/**
 * Adds a reading to the history: drops readings older than 30 days, keeps at most
 * HISTORY_MAX_POINTS, and replaces the last point when the new one is very close to it.
 */
export function appendHistoryPoint(
  history: UsageHistoryPoint[],
  point: UsageHistoryPoint
): UsageHistoryPoint[] {
  const cutoff = point.t - HISTORY_MAX_AGE_MS;
  const kept = history.filter((p) => p.t >= cutoff && p.t < point.t);
  const last = kept[kept.length - 1];
  if (last && point.t - last.t < HISTORY_MIN_SPACING_MS) {
    // A live reading always wins over a nearby estimate.
    if (last.live && !point.live) return kept;
    kept[kept.length - 1] = point;
  } else {
    kept.push(point);
  }
  return kept.length > HISTORY_MAX_POINTS ? kept.slice(kept.length - HISTORY_MAX_POINTS) : kept;
}

function isNumberOrNull(v: unknown): v is number | null {
  return v === null || (typeof v === 'number' && Number.isFinite(v));
}

/** Validates stored history, dropping malformed points. */
export function sanitizeHistory(raw: unknown): UsageHistoryPoint[] {
  if (!Array.isArray(raw)) return [];
  const out: UsageHistoryPoint[] = [];
  for (const p of raw) {
    if (!p || typeof p !== 'object') continue;
    const r = p as Record<string, unknown>;
    if (
      typeof r.t === 'number' &&
      Number.isFinite(r.t) &&
      typeof r.weekly === 'number' &&
      Number.isFinite(r.weekly) &&
      typeof r.weeklyResetAt === 'number' &&
      isNumberOrNull(r.fiveHour) &&
      isNumberOrNull(r.fiveHourResetAt)
    ) {
      out.push({
        t: r.t,
        fiveHour: r.fiveHour as number | null,
        fiveHourResetAt: r.fiveHourResetAt as number | null,
        weekly: r.weekly,
        weeklyResetAt: r.weeklyResetAt,
        live: r.live === true,
      });
    }
  }
  return out.sort((a, b) => a.t - b.t);
}

/**
 * Builds 30 days of believable readings that end at the given current values.
 * Used only by the browser preview's sample data.
 */
export function buildSampleHistory(
  now: number,
  current: {
    fiveHour: number | null;
    fiveHourResetAt: number | null;
    weekly: number;
    weeklyResetAt: number;
  }
): UsageHistoryPoint[] {
  const step = 30 * 60 * 1000;
  const start = now - HISTORY_MAX_AGE_MS;
  const points: UsageHistoryPoint[] = [];
  // Past weeks end at these levels (most recent first).
  const weekPeaks = [82, 64, 91, 58, 73];

  // Active hours make usage climb during the day and stay flat at night.
  const activity = (t: number) => {
    const hour = new Date(t).getHours();
    return hour >= 8 && hour < 23 ? 1 : 0.05;
  };

  // Cumulative activity across a week window, normalised to 0-1 (cached per window).
  const windowCache = new Map<number, { cum: number[]; total: number }>();
  const progress = (windowStart: number, t: number) => {
    let entry = windowCache.get(windowStart);
    if (!entry) {
      const cum: number[] = [];
      let total = 0;
      for (let x = windowStart; x < windowStart + SEVEN_DAYS_MS; x += step) {
        cum.push(total);
        total += activity(x);
      }
      entry = { cum, total };
      windowCache.set(windowStart, entry);
    }
    const index = Math.min(entry.cum.length - 1, Math.max(0, Math.floor((t - windowStart) / step)));
    return entry.total > 0 ? entry.cum[index] / entry.total : 0;
  };

  for (let t = start; t < now; t += step) {
    const weeksBack = Math.ceil((current.weeklyResetAt - SEVEN_DAYS_MS - t) / SEVEN_DAYS_MS);
    const windowReset = current.weeklyResetAt - Math.max(0, weeksBack) * SEVEN_DAYS_MS;
    const windowStart = windowReset - SEVEN_DAYS_MS;
    let weekly: number;
    if (weeksBack <= 0) {
      const nowProgress = Math.max(0.01, progress(windowStart, now));
      weekly = (current.weekly * progress(windowStart, t)) / nowProgress;
    } else {
      const peak = weekPeaks[(weeksBack - 1) % weekPeaks.length];
      weekly = peak * progress(windowStart, t);
    }

    const fiveHourReset = current.fiveHourResetAt;
    let fiveHour: number | null = null;
    let fiveHourResetAt: number | null = null;
    if (current.fiveHour !== null && fiveHourReset !== null) {
      const windowsBack = Math.ceil((fiveHourReset - FIVE_HOURS_MS - t) / FIVE_HOURS_MS);
      fiveHourResetAt = fiveHourReset - Math.max(0, windowsBack) * FIVE_HOURS_MS;
      const into = (t - (fiveHourResetAt - FIVE_HOURS_MS)) / FIVE_HOURS_MS;
      const level = windowsBack <= 0 ? current.fiveHour : 30 + ((windowsBack * 37) % 55);
      const elapsedNow = Math.max(0.05, (now - (fiveHourReset - FIVE_HOURS_MS)) / FIVE_HOURS_MS);
      fiveHour = activity(t) < 1 ? 0 : level * Math.min(1, windowsBack <= 0 ? into / elapsedNow : into);
    }

    points.push({
      t,
      fiveHour: fiveHour === null ? null : Math.min(100, Math.max(0, fiveHour)),
      fiveHourResetAt,
      weekly: Math.min(100, Math.max(0, weekly)),
      weeklyResetAt: windowReset,
      live: true,
    });
  }
  return points;
}
