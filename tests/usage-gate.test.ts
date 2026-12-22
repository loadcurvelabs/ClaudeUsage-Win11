import { describe, expect, it, vi } from 'vitest';
import core from '../electron/usage-core.cjs';

const { createUsageFetchGate } = core;

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe('createUsageFetchGate', () => {
  it('shares one in-flight request between concurrent callers (e.g. three windows)', async () => {
    const d = deferred<{ ok: boolean }>();
    const fetchFn = vi.fn(() => d.promise);
    const gate = createUsageFetchGate(fetchFn, { minIntervalMs: 60_000 });
    const calls = [gate.get(), gate.get(), gate.get()];
    d.resolve({ ok: true });
    const results = await Promise.all(calls);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(results.every((r: { ok: boolean }) => r.ok)).toBe(true);
  });

  it('serves the cached result inside the minimum interval', async () => {
    let t = 1_000_000;
    const fetchFn = vi.fn(async () => ({ ok: true, weeklyPercent: 10 }));
    const gate = createUsageFetchGate(fetchFn, { minIntervalMs: 60_000, now: () => t });
    await gate.get();
    t += 59_000;
    const second = await gate.get();
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(second).toMatchObject({ ok: true, weeklyPercent: 10, cached: true });
    t += 2_000;
    await gate.get();
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('caches failures too, so errors never cause rapid retries', async () => {
    let t = 0;
    const fetchFn = vi.fn(async () => ({ ok: false, reason: 'http-500' }));
    const gate = createUsageFetchGate(fetchFn, { minIntervalMs: 60_000, now: () => t });
    await gate.get();
    t += 10_000;
    await gate.get();
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('turns a thrown error into a network-error result', async () => {
    const gate = createUsageFetchGate(async () => {
      throw new Error('boom');
    });
    expect(await gate.get()).toMatchObject({ ok: false, reason: 'network-error', message: 'boom' });
  });

  it('sends nothing while offline and lets the next call through once back online', async () => {
    let online = false;
    const fetchFn = vi.fn(async () => ({ ok: true }));
    const onStart = vi.fn();
    const gate = createUsageFetchGate(fetchFn, {
      minIntervalMs: 60_000,
      now: () => 5_000,
      isOnline: () => online,
      onStart,
    });
    expect(await gate.get()).toMatchObject({ ok: false, reason: 'network-error', offline: true });
    expect(fetchFn).not.toHaveBeenCalled();
    expect(onStart).not.toHaveBeenCalled();

    online = true;
    expect(await gate.get()).toMatchObject({ ok: true });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('keeps the interval after a real request, even if the connection drops and returns', async () => {
    let online = true;
    const fetchFn = vi.fn(async () => ({ ok: false, reason: 'rate-limited' }));
    const gate = createUsageFetchGate(fetchFn, {
      minIntervalMs: 60_000,
      now: () => 5_000,
      isOnline: () => online,
    });
    await gate.get();
    online = false;
    await gate.get();
    online = true;
    expect(await gate.get()).toMatchObject({ reason: 'rate-limited', cached: true });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('reset() clears the cache', async () => {
    const fetchFn = vi.fn(async () => ({ ok: true }));
    const gate = createUsageFetchGate(fetchFn, { minIntervalMs: 60_000 });
    await gate.get();
    gate.reset();
    await gate.get();
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('seed() replaces cached failures and avoids duplicate requests inside the interval', async () => {
    let t = 5_000;
    const fetchFn = vi.fn(async () => ({ ok: false, reason: 'not-signed-in' }));
    const gate = createUsageFetchGate(fetchFn, { minIntervalMs: 60_000, now: () => t });
    await gate.get();
    expect(fetchFn).toHaveBeenCalledTimes(1);

    t += 5_000;
    gate.seed({ ok: true, weeklyPercent: 42 });
    const res = await gate.get();
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(res).toMatchObject({ ok: true, weeklyPercent: 42, cached: true });
  });

  it('signals start and end only for real requests', async () => {
    const onStart = vi.fn();
    const onEnd = vi.fn();
    const gate = createUsageFetchGate(async () => ({ ok: true }), { onStart, onEnd });
    await Promise.all([gate.get(), gate.get()]);
    await gate.get(); // cached
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });
});
