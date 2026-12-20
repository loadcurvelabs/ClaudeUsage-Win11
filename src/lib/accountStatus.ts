import type { LiveAccountUsage } from '../types/claude';

/**
 * How the Claude account link looks to the user right now.
 * - `live`: the last account reading is recent.
 * - `stale`: the account is linked, but recent syncs failed (for example no network).
 * - `signed-out`: the account was linked, but no sign-in works any more.
 * - `not-linked`: no account was ever linked (or the user disconnected).
 */
export type AccountSyncStatus = 'live' | 'stale' | 'signed-out' | 'not-linked';

const MINUTE_MS = 60_000;
const MANUAL_STALE_AFTER_MS = 30 * MINUTE_MS;

/**
 * A reading counts as stale once two scheduled syncs (plus a minute of slack)
 * have passed without a new one. With manual syncing it is stale after 30 minutes.
 */
export function staleAfterMs(syncIntervalMinutes: number): number {
  if (!syncIntervalMinutes || syncIntervalMinutes <= 0) return MANUAL_STALE_AFTER_MS;
  return syncIntervalMinutes * 2 * MINUTE_MS + MINUTE_MS;
}

export function getAccountSyncStatus(
  live: LiveAccountUsage | null,
  accountSignedOut: boolean,
  now: number,
  syncIntervalMinutes: number
): AccountSyncStatus {
  if (live) {
    return now - live.fetchedAt > staleAfterMs(syncIntervalMinutes) ? 'stale' : 'live';
  }
  return accountSignedOut ? 'signed-out' : 'not-linked';
}

export function formatAgo(now: number, at: number): string {
  const sec = Math.max(0, Math.floor((now - at) / 1000));
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 48) return `${hr}h ago`;
  return `${Math.floor(hr / 24)}d ago`;
}
