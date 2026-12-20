import { describe, expect, it } from 'vitest';
import core from '../electron/usage-core.cjs';
import { formatAgo, getAccountSyncStatus, staleAfterMs } from '../src/lib/accountStatus';
import type { LiveAccountUsage } from '../src/types/claude';

const { pickAccountFailure, isSignedOutReason } = core;

const NOW = Date.parse('2026-12-20T12:00:00Z');
const MIN = 60_000;

function live(fetchedAt: number): LiveAccountUsage {
  return {
    method: 'claude-session',
    accountLabel: 'Test',
    fiveHourPercent: 10,
    fiveHourResetAt: null,
    weeklyPercent: 20,
    weeklyResetAt: null,
    fetchedAt,
  };
}

describe('pickAccountFailure', () => {
  it('reports signed out when neither route has a sign-in', () => {
    const res = pickAccountFailure(
      { ok: false, reason: 'not-signed-in' },
      { ok: false, reason: 'no-local-oauth' }
    );
    expect(res).toMatchObject({ ok: false, reason: 'not-signed-in', signedOut: true });
  });

  it('prefers an expired sign-in over never signed in', () => {
    expect(
      pickAccountFailure({ ok: false, reason: 'not-signed-in' }, { ok: false, reason: 'oauth-expired' })
    ).toMatchObject({ reason: 'oauth-expired', signedOut: true });
    expect(
      pickAccountFailure({ ok: false, reason: 'auth-expired' }, { ok: false, reason: 'no-local-oauth' })
    ).toMatchObject({ reason: 'auth-expired', signedOut: true });
  });

  it('does not report signed out when one route had a temporary failure', () => {
    expect(
      pickAccountFailure({ ok: false, reason: 'network-error' }, { ok: false, reason: 'oauth-expired' })
    ).toMatchObject({ reason: 'network-error', signedOut: false });
    expect(
      pickAccountFailure({ ok: false, reason: 'http-500' }, { ok: false, reason: 'no-local-oauth' })
    ).toMatchObject({ reason: 'http-500', signedOut: false });
    expect(
      pickAccountFailure({ ok: false, reason: 'not-signed-in' }, { ok: false, reason: 'schema-changed' })
    ).toMatchObject({ reason: 'schema-changed', signedOut: false });
  });

  it('classifies sign-out reasons', () => {
    expect(isSignedOutReason('oauth-expired')).toBe(true);
    expect(isSignedOutReason('network-error')).toBe(false);
  });
});

describe('getAccountSyncStatus', () => {
  it('is live for a recent reading', () => {
    expect(getAccountSyncStatus(live(NOW - 5 * MIN), false, NOW, 15)).toBe('live');
  });

  it('is stale once two scheduled syncs have been missed', () => {
    expect(staleAfterMs(15)).toBe(31 * MIN);
    expect(getAccountSyncStatus(live(NOW - 32 * MIN), false, NOW, 15)).toBe('stale');
    expect(getAccountSyncStatus(live(NOW - 29 * MIN), false, NOW, 0)).toBe('live');
    expect(getAccountSyncStatus(live(NOW - 31 * MIN), false, NOW, 0)).toBe('stale');
  });

  it('separates signed out from never linked', () => {
    expect(getAccountSyncStatus(null, true, NOW, 15)).toBe('signed-out');
    expect(getAccountSyncStatus(null, false, NOW, 15)).toBe('not-linked');
  });
});

describe('formatAgo', () => {
  it('formats seconds, minutes, hours and days', () => {
    expect(formatAgo(NOW, NOW - 30_000)).toBe('30s ago');
    expect(formatAgo(NOW, NOW - 12 * MIN)).toBe('12m ago');
    expect(formatAgo(NOW, NOW - 3 * 60 * MIN)).toBe('3h ago');
    expect(formatAgo(NOW, NOW - 72 * 60 * MIN)).toBe('3d ago');
  });
});
