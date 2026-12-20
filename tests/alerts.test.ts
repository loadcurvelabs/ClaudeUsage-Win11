import { describe, expect, it } from 'vitest';
import {
  AlertLedger,
  AlertReading,
  DEFAULT_ALERT_SETTINGS,
  evaluateAlerts,
  sanitizeAlertLedger,
  sanitizeAlertSettings,
} from '../src/lib/alerts';

const NOW = Date.parse('2026-12-18T12:00:00Z');
const HOUR = 3_600_000;
const fmt = () => 'at 3:00 PM';
const settings = { enabled: true, thresholds: [75, 90, 100], notifyOnReset: true };

function reading(percent: number | null, resetAt: number | null = NOW + 2 * HOUR): AlertReading {
  return { id: '5h', label: '5-hour limit', percent, resetAt };
}

function run(ledger: AlertLedger, r: AlertReading, now = NOW, s = settings) {
  return evaluateAlerts(ledger, [r], s, now, fmt);
}

describe('evaluateAlerts', () => {
  it('records the first reading silently', () => {
    const { ledger, notifications } = run({}, reading(92));
    expect(notifications).toEqual([]);
    expect(ledger['5h'].level).toBe(90);
  });

  it('fires once per threshold, highest only when several are crossed', () => {
    let { ledger } = run({}, reading(10));
    let out = run(ledger, reading(76));
    expect(out.notifications.map((n) => n.title)).toEqual(['Claude 5-hour limit at 75%']);
    expect(out.notifications[0].body).toBe('76% used. Resets at 3:00 PM.');
    out = run(out.ledger, reading(80));
    expect(out.notifications).toEqual([]);
    out = run(out.ledger, reading(100));
    expect(out.notifications.map((n) => n.title)).toEqual(['Claude 5-hour limit reached']);
    ledger = out.ledger;
    expect(ledger['5h'].level).toBe(100);
  });

  it('re-arms after usage falls (a new window)', () => {
    let out = run({}, reading(10));
    out = run(out.ledger, reading(80));
    out = run(out.ledger, reading(5, NOW + 5 * HOUR));
    expect(out.ledger['5h'].level).toBe(0);
    out = run(out.ledger, reading(78, NOW + 5 * HOUR));
    expect(out.notifications).toHaveLength(1);
  });

  it('sends a reset alert once the armed reset time passes', () => {
    let out = run({}, reading(10));
    out = run(out.ledger, reading(80));
    expect(out.ledger['5h'].pendingResetAt).toBe(NOW + 2 * HOUR);
    // Stale reading after reset: no threshold repeat, one reset alert.
    out = run(out.ledger, reading(80), NOW + 2 * HOUR + 1000);
    expect(out.notifications.map((n) => n.title)).toEqual(['Claude 5-hour limit has reset']);
    out = run(out.ledger, reading(80), NOW + 2 * HOUR + 2000);
    expect(out.notifications).toEqual([]);
  });

  it('does not arm a reset alert below the first threshold', () => {
    let out = run({}, reading(10));
    out = run(out.ledger, reading(50));
    expect(out.ledger['5h'].pendingResetAt).toBeNull();
  });

  it('stays quiet when disabled but keeps the ledger current', () => {
    let out = run({}, reading(10));
    out = run(out.ledger, reading(95), NOW, { ...settings, enabled: false });
    expect(out.notifications).toEqual([]);
    expect(out.ledger['5h'].level).toBe(90);
  });

  it('skips reset alerts when turned off', () => {
    let out = run({}, reading(10));
    out = run(out.ledger, reading(80));
    out = run(out.ledger, reading(80), NOW + 3 * HOUR, { ...settings, notifyOnReset: false });
    expect(out.notifications).toEqual([]);
  });

  it('works for a limit without a reset time (Extra Usage)', () => {
    const extra = (p: number): AlertReading => ({ id: 'extra', label: 'Extra Usage', percent: p, resetAt: null });
    let out = evaluateAlerts({}, [extra(10)], settings, NOW, fmt);
    out = evaluateAlerts(out.ledger, [extra(91)], settings, NOW, fmt);
    expect(out.notifications.map((n) => [n.title, n.body])).toEqual([['Claude Extra Usage at 90%', '91% used.']]);
  });
});

describe('sanitizers', () => {
  it('falls back to defaults and filters unknown thresholds', () => {
    expect(sanitizeAlertSettings(null)).toEqual(DEFAULT_ALERT_SETTINGS);
    expect(sanitizeAlertSettings({ enabled: false, thresholds: [90, 33, 50, 90], notifyOnReset: false })).toEqual({
      enabled: false,
      thresholds: [50, 90],
      notifyOnReset: false,
    });
  });
  it('cleans a stored ledger', () => {
    expect(sanitizeAlertLedger({ a: { level: 75, pendingResetAt: 'x' }, b: null })).toEqual({
      a: { level: 75, pendingResetAt: null },
    });
    expect(sanitizeAlertLedger([])).toEqual({});
  });
});
