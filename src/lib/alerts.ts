import type { AlertSettings } from '../types/claude';

/**
 * Pure usage-alert logic. It runs on readings the app already has, so alerts
 * never cause extra requests to Claude.
 */

export const ALERT_THRESHOLD_CHOICES = [50, 75, 90, 95, 100] as const;

export const DEFAULT_ALERT_SETTINGS: AlertSettings = {
  enabled: true,
  thresholds: [75, 90, 100],
  notifyOnReset: true,
};

/** How far usage must fall below a level before that level can alert again. */
const REARM_MARGIN_PERCENT = 5;

export interface AlertReading {
  /** Stable id, e.g. "5h", "weekly", "model:opus", "extra". */
  id: string;
  /** Name used in the notification, e.g. "5-hour limit". */
  label: string;
  percent: number | null;
  resetAt: number | null;
}

export interface AlertLedgerEntry {
  /** Highest threshold already notified for the current period (0 = none). */
  level: number;
  /** Reset time of the period the reset alert is waiting for, if armed. */
  pendingResetAt: number | null;
}

export type AlertLedger = Record<string, AlertLedgerEntry>;

export interface AlertNotification {
  id: string;
  title: string;
  body: string;
}

export function sanitizeAlertSettings(raw: unknown): AlertSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_ALERT_SETTINGS };
  const r = raw as Partial<AlertSettings>;
  const allowed = new Set<number>(ALERT_THRESHOLD_CHOICES);
  const thresholds = Array.isArray(r.thresholds)
    ? Array.from(new Set(r.thresholds.filter((t) => allowed.has(t)))).sort((a, b) => a - b)
    : [...DEFAULT_ALERT_SETTINGS.thresholds];
  return {
    enabled: typeof r.enabled === 'boolean' ? r.enabled : DEFAULT_ALERT_SETTINGS.enabled,
    thresholds,
    notifyOnReset:
      typeof r.notifyOnReset === 'boolean' ? r.notifyOnReset : DEFAULT_ALERT_SETTINGS.notifyOnReset,
  };
}

export function sanitizeAlertLedger(raw: unknown): AlertLedger {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: AlertLedger = {};
  for (const [id, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Partial<AlertLedgerEntry>;
    out[id] = {
      level: typeof e.level === 'number' && Number.isFinite(e.level) ? e.level : 0,
      pendingResetAt:
        typeof e.pendingResetAt === 'number' && Number.isFinite(e.pendingResetAt)
          ? e.pendingResetAt
          : null,
    };
  }
  return out;
}

function thresholdTitle(label: string, threshold: number): string {
  return threshold >= 100 ? `Claude ${label} reached` : `Claude ${label} at ${threshold}%`;
}

function thresholdBody(percent: number, threshold: number, resetText: string | null): string {
  const used = `${Math.min(100, Math.round(percent))}% used`;
  if (threshold >= 100) {
    return resetText ? `You've hit this limit. It resets ${resetText}.` : "You've hit this limit.";
  }
  return resetText ? `${used}. Resets ${resetText}.` : `${used}.`;
}

/**
 * Compares current readings against the ledger and returns the notifications to
 * show plus the updated ledger.
 *
 * - Each threshold fires once per period. Crossing several at once sends one
 *   notification for the highest.
 * - When usage drops well below the notified level (the window reset), lower
 *   levels can fire again.
 * - A reset alert is armed once a limit reaches the first threshold, and fires
 *   when its reset time passes.
 * - The first evaluation of a limit (no ledger entry yet) records the current
 *   level silently, so a restart does not repeat old alerts.
 */
export function evaluateAlerts(
  ledger: AlertLedger,
  readings: AlertReading[],
  settings: AlertSettings,
  now: number,
  formatReset: (resetAt: number) => string
): { ledger: AlertLedger; notifications: AlertNotification[] } {
  const next: AlertLedger = { ...ledger };
  const notifications: AlertNotification[] = [];
  const thresholds = [...settings.thresholds].sort((a, b) => a - b);
  const firstThreshold = thresholds[0] ?? null;

  for (const reading of readings) {
    const prev = ledger[reading.id];
    const entry: AlertLedgerEntry = prev
      ? { ...prev }
      : { level: 0, pendingResetAt: null };

    // Reset alert: the armed period ended.
    if (entry.pendingResetAt !== null && now >= entry.pendingResetAt) {
      if (settings.enabled && settings.notifyOnReset) {
        notifications.push({
          id: `${reading.id}:reset`,
          title: `Claude ${reading.label} has reset`,
          body: 'You have your full allowance again.',
        });
      }
      entry.pendingResetAt = null;
      entry.level = 0;
    }

    // A reading whose reset time has passed is from an old period: wait for a new one.
    const isStale = reading.resetAt !== null && reading.resetAt <= now;
    if (reading.percent === null || isStale) {
      next[reading.id] = entry;
      continue;
    }
    const percent = reading.percent;

    // Usage fell well below the notified level: a new period started.
    if (entry.level > 0 && percent < entry.level - REARM_MARGIN_PERCENT) {
      entry.level = thresholds.filter((t) => t <= percent).pop() ?? 0;
      if (entry.pendingResetAt !== null && percent < (firstThreshold ?? 0)) {
        entry.pendingResetAt = null;
      }
    }

    const crossed = thresholds.filter((t) => percent >= t && t > entry.level);
    if (crossed.length > 0) {
      const highest = crossed[crossed.length - 1];
      if (prev && settings.enabled) {
        const resetText =
          reading.resetAt !== null && reading.resetAt > now ? formatReset(reading.resetAt) : null;
        notifications.push({
          id: `${reading.id}:${highest}`,
          title: thresholdTitle(reading.label, highest),
          body: thresholdBody(percent, highest, resetText),
        });
      }
      entry.level = highest;
    }

    if (
      firstThreshold !== null &&
      percent >= firstThreshold &&
      reading.resetAt !== null &&
      reading.resetAt > now
    ) {
      entry.pendingResetAt = reading.resetAt;
    }

    next[reading.id] = entry;
  }

  return { ledger: next, notifications };
}
